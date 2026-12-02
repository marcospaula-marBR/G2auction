/**
 * Endpoint Serverless: Leitura e Auditoria de Matrícula PDF via Gemini Multimodal
 * POST /api/analyze-matricula
 *
 * Extrai tamanho real da garagem (m² / categoria / dimensões / tipo), número de vagas,
 * andar confirmado, nº da matrícula, cartório e ônus/gravames, salvando diretamente
 * em `public.properties` no Supabase para uso imediato nos cards e filtros.
 */
import { createClient } from '@supabase/supabase-js';
import {
  resolveGeminiApiKey,
  discoverGeminiModels,
  isTerminalAuthError,
  isThinkingConfigError,
  buildGemini3GenerationConfig,
  formatQuotaSummary,
  extractGeminiResponseText,
  extractJsonFromGeminiText,
  formatGeminiError,
} from './_geminiHelper.js';
import { checkAndConsumeTenantAiCredit } from './_tenantQuota.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PDF_BYTES = 4.2 * 1024 * 1024;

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

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function classifyGarageSizeCategory(garageAreaM2, parkingSpaces, rawCategory) {
  const valid = ['PEQUENA', 'MEDIA', 'GRANDE', 'DUPLA_OU_MAIS'];
  const upper = String(rawCategory || '').trim().toUpperCase();
  if (valid.includes(upper)) return upper;

  const area = Number(garageAreaM2);
  if (Number.isFinite(area) && area > 0) {
    if (area < 11) return 'PEQUENA';
    if (area < 15) return 'MEDIA';
    if (area <= 22) return 'GRANDE';
    return 'DUPLA_OU_MAIS';
  }

  const spaces = Number(parkingSpaces);
  if (Number.isFinite(spaces) && spaces >= 2) {
    return 'DUPLA_OU_MAIS';
  }
  return null;
}

export function validateAndDecodePdfBase64(pdfBase64) {
  const cleaned = String(pdfBase64 || '')
    .replace(/^data:application\/pdf(?:;[^;,]+)*;base64,/i, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned) {
    return { valid: false, error: 'Arquivo PDF vazio.' };
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0) {
    return { valid: false, error: 'Conteúdo Base64 inválido.' };
  }
  if (buf.length > MAX_PDF_BYTES) {
    return { valid: false, error: 'O PDF excede o limite de 4,2 MB para análise serverless.' };
  }
  const header = buf.subarray(0, 5).toString('ascii');
  if (!header.startsWith('%PDF')) {
    return { valid: false, error: 'O arquivo enviado não possui assinatura válida de PDF (%PDF).' };
  }
  return { valid: true, base64: cleaned, sizeBytes: buf.length };
}

function buildOfficialUrls({ source, sourcePropertyId, state, matriculaUrl, sourceUrl }) {
  const srcUpper = String(source || 'CAIXA').trim().toUpperCase();
  const cleanId = String(sourcePropertyId || '').replace(/\D/g, '');
  const uf = String(state || 'SP').trim().toUpperCase().slice(0, 2) || 'SP';

  let officialMatriculaUrl = null;
  if (matriculaUrl && /^https?:\/\//i.test(String(matriculaUrl))) {
    officialMatriculaUrl = String(matriculaUrl);
  } else if (srcUpper === 'CAIXA' && cleanId.length >= 5) {
    officialMatriculaUrl = `https://venda-imoveis.caixa.gov.br/editais/matricula/${uf}/${cleanId.padStart(13, '0')}.pdf`;
  }

  let officialPropertyPageUrl = sourceUrl || null;
  if (!officialPropertyPageUrl && srcUpper === 'CAIXA' && cleanId.length >= 5) {
    officialPropertyPageUrl = `https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnOrigem=index&hdnimovel=${cleanId}`;
  }

  return { officialMatriculaUrl, officialPropertyPageUrl };
}

