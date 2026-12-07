export type TenantPlan = 'STARTER' | 'PRO' | 'ENTERPRISE';

export type TenantSubscriptionStatus =
  | 'TRIAL'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'SUSPENDED'
  | 'CANCELED';

export type TenantBlockReason =
  | 'INACTIVE'
  | 'TRIAL_EXPIRED'
  | 'SUSPENDED'
  | 'CANCELED'
  | null;

export interface TenantPlanFeatures {
  map: boolean;
  journey: boolean;
  partners: boolean;
  ledger: boolean;
  renovation: boolean;
  portfolio: boolean;
  copilot: boolean;
  adminSync: boolean;
  bestOffersIa?: boolean;
}

export interface PlanDefinition {
  id: TenantPlan;
  label: string;
  monthlyPriceBrl: number;
  defaultAiCredits: number;
  allowsCustomDomain: boolean;
  summary: string;
  defaultFeatures: TenantPlanFeatures;
}

export const PLAN_CATALOG: Record<TenantPlan, PlanDefinition> = {
  STARTER: {
    id: 'STARTER',
    label: 'Starter',
    monthlyPriceBrl: 597,
    defaultAiCredits: 25,
    allowsCustomDomain: false,
    summary: 'Catálogo multi-bancos, Mapa, Minha Jornada, Copilot IA e marca própria por link/subdomínio.',
    defaultFeatures: {
      map: true,
      journey: true,
      partners: false,
      ledger: false,
      renovation: false,
      portfolio: false,
      copilot: true,
      adminSync: false,
      bestOffersIa: false,
    },
  },
  PRO: {
    id: 'PRO',
    label: 'Pro',
    monthlyPriceBrl: 1390,
    defaultAiCredits: 150,
    allowsCustomDomain: true,
    summary: 'Tudo do Starter + Melhores Ofertas IA (Top 10 por Liquidez), Meus Imóveis (Livro Caixa & Obra), Área do Parceiro e Domínio Próprio.',
    defaultFeatures: {
      map: true,
      journey: true,
      partners: true,
      ledger: true,
      renovation: true,
      portfolio: false,
      copilot: true,
      adminSync: false,
      bestOffersIa: true,
    },
  },
  ENTERPRISE: {
    id: 'ENTERPRISE',
    label: 'Enterprise',
    monthlyPriceBrl: 2990,
    defaultAiCredits: 500,
    allowsCustomDomain: true,
    summary: 'Tudo do Pro (incluindo Melhores Ofertas IA) + Área do Investidor (Cotas SPE/SCP), 500 créditos IA/mês e suporte prioritário.',
    defaultFeatures: {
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
  },
};

export const TRIAL_DEFAULTS = {
  defaultDays: 7,
  defaultAiCredits: 10,
} as const;

export interface TenantBillingInput {
  active?: boolean;
  plan?: TenantPlan;
  subscriptionStatus?: TenantSubscriptionStatus;
  trialEndsAt?: string | null;
  aiCreditsLimit?: number;
  aiCreditsUsed?: number;
  aiCreditsResetAt?: string | null;
}

export interface TenantAccessEvaluation {
  isTrial: boolean;
  trialDaysRemaining: number | null;
  isTrialExpired: boolean;
  isPastDue: boolean;
  isBlocked: boolean;
  blockReason: TenantBlockReason;
  aiCreditsUsed: number;
  aiCreditsLimit: number;
  aiCreditsRemaining: number;
  aiUsagePct: number;
  isAiQuotaExhausted: boolean;
}

export function evaluateTenantAccess(
  tenant: TenantBillingInput,
  now: Date = new Date()
): TenantAccessEvaluation {
  const status: TenantSubscriptionStatus = tenant.subscriptionStatus || 'ACTIVE';
  const active = tenant.active !== false;
  const nowMs = now.getTime();

  let trialDaysRemaining: number | null = null;
  let isTrialExpired = false;

  if (status === 'TRIAL' && tenant.trialEndsAt) {
    const endMs = new Date(tenant.trialEndsAt).getTime();
    if (Number.isFinite(endMs)) {
      const diffMs = endMs - nowMs;
      if (diffMs <= 0) {
        trialDaysRemaining = 0;
        isTrialExpired = true;
      } else {
        trialDaysRemaining = Math.ceil(diffMs / 86400000);
      }
    }
  }

  let blockReason: TenantBlockReason = null;
  if (!active) {
    blockReason = 'INACTIVE';
  } else if (status === 'CANCELED') {
    blockReason = 'CANCELED';
  } else if (status === 'SUSPENDED') {
    blockReason = 'SUSPENDED';
  } else if (status === 'TRIAL' && isTrialExpired) {
    blockReason = 'TRIAL_EXPIRED';
  }

  const isBlocked = blockReason !== null;
  const isTrial = status === 'TRIAL' && !isTrialExpired && active;
  const isPastDue = status === 'PAST_DUE' && active;

  const resetMs = tenant.aiCreditsResetAt ? new Date(tenant.aiCreditsResetAt).getTime() : NaN;
  const resetPassed = Number.isFinite(resetMs) && resetMs <= nowMs;

  const fallbackLimit = PLAN_CATALOG[tenant.plan || 'PRO']?.defaultAiCredits ?? 150;
  const aiCreditsLimit = Math.max(0, Number(tenant.aiCreditsLimit ?? fallbackLimit));
  const rawUsed = Math.max(0, Number(tenant.aiCreditsUsed ?? 0));
  const aiCreditsUsed = resetPassed ? 0 : rawUsed;
  const aiCreditsRemaining = Math.max(0, aiCreditsLimit - aiCreditsUsed);
  const aiUsagePct =
    aiCreditsLimit > 0 ? Math.min(100, Math.round((aiCreditsUsed / aiCreditsLimit) * 100)) : 100;
  const isAiQuotaExhausted = aiCreditsLimit === 0 || aiCreditsUsed >= aiCreditsLimit;

  return {
    isTrial,
    trialDaysRemaining,
    isTrialExpired,
    isPastDue,
    isBlocked,
    blockReason,
    aiCreditsUsed,
    aiCreditsLimit,
    aiCreditsRemaining,
    aiUsagePct,
    isAiQuotaExhausted,
  };
}

export function getSubscriptionStatusMeta(
  status: TenantSubscriptionStatus,
  trialDaysRemaining: number | null
): { label: string; badgeClass: string } {
  switch (status) {
    case 'TRIAL': {
      if (trialDaysRemaining === 0) {
        return {
          label: 'Degustação Expirada',
          badgeClass: 'bg-red-100 text-red-800 border-red-200',
        };
      }
      const suffix = trialDaysRemaining !== null ? ` · ${trialDaysRemaining}d` : '';
      return {
        label: `Degustação${suffix}`,
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
      };
    }
    case 'PAST_DUE':
      return {
        label: 'Pendência',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
      };
    case 'SUSPENDED':
      return {
        label: 'Suspenso',
        badgeClass: 'bg-red-100 text-red-800 border-red-200',
      };
    case 'CANCELED':
      return {
        label: 'Cancelado',
        badgeClass: 'bg-slate-200 text-slate-700 border-slate-300',
      };
    case 'ACTIVE':
    default:
      return {
        label: 'Ativo',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      };
  }
}

export function buildTenantAccessUrl(
  slug: string,
  customDomain?: string | null,
  origin?: string
): string {
  const cleanDomain = String(customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (cleanDomain) {
    return `https://${cleanDomain}`;
  }
  const baseOrigin =
    (origin && origin.replace(/\/+$/, '')) ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://g2auction.vercel.app');
  return `${baseOrigin}/?tenant=${encodeURIComponent(slug || 'whitelabel')}`;
}
