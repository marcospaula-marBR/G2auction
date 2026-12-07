/**
 * Endpoint Serverless: Raio-X Público de Localização, Liquidez & Riscos Urbanos
 * POST /api/location-intelligence
 *
 * Combina:
 *  1) Dados Públicos Oficiais do IBGE (População Censo 2022, Densidade, PIB Municipal, PIB per capita, Microrregião)
 *  2) Base interna G2Auction (liquidez de oferta na cidade/bairro)
 *  3) Google Gemini + Google Search ao vivo para riscos locais, avaliações, infraestrutura e prazos
 *  4) Links diretos apenas para fontes oficiais e mapas locais (IBGE Cidades@, SSP/SP quando UF=SP, Google Maps)
 */
import { createClient } from '@supabase/supabase-js';
import {
  resolveGeminiApiKey,
  discoverGeminiModels,
  isTerminalAuthError,
  isThinkingConfigError,
  buildGemini3GenerationConfig,
  shouldSkipNonSearchRetryOn429,
  formatQuotaSummary,
  extractGeminiResponseText,
  extractJsonFromGeminiText,
  formatGeminiError,
} from './_geminiHelper.js';
import { checkAndConsumeTenantAiCredit } from './_tenantQuota.js';
import { handleGeocodeProperties } from './_geocodeHelper.js';
import { handleImageProxy } from './_imageProxyHelper.js';
import { handleShareTokens } from './_shareTokensHelper.js';
import { handleTenantUsers } from './_tenantUsersHelper.js';
import { handleBestOffers, resolveActiveAuctionOffer } from './_bestOffersHelper.js';

export { resolveActiveAuctionOffer };

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IBGE_UF_CACHE = new Map();
const IBGE_CITY_CACHE = new Map();

