import { supabase } from '../lib/supabaseClient';

export interface TenantMemberRecord {
  id: string;
  tenant_id: string;
  user_id: string;
  role: 'superadmin' | 'tenant_admin' | 'partner' | 'investor';
  status: 'ACTIVE' | 'BLOCKED';
  email: string | null;
  full_name: string | null;
  phone: string | null;
  terms_version: string | null;
  terms_accepted_at: string | null;
  privacy_accepted_at: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at?: string;
}

export interface TenantMembersSummary {
  total: number;
  active: number;
  blocked: number;
  withConsent: number;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // ignore
    }
  }
  return headers;
}

export async function fetchTenantMembers(tenantId: string): Promise<{
  ok: boolean;
  items: TenantMemberRecord[];
  summary: TenantMembersSummary;
  error?: string;
}> {
  try {
    const headers = await getBearerHeaders();
    const resp = await fetch(
      `/api/location-intelligence?action=tenant-users&tenantId=${encodeURIComponent(tenantId)}`,
      { method: 'GET', headers }
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json?.ok) {
      return {
        ok: false,
        items: [],
        summary: { total: 0, active: 0, blocked: 0, withConsent: 0 },
        error: json?.error || `Falha HTTP ${resp.status}`,
      };
    }
    return {
      ok: true,
      items: Array.isArray(json.items) ? json.items : [],
      summary: json.summary || { total: 0, active: 0, blocked: 0, withConsent: 0 },
    };
  } catch (err: any) {
    return {
      ok: false,
      items: [],
      summary: { total: 0, active: 0, blocked: 0, withConsent: 0 },
      error: err?.message || 'Erro de rede ao carregar usuários da empresa.',
    };
  }
}

export async function updateTenantMemberStatus(
  tenantId: string,
  memberId: string,
  status: 'ACTIVE' | 'BLOCKED'
): Promise<{ ok: boolean; item?: TenantMemberRecord; error?: string }> {
  try {
    const headers = await getBearerHeaders();
    const resp = await fetch('/api/location-intelligence?action=tenant-users', {
      method: 'POST',
      headers,
      body: JSON.stringify({ op: 'set-status', tenantId, memberId, status }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json?.ok) {
      return { ok: false, error: json?.error || `Falha HTTP ${resp.status}` };
    }
    return { ok: true, item: json.item };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro de rede ao atualizar status.' };
  }
}

export async function updateTenantMemberRole(
  tenantId: string,
  memberId: string,
  role: 'investor' | 'partner'
): Promise<{ ok: boolean; item?: TenantMemberRecord; error?: string }> {
  try {
    const headers = await getBearerHeaders();
    const resp = await fetch('/api/location-intelligence?action=tenant-users', {
      method: 'POST',
      headers,
      body: JSON.stringify({ op: 'set-role', tenantId, memberId, role }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json?.ok) {
      return { ok: false, error: json?.error || `Falha HTTP ${resp.status}` };
    }
    return { ok: true, item: json.item };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro de rede ao atualizar perfil.' };
  }
}
