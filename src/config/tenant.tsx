import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { applyTenantDocumentBranding } from '../utils/brandingIcons';
import { supabase } from '../lib/supabaseClient';
import {
  PLAN_CATALOG,
  buildTenantAccessUrl,
  type TenantPlan,
  type TenantSubscriptionStatus,
  type TenantPlanFeatures,
} from '../utils/tenantBilling';

export type TenantFeatures = TenantPlanFeatures;

export interface TenantConfig {
  id: string;
  slug: string;
  customDomain: string | null;
  brandName: string;
  tagline: string;
  logoUrl: string | null;
  showLogo: boolean;
  primaryColor: string;
  accentColor: string;
  supportEmail: string;
  showIntroSplash: boolean;
  platformFeePct: number;
  tenantFeePct: number;
  features: TenantFeatures;
  plan: TenantPlan;
  active: boolean;
  subscriptionStatus: TenantSubscriptionStatus;
  trialEndsAt: string | null;
  aiCreditsLimit: number;
  aiCreditsUsed: number;
  aiCreditsResetAt: string | null;
  billingNote: string | null;
  billingCtaUrl: string | null;
  monthlyPriceBrl: number | null;
}

export const TENANT_PRESETS: Record<'whitelabel' | 'g2', TenantConfig> = {
  whitelabel: {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'whitelabel',
    customDomain: null,
    brandName: 'ArremateOS',
    tagline: 'Plataforma Inteligente de Leilões Imobiliários',
    logoUrl: '/logo/arremate-os-logo.svg',
    showLogo: true,
    primaryColor: '#0f172a',
    accentColor: '#0284c7',
    supportEmail: 'suporte@arremateos.com.br',
    showIntroSplash: false,
    platformFeePct: 10,
    tenantFeePct: 3,
    features: {
      map: true,
      journey: true,
      partners: true,
      ledger: true,
      renovation: true,
      portfolio: true,
      copilot: true,
      adminSync: false,
      bestOffersIa: true,
    },
    plan: 'ENTERPRISE',
    active: true,
    subscriptionStatus: 'ACTIVE',
    trialEndsAt: null,
    aiCreditsLimit: 1000,
    aiCreditsUsed: 0,
    aiCreditsResetAt: null,
    billingNote: null,
    billingCtaUrl: null,
    monthlyPriceBrl: null,
  },
  g2: {
    id: '00000000-0000-4000-8000-000000000002',
    slug: 'g2',
    customDomain: null,
    brandName: 'G2 AUCTION',
    tagline: 'O passo a passo para arrematar seu imóvel',
    logoUrl: '/logo/logo.jpeg',
    showLogo: true,
    primaryColor: '#ea580c',
    accentColor: '#dc2626',
    supportEmail: 'contato@g2auction.com.br',
    showIntroSplash: true,
    platformFeePct: 10,
    tenantFeePct: 0,
    features: {
      map: true,
      journey: true,
      partners: true,
      ledger: true,
      renovation: true,
      portfolio: true,
      copilot: true,
      adminSync: false,
      bestOffersIa: true,
    },
    plan: 'ENTERPRISE',
    active: true,
    subscriptionStatus: 'ACTIVE',
    trialEndsAt: null,
    aiCreditsLimit: 1000,
    aiCreditsUsed: 0,
    aiCreditsResetAt: null,
    billingNote: null,
    billingCtaUrl: null,
    monthlyPriceBrl: null,
  },
};

const STORAGE_KEY = 'auction_wl_tenant_v1';

function getUrlTenantSlugParam(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const wlParam = params.get('wl');
  const tenantParam = params.get('tenant');
  if (wlParam === '1' || wlParam === 'true') return 'whitelabel';
  if (tenantParam && tenantParam.trim()) return tenantParam.trim().toLowerCase();
  return null;
}