async function callGeminiAnalyzeMatricula({
  apiKey,
  envContext,
  pdfBase64,
  fileName,
  deadlineMs = Date.now() + 42000,
}) {
  const discovery = await discoverGeminiModels(apiKey, process.env, envContext);
  if (!discovery.ok && discovery.authError) {
    return { ok: false, errorDetail: discovery.errorDetail };
  }
  const modelsToTry = discovery.models;
  let lastErrorDetail = null;
  const attempts = [];

  const prompt = `Você é um auditor sênior de cartório e engenharia imobiliária no Brasil.
Leia TODAS as páginas, descrições de unidade, frações ideais, boxes/vagas acessórias ou vinculadas e averbações desta Matrícula de Registro de Imóveis (arquivo: ${fileName || 'matricula.pdf'}).

Extraia com máxima precisão técnica, SEM inventar valores que não constem no documento:
1. Garagem / Box / Vaga de estacionamento: se há direito a vaga(s), quantidade exata de vagas, área privativa/comum específica da garagem em m² (quando informada na matrícula), dimensões lineares (ex: "2,40m x 4,80m" se houver), tipo (COBERTA, DESCOBERTA, DEMARCADA, INDETERMINADA, ROTATIVA ou PRIVATIVA) e detalhes completos (inclusive porte compatível / restrições).
2. Andar / Pavimento: confirme em qual andar/pavimento a unidade está localizada (0 para Térreo, número inteiro 1..60 para andares, 99 para Cobertura).
3. Identificação cartorial: número da matrícula, Cartório/CRI, área privativa do imóvel, área total e resumo objetivo de ônus, penhoras, hipotecas, alienações fiduciárias ou indisponibilidades ainda abertas (não canceladas).

RETORNE APENAS UM BLOCO JSON VÁLIDO (\`\`\`json ... \`\`\`) seguindo EXATAMENTE esta estrutura:
{
  "hasGarage": true,
  "parkingSpaces": 1,
  "garageAreaM2": 12.5,
  "garageDimensions": "2,50m x 5,00m ou null se não constar",
  "garageSizeCategory": "PEQUENA | MEDIA | GRANDE | DUPLA_OU_MAIS | NAO_INFORMADA",
  "garageType": "COBERTA | DESCOBERTA | DEMARCADA | INDETERMINADA | ROTATIVA | PRIVATIVA | null",
  "garageDetails": "Texto claro explicando a vaga na matrícula (número do box, localização, área exata, porte de carro, se é autônoma ou vinculada)",
  "floor": 4,
  "floorLabel": "4º andar",
  "floorDetails": "Texto citando onde consta o andar/pavimento na matrícula",
  "privateAreaM2": 67.17,
  "totalAreaM2": 112.2,
  "registrationNumber": "123.456",
  "registryOffice": "5º Oficial de Registro de Imóveis de São Paulo/SP",
  "encumbrancesSummary": ["Averbação/ônus em aberto 1 ou string informando sem ônus ativos relevantes"],
  "summary": "Parecer resumido de 2 frases da matrícula para investidor de leilão"
}`;

  for (const model of modelsToTry) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs < 4500) {
      if (attempts.length === 0) {
        lastErrorDetail = formatGeminiError('TIMEOUT', '', model);
        attempts.push({ model, status: 'TIMEOUT', detail: lastErrorDetail, raw: '' });
      }
      break;
    }

    const attemptTimeoutMs = Math.max(3000, Math.min(22000, remainingMs - 1000));
    const postGemini = (omitThinking) =>
      fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: 'application/pdf',
                      data: pdfBase64,
                    },
                  },
                  { text: prompt },
                ],
              },
            ],
            generationConfig: buildGemini3GenerationConfig({
              model,
              temperature: 0.1,
              maxOutputTokens: 3072,
              useSearch: false,
              omitThinking,
            }),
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
        continue;
      }

      const data = await resp.json();
      const rawText = extractGeminiResponseText(data);
      const parsed = extractJsonFromGeminiText(rawText);

      if (parsed && typeof parsed === 'object') {
        return { ok: true, parsed, modelUsed: model };
      }
      lastErrorDetail = formatGeminiError('PARSE_ERROR', rawText, model);
      attempts.push({ model, status: 'PARSE_ERROR', detail: lastErrorDetail, raw: '' });
    } catch (err) {
      const isAbort = err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''));
      const statusKey = isAbort ? 'TIMEOUT' : 'NETWORK';
      lastErrorDetail = isAbort
        ? formatGeminiError('TIMEOUT', '', model)
        : formatGeminiError('NETWORK', err?.message || 'Erro de conexão', model);
      attempts.push({ model, status: statusKey, detail: lastErrorDetail, raw: '' });
    }
  }

  return {
    ok: false,
    errorDetail: formatQuotaSummary(attempts, lastErrorDetail),
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use POST /api/analyze-matricula' });
  }

  const t0 = Date.now();

  try {
    const body = await readJsonBody(req);
    const propertyId = body?.propertyId ? String(body.propertyId).trim() : '';
    const tenantId = body?.tenantId ? String(body.tenantId).trim() : '';
    const source = String(body?.source || 'CAIXA').trim().toUpperCase();
    const sourcePropertyId = body?.sourcePropertyId ? String(body.sourcePropertyId).trim() : '';
    const state = String(body?.state || 'SP').trim().toUpperCase().slice(0, 2);
    const fileName = body?.fileName ? String(body.fileName).trim() : 'matricula.pdf';

    const { officialMatriculaUrl, officialPropertyPageUrl } = buildOfficialUrls({
      source,
      sourcePropertyId,
      state,
      matriculaUrl: body?.matriculaUrl,
      sourceUrl: body?.sourceUrl,
    });

    let validPdfBase64 = null;
    let resolvedUrlUsed = officialMatriculaUrl;

    if (body?.pdfBase64) {
      const check = validateAndDecodePdfBase64(body.pdfBase64);
      if (!check.valid) {
        return res.status(400).json({ ok: false, error: check.error, elapsedMs: Date.now() - t0 });
      }
      validPdfBase64 = check.base64;
    } else if (officialMatriculaUrl) {
      try {
        const pdfResp = await fetchWithTimeout(
          officialMatriculaUrl,
          { headers: { 'User-Agent': 'undici', Accept: 'application/pdf,*/*' } },
          12000
        );

        if (pdfResp.status === 401 || pdfResp.status === 403 || pdfResp.status === 429) {
          return res.status(200).json({
            ok: false,
            status: 'WAF_BLOCKED',
            httpStatus: pdfResp.status,
            requiresManualPdf: true,
            officialMatriculaUrl,
            officialPropertyPageUrl,
            message: `O banco bloqueou o download automático da matrícula em nuvem (HTTP ${pdfResp.status} / WAF). Baixe o PDF pelo seu navegador no botão abaixo e envie aqui para a IA analisar.`,
            elapsedMs: Date.now() - t0,
          });
        }

        if (pdfResp.status === 404) {
          return res.status(200).json({
            ok: false,
            status: 'NOT_FOUND',
            httpStatus: 404,
            requiresManualPdf: true,
            officialMatriculaUrl,
            officialPropertyPageUrl,
            message:
              'Matrícula PDF não localizada nesta URL direta (HTTP 404). Abra a página do imóvel para baixar o documento e envie o PDF abaixo.',
            elapsedMs: Date.now() - t0,
          });
        }

        if (!pdfResp.ok) {
          return res.status(200).json({
            ok: false,
            status: 'HTTP_ERROR',
            httpStatus: pdfResp.status,
            requiresManualPdf: true,
            officialMatriculaUrl,
            officialPropertyPageUrl,
            message: `Não foi possível baixar a matrícula automaticamente (HTTP ${pdfResp.status}). Faça o download no navegador e envie o arquivo PDF abaixo.`,
            elapsedMs: Date.now() - t0,
          });
        }

        const arrBuf = await pdfResp.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        const header = buf.subarray(0, 5).toString('ascii');
        if (!header.startsWith('%PDF')) {
          return res.status(200).json({
            ok: false,
            status: 'WAF_BLOCKED',
            requiresManualPdf: true,
            officialMatriculaUrl,
            officialPropertyPageUrl,
            message:
              'A resposta do servidor para a matrícula não é um PDF válido (possível CAPTCHA/WAF). Baixe o PDF no navegador e envie abaixo.',
            elapsedMs: Date.now() - t0,
          });
        }
        if (buf.length > MAX_PDF_BYTES) {
          return res.status(200).json({
            ok: false,
            status: 'FILE_TOO_LARGE',
            requiresManualPdf: true,
            officialMatriculaUrl,
            officialPropertyPageUrl,
            message: 'A matrícula ultrapassa o limite de 4,2 MB para leitura direta.',
            elapsedMs: Date.now() - t0,
          });
        }
        validPdfBase64 = buf.toString('base64');
      } catch (err) {
        return res.status(200).json({
          ok: false,
          status: 'NETWORK_ERROR',
          requiresManualPdf: true,
          officialMatriculaUrl,
          officialPropertyPageUrl,
          message: `Falha ao acessar a URL da matrícula (${err?.message || 'timeout'}). Baixe pelo navegador e envie o PDF abaixo.`,
          elapsedMs: Date.now() - t0,
        });
      }
    } else {
      return res.status(200).json({
        ok: false,
        status: 'URL_UNAVAILABLE',
        requiresManualPdf: true,
        officialMatriculaUrl: null,
        officialPropertyPageUrl,
        message:
          'Este banco não possui URL direta de matrícula cadastrada. Baixe a matrícula no portal oficial e envie o PDF abaixo.',
        elapsedMs: Date.now() - t0,
      });
    }

    const supabase = getSupabaseClient();
    const quotaCheck = await checkAndConsumeTenantAiCredit(supabase, {
      tenantId,
      feature: 'MATRICULA_AI',
      propertyId: propertyId || sourcePropertyId || null,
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

    const { apiKey: geminiApiKey, envVarName, looksLikeGoogleKey } = resolveGeminiApiKey();

    if (!geminiApiKey) {
      return res.status(500).json({
        ok: false,
        error: 'Nenhuma chave de API do Gemini configurada no servidor (ex: GEMINI_API_KEY ou Gemini_API_Key em Production na Vercel).',
        elapsedMs: Date.now() - t0,
      });
    }

    const aiRes = await callGeminiAnalyzeMatricula({
      apiKey: geminiApiKey,
      envContext: { envVarName, looksLikeGoogleKey },
      pdfBase64: validPdfBase64,
      fileName,
      deadlineMs: t0 + 42000,
    });

    if (!aiRes || !aiRes.ok || !aiRes.parsed) {
      return res.status(502).json({
        ok: false,
        error:
          aiRes?.errorDetail ||
          'O Gemini não conseguiu estruturar os dados deste PDF de matrícula. Verifique se o PDF está legível.',
        elapsedMs: Date.now() - t0,
      });
    }

    const parsed = aiRes.parsed;
    const parkingSpaces =
      parsed.parkingSpaces !== null && parsed.parkingSpaces !== undefined && parsed.parkingSpaces !== ''
        ? Math.max(0, Math.min(20, Math.round(Number(parsed.parkingSpaces))))
        : parsed.hasGarage === false
        ? 0
        : null;

    const rawGarea =
      parsed.garageAreaM2 !== null && parsed.garageAreaM2 !== undefined && parsed.garageAreaM2 !== ''
        ? Number(parsed.garageAreaM2)
        : null;
    const garageAreaM2 =
      rawGarea !== null && Number.isFinite(rawGarea) && rawGarea >= 3 && rawGarea <= 200
        ? Math.round(rawGarea * 100) / 100
        : null;

    const garageSizeCategory = classifyGarageSizeCategory(
      garageAreaM2,
      parkingSpaces,
      parsed.garageSizeCategory
    );

    const floorNumRaw =
      parsed.floor !== null && parsed.floor !== undefined && parsed.floor !== ''
        ? Number(parsed.floor)
        : null;
    const floorNum =
      floorNumRaw !== null && Number.isFinite(floorNumRaw) && floorNumRaw >= 0 && floorNumRaw <= 99
        ? Math.round(floorNumRaw)
        : null;

    const floorLabel =
      parsed.floorLabel && String(parsed.floorLabel).trim()
        ? String(parsed.floorLabel).trim()
        : floorNum !== null
        ? floorNum === 0
          ? 'Térreo'
          : floorNum >= 99
          ? 'Cobertura'
          : `${floorNum}º andar`
        : null;

    const analysis = {
      hasGarage: parsed.hasGarage ?? (parkingSpaces !== null ? parkingSpaces > 0 : null),
      parkingSpaces,
      garageAreaM2,
      garageDimensions: parsed.garageDimensions ? String(parsed.garageDimensions).trim() : null,
      garageSizeCategory: garageSizeCategory || 'NAO_INFORMADA',
      garageType: parsed.garageType ? String(parsed.garageType).trim().toUpperCase() : null,
      garageDetails: parsed.garageDetails ? String(parsed.garageDetails).trim() : null,
      floor: floorNum,
      floorLabel,
      floorDetails: parsed.floorDetails ? String(parsed.floorDetails).trim() : null,
      privateAreaM2:
        parsed.privateAreaM2 && Number(parsed.privateAreaM2) > 0 ? Number(parsed.privateAreaM2) : null,
      totalAreaM2:
        parsed.totalAreaM2 && Number(parsed.totalAreaM2) > 0 ? Number(parsed.totalAreaM2) : null,
      registrationNumber: parsed.registrationNumber ? String(parsed.registrationNumber).trim() : null,
      registryOffice: parsed.registryOffice ? String(parsed.registryOffice).trim() : null,
      encumbrancesSummary: Array.isArray(parsed.encumbrancesSummary)
        ? parsed.encumbrancesSummary.map((x) => String(x)).slice(0, 8)
        : [],
      summary: parsed.summary ? String(parsed.summary).trim() : '',
    };

    const nowIso = new Date().toISOString();
    const updatedFields = {
      ...(parkingSpaces !== null ? { parking_spaces: parkingSpaces } : {}),
      ...(garageAreaM2 !== null ? { garage_area_m2: garageAreaM2 } : {}),
      ...(garageSizeCategory ? { garage_size_category: garageSizeCategory } : {}),
      ...(analysis.garageType && analysis.garageType !== 'NULL' ? { garage_type: analysis.garageType } : {}),
      ...(analysis.garageDetails ? { garage_details: analysis.garageDetails.slice(0, 800) } : {}),
      ...(floorNum !== null ? { floor: floorNum } : {}),
      ...(floorLabel ? { floor_label: floorLabel } : {}),
      ...(analysis.registrationNumber ? { registration_number: analysis.registrationNumber } : {}),
      ...(analysis.registryOffice ? { registry_office: analysis.registryOffice } : {}),
      ...(resolvedUrlUsed ? { matricula_url: resolvedUrlUsed } : {}),
      matricula_analyzed_at: nowIso,
      updated_at: nowIso,
    };

    let savedToDatabase = false;
    if (supabase && (UUID_REGEX.test(propertyId) || sourcePropertyId)) {
      try {
        let queryExisting = supabase.from('properties').select('id, raw_detail_data');
        if (UUID_REGEX.test(propertyId)) {
          queryExisting = queryExisting.eq('id', propertyId);
        } else {
          queryExisting = queryExisting.eq('source', source).eq('source_property_id', sourcePropertyId);
        }
        const { data: existingRow } = await queryExisting.maybeSingle();

        if (existingRow?.id) {
          const prevDetail =
            existingRow.raw_detail_data && typeof existingRow.raw_detail_data === 'object'
              ? existingRow.raw_detail_data
              : {};
          const { error: updErr } = await supabase
            .from('properties')
            .update({
              ...updatedFields,
              raw_detail_data: {
                ...prevDetail,
                matriculaAiAnalysis: {
                  ...analysis,
                  modelUsed: aiRes.modelUsed,
                  analyzedAt: nowIso,
                  fileName,
                },
              },
            })
            .eq('id', existingRow.id);

          if (!updErr) {
            savedToDatabase = true;
          }
        }
      } catch {
        // segue retornando a análise ao usuário
      }
    }

    return res.status(200).json({
      ok: true,
      savedToDatabase,
      modelUsed: aiRes.modelUsed,
      analysis,
      updatedFields,
      quota: quotaCheck?.quota || null,
      elapsedMs: Date.now() - t0,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Erro interno ao analisar matrícula PDF.',
      elapsedMs: Date.now() - t0,
    });
  }
}
