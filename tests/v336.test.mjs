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

const { resolveActiveAuctionOffer } = await import('../api/_bestOffersHelper.js');
const bestOffersService = loadTsModule('src/utils/bestOffersService.ts');

// 1. Teste resolveActiveAuctionOffer quando 1º Leilão ainda não encerrou
{
  const prop1stNotEnded = {
    source: 'MEGA',
    appraisal_value: 488937,
    first_auction_value: 488937,
    second_auction_value: 75718,
    sale_value: 75718,
    first_auction_date: '20/12/2030 às 15:00',
    second_auction_date: '28/12/2030 às 15:00',
    sale_modality: '1º e 2º Leilão',
    has_both_auctions: true,
  };
  const resolved = resolveActiveAuctionOffer(prop1stNotEnded);
  assert.equal(resolved.activePhase, 'FIRST');
  assert.equal(resolved.offerPrice, 488937);
  assert.equal(resolved.secondPhasePrice, 75718);
}

// 2. Teste resolveActiveAuctionOffer quando 1º Leilão já encerrou
{
  const prop2ndNow = {
    source: 'MEGA',
    appraisal_value: 488937,
    first_auction_value: 488937,
    second_auction_value: 75718,
    sale_value: 75718,
    first_auction_date: '01/01/2020 às 15:00',
    second_auction_date: '28/12/2030 às 15:00',
    sale_modality: '1º e 2º Leilão',
    has_both_auctions: true,
  };
  const resolved = resolveActiveAuctionOffer(prop2ndNow);
  assert.equal(resolved.activePhase, 'SECOND');
  assert.equal(resolved.offerPrice, 75718);
}

// 3. Teste selectTopOffersByApprovedCities e recálculo instantâneo ao desmarcar cidade
{
  const candidates = [];
  const cities = ['campinas|SP', 'sao paulo|SP', 'araras|SP', 'bauru|SP'];
  for (let i = 0; i < 20; i++) {
    const cityKey = cities[i % cities.length];
    candidates.push({
      id: `id-${i + 1}`,
      _cityKey: cityKey,
      _cityLiquidityScore: 80,
      _cityLiquidityRating: 'ALTA',
      _aiOfferScore: 95 - i,
      _aiOfferReason: 'Alta liquidez',
    });
  }

  const allApproved = new Set(cities);
  const top10 = bestOffersService.selectTopOffersByApprovedCities(candidates, allApproved, 10);
  assert.equal(top10.length, 10);
  assert.equal(top10[0]._aiOfferRank, 1);

  // Desmarca 'campinas|SP': nenhum imóvel de Campinas deve aparecer, mantendo 10 imóveis
  const withoutCampinas = new Set(['sao paulo|SP', 'araras|SP', 'bauru|SP']);
  const updatedTop10 = bestOffersService.selectTopOffersByApprovedCities(
    candidates,
    withoutCampinas,
    10
  );
  assert.equal(updatedTop10.length, 10);
  assert.equal(
    updatedTop10.some((p) => p._cityKey === 'campinas|SP'),
    false
  );

  // Desmarca todas: retorna []
  const none = bestOffersService.selectTopOffersByApprovedCities(candidates, new Set(), 10);
  assert.equal(none.length, 0);
}

// 4. Contagem Vercel Serverless Functions <= 12 (exatamente 11)
{
  const apiDir = path.join(root, 'api');
  const fns = fs.readdirSync(apiDir).filter((f) => f.endsWith('.js') && !f.startsWith('_'));
  assert.equal(fns.length, 11, `Esperado exatamente 11 funções Vercel, encontrado ${fns.length}`);
}

console.log('ALL_V336_TESTS_PASSED');