function getSupabaseClient() {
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

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function stripAccents(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function slugifyIbgeCity(name) {
  return stripAccents(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function sanitizeNeighborhood(raw) {
  let clean = String(raw || '').trim();
  if (!clean || clean.toLowerCase() === 'n/i') return '';
  clean = clean.replace(/\([^)]*\)/g, ' ').replace(/\.+/g, ' ');
  clean = clean.replace(
    /^\s*(?:loteamento|lot\.?|conjunto\s+habitacional|conj\.?\s+hab\.?|n[uú]cleo\s+habitacional|nuc\.?\s+hab\.?)\s+/i,
    ''
  );
  clean = clean
    .replace(/\b(?:jdm?|jd)\b/gi, 'Jardim')
    .replace(/\bvl\b/gi, 'Vila')
    .replace(/\bpq\b/gi, 'Parque')
    .replace(/\bres\b/gi, 'Residencial')
    .replace(/\bsto\b/gi, 'Santo')
    .replace(/\bsta\b/gi, 'Santa')
    .replace(/\bch\b/gi, 'Chácara');
  return clean.replace(/\s+/g, ' ').trim();
}

function extractCondominiumHint(address, title, description) {
  const combined = [address, title, description].filter(Boolean);
  const re =
    /(?:condom[ií]nio|cond\.?|edif[ií]cio|ed\.?|residencial|res\.?)\s*(?:residencial|edif[ií]cio)?[\s:.,-]*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s.'-]{2,55})/i;
  for (const src of combined) {
    const m = String(src).match(re);
    if (m?.[1]) {
      const val = m[1]
        .split(/\s*(?:,|\bapto\b|\bapartamento\b|\bbloco\b|\btorre\b|\bcom\s+direito\b|\s-\s)/i)[0]
        .trim()
        .replace(/[.,-]+$/g, '')
        .trim();
      if (val.length >= 3 && !/^\d+$/.test(val)) return val;
    }
  }
  return null;
}

export function normalizePropertyInput(rawProp) {
  const isAdapted = typeof rawProp?.address === 'object' && rawProp?.address !== null;
  const uf =
    String(isAdapted ? rawProp.address.state : rawProp?.state || 'SP')
      .trim()
      .toUpperCase()
      .slice(0, 2) || 'SP';
  const city = String(isAdapted ? rawProp.address.city : rawProp?.city || 'São Paulo').trim();
  const rawNeighborhood = String(
    isAdapted ? rawProp.address.neighborhood : rawProp?.neighborhood || ''
  ).trim();
  const neighborhood = sanitizeNeighborhood(rawNeighborhood);
  const address = String(
    isAdapted
      ? [rawProp.address.street, rawProp.address.number].filter(Boolean).join(', ')
      : rawProp?.address || ''
  ).trim();
  const title = String(rawProp?.title || '').trim();
  const description = String(rawProp?.description || '').replace(/<[^>]*>/g, ' ').trim();
  const propertyType = String(rawProp?.property_type || rawProp?.category || 'Imóvel').trim();
  const source = String(rawProp?.source || rawProp?.sourceCode || 'CAIXA').trim().toUpperCase();
  const sourcePropertyId = String(
    rawProp?.source_property_id ||
      rawProp?.sourcePropertyId ||
      (typeof rawProp?.code === 'string' ? rawProp.code.replace(/^G2-/i, '') : '') ||
      rawProp?.id ||
      ''
  ).trim();
  const id = rawProp?.id ? String(rawProp.id).trim() : '';
  const condominium = extractCondominiumHint(address, title, description);

  let areaM2 = Number(rawProp?.private_area || rawProp?.total_area || rawProp?.area || 0) || null;
  if (!areaM2 || areaM2 <= 0) {
    const mArea = `${title} ${description}`.match(/(\d+(?:[.,]\d+)?)\s*m[²2](?![a-z0-9])/i);
    if (mArea?.[1]) {
      const parsedArea = Number(mArea[1].replace(',', '.'));
      if (Number.isFinite(parsedArea) && parsedArea >= 10 && parsedArea <= 20000) {
        areaM2 = Math.round(parsedArea * 100) / 100;
      }
    }
  }

  const activeOffer = resolveActiveAuctionOffer(rawProp);
  const offerPrice = activeOffer.offerPrice;
  const bankAppraisal = activeOffer.bankAppraisal;

  const offerPerM2 =
    areaM2 && areaM2 > 0 && offerPrice ? Math.round(offerPrice / areaM2) : null;
  const bankAppraisalPerM2 =
    areaM2 && areaM2 > 0 && bankAppraisal ? Math.round(bankAppraisal / areaM2) : null;

  const ptLow = stripAccents(propertyType);
  const isNonBuilding = /(terreno|lote|gleba|fazenda|sitio|chacara|galpao|casa|sobrado|predio)/i.test(
    ptLow
  );
  const isVerticalUnit =
    !isNonBuilding &&
    /(apart|apto|flat|kitnet|studio|sala|conjunto|loft|cobertura|duplex)/i.test(
      `${ptLow} ${stripAccents(title)}`
    );
  const isFloorApplicable = !isNonBuilding && (isVerticalUnit || !ptLow || ptLow === 'imovel');

  let floorNumber = null;
  let floorLabel = rawProp?.floor_label || rawProp?.floorLabel || null;
  let floorConfidence = rawProp?.matricula_analyzed_at ? 'MATRICULA_IA' : null;

  const rawFloorVal = rawProp?.floor;
  if (rawFloorVal !== null && rawFloorVal !== undefined && rawFloorVal !== '') {
    const n = Number(rawFloorVal);
    if (Number.isFinite(n) && n >= 0 && n <= 99) {
      floorNumber = Math.round(n);
      if (!floorLabel) {
        floorLabel = floorNumber === 0 ? 'Térreo' : floorNumber >= 99 ? 'Cobertura' : `${floorNumber}º andar`;
      }
      if (!floorConfidence) floorConfidence = 'CONFIRMADO';
    }
  }

  const combinedFloorText = stripAccents(`${title} | ${address} | ${description}`);
  if (floorNumber === null && !isNonBuilding) {
    if (/\b(cobertura|penthouse)\b/i.test(combinedFloorText) && /(apart|cobertura|apto)/i.test(combinedFloorText)) {
      floorNumber = 99;
      floorLabel = 'Cobertura';
      floorConfidence = 'CONFIRMADO';
    } else if (/\b(?:piso|pavimento|andar)?\s*terreo\b/i.test(combinedFloorText)) {
      floorNumber = 0;
      floorLabel = 'Térreo';
      floorConfidence = 'CONFIRMADO';
    } else {
      const mFloor = combinedFloorText.match(/\b(\d{1,2})\s*[º°oª]?\s*(?:andar|pavimento|pav\.?)\b/i);
      if (mFloor) {
        const n = Number(mFloor[1]);
        if (n >= 1 && n <= 60) {
          floorNumber = n;
          floorLabel = `${n}º andar`;
          floorConfidence = 'CONFIRMADO';
        }
      } else {
        const ordMap = {
          primeiro: 1,
          segundo: 2,
          terceiro: 3,
          quarto: 4,
          quinto: 5,
          sexto: 6,
          setimo: 7,
          oitavo: 8,
          nono: 9,
          decimo: 10,
        };
        for (const [w, v] of Object.entries(ordMap)) {
          if (new RegExp(`\\b${w}\\s+(?:andar|pavimento)\\b`, 'i').test(combinedFloorText)) {
            floorNumber = v;
            floorLabel = `${v}º andar`;
            floorConfidence = 'CONFIRMADO';
            break;
          }
        }
      }

      if (floorNumber === null && isFloorApplicable) {
        const mUnit = combinedFloorText.match(
          /\b(?:apto\.?|apartamento|apt\.?|unid\.?|unidade)\s*(?:n[°ºo.]?\s*)?(\d{2,4})\b/i
        );
        if (mUnit) {
          const digits = mUnit[1];
          const num = Number(digits);
          if (digits.length >= 3) {
            const f = Math.floor(num / 100);
            const u = num % 100;
            if (f >= 1 && f <= 50 && u >= 0 && u <= 30) {
              floorNumber = f;
              floorLabel = `${f}º andar (unid. ${digits})`;
              floorConfidence = 'ESTIMADO_UNIDADE';
            }
          } else if (digits.length === 2) {
            const f = Math.floor(num / 10);
            const u = num % 10;
            if (f >= 1 && f <= 9 && u >= 1 && u <= 8) {
              floorNumber = f;
              floorLabel = `${f}º andar (unid. ${digits})`;
              floorConfidence = 'ESTIMADO_UNIDADE';
            }
          }
        }
      }
    }
  }

  return {
    id,
    source,
    sourcePropertyId,
    uf,
    city,
    neighborhood,
    rawNeighborhood,
    address,
    title,
    description,
    propertyType,
    condominium,
    areaM2,
    offerPrice,
    activePhase: activeOffer.activePhase,
    activePhaseLabel: activeOffer.activePhaseLabel,
    secondPhasePrice: activeOffer.secondPhasePrice,
    bankAppraisal,
    offerPerM2,
    bankAppraisalPerM2,
    isFloorApplicable,
    floorNumber,
    floorLabel,
    floorConfidence,
  };
}

function parseIbgeFirstSerieEntry(jsonPayload) {
  const serie = jsonPayload?.[0]?.resultados?.[0]?.series?.[0]?.serie;
  if (!serie || typeof serie !== 'object') return { value: null, year: null };
  const entries = Object.entries(serie);
  if (entries.length === 0) return { value: null, year: null };
  const [year, rawVal] = entries[0];
  const val = Number(rawVal);
  return {
    value: Number.isFinite(val) && val > 0 ? val : null,
    year: year ? String(year) : null,
  };
}

async function fetchIbgeCityInfo(city, uf) {
  const normCity = stripAccents(city);
  const key = `${uf}:${normCity}`;
  if (IBGE_CITY_CACHE.has(key)) return IBGE_CITY_CACHE.get(key);
  const fallback = {
    city,
    uf,
    population: null,
    densityHabKm2: null,
    gdpThousandsBrl: null,
    gdpPerCapitaBrl: null,
    gdpYear: null,
    microrregiao: null,
    ibgeCode: null,
    panoramaUrl: normCity
      ? `https://cidades.ibge.gov.br/brasil/${uf.toLowerCase()}/${slugifyIbgeCity(city)}/panorama`
      : null,
  };
  if (!normCity) return fallback;

  try {
    let list = IBGE_UF_CACHE.get(uf);
    if (!list) {
      const resp = await fetchWithTimeout(
        `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${encodeURIComponent(uf)}/municipios`,
        { headers: { Accept: 'application/json' } },
        4500
      );
      if (resp.ok) {
        list = await resp.json();
        IBGE_UF_CACHE.set(uf, list);
      }
    }
    if (!Array.isArray(list)) return fallback;
    const matched =
      list.find((m) => stripAccents(m.nome) === normCity) ||
      list.find(
        (m) => stripAccents(m.nome).includes(normCity) || normCity.includes(stripAccents(m.nome))
      );
    if (!matched) return fallback;

    const [popRes, densRes, gdpRes] = await Promise.allSettled([
      fetchWithTimeout(
        `https://servicodados.ibge.gov.br/api/v3/agregados/4714/periodos/-1/variaveis/93?localidades=N6[${matched.id}]`,
        { headers: { Accept: 'application/json' } },
        4000
      ).then((r) => (r.ok ? r.json() : null)),
      fetchWithTimeout(
        `https://servicodados.ibge.gov.br/api/v3/agregados/4714/periodos/-1/variaveis/614?localidades=N6[${matched.id}]`,
        { headers: { Accept: 'application/json' } },
        4000
      ).then((r) => (r.ok ? r.json() : null)),
      fetchWithTimeout(
        `https://servicodados.ibge.gov.br/api/v3/agregados/5938/periodos/-1/variaveis/37?localidades=N6[${matched.id}]`,
        { headers: { Accept: 'application/json' } },
        4000
      ).then((r) => (r.ok ? r.json() : null)),
    ]);

    const population =
      popRes.status === 'fulfilled' && popRes.value
        ? parseIbgeFirstSerieEntry(popRes.value).value
        : null;
    const densityHabKm2 =
      densRes.status === 'fulfilled' && densRes.value
        ? parseIbgeFirstSerieEntry(densRes.value).value
        : null;
    const gdpEntry =
      gdpRes.status === 'fulfilled' && gdpRes.value
        ? parseIbgeFirstSerieEntry(gdpRes.value)
        : { value: null, year: null };

    const gdpThousandsBrl = gdpEntry.value;
    const gdpPerCapitaBrl =
      gdpThousandsBrl && population ? Math.round((gdpThousandsBrl * 1000) / population) : null;

    const res = {
      city: matched.nome,
      uf,
      population,
      densityHabKm2,
      gdpThousandsBrl,
      gdpPerCapitaBrl,
      gdpYear: gdpEntry.year,
      microrregiao: matched.microrregiao?.nome || null,
      ibgeCode: String(matched.id),
      panoramaUrl: `https://cidades.ibge.gov.br/brasil/${uf.toLowerCase()}/${slugifyIbgeCity(
        matched.nome
      )}/panorama`,
    };
    IBGE_CITY_CACHE.set(key, res);
    return res;
  } catch {
    return fallback;
  }
}

function computeMedian(numbers) {
  const sorted = numbers
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Math.round(sorted[mid]);
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function classifyTypeBucket(rawType) {
  const t = stripAccents(rawType);
  if (t.includes('casa') || t.includes('sobrado')) return 'casa';
  if (t.includes('apart') || t.includes('apto') || t.includes('flat') || t.includes('studio')) {
    return 'apartamento';
  }
  if (t.includes('terreno') || t.includes('lote')) return 'terreno';
  if (t.includes('comercial') || t.includes('sala') || t.includes('loja') || t.includes('galp')) {
    return 'comercial';
  }
  return 'outro';
}

function extractPerM2FromRow(row) {
  const area = Number(row?.private_area || row?.total_area || 0);
  if (!Number.isFinite(area) || area < 12) return null;
  const refPrice = Number(row?.appraisal_value || row?.current_minimum_value || row?.sale_value || 0);
  if (!Number.isFinite(refPrice) || refPrice <= 0) return null;
  const perM2 = refPrice / area;
  if (perM2 < 500 || perM2 > 45000) return null;
  return Math.round(perM2);
}

async function fetchInternalNeighborhoodStats(supabase, info) {
  const empty = {
    cityActiveCount: 0,
    neighborhoodActiveCount: 0,
    cityMedianPerM2: null,
    citySampleSize: 0,
    neighborhoodMedianPerM2: null,
    neighborhoodSampleSize: 0,
  };
  if (!supabase || !info.city) return empty;
  try {
    const { data, error } = await supabase
      .from('properties')
      .select(
        'neighborhood, property_type, appraisal_value, sale_value, current_minimum_value, private_area, total_area'
      )
      .eq('status', 'ACTIVE')
      .eq('state', info.uf)
      .ilike('city', `%${info.city}%`)
      .limit(400);
    if (error || !Array.isArray(data)) return empty;

    const normN = stripAccents(info.neighborhood);
    const targetBucket = classifyTypeBucket(info.propertyType);

    const neighborhoodRows = normN
      ? data.filter((r) => stripAccents(r.neighborhood).includes(normN))
      : [];

    const citySameType = data
      .filter((r) => classifyTypeBucket(r.property_type) === targetBucket)
      .map(extractPerM2FromRow)
      .filter(Boolean);
    const cityAll = data.map(extractPerM2FromRow).filter(Boolean);
    const citySamples = citySameType.length >= 3 ? citySameType : cityAll;

    const neighSameType = neighborhoodRows
      .filter((r) => classifyTypeBucket(r.property_type) === targetBucket)
      .map(extractPerM2FromRow)
      .filter(Boolean);
    const neighAll = neighborhoodRows.map(extractPerM2FromRow).filter(Boolean);
    const neighSamples = neighSameType.length >= 3 ? neighSameType : neighAll;

    return {
      cityActiveCount: data.length,
      neighborhoodActiveCount: neighborhoodRows.length,
      cityMedianPerM2: computeMedian(citySamples),
      citySampleSize: citySamples.length,
      neighborhoodMedianPerM2: computeMedian(neighSamples),
      neighborhoodSampleSize: neighSamples.length,
    };
  } catch {
    return empty;
  }
}

export function computeMarketValuationSummary({ info, internalStats, aiMarketValuation }) {
  const aiMin = Number(aiMarketValuation?.pricePerM2Min || 0) || null;
  const aiAvg = Number(aiMarketValuation?.pricePerM2Avg || 0) || null;
  const aiMax = Number(aiMarketValuation?.pricePerM2Max || 0) || null;
  const aiRentAvg = Number(aiMarketValuation?.rentPerM2Avg || 0) || null;

  let pricePerM2Avg = aiAvg && aiAvg >= 400 && aiAvg <= 60000 ? Math.round(aiAvg) : null;
  let pricePerM2Min = aiMin && aiMin >= 300 && aiMin <= 55000 ? Math.round(aiMin) : null;
  let pricePerM2Max = aiMax && aiMax >= 400 && aiMax <= 75000 ? Math.round(aiMax) : null;
  let valuationSource = pricePerM2Avg ? 'PESQUISA_WEB_IA' : 'SEM_REFERENCIA';
  let sourceBasis = String(aiMarketValuation?.sourceBasis || '').trim() || '';

  if (!pricePerM2Avg && internalStats?.neighborhoodMedianPerM2) {
    pricePerM2Avg = internalStats.neighborhoodMedianPerM2;
    valuationSource = 'BASE_G2_BAIRRO';
    sourceBasis = `Mediana de ${internalStats.neighborhoodSampleSize} imóvel(is) ativos na base G2 no bairro ${
      info.neighborhood || info.city
    }`;
  } else if (!pricePerM2Avg && internalStats?.cityMedianPerM2) {
    pricePerM2Avg = internalStats.cityMedianPerM2;
    valuationSource = 'BASE_G2_CIDADE';
    sourceBasis = `Mediana de ${internalStats.citySampleSize} imóvel(is) ativos na base G2 em ${info.city}/${info.uf}`;
  }

  if (pricePerM2Avg) {
    if (!pricePerM2Min || pricePerM2Min > pricePerM2Avg) {
      pricePerM2Min = Math.round(pricePerM2Avg * 0.85);
    }
    if (!pricePerM2Max || pricePerM2Max < pricePerM2Avg) {
      pricePerM2Max = Math.round(pricePerM2Avg * 1.18);
    }
    if (!sourceBasis) {
      sourceBasis = `Pesquisa web de mercado para ${info.propertyType} em ${
        info.neighborhood ? `${info.neighborhood}, ` : ''
      }${info.city}/${info.uf}`;
    }
  } else {
    sourceBasis =
      'Sem referência numérica suficiente de R$/m²; utilize os links dos portais imobiliários abaixo para comparar ofertas similares.';
  }

  const areaM2 = info.areaM2 || null;
  const estimatedMarketValue =
    pricePerM2Avg && areaM2 ? Math.round(pricePerM2Avg * areaM2) : null;

  const realDiscountVsMarketPct =
    estimatedMarketValue && info.offerPrice && estimatedMarketValue > 0
      ? Math.round(((estimatedMarketValue - info.offerPrice) / estimatedMarketValue) * 100)
      : null;

  const bankVsMarketDeltaPct =
    estimatedMarketValue && info.bankAppraisal && estimatedMarketValue > 0
      ? Math.round(((info.bankAppraisal - estimatedMarketValue) / estimatedMarketValue) * 100)
      : null;

  const validVerdicts = ['SUBAVALIADO', 'COMPATIVEL', 'SOBREAVALIADO', 'SEM_DADOS'];
  const rawVerdict = String(aiMarketValuation?.bankEvaluationVerdict || '')
    .trim()
    .toUpperCase();
  let bankEvaluationVerdict = validVerdicts.includes(rawVerdict) ? rawVerdict : 'SEM_DADOS';

  if (bankVsMarketDeltaPct !== null) {
    if (bankEvaluationVerdict === 'SEM_DADOS') {
      if (bankVsMarketDeltaPct <= -15) bankEvaluationVerdict = 'SUBAVALIADO';
      else if (bankVsMarketDeltaPct >= 15) bankEvaluationVerdict = 'SOBREAVALIADO';
      else bankEvaluationVerdict = 'COMPATIVEL';
    }
  }

  let bankEvaluationNote = String(aiMarketValuation?.bankEvaluationNote || '').trim();
  if (!bankEvaluationNote) {
    if (bankVsMarketDeltaPct !== null) {
      if (bankVsMarketDeltaPct <= -15) {
        bankEvaluationNote = `Avaliação do banco/leiloeiro está ${Math.abs(
          bankVsMarketDeltaPct
        )}% abaixo do mercado regional estimado (R$ ${pricePerM2Avg?.toLocaleString(
          'pt-BR'
        )}/m²); oportunidade potencial de margem real superior ao deságio aparente.`;
      } else if (bankVsMarketDeltaPct >= 15) {
        bankEvaluationNote = `Atenção: avaliação do banco/leiloeiro está ${bankVsMarketDeltaPct}% acima do mercado regional estimado (R$ ${pricePerM2Avg?.toLocaleString(
          'pt-BR'
        )}/m²); risco de falso deságio.`;
      } else {
        bankEvaluationNote = `Avaliação do banco/leiloeiro está alinhada com a média regional (diferença de ${
          bankVsMarketDeltaPct > 0 ? '+' : ''
        }${bankVsMarketDeltaPct}%).`;
      }
    } else if (pricePerM2Avg) {
      bankEvaluationNote = `Referência regional estimada em R$ ${pricePerM2Avg.toLocaleString(
        'pt-BR'
      )}/m² (${
        valuationSource === 'PESQUISA_WEB_IA' ? 'Pesquisa Web IA' : 'Mediana Base G2'
      }).`;
    } else {
      bankEvaluationNote =
        'Informe/valide a área privativa (m²) e compare com anúncios ativos do bairro nos portais.';
    }
  }

  return {
    pricePerM2Min,
    pricePerM2Avg,
    pricePerM2Max,
    rentPerM2Avg: aiRentAvg && aiRentAvg > 5 && aiRentAvg < 500 ? Math.round(aiRentAvg) : null,
    valuationSource,
    sourceBasis,
    areaM2,
    offerPrice: info.offerPrice,
    offerPerM2: info.offerPerM2,
    activePhase: info.activePhase,
    activePhaseLabel: info.activePhaseLabel,
    secondPhasePrice: info.secondPhasePrice,
    bankAppraisal: info.bankAppraisal,
    bankAppraisalPerM2: info.bankAppraisalPerM2,
    estimatedMarketValue,
    realDiscountVsMarketPct,
    bankVsMarketDeltaPct,
    bankEvaluationVerdict,
    bankEvaluationNote,
  };
}

export function computeFloorSummary({ info, aiFloorInfo }) {
  const hasExplicitConfirmedFloor =
    info.floorConfidence === 'MATRICULA_IA' || info.floorConfidence === 'CONFIRMADO';

  if (!info.isFloorApplicable && !hasExplicitConfirmedFloor) {
    return {
      isApplicable: false,
      floorNumber: null,
      floorLabel: null,
      confidence: 'NAO_APLICAVEL',
      hasElevator: 'NAO_APLICAVEL',
      summary: null,
    };
  }

  const aiFloorNum =
    aiFloorInfo?.floorNumber !== null &&
    aiFloorInfo?.floorNumber !== undefined &&
    aiFloorInfo?.floorNumber !== ''
      ? Number(aiFloorInfo.floorNumber)
      : null;
  const validAiNum =
    aiFloorNum !== null && Number.isFinite(aiFloorNum) && aiFloorNum >= 0 && aiFloorNum <= 99
      ? Math.round(aiFloorNum)
      : null;
  const aiLabel = String(aiFloorInfo?.floorLabel || '').trim() || null;

  let floorNumber = info.floorNumber ?? null;
  let floorLabel = info.floorLabel || null;
  let confidence = info.floorConfidence || 'A_CONFIRMAR';

  if (!hasExplicitConfirmedFloor && (validAiNum !== null || aiLabel)) {
    if (floorNumber === null && validAiNum !== null) {
      floorNumber = validAiNum;
      floorLabel =
        aiLabel ||
        (floorNumber === 0 ? 'Térreo' : floorNumber >= 99 ? 'Cobertura' : `${floorNumber}º andar`);
      confidence = 'PESQUISA_WEB_IA';
    } else if (!floorLabel && aiLabel) {
      floorLabel = aiLabel;
      confidence = 'PESQUISA_WEB_IA';
    }
  }

  const rawElev = String(aiFloorInfo?.hasElevator || '')
    .trim()
    .toUpperCase();
  const hasElevator = ['SIM', 'NAO', 'NAO_CONFIRMADO'].includes(rawElev)
    ? rawElev
    : 'NAO_CONFIRMADO';

  const summary =
    String(aiFloorInfo?.summary || '').trim() ||
    (floorLabel
      ? `Pavimento identificado: ${floorLabel}. Validar na matrícula do CRI o andar exato e presença de elevador no condomínio.`
      : 'Andar não especificado na listagem; recomenda-se conferir na matrícula do CRI antes do lance.');

  return {
    isApplicable: true,
    floorNumber,
    floorLabel,
    confidence,
    hasElevator,
    summary,
  };
}

export function buildOfficialLinks(info, ibge) {
  const mapsQuery = [info.address, info.neighborhood, info.city, info.uf]
    .filter(Boolean)
    .join(', ');

  return {
    ibgePanoramaUrl:
      ibge?.panoramaUrl ||
      `https://cidades.ibge.gov.br/brasil/${String(info.uf || 'SP').toLowerCase()}/${slugifyIbgeCity(
        info.city
      )}/panorama`,
    sspSpUrl: info.uf === 'SP' ? 'https://www.ssp.sp.gov.br/estatistica/dados-mensais' : null,
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery)}`,
  };
}

export function buildDeterministicLocationFallback({
  info,
  ibge,
  internalStats,
  officialLinks,
  aiDiagnostic,
}) {
  const placeLabel = [info.condominium, info.neighborhood, `${info.city}/${info.uf}`]
    .filter(Boolean)
    .join(' — ');
  const hasHighInventory = internalStats.cityActiveCount >= 20;

  const ibgeSummary = [
    ibge?.population ? `${ibge.population.toLocaleString('pt-BR')} habitantes (Censo IBGE)` : null,
    ibge?.gdpPerCapitaBrl
      ? `PIB per capita est. R$ ${ibge.gdpPerCapitaBrl.toLocaleString('pt-BR')}`
      : null,
    ibge?.microrregiao ? `microrregião de ${ibge.microrregiao}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const aiStatusIntro =
    aiDiagnostic?.status === 'KEY_MISSING'
      ? 'A pesquisa web com IA não foi executada porque nenhuma chave de API do Gemini foi detectada nas variáveis do servidor (ex: Production na Vercel).'
      : `A pesquisa web com IA falhou nesta tentativa (${aiDiagnostic?.detail || 'erro na API Gemini'}).`;

  return {
    generatedAt: new Date().toISOString(),
    aiMode: 'DETERMINISTIC_FALLBACK',
    modelUsed: 'dados-oficiais-locais',
    usedWebGrounding: false,
    hasAiRiskAudit: false,
    aiDiagnostic,
    locationLabel: placeLabel,
    ibge,
    internalStats,
    marketValuation: computeMarketValuationSummary({ info, internalStats, aiMarketValuation: null }),
    floorInfo: computeFloorSummary({ info, aiFloorInfo: null }),
    officialLinks,
    webSources: [],
    webQueries: [],
    overallLocationScore: hasHighInventory ? 70 : 62,
    overallVerdict: 'ATENCAO',
    executiveSummary: `${aiStatusIntro} Abaixo estão apenas os dados públicos oficiais verificados para ${info.city}/${info.uf}${
      ibgeSummary ? ` (${ibgeSummary})` : ''
    } e a liquidez medida na base G2Auction (${internalStats.cityActiveCount} ofertas ativas na cidade, ${internalStats.neighborhoodActiveCount} no bairro).`,
    liquidity: {
      rating: hasHighInventory ? 'ALTA' : internalStats.cityActiveCount >= 5 ? 'MEDIA' : 'BAIXA',
      avgSaleDaysMin: hasHighInventory ? 90 : 120,
      avgSaleDaysMax: hasHighInventory ? 180 : 240,
      avgSaleTimeLabel: hasHighInventory ? '3 a 6 meses (estimativa base)' : '4 a 8 meses (estimativa base)',
      avgRentDaysLabel: '30 a 60 dias',
      demandProfile:
        'Estimativa calculada sobre inventário ativo e porte populacional IBGE. Reexecute a pesquisa IA quando a integração estiver ativa para leitura qualitativa do condomínio/rua.',
      condoAndNeighborhoodLiquidity: `Base G2Auction possui ${internalStats.neighborhoodActiveCount} anúncio(s) ativo(s) no bairro e ${internalStats.cityActiveCount} na cidade.`,
    },
    localReputation: null,
    floodRisk: null,
    powerOutageRisk: null,
    safetyIndex: null,
    urbanInfrastructure: null,
    prePurchaseAlerts: [
      'Confirmar histórico de alagamentos e drenagem na rua com moradores e portaria antes do lance',
      'Verificar valor do condomínio, fundo de reserva e eventual existência de cotas extras',
      'Consultar estatísticas oficiais municipais (IBGE / SSP estadual) e comparar unidades equivalentes nos portais',
    ],
  };
}

async function callGeminiLocationIntelligence({
  apiKey,
  envContext,
  info,
  ibge,
  internalStats,
  deadlineMs = Date.now() + 42000,
}) {
  const discovery = await discoverGeminiModels(apiKey, process.env, envContext);
  if (!discovery.ok && discovery.authError) {
    return { ok: false, errorDetail: discovery.errorDetail };
  }
  const modelsToTry = discovery.models;
  let lastErrorDetail = null;
  const attempts = [];

  const prompt = `Você é um analista sênior de inteligência urbana e mercado imobiliário no Brasil (G2 Auction AI).
Faça uma PESQUISA WEB AO VIVO (Google Search) completa, factual e imparcial sobre a localização do imóvel abaixo antes da compra em leilão.

IMÓVEL E LOCALIZAÇÃO ALVO:
- Cidade/UF: ${info.city}/${info.uf} ${
    ibge?.population
      ? `(População IBGE: ${ibge.population.toLocaleString('pt-BR')} hab., Microrregião: ${
          ibge.microrregiao || 'N/I'
        }${ibge.gdpPerCapitaBrl ? `, PIB per capita: R$ ${ibge.gdpPerCapitaBrl.toLocaleString('pt-BR')}` : ''})`
      : ''
  }
- Bairro: ${info.neighborhood || info.rawNeighborhood || 'Não informado'}
- Endereço / Rua: ${info.address || 'Não informado'}
- Condomínio / Edifício: ${info.condominium || 'Não informado'}
- Tipo de Imóvel: ${info.propertyType}
- Andar pré-identificado: ${
    info.isFloorApplicable
      ? info.floorLabel || 'Não especificado na descrição (verificar condomínio/unidade)'
      : 'Não aplicável (imóvel térreo/casa/terreno)'
  }
- Área / Valores Oficiais da Oferta: ${info.areaM2 ? `${info.areaM2} m²` : 'Área N/I'} | Lance/Oferta: ${
    info.offerPrice
      ? `R$ ${info.offerPrice.toLocaleString('pt-BR')}${info.offerPerM2 ? ` (R$ ${info.offerPerM2.toLocaleString('pt-BR')}/m²)` : ''}`
      : 'N/I'
  } | Avaliação Banco/Leiloeiro: ${
    info.bankAppraisal
      ? `R$ ${info.bankAppraisal.toLocaleString('pt-BR')}${
          info.bankAppraisalPerM2 ? ` (R$ ${info.bankAppraisalPerM2.toLocaleString('pt-BR')}/m²)` : ''
        }`
      : 'N/I'
  }
- Contexto G2Auction: ${internalStats.cityActiveCount} imóveis em leilão na cidade (${internalStats.neighborhoodActiveCount} no bairro)${
    internalStats.neighborhoodMedianPerM2
      ? ` | Mediana interna bairro: R$ ${internalStats.neighborhoodMedianPerM2.toLocaleString('pt-BR')}/m²`
      : internalStats.cityMedianPerM2
      ? ` | Mediana interna cidade: R$ ${internalStats.cityMedianPerM2.toLocaleString('pt-BR')}/m²`
      : ''
  }

REGRAS DE PRECISÃO E FONTES:
- Priorize fontes públicas e oficiais (IBGE, Defesa Civil, CEMADEN, SSP estadual, concessionária local de energia, prefeitura) e informações específicas da cidade/bairro/condomínio.
- Seja conciso e direto em cada campo (máx. 2 frases curtas por seção) para manter a resposta ágil e objetiva.
- NÃO invente ocorrências nem atribua risco alto/moderado se não houver evidência; se não encontrar registros confiáveis sobre enchente, energia ou segurança para esse endereço/bairro, use level: "SEM_REGISTRO" e explique objetivamente.

PESQUISE NA WEB E AVALIE:
1. LIQUIDEZ E PRAZO MÉDIO DE VENDA: Liquidez real da cidade, bairro e (se aplicável) do condomínio; estimativa realista de prazo médio de venda e locação; perfil de demanda.
2. AVALIAÇÕES E REPUTAÇÃO DO LOCAL/CONDOMÍNIO: Opiniões públicas de moradores, Google Maps/fóruns/portais, pontos positivos e queixas reais (barulho, taxa de condomínio, manutenção, etc.).
3. ENCHENTES / ALAGAMENTOS: Histórico ou registros da Defesa Civil/CEMADEN/reportagens locais para a cidade, bairro ou rua próxima.
4. FALTA DE ENERGIA / CONCESSIONÁRIA: Concessionária oficial que atende o município (ex: CPFL, Elektro/Neoenergia, Enel, Light, Cemig, Copel, Celesc) e histórico/ocorrências na região.
5. ÍNDICE DE SEGURANÇA PÚBLICA: Panorama baseado em dados da SSP estadual, anuários ou ocorrências públicas da cidade/bairro e nota de 0 a 10 (ou null se não houver dado local seguro).
6. INFRAESTRUTURA URBANA: Comércio (mercados, farmácias, shoppings), transporte público, escolas, hospitais/UPAs e lazer/ruído.
7. AVALIAÇÃO REGIONAL DO M² (MERCADO REAL): Pesquise no ZAP Imóveis, VivaReal, QuintoAndar, FipeZAP e imobiliárias locais o preço realista por m² de venda (mínimo, médio e máximo) e aluguel/m² para ${info.propertyType} neste bairro/cidade, comparando com a avaliação do banco/leiloeiro para indicar se o banco está SUBAVALIADO, COMPATIVEL ou SOBREAVALIADO (risco de falso deságio).
8. ANDAR / PAVIMENTO & ELEVADOR (QUANDO APLICÁVEL): Caso seja apartamento, flat, sala ou unidade em edifício (${info.isFloorApplicable ? 'APLICÁVEL' : 'NÃO APLICÁVEL'}), confirme o andar/pavimento (se identificável), se o condomínio possui elevador ("SIM" | "NAO" | "NAO_CONFIRMADO") e o impacto do pavimento na liquidez (ex: térreo/sem elevador vs andar alto). Para casas/terrenos, retorne isApplicable: false.

RETORNE APENAS UM BLOCO JSON VÁLIDO (\`\`\`json ... \`\`\`) seguindo EXATAMENTE esta estrutura:
{
  "overallLocationScore": 76,
  "overallVerdict": "EXCELENTE | BOM | ATENCAO | ALTO_RISCO",
  "executiveSummary": "Síntese objetiva em 2-3 frases integrando liquidez, riscos reais encontrados e infraestrutura",
  "floorInfo": {
    "isApplicable": true,
    "floorNumber": 4,
    "floorLabel": "4º andar",
    "hasElevator": "SIM | NAO | NAO_CONFIRMADO | NAO_APLICAVEL",
    "summary": "Informação objetiva sobre pavimento, elevador do edifício e impacto na revenda/locação"
  },
  "marketValuation": {
    "pricePerM2Min": 4800,
    "pricePerM2Avg": 5800,
    "pricePerM2Max": 7200,
    "rentPerM2Avg": 32,
    "sourceBasis": "Base da estimativa (ex: anúncios ZAP/VivaReal e FipeZAP para o bairro)",
    "bankEvaluationVerdict": "SUBAVALIADO | COMPATIVEL | SOBREAVALIADO | SEM_DADOS",
    "bankEvaluationNote": "Comparação objetiva entre a avaliação do banco/leiloeiro e o mercado regional por m²"
  },
  "liquidity": {
    "rating": "ALTA | MEDIA | BAIXA",
    "avgSaleDaysMin": 90,
    "avgSaleDaysMax": 150,
    "avgSaleTimeLabel": "3 a 5 meses",
    "avgRentDaysLabel": "30 a 45 dias",
    "demandProfile": "Quem compra ou aluga nesta região",
    "condoAndNeighborhoodLiquidity": "Análise da liquidez de revenda e aluguel na cidade, bairro e condomínio"
  },
  "localReputation": {
    "sentiment": "POSITIVA | MISTA | NEGATIVA | SEM_DADOS",
    "summary": "Percepção geral de moradores e mercado sobre o bairro/condomínio",
    "highlights": ["vantagem 1", "vantagem 2"],
    "complaints": ["ponto de atenção 1"]
  },
  "floodRisk": {
    "level": "BAIXO | MODERADO | ALTO | CRITICO | SEM_REGISTRO",
    "hasRecentNews": false,
    "summary": "Análise factual sobre risco e histórico de enchentes/alagamentos na região",
    "recentIncidents": ["registro ou indicação clara de ausência de histórico crítico"]
  },
  "powerOutageRisk": {
    "level": "BAIXO | MODERADO | ALTO | SEM_REGISTRO",
    "utilityCompany": "Nome da concessionária local oficial",
    "hasRecentNews": false,
    "summary": "Análise de estabilidade elétrica e histórico de quedas de energia",
    "recentIncidents": ["registro encontrado ou informação sobre regularidade"]
  },
  "safetyIndex": {
    "level": "ALTA | MEDIA | BAIXA | SEM_REGISTRO",
    "score0to10": 7.0,
    "summary": "Panorama de segurança pública do bairro/cidade baseado em dados/fontes públicas",
    "riskFactors": ["fator de atenção 1"]
  },
  "urbanInfrastructure": {
    "walkabilityScore0to10": 7.8,
    "commerceAndServices": "Descrição objetiva do comércio e serviços locais",
    "publicTransport": "Descrição de linhas de transporte, metrô/trem/VLT e acessos viários",
    "schoolsAndEducation": "Escolas, creches e faculdades na região",
    "healthAndHospitals": "Hospitais, UPAs e clínicas disponíveis",
    "leisureAndNoise": "Parques, praia/lazer e perfil de barulho"
  },
  "prePurchaseAlerts": ["alerta prático 1 antes do lance", "alerta 2", "alerta 3"]
}`;

  outer: for (const model of modelsToTry) {
    for (const useSearch of [true, false]) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 4500) {
        if (attempts.length === 0) {
          lastErrorDetail = formatGeminiError('TIMEOUT', '', model);
          attempts.push({ model, status: 'TIMEOUT', detail: lastErrorDetail, raw: '' });
        }
        break outer;
      }

      const attemptTimeoutMs = Math.max(3000, Math.min(useSearch ? 18000 : 12000, remainingMs - 1000));
      const postGemini = (omitThinking) =>
        fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: buildGemini3GenerationConfig({
                model,
                temperature: 0.2,
                maxOutputTokens: 4096,
                useSearch,
                omitThinking,
              }),
              ...(useSearch ? { tools: [{ google_search: {} }] } : {}),
            }),
          },
          attemptTimeoutMs
        );

      try {
        let resp = await postGemini(false);
        let errText = '';
        if (!resp.ok) {
          errText = await resp.text().catch(() => '');
          if (isThinkingConfigError(resp.status, errText) && deadlineMs - Date.now() >= 4500) {
            resp = await postGemini(true);
            if (!resp.ok) {
              errText = await resp.text().catch(() => '');
            }
          }
        }

        if (!resp.ok) {
          lastErrorDetail = formatGeminiError(resp.status, errText, model, envContext);
          attempts.push({ model, status: resp.status, detail: lastErrorDetail, raw: errText });
          if (isTerminalAuthError(resp.status, errText)) {
            return { ok: false, errorDetail: lastErrorDetail };
          }
          if (resp.status === 429 && useSearch && shouldSkipNonSearchRetryOn429(errText)) {
            break;
          }
          continue;
        }

        const data = await resp.json();
        const candidate = data?.candidates?.[0];
        const rawText = extractGeminiResponseText(data);
        const parsed = extractJsonFromGeminiText(rawText);

        if (!parsed || typeof parsed !== 'object' || !parsed.liquidity) {
          lastErrorDetail = formatGeminiError('PARSE_ERROR', rawText, model);
          attempts.push({ model, status: 'PARSE_ERROR', detail: lastErrorDetail, raw: '' });
          continue;
        }

        const groundingChunks = candidate?.groundingMetadata?.groundingChunks || [];
        const webQueries = candidate?.groundingMetadata?.webSearchQueries || [];
        const seen = new Set();
        const webSources = [];
        for (const ch of groundingChunks) {
          const uri = ch?.web?.uri;
          const title = ch?.web?.title || uri;
          if (uri && !seen.has(uri)) {
            seen.add(uri);
            webSources.push({ title, url: uri });
          }
        }

        return {
          ok: true,
          parsed,
          modelUsed: model,
          usedWebGrounding: useSearch && (webSources.length > 0 || webQueries.length > 0),
          webSources: webSources.slice(0, 14),
          webQueries,
        };
      } catch (err) {
        const isAbort = err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''));
        const statusKey = isAbort ? 'TIMEOUT' : 'NETWORK';
        lastErrorDetail = isAbort
          ? formatGeminiError('TIMEOUT', '', model)
          : formatGeminiError('NETWORK', err?.message || 'Erro de conexão', model);
        attempts.push({ model, status: statusKey, detail: lastErrorDetail, raw: '' });
      }
    }
  }

  return {
    ok: false,
    errorDetail: formatQuotaSummary(attempts, lastErrorDetail),
  };
}

