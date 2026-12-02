import { supabase } from '../lib/supabaseClient';
import type { Partner } from '../types/auction';
import type {
  TenantPlan,
  TenantSubscriptionStatus,
  TenantPlanFeatures,
} from './tenantBilling';

export type StakeholderRole = 'superadmin' | 'tenant_admin' | 'partner' | 'investor';
export type PartnerCategoryDb =
  | 'CORRETOR'
  | 'ADVOGADO'
  | 'ADMINISTRADOR'
  | 'DESPACHANTE'
  | 'PEDREIRO_REFORMA'
  | 'ENGENHEIRO_ARQUITETO'
  | 'AVALIADOR';
export type PartnerApprovalDb = 'PENDING' | 'APPROVED' | 'SUSPENDED';

export interface AdminStakeholderUser {
  user_id: string;
  email: string;
  full_name: string;
  account_type: string;
  member_role: StakeholderRole;
  tenant_id: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  intents_count: number;
  ledger_events_count: number;
}

export interface DbPartnerRecord {
  id: string;
  tenant_id: string | null;
  user_id: string | null;
  name: string;
  category: PartnerCategoryDb;
  registration_code: string | null;
  city: string;
  state: string;
  phone: string | null;
  email: string | null;
  specialty: string | null;
  avatar_url?: string | null;
  trust_score: number;
  rating: number;
  completed_jobs_count: number;
  split_provider: string | null;
  pix_key: string | null;
  approval_status: PartnerApprovalDb;
  created_at: string;
  updated_at: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_PARTNER_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><rect width='120' height='120' rx='24' fill='%23e2e8f0'/><circle cx='60' cy='46' r='20' fill='%2394a3b8'/><path d='M24 106c4-22 20-32 36-32s32 10 36 32' fill='%2394a3b8'/></svg>";

function avatarCacheKey(tenantId?: string | null): string {
  return `g2_partner_avatars_${tenantId || 'global'}`;
}

export function cachePartnerAvatar(tenantId: string | null | undefined, partnerId: string, avatarUrl?: string | null): void {
  if (typeof localStorage === 'undefined' || !partnerId) return;
  try {
    const key = avatarCacheKey(tenantId);
    const raw = localStorage.getItem(key);
    const map = raw ? JSON.parse(raw) : {};
    if (avatarUrl) {
      map[partnerId] = avatarUrl;
    } else {
      delete map[partnerId];
    }
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function readCachedPartnerAvatar(tenantId: string | null | undefined, partnerId: string): string | null {
  if (typeof localStorage === 'undefined' || !partnerId) return null;
  try {
    const raw = localStorage.getItem(avatarCacheKey(tenantId));
    if (!raw) return null;
    const map = JSON.parse(raw);
    return typeof map?.[partnerId] === 'string' && map[partnerId] ? map[partnerId] : null;
  } catch {
    return null;
  }
}

export interface DbTenantRecord {
  id: string;
  slug: string;
  custom_domain: string | null;
  brand_name: string;
  tagline: string | null;
  support_email: string | null;
  primary_color: string;
  accent_color: string;
  platform_fee_pct: number;
  tenant_fee_pct: number;
  features?: TenantPlanFeatures | null;
  plan: TenantPlan;
  active: boolean;
  subscription_status: TenantSubscriptionStatus;
  trial_ends_at: string | null;
  ai_credits_limit: number;
  ai_credits_used: number;
  ai_credits_reset_at: string | null;
  billing_note: string | null;
  billing_cta_url: string | null;
  monthly_price_brl: number | null;
  created_at: string;
}

export function mapPartnerRoleToCategory(role: Partner['role']): PartnerCategoryDb {
  const r = role.toLowerCase();
  if (r.includes('advogado')) return 'ADVOGADO';
  if (r.includes('despachante') && !r.includes('administrador')) return 'DESPACHANTE';
  if (r.includes('administrador')) return 'ADMINISTRADOR';
  if (r.includes('pedreiro') || r.includes('reforma') || r.includes('obra')) return 'PEDREIRO_REFORMA';
  if (r.includes('avaliador')) return 'AVALIADOR';
  if (r.includes('engenheiro') || r.includes('arquiteto')) return 'ENGENHEIRO_ARQUITETO';
  return 'CORRETOR';
}

export function mapCategoryToPartnerRole(category: string): Partner['role'] {
  switch (category) {
    case 'ADVOGADO':
      return 'Advogado Especialista';
    case 'ADMINISTRADOR':
      return 'Administrador / Despachante';
    case 'DESPACHANTE':
      return 'Despachante Imobiliário';
    case 'PEDREIRO_REFORMA':
      return 'Pedreiro / Reforma';
    case 'ENGENHEIRO_ARQUITETO':
      return 'Engenheiro / Arquiteto';
    case 'AVALIADOR':
      return 'Avaliador Imobiliário';
    case 'CORRETOR':
    default:
      return 'Corretor de Imóveis';
  }
}

export function dbPartnerToUiPartner(row: DbPartnerRecord): Partner {
  const approvalStatus: Partner['approvalStatus'] =
    row.approval_status === 'APPROVED'
      ? 'HOMOLOGADO'
      : row.approval_status === 'SUSPENDED'
      ? 'SUSPENSO'
      : 'EM_HOMOLOGACAO';

  const resolvedAvatar =
    (row.avatar_url && row.avatar_url.trim()) ||
    readCachedPartnerAvatar(row.tenant_id, row.id) ||
    DEFAULT_PARTNER_AVATAR;

  return {
    id: row.id,
    name: row.name,
    role: mapCategoryToPartnerRole(row.category),
    city: row.city,
    state: row.state,
    rating: Number(row.rating || 5),
    completedJobsCount: Number(row.completed_jobs_count || 0),
    onTimeRate: 98,
    trustScore: Number(row.trust_score || 85),
    phone: row.phone || '(Não informado)',
    avatar: resolvedAvatar,
    specialty: row.specialty || `Especialista credenciado (${row.category}).`,
    verified: row.approval_status === 'APPROVED',
    registrationCode: row.registration_code || undefined,
    startingPrice: 500,
    responseTimeHours: 4,
    splitReady: Boolean(row.pix_key),
    approvalStatus,
    dbStatus: row.approval_status,
    source: 'supabase',
    tenantId: row.tenant_id || undefined,
    userId: row.user_id || undefined,
    email: row.email || undefined,
    pixKey: row.pix_key || undefined,
    services: [
      {
        id: `srv-${row.id}`,
        title: `Consultoria / Serviço (${mapCategoryToPartnerRole(row.category)})`,
        description: row.specialty || 'Atendimento especializado em imóveis de leilão e pós-arrematação.',
        price: 500,
        billingModel: 'Fixo',
        turnaroundDays: 3,
      },
    ],
  };
}

// =====================================================================
// 1. USUÁRIOS / INVESTIDORES / PAPÉIS (RPCs ADMIN)
// =====================================================================
export async function fetchAdminStakeholders(): Promise<{
  ok: boolean;
  users: AdminStakeholderUser[];
  error?: string;
}> {
  if (!supabase) return { ok: false, users: [], error: 'Supabase não configurado.' };
  try {
    const { data, error } = await supabase.rpc('admin_list_stakeholders');
    if (error) {
      return { ok: false, users: [], error: error.message };
    }
    const users: AdminStakeholderUser[] = Array.isArray(data)
      ? data.map((r: any) => ({
          ...r,
          intents_count: Number(r.intents_count || 0),
          ledger_events_count: Number(r.ledger_events_count || 0),
        }))
      : [];
    return { ok: true, users };
  } catch (err: any) {
    return { ok: false, users: [], error: err?.message || 'Erro ao listar usuários.' };
  }
}

export async function updateAdminStakeholder(
  userId: string,
  role: StakeholderRole,
  fullName?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  try {
    const { error } = await supabase.rpc('admin_update_stakeholder', {
      p_user_id: userId,
      p_role: role,
      p_full_name: fullName?.trim() || null,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao atualizar usuário.' };
  }
}

export async function removeAdminStakeholderMembership(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  try {
    const { error } = await supabase.rpc('admin_remove_stakeholder_membership', {
      p_user_id: userId,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao remover acesso do usuário.' };
  }
}

// =====================================================================
// 2. PARCEIROS / ESPECIALISTAS (PUBLIC.PARTNERS)
// =====================================================================
export async function fetchPartnersFromSupabase(tenantId?: string | null): Promise<{
  ok: boolean;
  partners: DbPartnerRecord[];
  error?: string;
}> {
  if (!supabase) return { ok: false, partners: [], error: 'Supabase não configurado.' };
  try {
    let query = supabase
      .from('partners')
      .select('*')
      .order('created_at', { ascending: false });

    if (tenantId && UUID_REGEX.test(tenantId)) {
      query = query.eq('tenant_id', tenantId);
    }

    const { data, error } = await query;
    if (error) return { ok: false, partners: [], error: error.message };
    const partners: DbPartnerRecord[] = Array.isArray(data)
      ? data.map((r: any) => ({
          ...r,
          trust_score: Number(r.trust_score || 85),
          rating: Number(r.rating || 5),
          completed_jobs_count: Number(r.completed_jobs_count || 0),
        }))
      : [];
    return { ok: true, partners };
  } catch (err: any) {
    return { ok: false, partners: [], error: err?.message || 'Erro ao carregar parceiros.' };
  }
}

function isMissingAvatarColumnError(message?: string): boolean {
  const low = String(message || '').toLowerCase();
  return low.includes('avatar_url') && (low.includes('does not exist') || low.includes('schema cache') || low.includes('column'));
}

export async function createPartnerInSupabase(payload: {
  tenantId?: string | null;
  userId?: string | null;
  name: string;
  category: PartnerCategoryDb;
  registrationCode?: string;
  city: string;
  state: string;
  phone?: string;
  email?: string;
  specialty?: string;
  pixKey?: string;
  avatarUrl?: string | null;
  approvalStatus?: PartnerApprovalDb;
}): Promise<{ ok: boolean; partner?: DbPartnerRecord; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const resolvedTenantId =
    payload.tenantId && UUID_REGEX.test(payload.tenantId) ? payload.tenantId : null;
  const baseRow: Record<string, any> = {
    tenant_id: resolvedTenantId,
    user_id: payload.userId || null,
    name: payload.name.trim(),
    category: payload.category,
    registration_code: payload.registrationCode?.trim() || null,
    city: payload.city.trim(),
    state: payload.state.trim().toUpperCase().slice(0, 2) || 'SP',
    phone: payload.phone?.trim() || null,
    email: payload.email?.trim() || null,
    specialty: payload.specialty?.trim() || null,
    pix_key: payload.pixKey?.trim() || null,
    approval_status: payload.approvalStatus || 'PENDING',
  };

  if (payload.avatarUrl) {
    baseRow.avatar_url = payload.avatarUrl;
  }

  try {
    let { data, error } = await supabase
      .from('partners')
      .insert(baseRow)
      .select('*')
      .single();

    if (error && baseRow.avatar_url !== undefined && isMissingAvatarColumnError(error.message)) {
      const retryRow = { ...baseRow };
      delete retryRow.avatar_url;
      const retry = await supabase.from('partners').insert(retryRow).select('*').single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) return { ok: false, error: error?.message || 'Erro ao criar parceiro.' };
    if (payload.avatarUrl) {
      cachePartnerAvatar(resolvedTenantId, data.id, payload.avatarUrl);
    }
    return {
      ok: true,
      partner: {
        ...(data as DbPartnerRecord),
        avatar_url: (data as DbPartnerRecord).avatar_url || payload.avatarUrl || null,
      },
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Exceção ao criar parceiro.' };
  }
}

export async function updatePartnerInSupabase(
  partnerId: string,
  patch: Partial<{
    name: string;
    category: PartnerCategoryDb;
    registration_code: string | null;
    city: string;
    state: string;
    phone: string | null;
    email: string | null;
    specialty: string | null;
    pix_key: string | null;
    avatar_url: string | null;
    approval_status: PartnerApprovalDb;
    trust_score: number;
  }>,
  tenantIdForCache?: string | null
): Promise<{ ok: boolean; partner?: DbPartnerRecord; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  try {
    const cleanPatch: Record<string, any> = {
      ...patch,
      updated_at: new Date().toISOString(),
    };
    if (typeof cleanPatch.state === 'string') {
      cleanPatch.state = cleanPatch.state.trim().toUpperCase().slice(0, 2);
    }

    let { data, error } = await supabase
      .from('partners')
      .update(cleanPatch)
      .eq('id', partnerId)
      .select('*')
      .single();

    if (error && 'avatar_url' in cleanPatch && isMissingAvatarColumnError(error.message)) {
      const retryPatch = { ...cleanPatch };
      delete retryPatch.avatar_url;
      const retry = await supabase
        .from('partners')
        .update(retryPatch)
        .eq('id', partnerId)
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) return { ok: false, error: error?.message || 'Erro ao atualizar parceiro.' };
    if ('avatar_url' in patch) {
      cachePartnerAvatar(tenantIdForCache ?? (data as DbPartnerRecord).tenant_id, partnerId, patch.avatar_url);
    }
    return {
      ok: true,
      partner: {
        ...(data as DbPartnerRecord),
        avatar_url:
          (data as DbPartnerRecord).avatar_url ??
          ('avatar_url' in patch ? patch.avatar_url : null),
      },
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Exceção ao atualizar parceiro.' };
  }
}

export async function notifyPartnerValidationEvent(payload: {
  event: 'PARTNER_SUBMITTED' | 'PARTNER_APPROVED' | 'PARTNER_SUSPENDED';
  partner: {
    name: string;
    category?: string;
    role?: string;
    city?: string;
    state?: string;
    registrationCode?: string;
    phone?: string;
    email?: string;
  };
  tenantBrandName: string;
  tenantSupportEmail?: string;
}): Promise<{ ok: boolean; emailed: boolean; channel?: string; reason?: string }> {
  try {
    const resp = await fetch('/api/notify-partner-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        appUrl: typeof window !== 'undefined' ? window.location.origin : 'https://g2auction.vercel.app',
      }),
    });
    const data = await resp.json().catch(() => ({}));
    return {
      ok: Boolean(resp.ok && data?.ok !== false),
      emailed: Boolean(data?.emailed),
      channel: data?.channel,
      reason: data?.reason,
    };
  } catch {
    return { ok: false, emailed: false, channel: 'in_app_only' };
  }
}

export async function deletePartnerInSupabase(
  partnerId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  try {
    const { error } = await supabase.from('partners').delete().eq('id', partnerId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Exceção ao excluir parceiro.' };
  }
}

// =====================================================================
// 3. EMPRESAS CONTRATANTES / WHITE-LABEL TENANTS (PUBLIC.TENANTS)
// =====================================================================
const TENANT_SELECT_FIELDS =
  'id, slug, custom_domain, brand_name, tagline, support_email, primary_color, accent_color, platform_fee_pct, tenant_fee_pct, features, plan, active, subscription_status, trial_ends_at, ai_credits_limit, ai_credits_used, ai_credits_reset_at, billing_note, billing_cta_url, monthly_price_brl, created_at';

function normalizeDbTenantRow(t: any): DbTenantRecord {
  return {
    ...t,
    platform_fee_pct: Number(t.platform_fee_pct ?? 0),
    tenant_fee_pct: Number(t.tenant_fee_pct ?? 0),
    ai_credits_limit: Number(t.ai_credits_limit ?? 150),
    ai_credits_used: Number(t.ai_credits_used ?? 0),
    monthly_price_brl:
      t.monthly_price_brl !== null && t.monthly_price_brl !== undefined
        ? Number(t.monthly_price_brl)
        : null,
    subscription_status: t.subscription_status || 'ACTIVE',
  };
}

export async function fetchTenantsFromSupabase(): Promise<{
  ok: boolean;
  tenants: DbTenantRecord[];
  error?: string;
}> {
  if (!supabase) return { ok: false, tenants: [], error: 'Supabase não configurado.' };
  try {
    const { data, error } = await supabase
      .from('tenants')
      .select(TENANT_SELECT_FIELDS)
      .order('created_at', { ascending: true });
    if (error) return { ok: false, tenants: [], error: error.message };
    const tenants: DbTenantRecord[] = Array.isArray(data) ? data.map(normalizeDbTenantRow) : [];
    return { ok: true, tenants };
  } catch (err: any) {
    return { ok: false, tenants: [], error: err?.message || 'Erro ao carregar empresas licenciadas.' };
  }
}

export async function createTenantInSupabase(payload: {
  slug: string;
  brand_name: string;
  custom_domain?: string | null;
  tagline?: string | null;
  support_email?: string | null;
  primary_color?: string;
  accent_color?: string;
  platform_fee_pct?: number;
  tenant_fee_pct?: number;
  features?: TenantPlanFeatures;
  plan: TenantPlan;
  active?: boolean;
  subscription_status: TenantSubscriptionStatus;
  trial_ends_at?: string | null;
  ai_credits_limit: number;
  billing_note?: string | null;
  billing_cta_url?: string | null;
  monthly_price_brl?: number | null;
}): Promise<{ ok: boolean; tenant?: DbTenantRecord; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const cleanSlug = payload.slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleanSlug || !payload.brand_name.trim()) {
    return { ok: false, error: 'Informe o nome da marca e um identificador (slug) válido.' };
  }

  try {
    const insertRow: Record<string, any> = {
      slug: cleanSlug,
      brand_name: payload.brand_name.trim(),
      custom_domain: payload.custom_domain?.trim().toLowerCase() || null,
      tagline: payload.tagline?.trim() || 'Plataforma Inteligente de Leilões Imobiliários',
      support_email: payload.support_email?.trim() || null,
      primary_color: payload.primary_color || '#0f172a',
      accent_color: payload.accent_color || '#0284c7',
      platform_fee_pct: payload.platform_fee_pct ?? 10,
      tenant_fee_pct: payload.tenant_fee_pct ?? 0,
      plan: payload.plan,
      active: payload.active ?? true,
      subscription_status: payload.subscription_status,
      trial_ends_at: payload.trial_ends_at || null,
      ai_credits_limit: Math.max(0, Math.round(payload.ai_credits_limit)),
      ai_credits_used: 0,
      billing_note: payload.billing_note?.trim() || null,
      billing_cta_url: payload.billing_cta_url?.trim() || null,
      monthly_price_brl: payload.monthly_price_brl ?? null,
    };
    if (payload.features) {
      insertRow.features = payload.features;
    }

    const { data, error } = await supabase
      .from('tenants')
      .insert(insertRow)
      .select(TENANT_SELECT_FIELDS)
      .single();

    if (error || !data) {
      return { ok: false, error: error?.message || 'Erro ao cadastrar empresa.' };
    }
    return { ok: true, tenant: normalizeDbTenantRow(data) };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Exceção ao cadastrar empresa.' };
  }
}

export async function updateTenantInSupabase(
  tenantId: string,
  patch: Partial<{
    brand_name: string;
    custom_domain: string | null;
    tagline: string | null;
    support_email: string | null;
    platform_fee_pct: number;
    tenant_fee_pct: number;
    features: TenantPlanFeatures;
    plan: TenantPlan;
    active: boolean;
    subscription_status: TenantSubscriptionStatus;
    trial_ends_at: string | null;
    ai_credits_limit: number;
    ai_credits_used: number;
    billing_note: string | null;
    billing_cta_url: string | null;
    monthly_price_brl: number | null;
  }>
): Promise<{ ok: boolean; tenant?: DbTenantRecord; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  try {
    const { data, error } = await supabase
      .from('tenants')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', tenantId)
      .select(TENANT_SELECT_FIELDS)
      .single();
    if (error || !data) return { ok: false, error: error?.message || 'Erro ao atualizar empresa.' };
    return { ok: true, tenant: normalizeDbTenantRow(data) };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Exceção ao atualizar empresa.' };
  }
}

export async function deleteTenantInSupabase(
  tenantId: string,
  slug?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  if (slug === 'g2' || slug === 'whitelabel') {
    return { ok: false, error: 'Os tenants base do sistema (g2 / whitelabel) não podem ser excluídos.' };
  }
  try {
    const { error } = await supabase.from('tenants').delete().eq('id', tenantId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Exceção ao excluir tenant.' };
  }
}
