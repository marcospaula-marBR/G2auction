/**
 * Helper compartilhado para integração com a API Google Gemini nas funções serverless.
 * Resolve chaves de API de forma case-insensitive (ex: GEMINI_API_KEY, Gemini_API_Key, etc.),
 * extrai respostas filtrando tokens de raciocínio (thought: true) e formata diagnósticos seguros.
 */

const EXPLICIT_KEY_NAMES = [
  'GEMINI_API_KEY',
  'Gemini_API_Key',
  'GOOGLE_API_KEY',
  'GOOGLE_GEMINI_API_KEY',
  'VITE_GEMINI_API_KEY',
  'VITE_GOOGLE_API_KEY',
  'GEMINI_KEY',
];

function isValidApiKeyValue(raw) {
  const val = String(raw || '').trim();
  if (!val || val.length < 10) return false;
  if (/^(?:your_api_key|sua_chave|placeholder|undefined|null|<.*>)$/i.test(val)) return false;
  return true;
}

export function resolveGeminiApiKey(env = process.env) {
  if (!env || typeof env !== 'object') {
    return { apiKey: '', envVarName: null };
  }

  for (const keyName of EXPLICIT_KEY_NAMES) {
    if (Object.prototype.hasOwnProperty.call(env, keyName) && isValidApiKeyValue(env[keyName])) {
      return { apiKey: String(env[keyName]).trim(), envVarName: keyName };
    }
  }

  for (const [k, v] of Object.entries(env)) {
    if (/^(?:vite_)?(?:google_)?gemini.*key$/i.test(k) || /^(?:vite_)?google_api_key$/i.test(k)) {
      if (isValidApiKeyValue(v)) {
        return { apiKey: String(v).trim(), envVarName: k };
      }
    }
  }

  return { apiKey: '', envVarName: null };
}

export function getGeminiModelsToTry(env = process.env) {
  const envModel = String(env?.GEMINI_MODEL || env?.Gemini_Model || '').trim();
  const rawList = [
    envModel || 'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-2.5-flash-lite',
  ];
  return Array.from(new Set(rawList.filter(Boolean)));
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

export function formatGeminiError(status, rawErrorText = '', model = '') {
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

  if (status === 400) {
    return `${prefix}Requisição rejeitada pela API Gemini (HTTP 400${apiMessage ? `: ${apiMessage}` : ''}).`;
  }
  if (status === 401 || status === 403) {
    return `${prefix}Chave Gemini inválida, expirada ou sem permissão/faturamento habilitado (HTTP ${status}).`;
  }
  if (status === 404) {
    return `${prefix}Modelo Gemini não encontrado ou indisponível (HTTP 404).`;
  }
  if (status === 429) {
    return `${prefix}Limite de requisições/cota da API Gemini excedido temporariamente (HTTP 429).`;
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
