/**
 * Helper interno (prefixo `_` — NÃO conta como Serverless Function separada na Vercel).
 * 1) `resolveActiveAuctionOffer`: determina fase ativa do leilão (1ª vs 2ª Praça) e valor mínimo real.
 * 2) `handleBestOffers`: motor IA de seleção das melhores cidades por liquidez + top ofertas ranqueadas.
 */
import { createClient } from '@supabase/supabase-js';
import { checkAndConsumeTenantAiCredit } from './_tenantQuota.js';
import {
  resolveGeminiApiKey,
  discoverGeminiModels,
  buildGemini3GenerationConfig,
  extractGeminiResponseText,
  extractJsonFromGeminiText,
} from './_geminiHelper.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Regra pura de elegibilidade de plano para Melhores Ofertas IA (exportada para testes):
 * - Override explícito `features.bestOffersIa === true` libera.
 * - Override explícito `features.bestOffersIa === false` bloqueia.
 * - Sem override explícito, libera para planos PRO e ENTERPRISE e bloqueia STARTER.
 */
export function isBestOffersAllowedForTenant(tenantRow) {
  if (!tenantRow || typeof tenantRow !== 'object') return false;
  const featVal = tenantRow?.features?.bestOffersIa;
  if (featVal === true) return true;
  if (featVal === false) return false;
  const plan = String(tenantRow.plan || '').toUpperCase();
  return plan === 'PRO' || plan === 'ENTERPRISE';
}

function stripAccentsLower(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function parseAuctionDateSafe(rawDate) {
  if (!rawDate) return null;
  const cleanStr = String(rawDate).trim();
  if (!cleanStr) return null;

  const brMatch = cleanStr.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|-)?\s*(\d{2}):(\d{2}))?/i);
  if (brMatch) {
    const d = parseInt(brMatch[1], 10);
    const m = parseInt(brMatch[2], 10) - 1;
    const y = parseInt(brMatch[3], 10);
    const hh = brMatch[4] ? parseInt(brMatch[4], 10) : 23;
    const mm = brMatch[5] ? parseInt(brMatch[5], 10) : 59;
    return new Date(y, m, d, hh, mm, 59);
  }

  const isoMatch = cleanStr.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    if (cleanStr.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(cleanStr)) {
      const d = new Date(cleanStr);
      return isNaN(d.getTime()) ? null : d;
    }
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    const hh = isoMatch[4] ? parseInt(isoMatch[4], 10) : 23;
    const mm = isoMatch[5] ? parseInt(isoMatch[5], 10) : 59;
    const ss = isoMatch[6] ? parseInt(isoMatch[6], 10) : 59;
    return new Date(y, m, d, hh, mm, ss);
  }

  const fallback = new Date(cleanStr);
  return isNaN(fallback.getTime()) ? null : fallback;
}

export function isAuctionDateActiveServer(rawDate, now = new Date()) {
  const dt = parseAuctionDateSafe(rawDate);
  if (!dt) return false;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return dt.getTime() >= todayStart.getTime();
}

/**
 * Resolve o valor mínimo ativo do imóvel respeitando a praça vigente:
 * Se a 1ª Praça ainda não foi encerrada (`first_auction_date >= hoje`),
 * o lance mínimo ativo é o da 1ª Fase!
 */
