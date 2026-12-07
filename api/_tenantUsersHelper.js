/**
 * Helper interno (prefixo `_` — NÃO conta como Serverless Function separada na Vercel).
 * Gestão multi-tenant de clientes/usuários finais (`public.tenant_members`)
 * para que o Licenciado White-Label (`tenant_admin`) e o `superadmin` possam
 * visualizar aceites LGPD e bloquear/reativar acessos de sua base.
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
  return { url, serviceRoleKey };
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

/**
 * Regra pura de autorização multi-tenant (exportada para testes unitários).
 * - `superadmin` pode gerenciar qualquer membro de qualquer empresa.
 * - `tenant_admin` só pode gerenciar membros (`investor` / `partner`) do próprio `tenantId`,
 *   nunca alterando `superadmin` ou outro `tenant_admin`, nem promovendo alguém a admin.
 */
export function canActorManageTenantMember({
  actorRolesForTargetTenant = [],
  isSuperadmin = false,
  targetRole = 'investor',
  nextRole = null,
  sameTenant = true,
} = {}) {
  if (isSuperadmin) {
    return { allowed: true };
  }
  if (!sameTenant) {
    return { allowed: false, reason: 'CROSS_TENANT_FORBIDDEN' };
  }
  const roles = Array.isArray(actorRolesForTargetTenant) ? actorRolesForTargetTenant : [];
  if (!roles.includes('tenant_admin')) {
    return { allowed: false, reason: 'NOT_TENANT_ADMIN' };
  }
  if (['superadmin', 'tenant_admin'].includes(String(targetRole || '').toLowerCase())) {
    return { allowed: false, reason: 'CANNOT_MODIFY_ADMIN' };
  }
  if (nextRole && ['superadmin', 'tenant_admin'].includes(String(nextRole || '').toLowerCase())) {
    return { allowed: false, reason: 'CANNOT_PROMOTE_TO_ADMIN' };
  }
  return { allowed: true };
}

