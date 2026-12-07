import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const root = process.cwd();

function loadTsModule(relPath, extraGlobals = {}) {
  const absPath = path.join(root, relPath);
  const src = fs.readFileSync(absPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const targetDir = path.dirname(absPath);
      const candidates = [
        path.resolve(targetDir, `${spec}.ts`),
        path.resolve(targetDir, `${spec}.tsx`),
        path.resolve(targetDir, `${spec}.js`),
        path.resolve(targetDir, `${spec}.json`),
      ];
      for (const cand of candidates) {
        if (fs.existsSync(cand)) {
          if (cand.endsWith('.json')) {
            return JSON.parse(fs.readFileSync(cand, 'utf8'));
          }
          return loadTsModule(path.relative(root, cand));
        }
      }
    }
    return require(spec);
  };

  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: localRequire,
    console,
    process,
    Buffer,
    URL,
    URLSearchParams,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    ...extraGlobals,
  };
  vm.runInNewContext(transpiled, sandbox, { filename: absPath });
  return mod.exports;
}

const auctionHelper = loadTsModule('src/utils/propertyAuctionHelper.ts');
const propertyShare = loadTsModule('src/utils/propertyShare.ts');
const { handleImageProxy } = await import('../api/_imageProxyHelper.js');

const mockTenant = {
  id: 'default',
  slug: 'g2auction',
  brandName: 'G2 Auction',
  primaryColor: '#0284c7',
  accentColor: '#0f172a',
  customDomain: null,
};

// 1. Testes de Links Expiráveis + Anti-adulteração
{
  const url72 = propertyShare.buildPropertyShareUrl(
    { source_property_id: '0000010146890' },
    mockTenant,
    { expiresInHours: 72 }
  );
  const parsed = new URL(url72);
  assert.equal(parsed.searchParams.get('imovel'), '0000010146890');
  assert.ok(parsed.searchParams.get('exp'));
  assert.ok(parsed.searchParams.get('sig'));

  const valid = propertyShare.validateShareLinkParams(parsed.search, mockTenant.slug);
  assert.equal(valid.isSharedLink, true);
  assert.equal(valid.isExpired, false);
  assert.equal(valid.isTampered, false);

  // Simular futuro (+80h -> expirado)
  const expiredCheck = propertyShare.validateShareLinkParams(
    parsed.search,
    mockTenant.slug,
    Date.now() + 80 * 3600 * 1000
  );
  assert.equal(expiredCheck.isExpired, true);
  assert.equal(expiredCheck.isTampered, false);

  // Simular adulteração manual de exp na URL
  parsed.searchParams.set('exp', String(Math.floor(Date.now() / 1000 + 9999999)));
  const tamperedCheck = propertyShare.validateShareLinkParams(parsed.search, mockTenant.slug);
  assert.equal(tamperedCheck.isTampered, true);

  // Link sem expiração (Admin)
  const noExpUrl = propertyShare.buildPropertyShareUrl(
    { source_property_id: '0000010146890' },
    mockTenant,
    { expiresInHours: null }
  );
  const noExpParsed = new URL(noExpUrl);
  assert.equal(noExpParsed.searchParams.get('exp'), null);
  const noExpCheck = propertyShare.validateShareLinkParams(noExpParsed.search, mockTenant.slug);
  assert.equal(noExpCheck.hasExpiry, false);
  assert.equal(noExpCheck.isExpired, false);
}

// 2. Testes de Banner de Origem do PDF
{
  const banner = propertyShare.buildPdfOriginBannerHtml(mockTenant, {
    propertyShareUrl: 'https://g2auction.vercel.app/?imovel=123',
    includePlansLink: true,
  });
  assert.ok(banner.includes('G2 Auction'));
  assert.ok(banner.includes('planos=1'));
  assert.ok(banner.includes('https://g2auction.vercel.app/?imovel=123'));
}

// 3. Testes de Fase do Leilão para PDF
{
  const futureDate = '31/12/2030 às 15:00';
  const pastDate = '01/01/2020 às 10:00';

  const active2nd = auctionHelper.formatAuctionPhaseForPdf({
    appraisal_value: 500000,
    sale_value: 250000,
    first_auction_date: pastDate,
    second_auction_date: futureDate,
    sale_modality: 'Leilão SFI',
    has_both_auctions: true,
  });
  assert.equal(active2nd.isApplicable, true);
  assert.ok(active2nd.phaseLabel.includes('2º Leilão Ativo'));
  assert.ok(active2nd.scheduleDetail?.includes('31/12/2030'));

  const directSale = auctionHelper.formatAuctionPhaseForPdf({
    appraisal_value: 200000,
    sale_value: 150000,
    sale_modality: 'Compra Direta',
  });
  assert.equal(directSale.isApplicable, true);
  assert.equal(directSale.phaseLabel, 'Compra Direta');

  const twoStages = auctionHelper.formatAuctionPhaseForPdf({
    appraisal_value: 400000,
    sale_value: 260000,
    first_auction_date: '15/12/2030 às 10:00',
    second_auction_date: '22/12/2030 às 10:00',
    sale_modality: '1º e 2º Leilão',
  });
  assert.equal(twoStages.isApplicable, true);
  assert.ok(twoStages.scheduleDetail?.includes('15/12/2030'));
  assert.ok(twoStages.scheduleDetail?.includes('22/12/2030'));
}

// 4. Testes de segurança SSRF do Proxy de Imagem
{
  const createMockRes = () => {
    const out = { statusCode: 200, headers: {}, body: null };
    return {
      ...out,
      setHeader(k, v) {
        out.headers[k] = v;
      },
      status(code) {
        out.statusCode = code;
        return this;
      },
      json(payload) {
        out.body = payload;
        return out;
      },
      end(buf) {
        out.body = buf;
        return out;
      },
      _out: out,
    };
  };

  const rLocal = createMockRes();
  await handleImageProxy({ query: { url: 'http://127.0.0.1/secret.png' } }, rLocal);
  assert.equal(rLocal._out.statusCode, 403);

  const rPrivate = createMockRes();
  await handleImageProxy({ query: { url: 'http://192.168.1.10/img.jpg' } }, rPrivate);
  assert.equal(rPrivate._out.statusCode, 403);

  const rProto = createMockRes();
  await handleImageProxy({ query: { url: 'file:///etc/passwd' } }, rProto);
  assert.equal(rProto._out.statusCode, 400);
}

// 5. Verificar contagem de Vercel Serverless Functions (<= 12)
{
  const apiDir = path.join(root, 'api');
  const fns = fs
    .readdirSync(apiDir)
    .filter((f) => f.endsWith('.js') && !f.startsWith('_'));
  assert.ok(fns.length <= 12, `Esperado <= 12 funções Vercel, encontrado ${fns.length}`);
  assert.equal(fns.length, 11);
}

console.log('ALL_V334_TESTS_PASSED');