export function resolveActiveAuctionOffer(rawProp, now = new Date()) {
  if (!rawProp || typeof rawProp !== 'object') {
    return {
      activePhase: 'DIRECT',
      activePhaseLabel: 'Venda Direta / Online',
      offerPrice: null,
      secondPhasePrice: null,
      bankAppraisal: null,
    };
  }

  const bankAppraisalRaw = Number(rawProp?.appraisalValue || rawProp?.appraisal_value || 0);
  const bankAppraisal =
    Number.isFinite(bankAppraisalRaw) && bankAppraisalRaw > 0 ? bankAppraisalRaw : null;

  const saleRaw = Number(
    rawProp?.current_minimum_value || rawProp?.sale_value || rawProp?.price || rawProp?.secondAuctionPrice || 0
  );
  const saleVal = Number.isFinite(saleRaw) && saleRaw > 0 ? saleRaw : null;

  const firstRaw = Number(
    rawProp?.min_auction_value_1 ||
      rawProp?.first_auction_value ||
      rawProp?.firstAuctionPrice ||
      bankAppraisal ||
      0
  );
  const secondRaw = Number(
    rawProp?.min_auction_value_2 ||
      rawProp?.second_auction_value ||
      rawProp?.secondAuctionPrice ||
      saleVal ||
      0
  );

  const rawDate1 =
    rawProp?.first_auction_date ||
    rawProp?.firstAuctionDate ||
    rawProp?.date_auction_1 ||
    rawProp?.dataPrimeiroLeilao ||
    rawProp?.raw_list_data?.first_auction_date ||
    rawProp?.raw_list_data?.dataPrimeiroLeilao ||
    rawProp?.raw_detail_data?.first_auction_date ||
    null;

  const rawDate2 =
    rawProp?.second_auction_date ||
    rawProp?.secondAuctionDate ||
    rawProp?.date_auction_2 ||
    rawProp?.dataSegundoLeilao ||
    rawProp?.raw_list_data?.second_auction_date ||
    rawProp?.raw_list_data?.dataSegundoLeilao ||
    rawProp?.raw_detail_data?.second_auction_date ||
    null;

  const isDate1Active = isAuctionDateActiveServer(rawDate1, now);
  const isDate2Active = isAuctionDateActiveServer(rawDate2, now);

  const modRaw = String(rawProp?.sale_modality || rawProp?.acquisitionType || '').trim();
  const modNorm = stripAccentsLower(modRaw);

  const hasBothSignal =
    Boolean(rawProp?.has_both_auctions) ||
    Boolean(rawDate1 && rawDate2) ||
    (firstRaw > 0 && secondRaw > 0 && firstRaw !== secondRaw) ||
    /1[º°o]?\s*e\s*2[º°o]?|1[ªa]?\s*e\s*2[ªa]?|leilao\s*sfi|alienacao\s*fiduciaria/i.test(modNorm);

  if (hasBothSignal) {
    let firstVal = firstRaw > 0 ? firstRaw : bankAppraisal || saleVal || 0;
    let secondVal = secondRaw > 0 ? secondRaw : saleVal || bankAppraisal || 0;
    if (firstVal < secondVal && firstVal > 0) {
      const tmp = firstVal;
      firstVal = secondVal;
      secondVal = tmp;
    }

    const explicitlyOnly1st = /1[º°o]?\s*(leilao|praca)/.test(modNorm) && !/2[º°o]?\s*(leilao|praca)/.test(modNorm);
    const isFirstActive = isDate1Active || (!isDate2Active && !rawDate2 && explicitlyOnly1st);

    if (isFirstActive && firstVal > 0) {
      return {
        activePhase: 'FIRST',
        activePhaseLabel: '1º Leilão (1ª Fase)',
        offerPrice: firstVal,
        secondPhasePrice: secondVal > 0 && secondVal !== firstVal ? secondVal : null,
        bankAppraisal,
      };
    }

    return {
      activePhase: 'SECOND',
      activePhaseLabel: '2º Leilão (2ª Fase)',
      offerPrice: secondVal > 0 ? secondVal : saleVal,
      secondPhasePrice: null,
      bankAppraisal,
    };
  }

  if (isDate2Active || /2[º°o]?\s*(leilao|praca)/i.test(modNorm)) {
    return {
      activePhase: 'SECOND',
      activePhaseLabel: '2º Leilão (2ª Fase)',
      offerPrice: saleVal || (secondRaw > 0 ? secondRaw : null) || bankAppraisal,
      secondPhasePrice: null,
      bankAppraisal,
    };
  }

  if (isDate1Active || /1[º°o]?\s*(leilao|praca)/i.test(modNorm)) {
    return {
      activePhase: 'FIRST',
      activePhaseLabel: '1º Leilão (1ª Fase)',
      offerPrice: saleVal || (firstRaw > 0 ? firstRaw : null) || bankAppraisal,
      secondPhasePrice: null,
      bankAppraisal,
    };
  }

  if (/(leilao|licitacao|judicial|praca)/i.test(modNorm)) {
    return {
      activePhase: 'SINGLE',
      activePhaseLabel: modRaw || 'Leilão (Praça Única)',
      offerPrice: saleVal || bankAppraisal,
      secondPhasePrice: null,
      bankAppraisal,
    };
  }

  return {
    activePhase: 'DIRECT',
    activePhaseLabel: modRaw || 'Venda Direta / Online',
    offerPrice: saleVal || bankAppraisal,
    secondPhasePrice: null,
    bankAppraisal,
  };
}

