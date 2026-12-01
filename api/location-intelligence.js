/**
 * Endpoint Serverless: Raio-X Público de Localização, Liquidez & Riscos Urbanos via Gemini + Google Search
 * POST /api/location-intelligence
 *
 * Pesquisa ao vivo informações públicas sobre cidade, bairro, rua e condomínio:
 *  - Liquidez e prazo médio de venda / locação
 *  - Avaliações e reputação de moradores sobre o condomínio/bairro
 *  - Notícias e histórico de enchentes / alagamentos
 *  - Notícias e histórico de falta de energia / apagões (e concessionária local)
 *  - Índice de segurança pública e ocorrências recentes
 *  - Infraestrutura urbana (comércio, transporte público, escolas, hospitais, lazer/ruído)
 */
import { createClient } from '@supabase/supabase-js';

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

function extractJsonFromGeminiText(rawText) {
  if (!rawText) return null;
  const fenced = rawText.match(/```json\s*([\s\S]*?)```/i) || rawText.match(/```\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : rawText.trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizePropertyInput(rawProp) {
  const isAdapted = typeof rawProp?.address === 'object' && rawProp?.address !== null;
  const uf = String(isAdapted ? rawProp.address.state : rawProp?.state || 'SP')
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
  };
}

async function fetchIbgeCityInfo(city, uf) {
  const normCity = stripAccents(city);
  const key = `${uf}:${normCity}`;
  if (IBGE_CITY_CACHE.has(key)) return IBGE_CITY_CACHE.get(key);
  const fallback = { city, uf, population: null, microrregiao: null, ibgeCode: null };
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
      list.find((m) => stripAccents(m.nome).includes(normCity) || normCity.includes(stripAccents(m.nome)));
    if (!matched) return fallback;

    let population = null;
    try {
      const popResp = await fetchWithTimeout(
        `https://servicodados.ibge.gov.br/api/v3/agregados/4714/periodos/-1/variaveis/93?localidades=N6[${matched.id}]`,
        { headers: { Accept: 'application/json' } },
        4000
      );
      if (popResp.ok) {
        const popJson = await popResp.json();
        const serie = popJson?.[0]?.resultados?.[0]?.series?.[0]?.serie;
        if (serie && typeof serie === 'object') {
          const v = Number(Object.values(serie)[0]);
          if (Number.isFinite(v) && v > 0) population = v;
        }
      }
    } catch {
      // opcional
    }

    const res = {
      city: matched.nome,
      uf,
      population,
      microrregiao: matched.microrregiao?.nome || null,
      ibgeCode: String(matched.id),
    };
    IBGE_CITY_CACHE.set(key, res);
    return res;
  } catch {
    return fallback;
  }
}

async function fetchInternalNeighborhoodStats(supabase, info) {
  const empty = { cityActiveCount: 0, neighborhoodActiveCount: 0 };
  if (!supabase || !info.city) return empty;
  try {
    const { data, error } = await supabase
      .from('properties')
      .select('neighborhood')
      .eq('status', 'ACTIVE')
      .eq('state', info.uf)
      .ilike('city', `%${info.city}%`)
      .limit(350);
    if (error || !Array.isArray(data)) return empty;
    const normN = stripAccents(info.neighborhood);
    const nCount = normN
      ? data.filter((r) => stripAccents(r.neighborhood).includes(normN)).length
      : 0;
    return { cityActiveCount: data.length, neighborhoodActiveCount: nCount };
  } catch {
    return empty;
  }
}

function buildQuickAuditLinks(info) {
  const place = [info.neighborhood, info.city, info.uf].filter(Boolean).join(' ');
  const condoPlace = [info.condominium, info.neighborhood, info.city, info.uf].filter(Boolean).join(' ');
  const gSearch = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  const gNews = (q) => `https://news.google.com/search?q=${encodeURIComponent(q)}&hl=pt-BR&gl=BR&ceid=BR%3Apt-419`;

  return {
    floodNewsUrl: gNews(`enchente OR alagamento ${place}`),
    powerOutageNewsUrl: gNews(`"falta de energia" OR "falta de luz" OR apagão ${place}`),
    safetyNewsUrl: gNews(`segurança OR criminalidade OR roubo ${place}`),
    reviewsSearchUrl: gSearch(`${condoPlace} avaliações moradores opiniões reclamações`),
    infrastructureMapsUrl: `https://www.google.com/maps/search/${encodeURIComponent(
      `mercado escola metrô farmácia perto de ${info.address || place}`
    )}`,
  };
}

