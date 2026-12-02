/**
 * Helper compartilhado para integração com a API Google Gemini nas funções serverless.
 * - Exige exclusivamente modelos da geração Gemini 3.0 ou superior (sem 2.0 / 2.5).
 * - Descobre dinamicamente os modelos disponíveis na conta via /v1beta/models.
 * - Resolve e sanitiza chaves de API de forma case-insensitive, priorizando prefixo AIza.
 * - Filtra partes de raciocínio (thought: true) e formata diagnósticos seguros.
 */
import crypto from 'node:crypto';

const EXPLICIT_KEY_NAMES = [
  'GEMINI_API_KEY',
  'Gemini_API_Key',
  'GOOGLE_API_KEY',
  'GOOGLE_GEMINI_API_KEY',
  'VITE_GEMINI_API_KEY',
  'VITE_GOOGLE_API_KEY',
  'GEMINI_KEY',
];

export const DEFAULT_MODELS_V3_PLUS = [
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-pro-preview',
  'gemini-3-pro-preview',
];

const STANDARD_GEMINI_TEXT_MODEL_RE =
  /^gemini-(\d+)(?:\.(\d+))?-(?:flash-lite|flash|pro)(?:-(?:preview|latest|\d{3}))?$/i;

const EXCLUDED_MODEL_VARIANTS_RE =
  /tts|image|audio|live|embedding|robotics|computer-use|deep-research|veo|imagen|aqa/i;

const MODEL_DISCOVERY_CACHE = new Map();
const MODEL_DISCOVERY_TTL_MS = 10 * 60 * 1000;