// Polos econômicos e capitais de alta liquidez no mercado imobiliário brasileiro
const HIGH_LIQUIDITY_HUBS = new Set([
  'sao paulo', 'rio de janeiro', 'belo horizonte', 'curitiba', 'porto alegre',
  'brasilia', 'florianopolis', 'campinas', 'goiania', 'salvador', 'fortaleza',
  'recife', 'vitoria', 'santos', 'sao bernardo do campo', 'santo andre', 'sao caetano do sul',
  'barueri', 'osasco', 'guarulhos', 'jundiai', 'sorocaba', 'ribeirao preto',
  'sao jose dos campos', 'bauru', 'uberlandia', 'londrina', 'maringa', 'joinville',
  'blumenau', 'balneario camboriu', 'itajai', 'caxias do sul', 'niteroi', 'praia grande',
  'indaiatuba', 'piracicaba', 'americana', 'araraquara', 'sao jose do rio preto',
  'juiz de fora', 'contagem', 'nova lima', 'betim', 'vila velha', 'serra',
]);

const MEDIUM_LIQUIDITY_HUBS = new Set([
  'limeira', 'araras', 'botucatu', 'marilia', 'presidente prudente', 'franca',
  'taubate', 'jacarei', 'itu', 'salto', 'sumare', 'hortolandia', 'valinhos',
  'vinhedo', 'atibaia', 'braganca paulista', 'sao carlos', 'rio claro', 'jau',
  'cascavel', 'ponta grossa', 'foz do iguacu', 'chapeco', 'criciuma', 'tubarao',
  'pelotas', 'santa maria', 'novo hamburgo', 'canoas', 'uberaba', 'montes claros',
  'ipatinga', 'governador valadares', 'macae', 'campos dos goytacazes', 'petropolis',
]);

function getSupabaseClientForOffers() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function deterministicCityLiquidityEval(cityStats) {
  const norm = stripAccentsLower(cityStats.city);
  const isHighHub = HIGH_LIQUIDITY_HUBS.has(norm);
  const isMedHub = MEDIUM_LIQUIDITY_HUBS.has(norm);

  let score = isHighHub ? 84 : isMedHub ? 69 : 56;
  if (cityStats.financableRatio >= 0.5) score += 6;
  else if (cityStats.financableRatio >= 0.25) score += 3;
  if (cityStats.activeCount >= 15) score += 5;
  else if (cityStats.activeCount >= 5) score += 3;
  if (cityStats.avgDiscountPct >= 35) score += 4;
  score = Math.max(40, Math.min(97, Math.round(score)));

  const rating = score >= 78 ? 'ALTA' : score >= 60 ? 'MEDIA' : 'BAIXA';
  const reason = isHighHub
    ? `Polo econômico consolidado com demanda ativa e ${Math.round(
        cityStats.financableRatio * 100
      )}% financiável.`
    : isMedHub
    ? `Cidade regional com liquidez estável e deságio médio de ${Math.round(
        cityStats.avgDiscountPct
      )}% na carteira.`
    : `Mercado local com ${cityStats.activeCount} oferta(s) ativa(s) e deságio médio de ${Math.round(
        cityStats.avgDiscountPct
      )}%.`;

  return { liquidityScore: score, liquidityRating: rating, reason };
}