export function buildDeterministicLocationFallback({ info, ibge, internalStats, quickAuditLinks }) {
  const placeLabel = [info.condominium, info.neighborhood, `${info.city}/${info.uf}`]
    .filter(Boolean)
    .join(' — ');
  const hasHighInventory = internalStats.cityActiveCount >= 20;

  return {
    generatedAt: new Date().toISOString(),
    aiMode: 'DETERMINISTIC_FALLBACK',
    modelUsed: 'deterministic-local-v1',
    usedWebGrounding: false,
    locationLabel: placeLabel,
    ibge,
    internalStats,
    quickAuditLinks,
    webSources: [],
    webQueries: [],
    overallLocationScore: 65,
    overallVerdict: 'ATENCAO',
    executiveSummary: `Pesquisa web ao vivo indisponível (chave GEMINI_API_KEY ausente no servidor). Base IBGE para ${info.city}/${info.uf}${
      ibge?.population ? ` indica ${ibge.population.toLocaleString('pt-BR')} habitantes` : ''
    } e ${internalStats.cityActiveCount} ofertas ativas na base G2Auction. Use os links diretos de auditoria abaixo para checar notícias locais.`,
    liquidity: {
      rating: hasHighInventory ? 'ALTA' : internalStats.cityActiveCount >= 5 ? 'MEDIA' : 'BAIXA',
      avgSaleDaysMin: hasHighInventory ? 90 : 120,
      avgSaleDaysMax: hasHighInventory ? 180 : 240,
      avgSaleTimeLabel: hasHighInventory ? '3 a 6 meses (estimativa base)' : '4 a 8 meses (estimativa base)',
      avgRentDaysLabel: '30 a 60 dias',
      demandProfile: 'Configurar GEMINI_API_KEY para obter leitura web detalhada de demanda e liquidez do condomínio.',
      condoAndNeighborhoodLiquidity: `Base G2Auction possui ${internalStats.neighborhoodActiveCount} anúncio(s) ativo(s) no bairro e ${internalStats.cityActiveCount} na cidade.`,
    },
    localReputation: {
      sentiment: 'SEM_DADOS',
      summary: 'Avaliações de moradores e reputação requerem pesquisa web ao vivo via Gemini Search Grounding.',
      highlights: ['Consulte avaliações do condomínio/rua pelo botão de conferência abaixo'],
      complaints: ['Não auditado automaticamente sem chave Gemini'],
    },
    floodRisk: {
      level: 'MODERADO',
      hasRecentNews: false,
      summary: 'Histórico de alagamentos e enchentes não consultado ao vivo (sem chave Gemini); verifique no Google Notícias pelo atalho abaixo.',
      recentIncidents: ['Clique em "Notícias de Enchentes" para checar Defesa Civil e registros locais'],
    },
    powerOutageRisk: {
      level: 'MODERADO',
      utilityCompany: 'Concessionária regional a confirmar',
      hasRecentNews: false,
      summary: 'Histórico de falta de energia não consultado ao vivo (sem chave Gemini).',
      recentIncidents: ['Clique em "Falta de Energia" para checar ocorrências na região'],
    },
    safetyIndex: {
      level: 'MEDIA',
      score0to10: null,
      summary: 'Índice de segurança pública depende da pesquisa web ao vivo (SSP/notícias) ou consulta local no bairro.',
      riskFactors: ['Validar iluminação, movimentação noturna e ocorrências próximas'],
    },
    urbanInfrastructure: {
      walkabilityScore0to10: null,
      commerceAndServices: 'Use "Comércio & Entorno no Maps" para verificar mercados, farmácias e bancos ao redor.',
      publicTransport: 'Conferir linhas de ônibus, estações de metrô/trem e vias arteriais próximas no Google Maps.',
      schoolsAndEducation: 'Conferir escolas e creches no entorno pelo botão do Google Maps.',
      healthAndHospitals: 'Conferir hospitais, UPAs e UBS no entorno pelo botão do Google Maps.',
      leisureAndNoise: 'Validar proximidade a avenidas movimentadas, bares ou áreas verdes.',
    },
    prePurchaseAlerts: [
      'Confirmar histórico de enchentes na rua com moradores/portaria antes do lance',
      'Verificar taxa condominial, fundo de reserva e reputação da administração',
      'Checar tempo médio de venda de unidades similares no ZAP/VivaReal do bairro',
    ],
  };
}