function resolveInitialTenant(): TenantConfig {
  let base: TenantConfig = {
    ...TENANT_PRESETS.whitelabel,
    features: { ...TENANT_PRESETS.whitelabel.features },
  };

  try {
    const savedRaw = localStorage.getItem(STORAGE_KEY);
    if (savedRaw) {
      const parsed = JSON.parse(savedRaw);
      base = {
        ...base,
        ...parsed,
        features: {
          ...base.features,
          ...(parsed.features || {}),
        },
      };
    }
  } catch {
    // ignore storage errors
  }

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const wlParam = params.get('wl');
    const tenantParam = params.get('tenant')?.trim().toLowerCase();
    const brandParam = params.get('brand');
    const adminParam = params.get('admin');

    if (wlParam === '1' || wlParam === 'true' || tenantParam === 'whitelabel') {
      base = {
        ...TENANT_PRESETS.whitelabel,
        features: { ...TENANT_PRESETS.whitelabel.features },
      };
    } else if (tenantParam === 'g2') {
      base = {
        ...TENANT_PRESETS.g2,
        features: { ...TENANT_PRESETS.g2.features },
      };
    } else if (tenantParam) {
      // Aguarda hidratação de empresa customizada no Supabase
      base = {
        ...TENANT_PRESETS.whitelabel,
        slug: tenantParam,
        features: { ...TENANT_PRESETS.whitelabel.features },
      };
    }

    if (brandParam && brandParam.trim()) {
      base.brandName = brandParam.trim();
    }
    if (adminParam === '1' || adminParam === 'true') {
      base.features = { ...base.features, adminSync: true };
    }
  }

  return base;
}

function mapDbRpcToTenantConfig(row: any, currentAdminSync?: boolean): TenantConfig {
  const planRaw = String(row?.plan || 'PRO').toUpperCase();
  const plan: TenantPlan =
    planRaw === 'STARTER' || planRaw === 'PRO' || planRaw === 'ENTERPRISE' ? planRaw : 'PRO';

  const statusRaw = String(row?.subscription_status || 'ACTIVE').toUpperCase();
  const subscriptionStatus: TenantSubscriptionStatus =
    statusRaw === 'TRIAL' ||
    statusRaw === 'ACTIVE' ||
    statusRaw === 'PAST_DUE' ||
    statusRaw === 'SUSPENDED' ||
    statusRaw === 'CANCELED'
      ? statusRaw
      : 'ACTIVE';

  const defaultFeat = PLAN_CATALOG[plan].defaultFeatures;
  const dbFeatures = row?.features && typeof row.features === 'object' ? row.features : {};

  return {
    id: String(row.id),
    slug: String(row.slug || 'whitelabel'),
    customDomain: row.custom_domain ? String(row.custom_domain) : null,
    brandName: String(row.brand_name || 'ArremateOS'),
    tagline: String(row.tagline || 'Plataforma Inteligente de Leilões Imobiliários'),
    logoUrl: row.logo_url !== undefined ? row.logo_url : null,
    showLogo: Boolean(row.show_logo),
    primaryColor: String(row.primary_color || '#0f172a'),
    accentColor: String(row.accent_color || '#0284c7'),
    supportEmail: String(row.support_email || 'suporte@arremateos.com.br'),
    showIntroSplash: Boolean(row.show_intro_splash),
    platformFeePct: Number(row.platform_fee_pct ?? 10),
    tenantFeePct: Number(row.tenant_fee_pct ?? 0),
    features: {
      ...defaultFeat,
      ...dbFeatures,
      adminSync: Boolean(currentAdminSync || dbFeatures.adminSync),
    },
    plan,
    active: row.active !== false,
    subscriptionStatus,
    trialEndsAt: row.trial_ends_at ? String(row.trial_ends_at) : null,
    aiCreditsLimit: Math.max(0, Number(row.ai_credits_limit ?? PLAN_CATALOG[plan].defaultAiCredits)),
    aiCreditsUsed: Math.max(0, Number(row.ai_credits_used ?? 0)),
    aiCreditsResetAt: row.ai_credits_reset_at ? String(row.ai_credits_reset_at) : null,
    billingNote: row.billing_note ? String(row.billing_note) : null,
    billingCtaUrl: row.billing_cta_url ? String(row.billing_cta_url) : null,
    monthlyPriceBrl:
      row.monthly_price_brl !== null && row.monthly_price_brl !== undefined
        ? Number(row.monthly_price_brl)
        : null,
  };
}