async function runGeminiCityLiquidityAnalysis(cityList, ufLabel) {
  try {
    const { apiKey, envVarName, looksLikeGoogleKey } = resolveGeminiApiKey();
    if (!apiKey || !Array.isArray(cityList) || cityList.length === 0) {
      return null;
    }

    const deadline = Date.now() + 14000;
    const discovery = await discoverGeminiModels(apiKey, process.env, {
      envVarName,
      looksLikeGoogleKey,
    });
    if (!discovery?.ok && discovery?.authError) {
      return null;
    }

    const models = Array.isArray(discovery?.models) ? discovery.models : [];
    if (models.length === 0) {
      return null;
    }

    const preferredModels = models.filter((m) => /flash/i.test(m)).slice(0, 2);
    const targetModels = preferredModels.length > 0 ? preferredModels : models.slice(0, 1);

    const compactCities = cityList.map((c) => ({
      city: c.city,
      state: c.state,
      ofertas: c.activeCount,
      desagioMedioPct: Math.round(c.avgDiscountPct),
      pctFinanciavel: Math.round(c.financableRatio * 100),
    }));

    const prompt = `Você é um analista sênior de liquidez imobiliária no Brasil.
Avalie estas cidades encontradas para leilões (${ufLabel || 'Brasil'}) e atribua a cada uma um índice realista de liquidez de revenda/locação (0 a 100), classificação ("ALTA", "MEDIA" ou "BAIXA") e uma justificativa objetiva em até 110 caracteres.

Cidades candidatas:
${JSON.stringify(compactCities)}

Responda APENAS JSON válido no formato exato:
{
  "summary": "Resumo executivo curto em português sobre onde está a melhor liquidez e margem neste recorte.",
  "cities": [
    {
      "city": "Nome exato",
      "state": "UF",
      "liquidityScore": 88,
      "liquidityRating": "ALTA",
      "reason": "Justificativa curta e prática"
    }
  ]
}`;

    for (const model of targetModels) {
      const remaining = deadline - Date.now();
      if (remaining < 3500) break;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(10000, remaining));
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const genConfig = buildGemini3GenerationConfig({
          model,
          temperature: 0.2,
          maxOutputTokens: 2048,
          useSearch: false,
        });

        const resp = await fetch(endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: genConfig,
          }),
        });
        if (!resp.ok) continue;

        const data = await resp.json();
        const rawText = extractGeminiResponseText(data);
        const parsed = extractJsonFromGeminiText(rawText);
        if (parsed && Array.isArray(parsed.cities) && parsed.cities.length > 0) {
          return { modelUsed: model, parsed };
        }
      } catch {
        // tenta próximo modelo ou cai no fallback determinístico
      } finally {
        clearTimeout(timer);
      }
    }

    return null;
  } catch {
    return null;
  }
}

