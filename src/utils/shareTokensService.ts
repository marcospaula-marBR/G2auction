import { supabase } from '../lib/supabaseClient';

export type ShareTokenScope = 'TENANT_DEMO' | 'PROPERTY' | 'COURSE_CAMPAIGN' | 'PLANS';

export interface ShareTokenRecord {
  id: string;
  token: string;
  tenant_id: string | null;
  tenant_slug: string;
  scope: ShareTokenScope;
  label: string | null;
  property_id: string | null;
  trial_days: number | null;
  expires_at: string | null;
  max_views: number | null;
  views_count: number;
  unique_visitors_count: number;
  revoked: boolean;
  revoked_at: string | null;
  last_accessed_at: string | null;
  created_at: string;
}

export interface ShareTokenValidationResult {
  ok: boolean;
  reason: 'VALID' | 'NOT_FOUND' | 'REVOKED' | 'EXPIRED' | 'MAX_VIEWS_REACHED' | 'ERROR';
  token: string;
  tenantSlug?: string | null;
  scope?: ShareTokenScope | null;
  label?: string | null;
  propertyId?: string | null;
  trialDays?: number | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  maxViews?: number | null;
  viewsCount?: number | null;
  uniqueVisitorsCount?: number | null;
  error?: string;
}

async function getManagerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const accessToken = data?.session?.access_token;
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
    } catch {
      // ignora erro ao ler sessão
    }
  }
  return headers;
}

export function buildControlledShareUrl(
  baseUrl: string,
  token: string,
  propertyId?: string | null
): string {
  try {
    const u = new URL(baseUrl);
    u.searchParams.set('st', token);
    if (propertyId) {
      u.searchParams.set('imovel', propertyId);
    }
    return u.toString();
  } catch {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const extra = propertyId ? `&imovel=${encodeURIComponent(propertyId)}` : '';
    return `${baseUrl}${sep}st=${encodeURIComponent(token)}${extra}`;
  }
}

export async function validateShareToken(token: string): Promise<ShareTokenValidationResult> {
  const clean = String(token || '').trim();
  if (!clean) {
    return { ok: false, reason: 'NOT_FOUND', token: '' };
  }
  try {
    const resp = await fetch(
      `/api/location-intelligence?action=share-token&op=validate&token=${encodeURIComponent(clean)}`,
      { method: 'GET' }
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok && !json?.reason) {
      return {
        ok: false,
        reason: 'ERROR',
        token: clean,
        error: json?.error || `Falha HTTP ${resp.status}`,
      };
    }
    return {
      ok: Boolean(json?.ok),
      reason: json?.reason || (json?.ok ? 'VALID' : 'NOT_FOUND'),
      token: json?.token || clean,
      tenantSlug: json?.tenantSlug || null,
      scope: json?.scope || null,
      label: json?.label || null,
      propertyId: json?.propertyId || null,
      trialDays: json?.trialDays ?? null,
      expiresAt: json?.expiresAt || null,
      revokedAt: json?.revokedAt || null,
      maxViews: json?.maxViews ?? null,
      viewsCount: json?.viewsCount ?? null,
      uniqueVisitorsCount: json?.uniqueVisitorsCount ?? null,
    };
  } catch (err: any) {
    return {
      ok: false,
      reason: 'ERROR',
      token: clean,
      error: err?.message || 'Erro de conexão ao validar token.',
    };
  }
}

export async function createShareToken(input: {
  tenantId?: string | null;
  tenantSlug?: string;
  scope?: ShareTokenScope;
  label?: string;
  propertyId?: string | null;
  expiresInHours?: number | null;
  maxViews?: number | null;
  trialDays?: number | null;
}): Promise<{ ok: boolean; item?: ShareTokenRecord; error?: string }> {
  const headers = await getManagerHeaders();
  const resp = await fetch('/api/location-intelligence?action=share-token', {
    method: 'POST',
    headers,
    body: JSON.stringify({ op: 'create', ...input }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.ok) {
    return { ok: false, error: json?.error || `Erro HTTP ${resp.status} ao gerar link protegido.` };
  }
  return { ok: true, item: json.item };
}

export async function listShareTokens(
  tenantSlug?: string
): Promise<{ ok: boolean; items: ShareTokenRecord[]; error?: string }> {
  const headers = await getManagerHeaders();
  const resp = await fetch('/api/location-intelligence?action=share-token', {
    method: 'POST',
    headers,
    body: JSON.stringify({ op: 'list', tenantSlug: tenantSlug || '' }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.ok) {
    return { ok: false, items: [], error: json?.error || `Erro HTTP ${resp.status}` };
  }
  return { ok: true, items: Array.isArray(json.items) ? json.items : [] };
}

export async function revokeShareToken(
  idOrToken: { id?: string; token?: string }
): Promise<{ ok: boolean; item?: ShareTokenRecord; error?: string }> {
  const headers = await getManagerHeaders();
  const resp = await fetch('/api/location-intelligence?action=share-token', {
    method: 'POST',
    headers,
    body: JSON.stringify({ op: 'revoke', ...idOrToken }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.ok) {
    return { ok: false, error: json?.error || `Erro HTTP ${resp.status}` };
  }
  return { ok: true, item: json.item };
}

export async function reactivateShareToken(
  idOrToken: { id?: string; token?: string },
  extendHours?: number
): Promise<{ ok: boolean; item?: ShareTokenRecord; error?: string }> {
  const headers = await getManagerHeaders();
  const resp = await fetch('/api/location-intelligence?action=share-token', {
    method: 'POST',
    headers,
    body: JSON.stringify({ op: 'reactivate', ...idOrToken, extendHours }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.ok) {
    return { ok: false, error: json?.error || `Erro HTTP ${resp.status}` };
  }
  return { ok: true, item: json.item };
}
