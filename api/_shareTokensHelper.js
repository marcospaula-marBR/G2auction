/**
 * Helper interno (prefixo `_` — NÃO conta como Serverless Function separada na Vercel).
 * Gerenciamento e validação server-side de links protegidos (`public.share_tokens`),
 * ideal para divulgação em cursos e bloqueio anti-viralização inclusive em aba anônima.
 */
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getEnvCaseInsensitive(name) {
  if (process.env[name]) return process.env[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === lower && v) return v;
  }
  return '';
}

function getSupabaseAdminConfig() {
  const url = (
    getEnvCaseInsensitive('SUPABASE_URL') ||
    getEnvCaseInsensitive('VITE_SUPABASE_URL') ||
    ''
  ).trim();
  const serviceRoleKey = (getEnvCaseInsensitive('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  const anonKey = (
    getEnvCaseInsensitive('SUPABASE_ANON_KEY') ||
    getEnvCaseInsensitive('VITE_SUPABASE_ANON_KEY') ||
    ''
  ).trim();
  return { url, serviceRoleKey, anonKey };
}

function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractQueryParam(req, name) {
  const direct = req.query?.[name];
  if (typeof direct === 'string') return direct.trim();
  if (Array.isArray(direct) && direct[0]) return String(direct[0]).trim();
  if (typeof req.url === 'string') {
    try {
      const u = new URL(req.url, 'https://local.invalid');
      return (u.searchParams.get(name) || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

function computeVisitorHash(req) {
  const headers = req?.headers || {};
  const xff = String(headers['x-forwarded-for'] || headers['X-Forwarded-For'] || '').split(',')[0].trim();
  const realIp = String(headers['x-real-ip'] || req?.socket?.remoteAddress || 'anon').trim();
  const ip = xff || realIp || 'anon';
  const ua = String(headers['user-agent'] || '').slice(0, 140);
  return crypto
    .createHash('sha256')
    .update(`${ip}|${ua}`)
    .digest('hex')
    .slice(0, 24);
}

async function authenticateManagerRequest(req, supabaseUrl, serviceRoleKey) {
  const headers = req?.headers || {};
  const adminSecretEnv = (
    getEnvCaseInsensitive('ADMIN_SECRET_KEY') ||
    getEnvCaseInsensitive('ADMIN_SECRET')
  ).trim();
  const providedSecret = String(headers['x-admin-secret'] || headers['X-Admin-Secret'] || '').trim();

  if (adminSecretEnv && providedSecret && safeEqualStrings(providedSecret, adminSecretEnv)) {
    return { ok: true, status: 200, actor: 'admin_secret', userId: null };
  }

  const authHeader = String(headers.authorization || headers.Authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch && supabaseUrl && serviceRoleKey) {
    const jwt = bearerMatch[1].trim();
    if (jwt) {
      try {
        const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
          method: 'GET',
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${jwt}`,
          },
        });
        if (userResp.ok) {
          const sbUser = await userResp.json();
          if (sbUser?.id) {
            const memberResp = await fetch(
              `${supabaseUrl}/rest/v1/tenant_members?select=role&user_id=eq.${encodeURIComponent(
                sbUser.id
              )}&role=in.(superadmin,tenant_admin)&limit=1`,
              {
                method: 'GET',
                headers: {
                  apikey: serviceRoleKey,
                  Authorization: `Bearer ${serviceRoleKey}`,
                },
              }
            );
            if (memberResp.ok) {
              const members = await memberResp.json();
              if (Array.isArray(members) && members.length > 0) {
                return {
                  ok: true,
                  status: 200,
                  actor: 'manager_jwt',
                  userId: sbUser.id,
                };
              }
            }
            const meta = sbUser.user_metadata || {};
            const appMeta = sbUser.app_metadata || {};
            if (
              meta.is_manager === true ||
              appMeta.role === 'superadmin' ||
              appMeta.role === 'tenant_admin'
            ) {
              return {
                ok: true,
                status: 200,
                actor: 'manager_metadata',
                userId: sbUser.id,
              };
            }
            return {
              ok: false,
              status: 403,
              error: 'Apenas administradores/gestores podem criar ou revogar links controlados.',
            };
          }
        }
      } catch {
        // segue para 401
      }
    }
  }

  return {
    ok: false,
    status: 401,
    error: 'Faça login como administrador/gestor para gerenciar links de divulgação.',
  };
}

export async function handleShareTokens(req, res, body = {}) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  const { url, serviceRoleKey, anonKey } = getSupabaseAdminConfig();
  if (!url || (!serviceRoleKey && !anonKey)) {
    return res.status(503).json({
      ok: false,
      error: 'Configuração do Supabase ausente no servidor.',
    });
  }

  const op = String(body?.op || extractQueryParam(req, 'op') || 'validate').toLowerCase();

  // 1. VALIDAÇÃO PÚBLICA DE TOKEN (não exige login; funciona em aba anônima)
  if (op === 'validate') {
    const token = String(body?.token || extractQueryParam(req, 'token') || '').trim();
    if (!token) {
      return res.status(400).json({ ok: false, reason: 'NOT_FOUND', error: 'Token ausente.' });
    }

    const client = createClient(url, serviceRoleKey || anonKey, {
      auth: { persistSession: false },
    });

    const visitorHash = computeVisitorHash(req);
    const { data, error } = await client.rpc('redeem_share_token', {
      p_token: token,
      p_visitor_hash: visitorHash,
    });

    if (error) {
      return res.status(500).json({
        ok: false,
        reason: 'ERROR',
        error: error.message || 'Erro ao validar token.',
      });
    }

    const r = data || {};
    return res.status(200).json({
      ok: Boolean(r.ok),
      reason: r.reason || (r.ok ? 'VALID' : 'NOT_FOUND'),
      token: r.token || token,
      tenantSlug: r.tenant_slug || null,
      scope: r.scope || null,
      label: r.label || null,
      propertyId: r.property_id || null,
      trialDays: r.trial_days ?? null,
      expiresAt: r.expires_at || null,
      revokedAt: r.revoked_at || null,
      maxViews: r.max_views ?? null,
      viewsCount: r.views_count ?? null,
      uniqueVisitorsCount: r.unique_visitors_count ?? null,
    });
  }

  // 2. OPERAÇÕES ADMINISTRATIVAS (create / list / revoke / reactivate)
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Use POST para operações administrativas de tokens.' });
  }

  if (!serviceRoleKey) {
    return res.status(503).json({
      ok: false,
      error: 'SUPABASE_SERVICE_ROLE_KEY necessária no servidor para gerenciar tokens.',
    });
  }

  const auth = await authenticateManagerRequest(req, url, serviceRoleKey);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }

  const adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false },
  });

  if (op === 'create') {
    const tenantSlug = String(body?.tenantSlug || 'whitelabel').trim().toLowerCase() || 'whitelabel';
    const rawTenantId = String(body?.tenantId || '').trim();
    let verifiedTenantId = null;

    if (UUID_REGEX.test(rawTenantId)) {
      const { data: tRow } = await adminClient
        .from('tenants')
        .select('id')
        .eq('id', rawTenantId)
        .maybeSingle();
      if (tRow?.id) verifiedTenantId = tRow.id;
    }
    if (!verifiedTenantId && tenantSlug) {
      const { data: tBySlug } = await adminClient
        .from('tenants')
        .select('id')
        .eq('slug', tenantSlug)
        .maybeSingle();
      if (tBySlug?.id) verifiedTenantId = tBySlug.id;
    }

    const allowedScopes = new Set(['TENANT_DEMO', 'PROPERTY', 'COURSE_CAMPAIGN', 'PLANS']);
    const scope = allowedScopes.has(String(body?.scope || '').toUpperCase())
      ? String(body.scope).toUpperCase()
      : 'TENANT_DEMO';

    const label = body?.label ? String(body.label).trim().slice(0, 120) : null;
    const propertyId = body?.propertyId ? String(body.propertyId).trim().slice(0, 120) : null;

    const rawExpHours = body?.expiresInHours;
    const expiresInHours =
      rawExpHours === null || rawExpHours === undefined || rawExpHours === ''
        ? null
        : Number(rawExpHours);
    const expiresAt =
      Number.isFinite(expiresInHours) && expiresInHours > 0
        ? new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString()
        : null;

    const rawMaxViews = body?.maxViews;
    const parsedMax =
      rawMaxViews === null || rawMaxViews === undefined || rawMaxViews === ''
        ? null
        : Math.max(1, Math.floor(Number(rawMaxViews)));
    const maxViews = parsedMax && Number.isFinite(parsedMax) ? parsedMax : null;

    const rawTrialDays = body?.trialDays;
    const parsedTrial =
      rawTrialDays === null || rawTrialDays === undefined || rawTrialDays === ''
        ? null
        : Math.max(1, Math.floor(Number(rawTrialDays)));
    const trialDays = parsedTrial && Number.isFinite(parsedTrial) ? parsedTrial : null;

    const token = crypto.randomBytes(9).toString('base64url');

    const { data: inserted, error } = await adminClient
      .from('share_tokens')
      .insert({
        token,
        tenant_id: verifiedTenantId,
        tenant_slug: tenantSlug,
        scope,
        label,
        property_id: propertyId,
        trial_days: trialDays,
        expires_at: expiresAt,
        max_views: maxViews,
        created_by: auth.userId || null,
      })
      .select('*')
      .single();

    if (error) {
      return res.status(500).json({ ok: false, error: error.message || 'Falha ao criar link protegido.' });
    }

    return res.status(200).json({ ok: true, item: inserted });
  }

  if (op === 'list') {
    const tenantSlug = body?.tenantSlug ? String(body.tenantSlug).trim().toLowerCase() : '';
    let q = adminClient
      .from('share_tokens')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (tenantSlug) {
      q = q.eq('tenant_slug', tenantSlug);
    }
    const { data, error } = await q;
    if (error) {
      return res.status(500).json({ ok: false, error: error.message || 'Falha ao listar links.' });
    }
    return res.status(200).json({ ok: true, items: data || [] });
  }

  if (op === 'revoke') {
    const id = body?.id ? String(body.id).trim() : '';
    const token = body?.token ? String(body.token).trim() : '';
    if (!id && !token) {
      return res.status(400).json({ ok: false, error: 'Informe id ou token para revogar.' });
    }
    let q = adminClient
      .from('share_tokens')
      .update({ revoked: true, revoked_at: new Date().toISOString() });
    q = id ? q.eq('id', id) : q.eq('token', token);
    const { data, error } = await q.select('*').maybeSingle();
    if (error) {
      return res.status(500).json({ ok: false, error: error.message || 'Falha ao revogar link.' });
    }
    return res.status(200).json({ ok: true, item: data });
  }

  if (op === 'reactivate') {
    const id = body?.id ? String(body.id).trim() : '';
    const token = body?.token ? String(body.token).trim() : '';
    if (!id && !token) {
      return res.status(400).json({ ok: false, error: 'Informe id ou token para reativar.' });
    }
    const patch = { revoked: false, revoked_at: null };
    const extendHours = Number(body?.extendHours || 0);
    if (Number.isFinite(extendHours) && extendHours > 0) {
      patch.expires_at = new Date(Date.now() + extendHours * 3600 * 1000).toISOString();
    }
    let q = adminClient.from('share_tokens').update(patch);
    q = id ? q.eq('id', id) : q.eq('token', token);
    const { data, error } = await q.select('*').maybeSingle();
    if (error) {
      return res.status(500).json({ ok: false, error: error.message || 'Falha ao reativar link.' });
    }
    return res.status(200).json({ ok: true, item: data });
  }

  return res.status(400).json({ ok: false, error: `Operação inválida: ${op}` });
}