async function callGeminiLocationIntelligence({ apiKey, info, ibge, internalStats }) {
  const modelsToTry = [
    process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    'gemini-2.0-flash',
  ];

  const prompt = `Você é um analista sênior de inteligência urbana e mercado imobiliário no Brasil (G2 Auction AI).
Faça uma PESQUISA WEB AO VIVO (Google Search Grounding) completa e imparcial sobre a localização do imóvel abaixo antes da compra em leilão.

IMÓVEL E LOCALIZAÇÃO ALVO:
- Cidade/UF: ${info.city}/${info.uf} ${ibge?.population ? `(População IBGE: ${ibge.population.toLocaleString('pt-BR')} hab., Microrregião: ${ibge.microrregiao || 'N/I'})` : ''}
- Bairro: ${info.neighborhood || info.rawNeighborhood || 'Não informado'}
- Endereço / Rua: ${info.address || 'Não informado'}
- Condomínio / Edifício: ${info.condominium || 'Não informado'}
- Tipo de Imóvel: ${info.propertyType}
- Contexto G2Auction: ${internalStats.cityActiveCount} imóveis em leilão na cidade (${internalStats.neighborhoodActiveCount} no bairro)

PESQUISE NA WEB E AVALIE TODOS OS PONTOS ABAIXO:
1. LIQUIDEZ E PRAZO MÉDIO DE VENDA: Liquidez real da cidade, bairro e (se aplicável) do condomínio; estimativa realista de prazo médio de venda (em dias/meses) e de locação; perfil de comprador/inquilino.
2. AVALIAÇÕES E REPUTAÇÃO DO LOCAL/CONDOMÍNIO: Opiniões públicas de moradores, Fóruns/Google Maps/portais, pontos fortes e principais reclamações (ex: barulho, condomínio caro, manutenção, trânsito).
3. HISTÓRICO E NOTÍCIAS DE ENCHENTES / ALAGAMENTOS: Verifique se há histórico recorrente ou notícias recentes de enchentes, pontos de alagamento, transbordamento de córregos/rios na cidade, bairro ou rua próxima.
4. HISTÓRICO E NOTÍCIAS DE FALTA DE ENERGIA / APAGÕES: Identifique a concessionária de energia local (ex: Enel, CPFL, Light, Cemig, Neoenergia, Copel, Celesc, etc.) e verifique se há histórico/notícias recentes de quedas frequentes de energia na cidade ou bairro.
5. ÍNDICE DE SEGURANÇA PÚBLICA: Dados públicos disponíveis (SSP, anuários, índices municipais, reportagens recentes sobre segurança/criminalidade no bairro/cidade) e nota realista de 0 a 10 (onde 10 = muito seguro).
6. INFRAESTRUTURA URBANA E SERVIÇOS PÚBLICOS/PRIVADOS: Comércio (mercados, farmácias, shoppings), transporte público (metrô, trem, corredores de ônibus, acessos rodoviários), escolas/universidades, hospitais/UBS/UPAs, parques/lazer e nível de ruído urbano.

RETORNE APENAS UM BLOCO JSON VÁLIDO (\`\`\`json ... \`\`\`) seguindo EXATAMENTE esta estrutura:
{
  "overallLocationScore": 76,
  "overallVerdict": "EXCELENTE | BOM | ATENCAO | ALTO_RISCO",
  "executiveSummary": "Síntese objetiva em 2-3 frases integrando liquidez, riscos e infraestrutura",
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
    "highlights": ["elogio ou vantagem 1", "vantagem 2"],
    "complaints": ["reclamação ou ponto fraco 1", "ponto fraco 2"]
  },
  "floodRisk": {
    "level": "BAIXO | MODERADO | ALTO | CRITICO",
    "hasRecentNews": false,
    "summary": "Análise sobre risco e histórico de enchentes/alagamentos na região",
    "recentIncidents": ["registro ou notícia encontrada, ou indicação clara caso não haja histórico crítico"]
  },
  "powerOutageRisk": {
    "level": "BAIXO | MODERADO | ALTO",
    "utilityCompany": "Nome da concessionária local",
    "hasRecentNews": false,
    "summary": "Análise de estabilidade elétrica e histórico de quedas de energia",
    "recentIncidents": ["notícia ou relato encontrado"]
  },
  "safetyIndex": {
    "level": "ALTA | MEDIA | BAIXA",
    "score0to10": 7.0,
    "summary": "Panorama de segurança pública do bairro/cidade baseado em dados/notícias públicas",
    "riskFactors": ["fator de atenção 1"]
  },
  "urbanInfrastructure": {
    "walkabilityScore0to10": 7.8,
    "commerceAndServices": "Descrição objetiva do comércio e serviços locais",
    "publicTransport": "Descrição de linhas de transporte, metrô/trem e acessos viários",
    "schoolsAndEducation": "Escolas, creches e faculdades na região",
    "healthAndHospitals": "Hospitais, UPAs e clínicas disponíveis",
    "leisureAndNoise": "Parques, lazer e perfil de barulho"
  },
  "prePurchaseAlerts": ["alerta prático 1 antes do lance", "alerta 2", "alerta 3"]
}`;

  for (const model of modelsToTry) {
    for (const useSearch of [true, false]) {
      try {
        const body = {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 6144,
          },
          ...(useSearch ? { tools: [{ google_search: {} }] } : {}),
        };

        const resp = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
          45000
        );

        if (!resp.ok) continue;

        const data = await resp.json();
        const candidate = data?.candidates?.[0];
        const parts = candidate?.content?.parts || [];
        const rawText = parts.map((p) => p?.text || '').join('\n').trim();
        const parsed = extractJsonFromGeminiText(rawText);

        if (!parsed || typeof parsed !== 'object' || !parsed.liquidity) {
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
          parsed,
          modelUsed: model,
          usedWebGrounding: useSearch && (webSources.length > 0 || webQueries.length > 0),
          webSources: webSources.slice(0, 14),
          webQueries,
        };
      } catch {
        // tenta próxima combinação
      }
    }
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use POST /api/location-intelligence' });
  }

  const t0 = Date.now();

  try {
    const body = await readJsonBody(req);
    const rawProp = body?.property;
    if (!rawProp || typeof rawProp !== 'object') {
      return res.status(400).json({ ok: false, error: 'Informe o objeto property para análise do local.' });
    }

    const forceRefresh = Boolean(body?.forceRefresh);
    const cacheOnly = Boolean(body?.cacheOnly);
    const info = normalizePropertyInput(rawProp);
    const supabase = getSupabaseClient();

    // Verifica cache salvo em raw_detail_data.locationAiDossier quando aplicável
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
          if (!forceRefresh && cached && cached.liquidity && cached.floodRisk) {
            return res.status(200).json({
              ok: true,
              fromCache: true,
              dossier: cached,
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

    const [ibge, internalStats] = await Promise.all([
      fetchIbgeCityInfo(info.city, info.uf),
      fetchInternalNeighborhoodStats(supabase, info),
    ]);
    const quickAuditLinks = buildQuickAuditLinks(info);

    const geminiApiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      ''
    ).trim();

    let aiRes = null;
    if (geminiApiKey) {
      aiRes = await callGeminiLocationIntelligence({
        apiKey: geminiApiKey,
        info,
        ibge,
        internalStats,
      });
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
          locationLabel: placeLabel,
          ibge,
          internalStats,
          quickAuditLinks,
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
      : buildDeterministicLocationFallback({ info, ibge, internalStats, quickAuditLinks });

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