export default async function handler(req, res) {
  const isImgProxy =
    req.method === 'GET' &&
    (req.query?.action === 'img-proxy' ||
      (typeof req.url === 'string' && req.url.includes('action=img-proxy')));
  if (isImgProxy) {
    return handleImageProxy(req, res);
  }

  const isShareTokenAction =
    req.query?.action === 'share-token' ||
    (typeof req.url === 'string' && req.url.includes('action=share-token'));
  if (isShareTokenAction) {
    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJsonBody(req);
      } catch {
        body = {};
      }
    }
    return handleShareTokens(req, res, body);
  }

  const isTenantUsersAction =
    req.query?.action === 'tenant-users' ||
    (typeof req.url === 'string' && req.url.includes('action=tenant-users'));
  if (isTenantUsersAction) {
    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJsonBody(req);
      } catch {
        body = {};
      }
    }
    return handleTenantUsers(req, res, body);
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use POST /api/location-intelligence' });
  }

  const t0 = Date.now();

  try {
    const body = await readJsonBody(req);
    const isGeocodeAction =
      body?.action === 'geocode' ||
      req.query?.action === 'geocode' ||
      (typeof req.url === 'string' && req.url.includes('action=geocode'));
    if (isGeocodeAction) {
      return handleGeocodeProperties(req, res, body);
    }

    const isBestOffersAction =
      body?.action === 'best-offers' ||
      req.query?.action === 'best-offers' ||
      (typeof req.url === 'string' && req.url.includes('action=best-offers'));
    if (isBestOffersAction) {
      return handleBestOffers(req, res, body);
    }

    const rawProp = body?.property;
    if (!rawProp || typeof rawProp !== 'object') {
      return res.status(400).json({ ok: false, error: 'Informe o objeto property para análise do local.' });
    }

    const forceRefresh = Boolean(body?.forceRefresh);
    const cacheOnly = Boolean(body?.cacheOnly);
    const tenantId = body?.tenantId ? String(body.tenantId).trim() : '';
    const info = normalizePropertyInput(rawProp);
    const supabase = getSupabaseClient();

    // Verifica cache salvo em raw_detail_data.locationAiDossier quando aplicável (somente GEMINI_LIVE)
    let existingRow = null;
    if (supabase && (UUID_REGEX.test(info.id) || info.sourcePropertyId)) {
      try {
        let q = supabase.from('properties').select('id, raw_detail_data');
        if (UUID_REGEX.test(info.id)) {
          q = q.eq('id', info.id);
        } else {
          q = q.eq('source', info.source).eq('source_property_id', info.sourcePropertyId);
        }
        const { data } = await q.maybeSingle();
        if (data?.id) {
          existingRow = data;
          const cached = data.raw_detail_data?.locationAiDossier;
          if (
            !forceRefresh &&
            cached &&
            cached.aiMode === 'GEMINI_LIVE' &&
            cached.liquidity &&
            cached.floodRisk &&
            cached.marketValuation &&
            cached.floorInfo !== undefined
          ) {
            const cachedMv = cached.marketValuation || {};
            const liveOfferPrice = info.offerPrice || cachedMv.offerPrice || null;
            const liveArea = cachedMv.areaM2 || info.areaM2 || null;
            const liveOfferPerM2 =
              liveArea && liveArea > 0 && liveOfferPrice
                ? Math.round(liveOfferPrice / liveArea)
                : info.offerPerM2 || cachedMv.offerPerM2 || null;
            const liveRealDiscount =
              cachedMv.estimatedMarketValue && liveOfferPrice && cachedMv.estimatedMarketValue > 0
                ? Math.round(((cachedMv.estimatedMarketValue - liveOfferPrice) / cachedMv.estimatedMarketValue) * 100)
                : cachedMv.realDiscountVsMarketPct ?? null;

            const sanitizedCached = {
              ...cached,
              hasAiRiskAudit: true,
              officialLinks: cached.officialLinks || buildOfficialLinks(info, cached.ibge),
              marketValuation: {
                ...cachedMv,
                offerPrice: liveOfferPrice,
                offerPerM2: liveOfferPerM2,
                activePhase: info.activePhase,
                activePhaseLabel: info.activePhaseLabel,
                secondPhasePrice: info.secondPhasePrice,
                realDiscountVsMarketPct: liveRealDiscount,
              },
            };
            delete sanitizedCached.quickAuditLinks;
            return res.status(200).json({
              ok: true,
              fromCache: true,
              dossier: sanitizedCached,
              elapsedMs: Date.now() - t0,
            });
          }
        }
      } catch {
        // segue normalmente
      }
    }

    if (cacheOnly) {
      return res.status(200).json({
        ok: true,
        fromCache: false,
        dossier: null,
        elapsedMs: Date.now() - t0,
      });
    }

    const quotaCheck = await checkAndConsumeTenantAiCredit(supabase, {
      tenantId,
      feature: 'LOCATION_AI',
      propertyId: info.id || info.sourcePropertyId || null,
    });
    if (!quotaCheck.allowed) {
      return res.status(quotaCheck.status || 429).json({
        ok: false,
        code: quotaCheck.code,
        error: quotaCheck.error,
        quota: quotaCheck.quota || null,
        elapsedMs: Date.now() - t0,
      });
    }

    const [ibge, internalStats] = await Promise.all([
      fetchIbgeCityInfo(info.city, info.uf),
      fetchInternalNeighborhoodStats(supabase, info),
    ]);
    const officialLinks = buildOfficialLinks(info, ibge);

    const { apiKey: geminiApiKey, envVarName, looksLikeGoogleKey } = resolveGeminiApiKey();
    const envContext = { envVarName, looksLikeGoogleKey };

    let aiRes = null;
    let aiDiagnostic = {
      status: 'KEY_MISSING',
      envVarName: null,
      detail: 'Nenhuma variável Gemini (GEMINI_API_KEY / Gemini_API_Key / GOOGLE_API_KEY) encontrada no ambiente do servidor.',
    };

    const deadlineMs = t0 + 42000;

    if (geminiApiKey) {
      const attempt = await callGeminiLocationIntelligence({
        apiKey: geminiApiKey,
        envContext,
        info,
        ibge,
        internalStats,
        deadlineMs,
      });
      if (attempt.ok) {
        aiRes = attempt;
        aiDiagnostic = { status: 'OK', envVarName, detail: null };
      } else {
        aiDiagnostic = {
          status: 'API_ERROR',
          envVarName,
          detail: attempt.errorDetail,
        };
      }
    }

    const placeLabel = [info.condominium, info.neighborhood, `${info.city}/${info.uf}`]
      .filter(Boolean)
      .join(' — ');

    const dossier = aiRes
      ? {
          generatedAt: new Date().toISOString(),
          aiMode: 'GEMINI_LIVE',
          modelUsed: aiRes.modelUsed,
          usedWebGrounding: aiRes.usedWebGrounding,
          hasAiRiskAudit: true,
          aiDiagnostic,
          locationLabel: placeLabel,
          ibge,
          internalStats,
          marketValuation: computeMarketValuationSummary({
            info,
            internalStats,
            aiMarketValuation: aiRes.parsed.marketValuation || null,
          }),
          floorInfo: computeFloorSummary({
            info,
            aiFloorInfo: aiRes.parsed.floorInfo || null,
          }),
          officialLinks,
          webSources: aiRes.webSources,
          webQueries: aiRes.webQueries,
          overallLocationScore: Number(aiRes.parsed.overallLocationScore || 70),
          overallVerdict: aiRes.parsed.overallVerdict || 'BOM',
          executiveSummary: aiRes.parsed.executiveSummary || '',
          liquidity: aiRes.parsed.liquidity,
          localReputation: aiRes.parsed.localReputation || {},
          floodRisk: aiRes.parsed.floodRisk || {},
          powerOutageRisk: aiRes.parsed.powerOutageRisk || {},
          safetyIndex: aiRes.parsed.safetyIndex || {},
          urbanInfrastructure: aiRes.parsed.urbanInfrastructure || {},
          prePurchaseAlerts: Array.isArray(aiRes.parsed.prePurchaseAlerts)
            ? aiRes.parsed.prePurchaseAlerts
            : [],
        }
      : buildDeterministicLocationFallback({
          info,
          ibge,
          internalStats,
          officialLinks,
          aiDiagnostic,
        });

    // Salva em cache apenas quando gerou via Gemini ao vivo
    if (aiRes && supabase && existingRow?.id) {
      try {
        const prevDetail =
          existingRow.raw_detail_data && typeof existingRow.raw_detail_data === 'object'
            ? existingRow.raw_detail_data
            : {};
        await supabase
          .from('properties')
          .update({
            raw_detail_data: {
              ...prevDetail,
              locationAiDossier: dossier,
            },
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingRow.id);
      } catch {
        // cache opcional
      }
    }

    return res.status(200).json({
      ok: true,
      fromCache: false,
      dossier,
      quota: quotaCheck?.quota || null,
      elapsedMs: Date.now() - t0,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Erro ao pesquisar inteligência de localização.',
      elapsedMs: Date.now() - t0,
    });
  }
}
