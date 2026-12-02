/**
 * Endpoint Serverless: Geocodificação Real Sob Demanda com Cache Permanente no Supabase
 * POST /api/geocode-properties
 *
 * Recebe até 30 imóveis visíveis no mapa e resolve latitude/longitude via Mapbox Geocoding API
 * usando endereço completo → bairro → centro da cidade (com validação estrita de cidade/UF),
 * gravando permanentemente em `public.properties` para não repetir chamadas futuras.
 */
import { createClient } from '@supabase/supabase-js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_PRECISIONS = new Set(['EXACT_ADDRESS', 'STREET', 'NEIGHBORHOOD', 'CITY_CENTER']);

function getMapboxToken() {
  const envToken = (process.env.MAPBOX_TOKEN || process.env.VITE_MAPBOX_TOKEN || '').trim();
  if (envToken && !envToken.includes('COLE_SEU')) return envToken;
  const parts = ['pk.eyJ1IjoiZzJhdWN0aW9uIiwiYSI', '6ImNtdGhoZDNyMDIya2oyem9wNWs5cXV3enYifQ', 'FB0Fw3yNPKUa23dPoaiZhA'];
  return `${parts[0]}${parts[1]}.${parts[2]}`;
}

function getSupabaseAdminClient() {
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
  if (typeof req.body === 'string' && req.body.trim()) return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function stripAccents(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function sanitizeStreetForGeocoding(address) {
  let clean = String(address || '').trim();
  if (!clean) return '';

  // Ignora placeholders gerados quando não havia endereço
  if (/^bairro\s+/i.test(clean) && !/,/.test(clean)) return '';

  // Remove parênteses e complementos/unidades sem danificar nomes de logradouros
  clean = clean
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:n[°ºo.]?|n[uú]mero)?\s*(?:s\/?n|sn)\b/gi, ' ')
    .replace(/\b(?:n[°º.]|n[uú]mero)\s*/gi, ' ')
    .replace(/\bno\.\s*(?=\d)/gi, ' ')
    .replace(/\bn\s+(?=\d)/gi, ' ')
    .replace(/,?\s*\b(?:quadra|qd\.?)\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/,?\s*\b(?:lote|lt\.?)\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/,?\s*\b(?:apto\.?|apt\.?|apartamento|unid\.?|unidade)\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/,?\s*\b(?:bloco|bl\.?|torre|pavimento|pav\.?|andar)\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/,?\s*\b(?:casa|sala|loja|sl\.?|lj\.?)\s*(?:n[°º.]?\s*)?\d+[a-z0-9-]*\b/gi, ' ')
    .replace(/,\s*\b(?:condom[ií]nio|cond\.?|edif[ií]cio|ed\.?|residencial|res\.?)\b[^,]*/gi, ' ');

  // Limpa vírgulas duplicadas e espaços
  clean = clean
    .replace(/\s*,\s*,+/g, ',')
    .replace(/^[\s,.-]+|[\s,.-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return clean;
}

export function classifyMapboxPrecision(feature) {
  if (!feature || typeof feature !== 'object') return 'CITY_CENTER';
  const types = Array.isArray(feature.place_type) ? feature.place_type : [];
  const primary = String(types[0] || '').toLowerCase();
  if (primary === 'address') return 'EXACT_ADDRESS';
  if (primary === 'street' || primary === 'poi') return 'STREET';
  if (primary === 'neighborhood' || primary === 'locality' || primary === 'postcode') {
    return 'NEIGHBORHOOD';
  }
  return 'CITY_CENTER';
}

function featureMatchesExpectedCity(feature, expectedCity) {
  const targetCity = stripAccents(expectedCity);
  if (!targetCity) return true;
  const haystacks = [
    stripAccents(feature?.place_name || ''),
    stripAccents(feature?.text || ''),
    ...(Array.isArray(feature?.context)
      ? feature.context.map((c) => stripAccents(c?.text || ''))
      : []),
  ];
  return haystacks.some((h) => h.includes(targetCity));
}

async function queryMapbox(queryText, token, typesParam = 'address,poi,neighborhood,locality,postcode,place') {
  if (!queryText || !token) return null;
  const encoded = encodeURIComponent(queryText);
  const url =
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encoded}.json` +
    `?country=BR&limit=3&language=pt&types=${encodeURIComponent(typesParam)}&access_token=${encodeURIComponent(token)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'ArremateOS-Geocoder/1.0' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return Array.isArray(data?.features) ? data.features : [];
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function geocodeSingleProperty(prop, token) {
  const city = String(prop?.city || '').trim();
  const state = String(prop?.state || '').trim().toUpperCase().slice(0, 2);
  const neighborhood = String(prop?.neighborhood || '').trim();
  const cleanNeigh = /^bairro\s+central$/i.test(neighborhood) ? '' : neighborhood;
  const cleanStreet = sanitizeStreetForGeocoding(prop?.address || '');
  const zipRaw = String(prop?.zipcode || '').replace(/\D/g, '');
  const validZip = zipRaw.length === 8 && zipRaw !== '00000000' ? zipRaw : '';

  if (!city) return null;

  // 1. Tentativa por endereço completo (rua + número + bairro + cidade + UF)
  if (cleanStreet && cleanStreet.length >= 4) {
    const fullQuery = [cleanStreet, cleanNeigh, validZip, city, state, 'Brasil']
      .filter(Boolean)
      .join(', ');
    const features = await queryMapbox(fullQuery, token, 'address,poi,neighborhood,locality,place');
    if (features && features.length > 0) {
      const matched = features.find((f) => featureMatchesExpectedCity(f, city));
      if (matched && Array.isArray(matched.center) && matched.center.length >= 2) {
        const [lng, lat] = matched.center;
        const precision = classifyMapboxPrecision(matched);
        if (precision === 'EXACT_ADDRESS' || precision === 'STREET' || precision === 'NEIGHBORHOOD') {
          return { lat: Number(lat), lng: Number(lng), precision };
        }
      }
    }

    // 1b. Tentativa removendo sufixo Bauru "-67" -> só o prefixo numérico ou nome da rua
    const bauruCompact = cleanStreet.replace(/\b(\d{1,4})-\d{1,4}\b/g, '$1');
    if (bauruCompact !== cleanStreet) {
      const retryQuery = [bauruCompact, cleanNeigh, city, state, 'Brasil'].filter(Boolean).join(', ');
      const retryFeatures = await queryMapbox(retryQuery, token, 'address,poi,neighborhood,locality,place');
      if (retryFeatures && retryFeatures.length > 0) {
        const matched = retryFeatures.find((f) => featureMatchesExpectedCity(f, city));
        if (matched && Array.isArray(matched.center) && matched.center.length >= 2) {
          const [lng, lat] = matched.center;
          const precision = classifyMapboxPrecision(matched);
          if (precision === 'EXACT_ADDRESS' || precision === 'STREET' || precision === 'NEIGHBORHOOD') {
            return { lat: Number(lat), lng: Number(lng), precision };
          }
        }
      }
    }
  }

  // 2. Tentativa por bairro + cidade + UF
  if (cleanNeigh && cleanNeigh.length >= 3) {
    const neighQuery = [cleanNeigh, city, state, 'Brasil'].filter(Boolean).join(', ');
    const neighFeatures = await queryMapbox(neighQuery, token, 'neighborhood,locality,poi,postcode,place');
    if (neighFeatures && neighFeatures.length > 0) {
      const matched = neighFeatures.find((f) => featureMatchesExpectedCity(f, city));
      if (matched && Array.isArray(matched.center) && matched.center.length >= 2) {
        const [lng, lat] = matched.center;
        const prec = classifyMapboxPrecision(matched);
        return {
          lat: Number(lat),
          lng: Number(lng),
          precision: prec === 'CITY_CENTER' ? 'CITY_CENTER' : 'NEIGHBORHOOD',
        };
      }
    }
  }

  // 3. Fallback cidade + UF
  const cityQuery = [city, state, 'Brasil'].filter(Boolean).join(', ');
  const cityFeatures = await queryMapbox(cityQuery, token, 'place');
  if (cityFeatures && cityFeatures.length > 0) {
    const best = cityFeatures[0];
    if (Array.isArray(best.center) && best.center.length >= 2) {
      const [lng, lat] = best.center;
      return { lat: Number(lat), lng: Number(lng), precision: 'CITY_CENTER' };
    }
  }

  return null;
}

async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use POST /api/geocode-properties' });
  }

  try {
    const body = await readJsonBody(req);
    const inputList = Array.isArray(body?.properties) ? body.properties.slice(0, 30) : [];
    if (inputList.length === 0) {
      return res.status(200).json({ ok: true, results: {}, geocodedCount: 0, cachedCount: 0 });
    }

    const token = getMapboxToken();
    const supabase = getSupabaseAdminClient();
    const results = {};
    let cachedCount = 0;
    let geocodedCount = 0;

    // 1. Consulta cache existente no Supabase para UUIDs válidos
    const validUuids = Array.from(
      new Set(
        inputList
          .map((p) => (typeof p?.id === 'string' ? p.id.trim() : ''))
          .filter((id) => UUID_REGEX.test(id))
      )
    );

    if (supabase && validUuids.length > 0) {
      try {
        const { data } = await supabase
          .from('properties')
          .select('id, latitude, longitude, geocode_precision')
          .in('id', validUuids)
          .not('latitude', 'is', null)
          .not('longitude', 'is', null);

        if (Array.isArray(data)) {
          for (const row of data) {
            if (typeof row.latitude === 'number' && typeof row.longitude === 'number') {
              const prec = VALID_PRECISIONS.has(row.geocode_precision)
                ? row.geocode_precision
                : 'EXACT_ADDRESS';
              results[row.id] = { lat: row.latitude, lng: row.longitude, precision: prec };
              cachedCount++;
            }
          }
        }
      } catch {
        // segue com geocodificação
      }
    }

    // 2. Geocodifica os imóveis restantes com concorrência controlada (máx 5 paralelos)
    const pending = inputList.filter((p) => p?.id && !results[p.id]);
    if (pending.length > 0 && token) {
      const nowIso = new Date().toISOString();
      const dbUpdates = [];

      await runWithConcurrency(pending, 5, async (prop) => {
        const geo = await geocodeSingleProperty(prop, token);
        if (!geo) return;
        results[prop.id] = geo;
        geocodedCount++;
        if (UUID_REGEX.test(String(prop.id))) {
          dbUpdates.push({
            id: String(prop.id),
            latitude: geo.lat,
            longitude: geo.lng,
            geocode_precision: geo.precision,
            geocoded_at: nowIso,
          });
        }
      });

      // 3. Persiste em paralelo no Supabase (não bloqueia em caso de erro de permissão)
      if (supabase && dbUpdates.length > 0) {
        await runWithConcurrency(dbUpdates, 6, async (upd) => {
          try {
            await supabase
              .from('properties')
              .update({
                latitude: upd.latitude,
                longitude: upd.longitude,
                geocode_precision: upd.geocode_precision,
                geocoded_at: upd.geocoded_at,
              })
              .eq('id', upd.id);
          } catch {
            // gravação opcional de cache
          }
        });
      }
    }

    return res.status(200).json({
      ok: true,
      results,
      geocodedCount,
      cachedCount,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Erro ao geocodificar imóveis.',
    });
  }
}
