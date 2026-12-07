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
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require,
    console,
    process,
    URL,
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

const bestOffersService = loadTsModule('src/utils/bestOffersService.ts');
const tenantBilling = loadTsModule('src/utils/tenantBilling.ts');

const cities = [
  { key: 'sao paulo|SP', rating: 'ALTA' },
  { key: 'campinas|SP', rating: 'ALTA' },
  { key: 'araras|SP', rating: 'MEDIA' },
  { key: 'limeira|SP', rating: 'MEDIA' },
  { key: 'itatiba|SP', rating: 'BAIXA' },
  { key: 'avare|SP', rating: 'BAIXA' },
];

const candidates = [];
for (let i = 0; i < 30; i++) {
  const c = cities[i % cities.length];
  candidates.push({
    id: `p-${i + 1}`,
    _cityKey: c.key,
    _cityLiquidityScore: c.rating === 'ALTA' ? 88 : c.rating === 'MEDIA' ? 68 : 48,
    _cityLiquidityRating: c.rating,
    _aiOfferScore: 95 - i,
    _aiOfferReason: c.rating,
  });
}

const allKeys = new Set(cities.map((c) => c.key));

// 1. Apenas ALTA liquidez
{
  const res = bestOffersService.selectTopOffersByApprovedCities(
    candidates,
    allKeys,
    10,
    new Set(['ALTA'])
  );
  assert.equal(res.length, 10);
  assert.ok(res.every((p) => p._cityLiquidityRating === 'ALTA'));
}

// 2. Duas opções: ALTA + MEDIA
{
  const res = bestOffersService.selectTopOffersByApprovedCities(
    candidates,
    allKeys,
    10,
    new Set(['ALTA', 'MEDIA'])
  );
  assert.equal(res.length, 10);
  assert.ok(res.every((p) => p._cityLiquidityRating === 'ALTA' || p._cityLiquidityRating === 'MEDIA'));
  assert.ok(res.some((p) => p._cityLiquidityRating === 'MEDIA'));
}

// 3. Duas opções: MEDIA + BAIXA
{
  const res = bestOffersService.selectTopOffersByApprovedCities(
    candidates,
    allKeys,
    10,
    new Set(['MEDIA', 'BAIXA'])
  );
  assert.equal(res.length, 10);
  assert.ok(res.every((p) => p._cityLiquidityRating === 'MEDIA' || p._cityLiquidityRating === 'BAIXA'));
  assert.ok(res.some((p) => p._cityLiquidityRating === 'BAIXA'));
}

// 4. Nenhuma liquidez marcada -> []
{
  const res = bestOffersService.selectTopOffersByApprovedCities(
    candidates,
    allKeys,
    10,
    new Set()
  );
  assert.equal(res.length, 0);
}

// 5. Verificar pacote Pro/Enterprise com diferencial bestOffersIa
{
  assert.equal(tenantBilling.PLAN_CATALOG.STARTER.defaultFeatures.bestOffersIa, false);
  assert.equal(tenantBilling.PLAN_CATALOG.PRO.defaultFeatures.bestOffersIa, true);
  assert.equal(tenantBilling.PLAN_CATALOG.ENTERPRISE.defaultFeatures.bestOffersIa, true);
}

// 6. Contagem Vercel <= 12 (11 esperado)
{
  const apiDir = path.join(root, 'api');
  const fns = fs.readdirSync(apiDir).filter((f) => f.endsWith('.js') && !f.startsWith('_'));
  assert.equal(fns.length, 11);
}

console.log('ALL_V337_TESTS_PASSED');
