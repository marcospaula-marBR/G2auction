import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const root = process.cwd();

function loadTsModule(relPath) {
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
        path.resolve(targetDir, spec),
        path.resolve(targetDir, `${spec}.ts`),
        path.resolve(targetDir, `${spec}.tsx`),
        path.resolve(targetDir, `${spec}.js`),
        path.resolve(targetDir, `${spec}.json`),
      ];
      for (const cand of candidates) {
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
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
  };
  vm.runInNewContext(transpiled, sandbox, { filename: absPath });
  return mod.exports;
}

const auctionHelper = loadTsModule('src/utils/propertyAuctionHelper.ts');
const locationPdf = loadTsModule('src/utils/locationFullReportPdf.ts');
const curatedPdf = loadTsModule('src/utils/curatedSelectionReportPdf.ts');
const propertyShare = loadTsModule('src/utils/propertyShare.ts');

const mockTenant = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'whitelabel',
  brandName: 'G2 Auction',
  tagline: 'Plataforma Inteligente',
  logoUrl: '/logo/g2-auction-icon.svg',
  showLogo: true,
  primaryColor: '#0f172a',
  accentColor: '#0284c7',
  customDomain: null,
};

// 1. 1ª Praça futura + 2ª Praça futura -> activePhase FIRST e activeMinimumPrice = 1ª fase
{
  const prop1stActive = {
    id: 'prop-1st',
    source: 'MEGA',
    property_type: 'Apartamento',
    city: 'Bauru',
    state: 'SP',
    address: 'Rua Teste, 100',
    appraisal_value: 500000,
    first_auction_value: 420000,
    second_auction_value: 280000,
    sale_value: 280000,
    first_auction_date: '20/12/2030 às 14:00',
    second_auction_date: '28/12/2030 às 14:00',
    sale_modality: '1º e 2º Leilão',
    has_both_auctions: true,
  };

  const av = auctionHelper.getAuctionValues(prop1stActive);
  assert.equal(av.activePhase, 'FIRST');
  assert.equal(av.activeMinimumPrice, 420000);
  assert.equal(av.isAuction, true);

  const phasePdf = auctionHelper.formatAuctionPhaseForPdf(prop1stActive);
  assert.equal(phasePdf.activePhase, 'FIRST');
  assert.equal(phasePdf.activeMinimumPrice, 420000);

  const viability = locationPdf.computePropertyViabilityForReport(prop1stActive, null);
  assert.equal(viability.offerInfo.offerPrice, 420000);

  const curatedHtml = curatedPdf.buildCuratedSelectionReportHtml(
    [{ key: 'MEGA::prop-1st', property: prop1stActive, origin: 'FAVORITE_ONLY' }],
    mockTenant
  );
  assert.ok(curatedHtml.includes('420.000'), 'PDF curado deve exibir valor da 1ª Fase');
  assert.ok(curatedHtml.includes('1ª Fase'), 'PDF curado deve sinalizar 1ª Fase');

  const waMsg = propertyShare.buildPropertyWhatsAppMessage(prop1stActive, mockTenant);
  assert.ok(waMsg.includes('1º Leilão (1ª Fase)'));
  assert.ok(waMsg.includes('420.000'));
}

// 2. 1ª Praça encerrada + 2ª Praça futura -> activePhase SECOND e activeMinimumPrice = 2ª fase
{
  const prop2ndActive = {
    id: 'prop-2nd',
    source: 'ZUK',
    property_type: 'Casa',
    city: 'São Paulo',
    state: 'SP',
    appraisal_value: 600000,
    first_auction_value: 600000,
    second_auction_value: 320000,
    sale_value: 320000,
    first_auction_date: '01/01/2020 às 10:00',
    second_auction_date: '30/12/2030 às 15:00',
    sale_modality: 'Leilão Extrajudicial',
    has_both_auctions: true,
  };

  const av = auctionHelper.getAuctionValues(prop2ndActive);
  assert.equal(av.activePhase, 'SECOND');
  assert.equal(av.activeMinimumPrice, 320000);
  assert.equal(av.firstAuctionExpired, true);
}

// 3. Apenas 1º Leilão -> activePhase FIRST
{
  const only1st = {
    source: 'JUDICIAL',
    appraisal_value: 350000,
    sale_value: 350000,
    sale_modality: '1º Leilão Judicial',
    first_auction_date: '22/12/2030 às 11:00',
  };
  const av = auctionHelper.getAuctionValues(only1st);
  assert.equal(av.activePhase, 'FIRST');
  assert.equal(av.isAuction, true);
  assert.equal(av.activeMinimumPrice, 350000);
}

// 4. Compra Direta -> activePhase DIRECT, isAuction false
{
  const direct = {
    source: 'CAIXA',
    appraisal_value: 300000,
    sale_value: 165000,
    sale_modality: 'Compra Direta',
  };
  const av = auctionHelper.getAuctionValues(direct);
  assert.equal(av.activePhase, 'DIRECT');
  assert.equal(av.isAuction, false);
  assert.equal(av.activeMinimumPrice, 165000);
}

// 4b. Cronograma pareado com valores das praças + label de ocupação claro no PDF
{
  const pairedAuction = {
    source: 'BRADESCO',
    appraisal_value: 488937,
    first_auction_value: 488937,
    second_auction_value: 75718,
    first_auction_date: '16/12/2030 às 15:08',
    second_auction_date: '18/12/2030 às 15:08',
    sale_modality: 'Leilão Extrajudicial',
  };
  const phase = auctionHelper.formatAuctionPhaseForPdf(pairedAuction);
  assert.ok(
    phase.scheduleDetail?.includes('16/12/2030') && phase.scheduleDetail?.includes('488.937'),
    `1º Leilão deve trazer data + valor pareados: ${phase.scheduleDetail}`
  );
  assert.ok(
    phase.scheduleDetail?.includes('18/12/2030') && phase.scheduleDetail?.includes('75.718'),
    `2º Leilão deve trazer data + valor pareados: ${phase.scheduleDetail}`
  );
  const fullPdfSrc = fs.readFileSync(path.join(root, 'src', 'utils', 'locationFullReportPdf.ts'), 'utf8');
  assert.ok(
    fullPdfSrc.includes('Ocupação: Não informada'),
    'locationFullReportPdf deve usar Ocupação: Não informada em vez de Desconhecido isolado'
  );
}

// 5. Verificar contagem de Vercel Serverless Functions <= 12 (11 esperado)
{
  const apiDir = path.join(root, 'api');
  const fns = fs.readdirSync(apiDir).filter((f) => f.endsWith('.js') && !f.startsWith('_'));
  assert.equal(fns.length, 11, `Esperado exatamente 11 funções Vercel, encontrado ${fns.length}`);
}

console.log('ALL_V335_TESTS_PASSED');