export type TenantUpdatePayload = Omit<Partial<TenantConfig>, 'features'> & {
  features?: Partial<TenantFeatures>;
};

interface TenantContextValue {
  tenant: TenantConfig;
  isHydratingTenant: boolean;
  updateTenant: (partial: TenantUpdatePayload) => void;
  applyPreset: (presetKey: 'whitelabel' | 'g2') => void;
  resetTenant: () => void;
  refreshTenantFromDb: (overrideSlug?: string | null) => Promise<void>;
  getShareableWhiteLabelUrl: () => string;
}

const TenantContext = createContext<TenantContextValue | null>(null);

export const TenantProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [tenant, setTenant] = useState<TenantConfig>(resolveInitialTenant);
  const [isHydratingTenant, setIsHydratingTenant] = useState<boolean>(false);

  const refreshTenantFromDb = useCallback(async (overrideSlug?: string | null) => {
    if (!supabase) return;
    const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
    const urlSlug = overrideSlug !== undefined ? overrideSlug : getUrlTenantSlugParam();

    setIsHydratingTenant(true);
    try {
      const { data, error } = await supabase.rpc('resolve_tenant_public', {
        p_slug: urlSlug || null,
        p_hostname: hostname || null,
      });
      if (error || !data || typeof data !== 'object') return;

      setTenant((prev) => {
        const params =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const adminParam = params?.get('admin');
        const brandParam = params?.get('brand')?.trim();
        const mapped = mapDbRpcToTenantConfig(
          data,
          adminParam === '1' || adminParam === 'true' || prev.features.adminSync
        );
        if (brandParam) {
          mapped.brandName = brandParam;
        }
        return mapped;
      });
    } catch {
      // fallback silencioso para preset local
    } finally {
      setIsHydratingTenant(false);
    }
  }, []);

  useEffect(() => {
    refreshTenantFromDb();
  }, [refreshTenantFromDb]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tenant));
    } catch {
      // ignore storage quota errors
    }

    return applyTenantDocumentBranding(tenant);
  }, [tenant]);

  const updateTenant = useCallback((partial: TenantUpdatePayload) => {
    setTenant((prev) => ({
      ...prev,
      ...partial,
      features: {
        ...prev.features,
        ...(partial.features || {}),
      },
    }));
  }, []);

  const applyPreset = useCallback(
    (presetKey: 'whitelabel' | 'g2') => {
      const preset = TENANT_PRESETS[presetKey];
      setTenant({
        ...preset,
        features: { ...preset.features },
      });
      refreshTenantFromDb(presetKey);
    },
    [refreshTenantFromDb]
  );

  const resetTenant = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    setTenant({
      ...TENANT_PRESETS.whitelabel,
      features: { ...TENANT_PRESETS.whitelabel.features },
    });
    refreshTenantFromDb('whitelabel');
  }, [refreshTenantFromDb]);

  const getShareableWhiteLabelUrl = useCallback(() => {
    if (typeof window === 'undefined') return '?tenant=whitelabel';
    if (tenant.customDomain) {
      return buildTenantAccessUrl(tenant.slug, tenant.customDomain);
    }
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('tenant', tenant.slug || 'whitelabel');
    if (
      tenant.brandName &&
      tenant.brandName !== TENANT_PRESETS.whitelabel.brandName &&
      !tenant.showLogo &&
      tenant.slug === 'whitelabel'
    ) {
      url.searchParams.set('brand', tenant.brandName);
    }
    return url.toString();
  }, [tenant.slug, tenant.customDomain, tenant.brandName, tenant.showLogo]);

  return (
    <TenantContext.Provider
      value={{
        tenant,
        isHydratingTenant,
        updateTenant,
        applyPreset,
        resetTenant,
        refreshTenantFromDb,
        getShareableWhiteLabelUrl,
      }}
    >
      {children}
    </TenantContext.Provider>
  );
};

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    throw new Error('useTenant deve ser utilizado dentro de TenantProvider');
  }
  return ctx;
}
