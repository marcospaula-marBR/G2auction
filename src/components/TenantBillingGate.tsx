import React, { useState } from 'react';
import {
  Clock,
  AlertTriangle,
  Lock,
  Sparkles,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  CreditCard,
  LogIn,
  Database,
} from 'lucide-react';
import { useTenant } from '../config/tenant';
import { evaluateTenantAccess, PLAN_CATALOG } from '../utils/tenantBilling';

function resolveBillingContactHref(billingCtaUrl?: string | null, supportEmail?: string | null, brandName?: string): string {
  if (billingCtaUrl && /^https?:\/\//i.test(billingCtaUrl.trim())) {
    return billingCtaUrl.trim();
  }
  const email = (supportEmail || 'suporte@arremateos.com.br').trim();
  const subject = encodeURIComponent(`Ativação / Regularização de Assinatura - ${brandName || 'Plataforma'}`);
  return `mailto:${email}?subject=${subject}`;
}

interface TenantBillingBannerProps {
  onOpenPlans?: () => void;
}

export const TenantBillingBanner: React.FC<TenantBillingBannerProps> = ({ onOpenPlans }) => {
  const { tenant, refreshTenantFromDb, isHydratingTenant } = useTenant();
  const access = evaluateTenantAccess(tenant);

  if (access.isBlocked) return null;
  if (!access.isTrial && !access.isPastDue && !access.isAiQuotaExhausted) return null;

  const planLabel = PLAN_CATALOG[tenant.plan]?.label || tenant.plan;
  const contactHref = resolveBillingContactHref(tenant.billingCtaUrl, tenant.supportEmail, tenant.brandName);
  const resetDateLabel = tenant.aiCreditsResetAt
    ? new Date(tenant.aiCreditsResetAt).toLocaleDateString('pt-BR')
    : 'próximo ciclo';

  if (access.isPastDue) {
    return (
      <div className="bg-amber-600 text-white px-4 py-2.5 border-b border-amber-700 shadow-2xs">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-200 shrink-0" />
            <span>
              Pendência financeira identificada na licença <strong>{tenant.brandName}</strong> ({planLabel}).
              {tenant.billingNote ? ` ${tenant.billingNote}` : ' Regularize o pagamento para evitar suspensão automática do acesso.'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={contactHref}
              target={contactHref.startsWith('http') ? '_blank' : undefined}
              rel={contactHref.startsWith('http') ? 'noreferrer' : undefined}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-50 text-amber-900 font-black inline-flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Regularizar agora</span>
            </a>
            <button
              type="button"
              onClick={() => refreshTenantFromDb()}
              disabled={isHydratingTenant}
              className="px-2.5 py-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isHydratingTenant ? 'animate-spin' : ''}`} />
              <span>Verificar</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (access.isTrial) {
    const daysText =
      access.trialDaysRemaining === null
        ? 'Ativo'
        : access.trialDaysRemaining === 1
        ? 'Resta 1 dia'
        : `Restam ${access.trialDaysRemaining} dias`;

    return (
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-4 py-2 border-b border-slate-800">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <span className="inline-flex items-center gap-1 bg-sky-500/20 border border-sky-400/30 text-sky-200 px-2 py-0.5 rounded-full text-[11px] font-black">
              <Clock className="w-3 h-3" /> Degustação · {daysText}
            </span>
            <span className="text-slate-200">
              Plano <strong>{planLabel}</strong> · Créditos IA:{' '}
              <strong>
                {access.aiCreditsUsed}/{access.aiCreditsLimit}
              </strong>
            </span>
            {tenant.billingNote && (
              <span className="text-slate-400 font-medium hidden md:inline">({tenant.billingNote})</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {onOpenPlans && (
              <button
                type="button"
                onClick={onOpenPlans}
                className="px-3 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1 transition-colors"
              >
                <span>Ver Planos</span>
              </button>
            )}
            <a
              href={contactHref}
              target={contactHref.startsWith('http') ? '_blank' : undefined}
              rel={contactHref.startsWith('http') ? 'noreferrer' : undefined}
              className="px-3 py-1 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black inline-flex items-center gap-1.5 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ativar Plano</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-amber-50 text-amber-900 px-4 py-2 border-b border-amber-200 text-xs">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 font-bold">
        <span>
          Cota mensal de análises IA atingida ({access.aiCreditsUsed}/{access.aiCreditsLimit} no plano{' '}
          {planLabel}). Renovação prevista em {resetDateLabel}.
        </span>
        <a
          href={contactHref}
          target={contactHref.startsWith('http') ? '_blank' : undefined}
          rel={contactHref.startsWith('http') ? 'noreferrer' : undefined}
          className="px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black inline-flex items-center gap-1"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Solicitar Upgrade / Créditos</span>
        </a>
      </div>
    </div>
  );
};

interface TenantBlockedScreenProps {
  isManager: boolean;
  onBypassForAdmin: () => void;
  onOpenAuth: () => void;
  onOpenPlans?: () => void;
}

export const TenantBlockedScreen: React.FC<TenantBlockedScreenProps> = ({
  isManager,
  onBypassForAdmin,
  onOpenAuth,
  onOpenPlans,
}) => {
  const { tenant, refreshTenantFromDb, isHydratingTenant } = useTenant();
  const [checking, setChecking] = useState(false);
  const access = evaluateTenantAccess(tenant);
  const planMeta = PLAN_CATALOG[tenant.plan] || PLAN_CATALOG.PRO;
  const contactHref = resolveBillingContactHref(tenant.billingCtaUrl, tenant.supportEmail, tenant.brandName);

  const reasonCopy = (() => {
    switch (access.blockReason) {
      case 'TRIAL_EXPIRED':
        return {
          badge: 'Período de Degustação Encerrado',
          title: 'Seu período de degustação chegou ao fim',
          description: `A licença de teste de ${tenant.brandName} no plano ${planMeta.label} foi concluída. Ative sua assinatura para liberar imediatamente todo o catálogo, Radar IA, Dossiês e gestão de imóveis.`,
        };
      case 'SUSPENDED':
        return {
          badge: 'Assinatura Suspensa',
          title: 'Acesso temporariamente suspenso por pendência financeira',
          description: `Identificamos uma pendência na assinatura da empresa ${tenant.brandName}. Assim que o pagamento for confirmado, todo o ambiente é reativado automaticamente.`,
        };
      case 'CANCELED':
        return {
          badge: 'Assinatura Cancelada',
          title: 'Licença encerrada ou cancelada',
          description: `A assinatura vinculada a ${tenant.brandName} encontra-se cancelada no momento. Entre em contato caso deseje reativar sua operação.`,
        };
      case 'INACTIVE':
      default:
        return {
          badge: 'Licença Inativa',
          title: 'Ambiente temporariamente indisponível',
          description: `Esta empresa está com a licença inativa no momento. Caso já tenha regularizado, clique em "Verificar acesso" abaixo.`,
        };
    }
  })();

  const handleCheck = async () => {
    setChecking(true);
    try {
      await refreshTenantFromDb();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-white flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-xl bg-white text-slate-900 rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        <div
          className="p-6 text-white flex items-center justify-between gap-4"
          style={{ background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})` }}
        >
          <div className="flex items-center gap-3 min-w-0">
            {tenant.showLogo && tenant.logoUrl ? (
              <img
                src={tenant.logoUrl}
                alt={tenant.brandName}
                className="h-11 w-auto max-w-[140px] object-contain bg-white rounded-xl p-1.5 shadow-sm"
              />
            ) : null}
            <div className="min-w-0">
              <span className="text-[10px] font-black uppercase tracking-widest opacity-80 block">
                Controle de Licenciamento
              </span>
              <h2 className="text-lg font-black truncate">{tenant.brandName}</h2>
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5 text-white" />
          </div>
        </div>

        <div className="p-6 sm:p-7 space-y-5 text-sm">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 text-xs font-black">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>{reasonCopy.badge}</span>
          </div>

          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 leading-tight">
              {reasonCopy.title}
            </h1>
            <p className="text-slate-600 text-xs sm:text-sm leading-relaxed">
              {reasonCopy.description}
            </p>
          </div>

          {tenant.billingNote && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
              <strong className="block font-black mb-0.5">Aviso da administração:</strong>
              {tenant.billingNote}
            </div>
          )}

          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-start gap-3 text-xs text-emerald-950">
            <Database className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <strong className="block font-black">Seus dados estão preservados</strong>
              <span className="text-emerald-800">
                Imóveis salvos, Livro Caixa, Obras, Parceiros e histórico de análises permanecem intactos e serão restaurados automaticamente após a ativação do plano{' '}
                <strong>{planMeta.label}</strong>
                {tenant.monthlyPriceBrl ? ` (R$ ${tenant.monthlyPriceBrl.toLocaleString('pt-BR')}/mês)` : ''}.
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <a
              href={contactHref}
              target={contactHref.startsWith('http') ? '_blank' : undefined}
              rel={contactHref.startsWith('http') ? 'noreferrer' : undefined}
              className="flex-1 py-3 px-4 rounded-2xl text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md hover:opacity-95 transition-opacity"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              <CreditCard className="w-4 h-4" />
              <span>Regularizar / Ativar Assinatura</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            <button
              type="button"
              onClick={handleCheck}
              disabled={checking || isHydratingTenant}
              className="py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking || isHydratingTenant ? 'animate-spin' : ''}`} />
              <span>Já regularizei — Verificar</span>
            </button>

            {onOpenPlans && (
              <button
                type="button"
                onClick={onOpenPlans}
                className="py-3 px-4 rounded-2xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-black text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ver Planos</span>
              </button>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={onOpenAuth}
              className="text-slate-500 hover:text-slate-800 font-bold inline-flex items-center gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Entrar como Administrador</span>
            </button>

            {isManager && (
              <button
                type="button"
                onClick={onBypassForAdmin}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Modo Inspeção (Admin)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