export async function handleBestOffers(req, res, body = {}) {
  const t0 = Date.now();
  const supabase = getSupabaseClientForOffers();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'Supabase não configurado no servidor.' });
  }

  try {
    const cleanTenantId = typeof body?.tenantId === 'string' ? body.tenantId.trim() : '';
    const cleanUserId = typeof body?.userId === 'string' && UUID_REGEX.test(body.userId.trim()) ? body.userId.trim() : null;

    if (UUID_REGEX.test(cleanTenantId)) {
      const { data: tenantRow } = await supabase
        .from('tenants')
        .select('id, plan, features, active, subscription_status, trial_ends_at')
        .eq('id', cleanTenantId)
        .maybeSingle();

      if (tenantRow && !isBestOffersAllowedForTenant(tenantRow)) {
        return res.status(403).json({
          ok: false,
          code: 'PLAN_REQUIRED',
          error:
            'O recurso Melhores Ofertas IA (Top 10 por Liquidez) é exclusivo dos planos Pro e Enterprise. Faça upgrade para liberar.',
        });
      }

      const quotaCheck = await checkAndConsumeTenantAiCredit(supabase, {
        tenantId: cleanTenantId,
        feature: 'BEST_OFFERS_IA',
        userId: cleanUserId,
      });
      if (!quotaCheck.allowed) {
        return res.status(quotaCheck.status || 429).json({
          ok: false,
          code: quotaCheck.code,
          error: quotaCheck.error,
          quota: quotaCheck.quota,
        });
      }
    }

    const state = body?.state ? String(body.state).trim().toUpperCase().slice(0, 2) : '';
    const selectedBank = body?.selectedBank ? String(body.selectedBank).trim().toUpperCase() : 'ALL';
    const propertyType = body?.propertyType ? String(body.propertyType).trim() : 'Todos';
    const priceMin = body?.priceMin ? Number(body.priceMin) : null;
    const priceMax = body?.priceMax ? Number(body.priceMax) : null;
    const discountMin = body?.discountMin ? Number(body.discountMin) : null;
    const financing = typeof body?.financing === 'boolean' ? body.financing : null;
    const excludedKeysSet = new Set(
      (Array.isArray(body?.excludedCities) ? body.excludedCities : []).map((k) =>
        stripAccentsLower(String(k))
      )
    );
    const allowedTiers = new Set(
      (Array.isArray(body?.liquidityLevels) ? body.liquidityLevels : [])
        .map((lvl) => String(lvl || '').trim().toUpperCase())
        .filter((lvl) => ['ALTA', 'MEDIA', 'BAIXA'].includes(lvl))
    );
    const hasCustomTierFilter = allowedTiers.size > 0 && allowedTiers.size < 3;

    const selectCols = [
      'id', 'source', 'source_property_id', 'title', 'description',
      'property_type', 'sale_modality', 'state', 'city', 'neighborhood', 'address', 'zipcode',
      'sale_value', 'current_minimum_value', 'appraisal_value',
      'first_auction_value', 'second_auction_value',
      'first_auction_date', 'second_auction_date', 'auction_date',
      'discount_percentage', 'calculated_discount_percentage',
      'accepts_financing', 'accepts_fgts', 'occupancy_status', 'occupied',
      'private_area', 'total_area', 'land_area', 'useful_area', 'bedrooms', 'parking_spaces',
      'floor', 'floor_label', 'garage_area_m2', 'garage_size_category', 'garage_type', 'garage_details',
      'main_photo_url', 'source_url', 'auctioneer', 'payment_conditions', 'registration_number',
      'latitude', 'longitude', 'geocode_precision',
      'raw_list_data', 'first_seen_at', 'last_seen_at', 'updated_at',
    ].join(', ');

    let q = supabase
      .from('properties')
      .select(selectCols)
      .eq('status', 'ACTIVE');

    if (state) q = q.eq('state', state);
    if (selectedBank && selectedBank !== 'ALL') q = q.eq('source', selectedBank);
    if (propertyType && propertyType !== 'Todos') q = q.ilike('property_type', `%${propertyType}%`);
    if (financing !== null) q = q.eq('accepts_financing', financing);
    if (priceMin && Number.isFinite(priceMin)) q = q.gte('sale_value', priceMin);
    if (priceMax && Number.isFinite(priceMax)) q = q.lte('sale_value', priceMax);
    if (discountMin && Number.isFinite(discountMin)) q = q.gte('discount_percentage', discountMin);

    q = q.order('discount_percentage', { ascending: false, nullsFirst: false }).limit(450);

    const { data: rows, error } = await q;
    if (error) {
      return res.status(500).json({ ok: false, error: error.message || 'Falha ao consultar ofertas.' });
    }

    const pool = (rows || []).filter((r) => {
      if (!r?.city) return false;
      const cKey = `${stripAccentsLower(r.city)}|${String(r.state || '').toUpperCase()}`;
      const cNameOnly = stripAccentsLower(r.city);
      if (excludedKeysSet.has(cKey) || excludedKeysSet.has(cNameOnly)) return false;

      const resolved = resolveActiveAuctionOffer(r);
      const effPrice = Number(resolved.offerPrice || 0);
      if (!Number.isFinite(effPrice) || effPrice <= 0) return false;
      if (priceMax && Number.isFinite(priceMax) && effPrice > priceMax) return false;
      if (priceMin && Number.isFinite(priceMin) && effPrice < priceMin) return false;
      return true;
    });

    if (pool.length === 0) {
      return res.status(200).json({
        ok: true,
        aiMode: 'DETERMINISTIC',
        modelUsed: 'liquid-filter-v1',
        summary: 'Nenhum imóvel ativo encontrado dentro dos filtros informados para ranqueamento.',
        totalScanned: 0,
        recommendedCities: [],
        candidateProperties: [],
        elapsedMs: Date.now() - t0,
      });
    }

    // Agrega estatísticas por cidade
    const cityMap = new Map();
    for (const r of pool) {
      const st = String(r.state || 'SP').trim().toUpperCase().slice(0, 2);
      const cityName = String(r.city || '').trim();
      const key = `${stripAccentsLower(cityName)}|${st}`;
      const resolved = resolveActiveAuctionOffer(r);
      const activePrice = Number(resolved.offerPrice || 0);
      const appVal = Number(r.appraisal_value || 0);
      let disc =
        appVal > activePrice && activePrice > 0
          ? Math.round(((appVal - activePrice) / appVal) * 100)
          : Number(r.discount_percentage || 0);
      disc = Number.isFinite(disc) ? Math.max(0, Math.min(90, disc)) : 0;

      if (!cityMap.has(key)) {
        cityMap.set(key, {
          cityKey: key,
          city: cityName,
          state: st,
          activeCount: 0,
          discountSum: 0,
          financableCount: 0,
          vacantCount: 0,
          minPrice: Infinity,
        });
      }
      const acc = cityMap.get(key);
      acc.activeCount++;
      acc.discountSum += disc;
      if (r.accepts_financing) acc.financableCount++;
      if (String(r.occupancy_status || '').toUpperCase() === 'VACANT') acc.vacantCount++;
      if (activePrice > 0 && activePrice < acc.minPrice) acc.minPrice = activePrice;
    }

    const allAggregatedCities = Array.from(cityMap.values()).map((c) => {
      const avgDiscountPct = c.activeCount > 0 ? c.discountSum / c.activeCount : 0;
      const financableRatio = c.activeCount > 0 ? c.financableCount / c.activeCount : 0;
      const det = deterministicCityLiquidityEval({
        ...c,
        avgDiscountPct,
        financableRatio,
      });
      return {
        ...c,
        avgDiscountPct,
        financableRatio,
        _detScore: det.liquidityScore,
        _detRating: det.liquidityRating,
      };
    });

    const filteredByPreTier = hasCustomTierFilter
      ? allAggregatedCities.filter((c) => allowedTiers.has(c._detRating))
      : allAggregatedCities;

    const cityList = (filteredByPreTier.length > 0 ? filteredByPreTier : allAggregatedCities)
      .sort((a, b) => {
        const aBase = a._detScore + Math.min(20, a.activeCount);
        const bBase = b._detScore + Math.min(20, b.activeCount);
        return bBase - aBase;
      })
      .slice(0, 20);

    // Avalia liquidez com Gemini quando possível, com fallback determinístico
    const aiAttempt = await runGeminiCityLiquidityAnalysis(cityList, state || 'Brasil');
    const aiCitiesByKey = new Map();
    if (aiAttempt?.parsed?.cities) {
      for (const ac of aiAttempt.parsed.cities) {
        const k = `${stripAccentsLower(ac.city)}|${String(ac.state || state || '').toUpperCase().slice(0, 2)}`;
        aiCitiesByKey.set(k, ac);
      }
    }

    const evaluatedCities = cityList
      .map((c) => {
        const det = deterministicCityLiquidityEval(c);
        const aiC =
          aiCitiesByKey.get(c.cityKey) ||
          Array.from(aiCitiesByKey.values()).find(
            (x) => stripAccentsLower(x.city) === stripAccentsLower(c.city)
          );
        const liqScore =
          aiC && Number.isFinite(Number(aiC.liquidityScore))
            ? Math.max(20, Math.min(99, Math.round(Number(aiC.liquidityScore))))
            : det.liquidityScore;
        const rawRating = String(aiC?.liquidityRating || '').toUpperCase();
        const liqRating = ['ALTA', 'MEDIA', 'BAIXA'].includes(rawRating)
          ? rawRating
          : liqScore >= 78
          ? 'ALTA'
          : liqScore >= 60
          ? 'MEDIA'
          : 'BAIXA';

        return {
          cityKey: c.cityKey,
          city: c.city,
          state: c.state,
          activeCount: c.activeCount,
          avgDiscountPct: Math.round(c.avgDiscountPct),
          liquidityScore: liqScore,
          liquidityRating: liqRating,
          reason: aiC?.reason ? String(aiC.reason) : det.reason,
        };
      })
      .sort((a, b) => b.liquidityScore - a.liquidityScore);

    const matchingTierCities = hasCustomTierFilter
      ? evaluatedCities.filter((c) => allowedTiers.has(c.liquidityRating))
      : evaluatedCities;
    const recommendedCities =
      matchingTierCities.length > 0 ? matchingTierCities : evaluatedCities;

    const evalByCityKey = new Map(recommendedCities.map((c) => [c.cityKey, c]));

    // Ranqueia todos os imóveis elegíveis das cidades avaliadas
    const scored = pool
      .map((r) => {
        const st = String(r.state || 'SP').trim().toUpperCase().slice(0, 2);
        const cKey = `${stripAccentsLower(r.city)}|${st}`;
        const cityEval = evalByCityKey.get(cKey);
        if (!cityEval) return null;

        const resolved = resolveActiveAuctionOffer(r);
        const activePrice = Number(resolved.offerPrice || 0);
        const appVal = Number(r.appraisal_value || 0);
        let effDiscount =
          appVal > activePrice && activePrice > 0
            ? Math.round(((appVal - activePrice) / appVal) * 100)
            : Number(r.discount_percentage || 0);
        effDiscount = Number.isFinite(effDiscount) ? Math.max(0, Math.min(90, effDiscount)) : 0;

        // Pontuação composta 0–100 (Liquidez 42% + Deságio 33% + Qualidade comercial 25%)
        const liqPart = (cityEval.liquidityScore / 100) * 42;
        const clampedDisc = effDiscount > 82 ? 40 : Math.min(65, effDiscount);
        const discPart = (clampedDisc / 65) * 33;
        let qualityPart = 0;
        if (r.accepts_financing) qualityPart += 10;
        if (String(r.occupancy_status || '').toUpperCase() === 'VACANT') qualityPart += 8;
        if (Number(r.private_area || r.total_area || r.land_area || 0) > 0) qualityPart += 4;
        if (r.main_photo_url) qualityPart += 3;

        const compositeScore = Math.max(10, Math.min(99, Math.round(liqPart + discPart + qualityPart)));

        const highlights = [];
        if (cityEval.liquidityRating === 'ALTA') highlights.push(`Alta liquidez (${cityEval.city})`);
        if (effDiscount >= 35) highlights.push(`${effDiscount}% abaixo da avaliação`);
        if (r.accepts_financing) highlights.push('Aceita financiamento');
        if (String(r.occupancy_status || '').toUpperCase() === 'VACANT') highlights.push('Desocupado');
        if (resolved.activePhase === 'FIRST') highlights.push('1ª Fase Ativa');

        return {
          ...r,
          _cityKey: cKey,
          _cityLiquidityScore: cityEval.liquidityScore,
          _cityLiquidityRating: cityEval.liquidityRating,
          _aiOfferScore: compositeScore,
          _aiOfferReason: highlights.slice(0, 3).join(' · ') || cityEval.reason,
        };
      })
      .filter(Boolean)
      .sort((a, b) => b._aiOfferScore - a._aiOfferScore)
      .slice(0, 45);

    const summary =
      aiAttempt?.parsed?.summary ||
      `Análise de liquidez concluída em ${pool.length} ofertas de ${recommendedCities.length} cidade(s). Desmarque abaixo qualquer cidade que não tenha interesse para recalcular seu Top 10 na hora.`;

    return res.status(200).json({
      ok: true,
      aiMode: aiAttempt ? 'GEMINI_LIVE' : 'DETERMINISTIC',
      modelUsed: aiAttempt?.modelUsed || 'liquid-filter-v1',
      summary,
      totalScanned: pool.length,
      recommendedCities,
      candidateProperties: scored,
      elapsedMs: Date.now() - t0,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Erro ao analisar melhores ofertas por liquidez.',
    });
  }
}