function sanitizeKeyValue(raw) {
  return String(raw || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function isValidApiKeyValue(raw) {
  const val = sanitizeKeyValue(raw);
  if (!val || val.length < 10) return false;
  if (/^(?:your_api_key|sua_chave|placeholder|undefined|null|<.*>)$/i.test(val)) return false;
  return true;
}

export function resolveGeminiApiKey(env = process.env) {
  if (!env || typeof env !== 'object') {
    return { apiKey: '', envVarName: null, looksLikeGoogleKey: false };
  }

  const candidates = [];
  const seenNames = new Set();

  const pushCandidate = (keyName, rawVal) => {
    if (seenNames.has(keyName)) return;
    if (!isValidApiKeyValue(rawVal)) return;
    seenNames.add(keyName);
    const cleaned = sanitizeKeyValue(rawVal);
    candidates.push({
      apiKey: cleaned,
      envVarName: keyName,
      looksLikeGoogleKey: cleaned.startsWith('AIza'),
    });
  };

  for (const keyName of EXPLICIT_KEY_NAMES) {
    if (Object.prototype.hasOwnProperty.call(env, keyName)) {
      pushCandidate(keyName, env[keyName]);
    }
  }

  for (const [k, v] of Object.entries(env)) {
    if (/^(?:vite_)?(?:google_)?gemini.*key$/i.test(k) || /^(?:vite_)?google_api_key$/i.test(k)) {
      pushCandidate(k, v);
    }
  }

  if (candidates.length === 0) {
    return { apiKey: '', envVarName: null, looksLikeGoogleKey: false };
  }

  const preferred = candidates.find((c) => c.looksLikeGoogleKey) || candidates[0];
  return preferred;
}

export function isGemini3OrHigher(modelId) {
  const clean = String(modelId || '')
    .replace(/^models\//i, '')
    .trim();
  const m = clean.match(/^gemini-(\d+)(?:\.(\d+))?/i);
  if (!m) return false;
  return Number(m[1]) >= 3;
}

function parseVersionSortTuple(modelId) {
  const clean = String(modelId || '')
    .replace(/^models\//i, '')
    .trim();
  const m = clean.match(/^gemini-(\d+)(?:\.(\d+))?/i);
  const major = m ? Number(m[1]) : 0;
  const minor = m && m[2] ? Number(m[2]) : 0;
  const isStable = !/preview|exp/i.test(clean) ? 1 : 0;
  const isFlashFamily = /flash/i.test(clean) ? 1 : 0;
  let tierScore = 1;
  if (/flash-lite/i.test(clean)) tierScore = 2;
  else if (/flash/i.test(clean)) tierScore = 3;
  else if (/pro/i.test(clean)) tierScore = 1;
  return { isFlashFamily, major, minor, isStable, tierScore };
}

export function getGeminiModelsToTry(env = process.env) {
  const envModel = String(env?.GEMINI_MODEL || env?.Gemini_Model || '')
    .replace(/^models\//i, '')
    .trim();
  const rawList = [
    ...(envModel && isGemini3OrHigher(envModel) ? [envModel] : []),
    ...DEFAULT_MODELS_V3_PLUS,
  ];
  return Array.from(new Set(rawList.filter((m) => isGemini3OrHigher(m))));
}

export function rankAndFilterV3Models(apiModelsList) {
  if (!Array.isArray(apiModelsList)) return [];
  const filtered = [];
  const seen = new Set();

  for (const item of apiModelsList) {
    const id = String(item?.name || item?.id || '')
      .replace(/^models\//i, '')
      .trim();
    if (!id || seen.has(id)) continue;
    if (!isGemini3OrHigher(id)) continue;
    if (!STANDARD_GEMINI_TEXT_MODEL_RE.test(id)) continue;
    if (EXCLUDED_MODEL_VARIANTS_RE.test(id)) continue;

    const methods = item?.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes('generateContent')) continue;

    seen.add(id);
    filtered.push(id);
  }

  return filtered.sort((a, b) => {
    const ta = parseVersionSortTuple(a);
    const tb = parseVersionSortTuple(b);
    if (tb.isFlashFamily !== ta.isFlashFamily) return tb.isFlashFamily - ta.isFlashFamily;
    if (tb.major !== ta.major) return tb.major - ta.major;
    if (tb.minor !== ta.minor) return tb.minor - ta.minor;
    if (tb.isStable !== ta.isStable) return tb.isStable - ta.isStable;
    if (tb.tierScore !== ta.tierScore) return tb.tierScore - ta.tierScore;
    return a.localeCompare(b);
  });
}

export function isTerminalAuthError(status, rawErrorText = '') {
  if (status === 401 || status === 403) return true;
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(String(rawErrorText || ''))) {
    return true;
  }
  return false;
}

export function isThinkingConfigError(status, rawErrorText = '') {
  return (
    status === 400 &&
    /thinkingConfig|thinkingLevel|thinking_config|thinking_level/i.test(String(rawErrorText || ''))
  );
}

export function buildGemini3GenerationConfig({
  model = '',
  temperature = 0.2,
  maxOutputTokens = 4096,
  useSearch = false,
  omitThinking = false,
} = {}) {
  const cfg = {
    temperature,
    maxOutputTokens,
  };
  if (!useSearch) {
    cfg.responseMimeType = 'application/json';
  }
  if (!omitThinking) {
    cfg.thinkingConfig = {
      thinkingLevel: /flash-lite/i.test(String(model || '')) ? 'minimal' : 'low',
    };
  }
  return cfg;
}

function pickDiverseTopModels(modelsList, limit = 3) {
  const unique = Array.from(new Set(modelsList.filter((m) => isGemini3OrHigher(m))));
  if (unique.length <= limit) return unique;

  const picked = [];
  const firstFlash = unique.find((m) => /flash/i.test(m) && !/flash-lite/i.test(m));
  if (firstFlash) picked.push(firstFlash);

  const firstFlashLite = unique.find((m) => /flash-lite/i.test(m));
  if (firstFlashLite && !picked.includes(firstFlashLite)) picked.push(firstFlashLite);

  for (const m of unique) {
    if (picked.length >= limit) break;
    if (!picked.includes(m)) picked.push(m);
  }
  return picked.slice(0, limit);
}

export async function discoverGeminiModels(apiKey, env = process.env, envContext = {}) {
  const staticFallback = pickDiverseTopModels(getGeminiModelsToTry(env), 3);
  if (!apiKey) {
    return { ok: true, authError: false, errorDetail: null, models: staticFallback };
  }

  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12);
  const envModel = String(env?.GEMINI_MODEL || env?.Gemini_Model || '')
    .replace(/^models\//i, '')
    .trim();
  const cacheKey = `${keyHash}:${isGemini3OrHigher(envModel) ? envModel : ''}`;
  const cached = MODEL_DISCOVERY_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, authError: false, errorDetail: null, models: cached.models };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        apiKey
      )}&pageSize=100`,
      { headers: { Accept: 'application/json' }, signal: controller.signal }
    );

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      if (isTerminalAuthError(resp.status, errText)) {
        return {
          ok: false,
          authError: true,
          errorDetail: formatGeminiError(resp.status, errText, 'models.list', envContext),
          models: [],
        };
      }
      return { ok: true, authError: false, errorDetail: null, models: staticFallback };
    }

    const data = await resp.json();
    const ranked = rankAndFilterV3Models(data?.models);
    const combined = pickDiverseTopModels(
      [
        ...(envModel && isGemini3OrHigher(envModel) ? [envModel] : []),
        ...ranked,
        ...DEFAULT_MODELS_V3_PLUS,
      ],
      3
    );

    if (combined.length > 0) {
      MODEL_DISCOVERY_CACHE.set(cacheKey, {
        models: combined,
        expiresAt: Date.now() + MODEL_DISCOVERY_TTL_MS,
      });
      return { ok: true, authError: false, errorDetail: null, models: combined };
    }
  } catch {
    // Em erro de rede/timeout, usa fallback estático >= 3.0
  } finally {
    clearTimeout(timer);
  }

  return { ok: true, authError: false, errorDetail: null, models: staticFallback };
}

export function extractGeminiResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';

  const nonThoughtTexts = parts
    .filter((p) => !p?.thought && typeof p?.text === 'string')
    .map((p) => p.text.trim())
    .filter(Boolean);

  if (nonThoughtTexts.length > 0) {
    return nonThoughtTexts.join('\n').trim();
  }

  return parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

export function extractJsonFromGeminiText(rawText) {
  if (!rawText) return null;
  const fenced =
    rawText.match(/```json\s*([\s\S]*?)```/i) || rawText.match(/```\s*([\s\S]*?)```/i);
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

export function formatGeminiError(status, rawErrorText = '', model = '', envContext = {}) {
  const cleanMsg = String(rawErrorText || '')
    .replace(/key=[^&\s"']+/gi, 'key=***')
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, 'AIza***')
    .slice(0, 220);

  let apiMessage = '';
  try {
    const parsed = JSON.parse(String(rawErrorText || '{}'));
    if (parsed?.error?.message) {
      apiMessage = String(parsed.error.message)
        .replace(/key=[^&\s"']+/gi, 'key=***')
        .replace(/AIza[0-9A-Za-z_-]{15,}/g, 'AIza***')
        .slice(0, 160);
    }
  } catch {
    apiMessage = cleanMsg;
  }

  const prefix = model ? `[${model}] ` : '';
  const varNote = envContext?.envVarName ? ` (variável lida: ${envContext.envVarName})` : '';
  const formatWarning =
    envContext && envContext.envVarName && envContext.looksLikeGoogleKey === false
      ? ' — Atenção: o valor salvo não começa com "AIza" (padrão Google AI Studio).'
      : '';

  if (isTerminalAuthError(status, rawErrorText)) {
    return `${prefix}Chave Gemini inválida, expirada ou sem permissão (HTTP ${status}${
      apiMessage ? `: ${apiMessage}` : ''
    })${varNote}${formatWarning}`;
  }

  if (status === 400) {
    return `${prefix}Requisição rejeitada pela API Gemini (HTTP 400${apiMessage ? `: ${apiMessage}` : ''}).`;
  }
  if (status === 404) {
    return `${prefix}Modelo Gemini não encontrado ou indisponível (HTTP 404).`;
  }
  if (status === 429) {
    const limitZero = /limit:\s*0/i.test(String(rawErrorText || ''));
    const detailText = limitZero
      ? 'cota com limit: 0 neste projeto'
      : apiMessage
      ? apiMessage
      : '';
    return `${prefix}Limite de requisições/cota da API Gemini excedido (HTTP 429${
      detailText ? `: ${detailText}` : ''
    }).`;
  }
  if (status >= 500) {
    return `${prefix}Instabilidade temporária nos servidores do Google Gemini (HTTP ${status}).`;
  }
  if (status === 'TIMEOUT') {
    return `${prefix}Tempo limite excedido aguardando resposta da API Gemini.`;
  }
  if (status === 'PARSE_ERROR') {
    return `${prefix}Resposta da IA recebida fora do formato estruturado esperado.`;
  }
  return `${prefix}Falha na consulta Gemini (${status}${apiMessage ? `: ${apiMessage}` : ''}).`;
}

export function shouldSkipNonSearchRetryOn429(rawErrorText = '') {
  return !/(?:grounding|google_search|search)/i.test(String(rawErrorText || ''));
}

export function formatQuotaSummary(attempts = [], lastErrorDetail = '') {
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return lastErrorDetail || 'Não foi possível obter resposta estruturada do Gemini.';
  }

  const seenModels = new Map();
  for (const att of attempts) {
    if (!att?.model) continue;
    seenModels.set(att.model, att.status || 'ERRO');
  }
  const summaryList = Array.from(seenModels.entries())
    .map(([m, st]) => `${m} (${st})`)
    .join(', ');

  const all429 = attempts.every((a) => a.status === 429);
  const hasLimitZero = attempts.some((a) =>
    /limit:\s*0/i.test(String(a?.raw || a?.detail || ''))
  );

  if (all429 || hasLimitZero) {
    return `Cota da API Gemini esgotada ou sem limite liberado neste projeto Google AI Studio${
      hasLimitZero ? ' (limit: 0 detectado)' : ''
    }. Tentados: ${summaryList}. Verifique o plano/faturamento e cotas em aistudio.google.com.`;
  }

  return `${lastErrorDetail || 'Falha nos modelos Gemini 3+.'} Tentados: ${summaryList}.`;
}