async function authenticateCaller(req, supabaseUrl, serviceRoleKey, targetTenantId) {
  const headers = req?.headers || {};
  const adminSecretEnv = (
    getEnvCaseInsensitive('ADMIN_SECRET_KEY') ||
    getEnvCaseInsensitive('ADMIN_SECRET')
  ).trim();
  const providedSecret = String(headers['x-admin-secret'] || headers['X-Admin-Secret'] || '').trim();

  if (adminSecretEnv && providedSecret && safeEqualStrings(providedSecret, adminSecretEnv)) {
    return { ok: true, status: 200, isSuperadmin: true, actorRolesForTargetTenant: ['superadmin'], userId: null };
  }

  const authHeader = String(headers.authorization || headers.Authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch || !supabaseUrl || !serviceRoleKey) {
    return {
      ok: false,
      status: 401,
      error: 'Autenticação necessária para gerenciar usuários da empresa.',
    };
  }

  const jwt = bearerMatch[1].trim();
  try {
    const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${jwt}`,
      },
    });
    if (!userResp.ok) {
      return { ok: false, status: 401, error: 'Sessão expirada ou inválida.' };
    }
    const sbUser = await userResp.json();
    if (!sbUser?.id) {
      return { ok: false, status: 401, error: 'Usuário autenticado não identificado.' };
    }

    const memberResp = await fetch(
      `${supabaseUrl}/rest/v1/tenant_members?select=tenant_id,role&user_id=eq.${encodeURIComponent(
        sbUser.id
      )}`,
      {
        method: 'GET',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      }
    );
    if (!memberResp.ok) {
      return { ok: false, status: 403, error: 'Não foi possível validar permissões de gestor.' };
    }

    const rows = await memberResp.json();
    const list = Array.isArray(rows) ? rows : [];
    const isSuperadmin = list.some((r) => r.role === 'superadmin');
    const actorRolesForTargetTenant = list
      .filter((r) => r.tenant_id === targetTenantId)
      .map((r) => String(r.role));

    if (!isSuperadmin && !actorRolesForTargetTenant.includes('tenant_admin')) {
      return {
        ok: false,
        status: 403,
        error: 'Acesso restrito ao administrador desta empresa White-Label ou superadmin.',
      };
    }

    return {
      ok: true,
      status: 200,
      isSuperadmin,
      actorRolesForTargetTenant,
      userId: sbUser.id,
    };
  } catch (err) {
    return { ok: false, status: 500, error: err?.message || 'Falha ao autenticar gestor.' };
  }
}

export async function handleTenantUsers(req, res, body = {}) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  const { url: supabaseUrl, serviceRoleKey } = getSupabaseAdminConfig();
  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(503).json({ ok: false, error: 'Supabase Service Role não configurado no servidor.' });
  }

  const targetTenantId = String(body?.tenantId || extractQueryParam(req, 'tenantId') || '').trim();
  if (!UUID_REGEX.test(targetTenantId)) {
    return res.status(400).json({ ok: false, error: 'Informe um tenantId UUID válido.' });
  }

  const auth = await authenticateCaller(req, supabaseUrl, serviceRoleKey, targetTenantId);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('tenant_members')
      .select(
        'id, tenant_id, user_id, role, status, email, full_name, phone, terms_version, terms_accepted_at, privacy_accepted_at, last_seen_at, created_at, updated_at'
      )
      .eq('tenant_id', targetTenantId)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      return res.status(500).json({ ok: false, error: error.message || 'Erro ao listar usuários da empresa.' });
    }

    const rows = Array.isArray(data) ? data : [];
    let enrichedCount = 0;
    const enrichedRows = [];
    for (const row of rows) {
      if ((!row.email || !row.full_name) && UUID_REGEX.test(String(row.user_id || '')) && enrichedCount < 25) {
        enrichedCount++;
        try {
          const { data: uData } = await supabase.auth.admin.getUserById(row.user_id);
          const u = uData?.user;
          if (u) {
            enrichedRows.push({
              ...row,
              email: row.email || u.email || null,
              full_name: row.full_name || u.user_metadata?.full_name || u.user_metadata?.name || null,
              phone: row.phone || u.user_metadata?.whatsapp || u.user_metadata?.phone || null,
            });
            continue;
          }
        } catch {
          // fallback para o registro original
        }
      }
      enrichedRows.push(row);
    }

    const active = enrichedRows.filter((r) => String(r.status || 'ACTIVE') === 'ACTIVE').length;
    const blocked = enrichedRows.filter((r) => String(r.status || 'ACTIVE') === 'BLOCKED').length;
    const withConsent = enrichedRows.filter((r) => Boolean(r.terms_accepted_at)).length;

    return res.status(200).json({
      ok: true,
      items: enrichedRows,
      summary: {
        total: enrichedRows.length,
        active,
        blocked,
        withConsent,
      },
    });
  }

  if (req.method === 'POST') {
    const op = String(body?.op || '').trim();
    const memberId = String(body?.memberId || '').trim();
    if (!UUID_REGEX.test(memberId)) {
      return res.status(400).json({ ok: false, error: 'memberId inválido.' });
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('tenant_members')
      .select('id, tenant_id, user_id, role, status')
      .eq('id', memberId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ ok: false, error: 'Usuário não encontrado neste ambiente.' });
    }

    const sameTenant = existing.tenant_id === targetTenantId;
    if (!sameTenant) {
      return res.status(403).json({ ok: false, error: 'Usuário não pertence à empresa selecionada.' });
    }

    if (op === 'set-status') {
      const nextStatus = String(body?.status || '').trim().toUpperCase();
      if (!['ACTIVE', 'BLOCKED'].includes(nextStatus)) {
        return res.status(400).json({ ok: false, error: 'Status inválido (use ACTIVE ou BLOCKED).' });
      }
      const perm = canActorManageTenantMember({
        actorRolesForTargetTenant: auth.actorRolesForTargetTenant,
        isSuperadmin: auth.isSuperadmin,
        targetRole: existing.role,
        sameTenant,
      });
      if (!perm.allowed) {
        return res.status(403).json({
          ok: false,
          error: 'Você não tem permissão para alterar o status de um administrador.',
        });
      }

      const { data: updated, error: updErr } = await supabase
        .from('tenant_members')
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('id', memberId)
        .eq('tenant_id', targetTenantId)
        .select('*')
        .single();

      if (updErr) {
        return res.status(500).json({ ok: false, error: updErr.message || 'Erro ao atualizar status.' });
      }
      return res.status(200).json({ ok: true, item: updated });
    }

    if (op === 'set-role') {
      const nextRole = String(body?.role || '').trim().toLowerCase();
      if (!['investor', 'partner', 'tenant_admin'].includes(nextRole)) {
        return res.status(400).json({ ok: false, error: 'Perfil inválido.' });
      }
      const perm = canActorManageTenantMember({
        actorRolesForTargetTenant: auth.actorRolesForTargetTenant,
        isSuperadmin: auth.isSuperadmin,
        targetRole: existing.role,
        nextRole,
        sameTenant,
      });
      if (!perm.allowed) {
        return res.status(403).json({
          ok: false,
          error: 'Sem permissão para alterar este perfil administrativo.',
        });
      }

      const { data: updated, error: updErr } = await supabase
        .from('tenant_members')
        .update({ role: nextRole, updated_at: new Date().toISOString() })
        .eq('id', memberId)
        .eq('tenant_id', targetTenantId)
        .select('*')
        .single();

      if (updErr) {
        return res.status(500).json({ ok: false, error: updErr.message || 'Erro ao atualizar perfil.' });
      }
      return res.status(200).json({ ok: true, item: updated });
    }

    return res.status(400).json({ ok: false, error: 'Operação inválida (use set-status ou set-role).' });
  }

  return res.status(405).json({ ok: false, error: 'Use GET ou POST para action=tenant-users.' });
}
