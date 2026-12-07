import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Palette,
  EyeOff,
  Eye,
  Copy,
  Check,
  Sparkles,
  Building2,
  Percent,
  Sliders,
  RotateCcw,
  Shield,
  Upload,
  CreditCard,
  Globe,
  Clock,
  Link2,
  Lock,
  Loader2,
  Ban,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Users,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useTenant, type TenantFeatures } from '../config/tenant';
import { useAuth } from '../config/auth';
import { getTenantIconUrl } from '../utils/brandingIcons';
import {
  evaluateTenantAccess,
  getSubscriptionStatusMeta,
  PLAN_CATALOG,
  type TenantPlan,
  type TenantSubscriptionStatus,
} from '../utils/tenantBilling';
import { updateTenantInSupabase } from '../utils/adminStakeholdersService';
import {
  createShareToken,
  listShareTokens,
  revokeShareToken,
  reactivateShareToken,
  buildControlledShareUrl,
  type ShareTokenRecord,
} from '../utils/shareTokensService';
import {
  fetchTenantMembers,
  updateTenantMemberStatus,
  updateTenantMemberRole,
  type TenantMemberRecord,
  type TenantMembersSummary,
} from '../utils/tenantUsersService';

interface WhiteLabelStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COLOR_SWATCHES = [
  { label: 'Slate Executivo', primary: '#0f172a', accent: '#2563eb' },
  { label: 'Laranja Leilão', primary: '#ea580c', accent: '#dc2626' },
  { label: 'Esmeralda Imob', primary: '#065f46', accent: '#10b981' },
  { label: 'Azul Corporativo', primary: '#1e3a8a', accent: '#0284c7' },
  { label: 'Índigo SaaS', primary: '#312e81', accent: '#6366f1' },
];

const FEATURE_LABELS: { key: keyof TenantFeatures; label: string; desc: string }[] = [
  { key: 'map', label: 'Mapa Interativo 2D/3D', desc: 'Visualização geográfica integrada ao catálogo' },
  { key: 'journey', label: 'Minha Jornada (Passo a Passo)', desc: 'Esteira completa do arrematante' },
  { key: 'partners', label: 'Marketplace de Parceiros + Split', desc: 'Corretores, advogados, pedreiros e administradores' },
  { key: 'ledger', label: 'Livro Caixa', desc: 'Controle financeiro de arrematação e obra' },
  { key: 'renovation', label: 'Campo & Obra', desc: 'Gestão de reforma para revenda' },
  { key: 'portfolio', label: 'Carteira & Performance', desc: 'Visão consolidada do investidor' },
  { key: 'copilot', label: 'IA (Voz)', desc: 'Assistente inteligente de análise' },
  {
    key: 'bestOffersIa',
    label: 'Melhores Ofertas IA (Top 10 Liquidez)',
    desc: 'Diferencial Pro/Enterprise: curadoria IA por liquidez Alta/Média/Baixa + validação de cidades',
  },
  { key: 'adminSync', label: 'Painel Admin / Carga dos Bancos', desc: 'Exibe a aba técnica de sincronização e robôs' },
];

function toDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export const WhiteLabelStudioModal: React.FC<WhiteLabelStudioModalProps> = ({ isOpen, onClose }) => {
  const {
    tenant,
    updateTenant,
    applyPreset,
    resetTenant,
    refreshTenantFromDb,
    getShareableWhiteLabelUrl,
  } = useTenant();
  const { user } = useAuth();

  const [copied, setCopied] = useState(false);

  // Estado editável de Plano & Trial
  const [editPlan, setEditPlan] = useState<TenantPlan>(tenant.plan);
  const [editSubStatus, setEditSubStatus] = useState<TenantSubscriptionStatus>(
    tenant.subscriptionStatus
  );
  const [editTrialDate, setEditTrialDate] = useState<string>(toDateInputValue(tenant.trialEndsAt));
  const [savingBilling, setSavingBilling] = useState(false);
  const [billingFeedback, setBillingFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  // Estado de geração & gestão de Links Protegidos (`share_tokens`)
  const [linkLabel, setLinkLabel] = useState<string>('');
  const [linkExpiryHours, setLinkExpiryHours] = useState<number | null>(72);
  const [linkMaxViews, setLinkMaxViews] = useState<string>('');
  const [generatingToken, setGeneratingToken] = useState(false);
  const [generatedControlledUrl, setGeneratedControlledUrl] = useState<string | null>(null);
  const [tokenFeedback, setTokenFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [tokensList, setTokensList] = useState<ShareTokenRecord[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);

  // Estado de Gestão de Clientes/Usuários da Empresa (`tenant_members`)
  const [membersList, setMembersList] = useState<TenantMemberRecord[]>([]);
  const [membersSummary, setMembersSummary] = useState<TenantMembersSummary>({
    total: 0,
    active: 0,
    blocked: 0,
    withConsent: 0,
  });
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setEditPlan(tenant.plan);
    setEditSubStatus(tenant.subscriptionStatus);
    setEditTrialDate(toDateInputValue(tenant.trialEndsAt));
    setBillingFeedback(null);
  }, [isOpen, tenant.id, tenant.plan, tenant.subscriptionStatus, tenant.trialEndsAt]);

  const loadTokens = useCallback(async () => {
    if (!user?.isManager) return;
    setLoadingTokens(true);
    try {
      const res = await listShareTokens(tenant.slug);
      if (res.ok) {
        setTokensList(res.items);
      }
    } finally {
      setLoadingTokens(false);
    }
  }, [tenant.slug, user?.isManager]);

  const loadMembers = useCallback(async () => {
    if (!user?.isManager || !UUID_REGEX.test(tenant.id)) return;
    setLoadingMembers(true);
    setMembersError(null);
    try {
      const res = await fetchTenantMembers(tenant.id);
      if (res.ok) {
        setMembersList(res.items);
        setMembersSummary(res.summary);
      } else {
        setMembersError(res.error || 'Falha ao carregar usuários desta empresa.');
      }
    } finally {
      setLoadingMembers(false);
    }
  }, [tenant.id, user?.isManager]);

  useEffect(() => {
    if (!isOpen) return;
    loadTokens();
    loadMembers();
  }, [isOpen, loadTokens, loadMembers]);

  if (!isOpen) return null;

  const isWhiteLabelMode = tenant.slug === 'whitelabel';
  const access = evaluateTenantAccess(tenant);
  const subMeta = getSubscriptionStatusMeta(tenant.subscriptionStatus, access.trialDaysRemaining);
  const planMeta = PLAN_CATALOG[tenant.plan] || PLAN_CATALOG.PRO;
  const shareUrl = getShareableWhiteLabelUrl();

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt('Copie o link direto:', shareUrl);
    }
  };

  const handleSelectTrialDays = (days: number) => {
    setEditSubStatus('TRIAL');
    setEditTrialDate(addDaysIso(days).slice(0, 10));
  };

  const handleSaveBillingSettings = async () => {
    setSavingBilling(true);
    setBillingFeedback(null);

    const nextPlanMeta = PLAN_CATALOG[editPlan] || PLAN_CATALOG.PRO;
    const resolvedTrialIso =
      editSubStatus === 'TRIAL'
        ? editTrialDate
          ? new Date(`${editTrialDate}T23:59:59`).toISOString()
          : addDaysIso(7)
        : null;
    const nextActive = editSubStatus !== 'SUSPENDED' && editSubStatus !== 'CANCELED';

    // Atualiza imediatamente no ambiente ativo
    const syncedFeatures = {
      ...tenant.features,
      bestOffersIa: Boolean(nextPlanMeta.defaultFeatures.bestOffersIa),
    };
    updateTenant({
      plan: editPlan,
      subscriptionStatus: editSubStatus,
      trialEndsAt: resolvedTrialIso,
      aiCreditsLimit: nextPlanMeta.defaultAiCredits,
      active: nextActive,
      features: syncedFeatures,
    });

    if (user?.isManager && UUID_REGEX.test(tenant.id)) {
      const res = await updateTenantInSupabase(tenant.id, {
        plan: editPlan,
        subscription_status: editSubStatus,
        trial_ends_at: resolvedTrialIso,
        ai_credits_limit: nextPlanMeta.defaultAiCredits,
        active: nextActive,
        features: syncedFeatures,
      });

      if (!res.ok) {
        setBillingFeedback({
          type: 'err',
          msg: `Aplicado localmente, mas falhou ao gravar no Supabase: ${res.error}`,
        });
        setSavingBilling(false);
        return;
      }
      await refreshTenantFromDb(tenant.slug);
      setBillingFeedback({
        type: 'ok',
        msg:
          editSubStatus === 'TRIAL'
            ? `Trial salvo no banco até ${new Date(resolvedTrialIso!).toLocaleDateString('pt-BR')} (${nextPlanMeta.label}).`
            : `Plano ${nextPlanMeta.label} (${editSubStatus}) salvo no Supabase com sucesso.`,
      });
    } else {
      setBillingFeedback({
        type: 'ok',
        msg:
          editSubStatus === 'TRIAL' && resolvedTrialIso
            ? `Degustação aplicada na sessão até ${new Date(resolvedTrialIso).toLocaleDateString('pt-BR')}.`
            : `Configuração de plano aplicada na sessão.`,
      });
    }
    setSavingBilling(false);
  };

  const handleGenerateControlledToken = async () => {
    setGeneratingToken(true);
    setTokenFeedback(null);
    try {
      const parsedMax = linkMaxViews.trim() ? Number(linkMaxViews.trim()) : null;
      const res = await createShareToken({
        tenantId: UUID_REGEX.test(tenant.id) ? tenant.id : null,
        tenantSlug: tenant.slug || 'whitelabel',
        scope: 'COURSE_CAMPAIGN',
        label: linkLabel.trim() || `Divulgação ${tenant.brandName}`,
        expiresInHours: linkExpiryHours,
        maxViews: parsedMax && Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : null,
        trialDays: editSubStatus === 'TRIAL' && editTrialDate ? Math.max(1, Math.ceil((new Date(`${editTrialDate}T23:59:59`).getTime() - Date.now()) / 86400000)) : null,
      });

      if (!res.ok || !res.item) {
        setTokenFeedback({
          type: 'err',
          msg: res.error || 'Não foi possível gerar o link protegido.',
        });
        return;
      }

      const fullUrl = buildControlledShareUrl(shareUrl, res.item.token);
      setGeneratedControlledUrl(fullUrl);
      setTokensList((prev) => [res.item!, ...prev]);

      try {
        await navigator.clipboard.writeText(fullUrl);
        setTokenFeedback({
          type: 'ok',
          msg: 'Link protegido criado no banco de dados e copiado para sua área de transferência!',
        });
      } catch {
        setTokenFeedback({
          type: 'ok',
          msg: 'Link protegido criado no banco de dados! Copie no campo abaixo.',
        });
      }
    } finally {
      setGeneratingToken(false);
    }
  };

  const handleRevokeToken = async (item: ShareTokenRecord) => {
    const res = await revokeShareToken({ id: item.id });
    if (res.ok && res.item) {
      setTokensList((prev) => prev.map((t) => (t.id === item.id ? res.item! : t)));
    }
  };

  const handleReactivateToken = async (item: ShareTokenRecord) => {
    const res = await reactivateShareToken({ id: item.id }, linkExpiryHours || 72);
    if (res.ok && res.item) {
      setTokensList((prev) => prev.map((t) => (t.id === item.id ? res.item! : t)));
    }
  };

  const handleToggleMemberStatus = async (m: TenantMemberRecord) => {
    const nextStatus: 'ACTIVE' | 'BLOCKED' = m.status === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED';
    setUpdatingMemberId(m.id);
    setMembersError(null);
    try {
      const res = await updateTenantMemberStatus(tenant.id, m.id, nextStatus);
      if (!res.ok) {
        setMembersError(res.error || 'Não foi possível alterar status do usuário.');
        return;
      }
      setMembersList((prev) => {
        const updatedList = prev.map((row) =>
          row.id === m.id ? { ...row, status: nextStatus } : row
        );
        setMembersSummary({
          total: updatedList.length,
          active: updatedList.filter((r) => r.status === 'ACTIVE').length,
          blocked: updatedList.filter((r) => r.status === 'BLOCKED').length,
          withConsent: updatedList.filter((r) => Boolean(r.terms_accepted_at)).length,
        });
        return updatedList;
      });
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleToggleMemberRole = async (m: TenantMemberRecord) => {
    if (m.role !== 'investor' && m.role !== 'partner') return;
    const nextRole: 'investor' | 'partner' = m.role === 'investor' ? 'partner' : 'investor';
    setUpdatingMemberId(m.id);
    setMembersError(null);
    try {
      const res = await updateTenantMemberRole(tenant.id, m.id, nextRole);
      if (!res.ok) {
        setMembersError(res.error || 'Não foi possível alterar perfil do usuário.');
        return;
      }
      setMembersList((prev) =>
        prev.map((row) => (row.id === m.id ? { ...row, role: nextRole } : row))
      );
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const filteredMembers = membersList.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (m.email || '').toLowerCase().includes(q) ||
      (m.full_name || '').toLowerCase().includes(q) ||
      (m.phone || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white w-full max-w-3xl rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-5 sm:p-6 bg-slate-900 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center">
              <Palette className="w-5 h-5 text-sky-400" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-sky-400 block">
                Multi-Tenant, Trial &amp; Controle de Links
              </span>
              <h2 className="text-lg font-black text-white">White-Label Studio</h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 text-xs">
          {/* Quick Mode Switcher */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-black text-slate-900 text-sm flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-sky-600" /> Modo de Apresentação Comercial
                </h3>
                <p className="text-slate-500 text-[11px] mt-0.5">
                  Alterne instantaneamente entre G2 Auction (Padrão White-Label) e G2 AUCTION (Clássico), ou gere links com expiração controlada.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1.5 transition-colors"
                title="Copia a URL simples sem token de expiração"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copiado!' : 'Copiar Link Direto'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                onClick={() => applyPreset('whitelabel')}
                className={`p-3.5 rounded-2xl border-2 text-left transition-all ${
                  isWhiteLabelMode
                    ? 'border-sky-600 bg-sky-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-black text-slate-900 text-xs">Marca Padrão White-Label (G2 Auction)</span>
                  <Eye className="w-4 h-4 text-sky-600" />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Identidade oficial padrão da plataforma G2 Auction, pronta para demonstração e licenciamento B2B.
                </p>
              </button>

              <button
                onClick={() => applyPreset('g2')}
                className={`p-3.5 rounded-2xl border-2 text-left transition-all ${
                  !isWhiteLabelMode
                    ? 'border-orange-500 bg-orange-50/60'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-black text-slate-900 text-xs">Licenciado: G2 AUCTION</span>
                  <EyeOff className="w-4 h-4 text-orange-600" />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Exemplo de empresa licenciada com logotipo G2, paleta laranja e tela de apresentação.
                </p>
              </button>
            </div>
          </div>

          {/* Plano, Ativação de Trial & Licenciamento (100% Editável) */}
          <div className="bg-slate-900 text-white p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-sky-400" />
                <span className="font-black text-sm">Plano &amp; Degustação (Trial): {planMeta.label}</span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${subMeta.badgeClass}`}>
                  {subMeta.label}
                </span>
              </div>
              <span className="text-[11px] text-slate-300 font-bold">
                Créditos IA: {access.aiCreditsUsed}/{access.aiCreditsLimit} ({access.aiCreditsRemaining} restantes)
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  access.aiUsagePct >= 90 ? 'bg-amber-400' : 'bg-sky-400'
                }`}
                style={{ width: `${Math.min(100, access.aiUsagePct)}%` }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                  Plano Contratado / Demo
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['STARTER', 'PRO', 'ENTERPRISE'] as TenantPlan[]).map((pId) => (
                    <button
                      key={pId}
                      type="button"
                      onClick={() => setEditPlan(pId)}
                      className={`py-2 px-2 rounded-xl font-black text-[11px] border transition-colors ${
                        editPlan === pId
                          ? 'bg-sky-500 text-slate-950 border-sky-400'
                          : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      {PLAN_CATALOG[pId].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                  Status da Assinatura
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'ACTIVE', label: 'Ativo' },
                      { id: 'TRIAL', label: 'Trial' },
                      { id: 'PAST_DUE', label: 'Pendente' },
                      { id: 'SUSPENDED', label: 'Suspenso' },
                    ] as { id: TenantSubscriptionStatus; label: string }[]
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setEditSubStatus(st.id);
                        if (st.id === 'TRIAL' && !editTrialDate) {
                          setEditTrialDate(addDaysIso(7).slice(0, 10));
                        }
                      }}
                      className={`py-2 px-2 rounded-xl font-black text-[11px] border transition-colors ${
                        editSubStatus === st.id
                          ? st.id === 'TRIAL'
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : st.id === 'SUSPENDED'
                            ? 'bg-red-500 text-white border-red-400'
                            : 'bg-emerald-500 text-slate-950 border-emerald-400'
                          : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {editSubStatus === 'TRIAL' && (
              <div className="bg-slate-800/80 border border-slate-700 rounded-2xl p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-amber-300 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" /> Definir Prazo do Trial (Degustação)
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {[3, 7, 14, 30].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleSelectTrialDays(d)}
                        className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-amber-400 hover:text-slate-950 text-slate-200 font-bold text-[10px] border border-slate-700 transition-colors"
                      >
                        +{d} dias
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-[11px] text-slate-300 font-bold">Expira em:</label>
                  <input
                    type="date"
                    value={editTrialDate}
                    onChange={(e) => setEditTrialDate(e.target.value)}
                    className="bg-slate-900 border border-slate-600 rounded-xl px-3 py-1.5 text-xs font-bold text-white"
                  />
                  <span className="text-[10px] text-slate-400">
                    Após essa data, visitantes sem assinatura ativa verão o bloqueio de degustação encerrada.
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 truncate max-w-md">
                <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="truncate">
                  {tenant.customDomain ? `Domínio próprio: ${tenant.customDomain}` : shareUrl}
                </span>
              </span>

              <button
                type="button"
                disabled={savingBilling}
                onClick={handleSaveBillingSettings}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-md disabled:opacity-60"
              >
                {savingBilling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>{savingBilling ? 'Salvando...' : 'Salvar Plano & Trial'}</span>
              </button>
            </div>

            {billingFeedback && (
              <div
                className={`p-2.5 rounded-xl text-[11px] font-bold flex items-center gap-2 ${
                  billingFeedback.type === 'ok'
                    ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200'
                    : 'bg-red-500/20 border border-red-400/40 text-red-200'
                }`}
              >
                {billingFeedback.type === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{billingFeedback.msg}</span>
              </div>
            )}
          </div>

          {/* Gerador & Controle de Links Protegidos (`share_tokens`) — Para Cursos e Divulgação */}
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-black text-indigo-950 text-sm flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-indigo-600" /> Links Protegidos Anti-Viralização (Cursos &amp; Campanhas)
                </h3>
                <p className="text-[11px] text-indigo-900 mt-0.5">
                  Gere links únicos validados no servidor (`share_tokens`). Funciona até em aba anônima: ao vencer o prazo, atingir o limite de acessos ou ser revogado, o acesso é bloqueado automaticamente.
                </p>
              </div>
              {user?.isManager && (
                <button
                  type="button"
                  onClick={loadTokens}
                  disabled={loadingTokens}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-indigo-200 text-indigo-800 font-bold text-[11px] inline-flex items-center gap-1 hover:bg-indigo-100"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingTokens ? 'animate-spin' : ''}`} />
                  <span>Atualizar Lista</span>
                </button>
              )}
            </div>

            {!user?.isManager ? (
              <div className="bg-white border border-indigo-200 rounded-xl p-3 text-[11px] text-slate-700">
                Faça login como <strong>Administrador / Gestor</strong> para gerar, rastrear e revogar links controlados no banco de dados.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white p-3.5 rounded-2xl border border-indigo-100">
                  <div className="sm:col-span-5 space-y-1">
                    <label className="font-bold text-slate-700 block text-[11px]">
                      Identificação do Link / Turma
                    </label>
                    <input
                      type="text"
                      value={linkLabel}
                      onChange={(e) => setLinkLabel(e.target.value)}
                      placeholder="Ex: Turma Curso Leilões Dez/2026"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <label className="font-bold text-slate-700 block text-[11px]">Validade do Link</label>
                    <div className="flex flex-wrap gap-1">
                      {[
                        { h: 24, label: '24h' },
                        { h: 72, label: '72h' },
                        { h: 168, label: '7d' },
                        { h: 360, label: '15d' },
                        { h: 720, label: '30d' },
                        { h: null, label: 'Sem prazo' },
                      ].map((opt) => (
                        <button
                          key={String(opt.h)}
                          type="button"
                          onClick={() => setLinkExpiryHours(opt.h)}
                          className={`px-2 py-1.5 rounded-lg text-[10px] font-black border transition-colors ${
                            linkExpiryHours === opt.h
                              ? 'bg-indigo-700 text-white border-indigo-700'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <label className="font-bold text-slate-700 block text-[11px]">Limite de Acessos</label>
                    <input
                      type="number"
                      min={1}
                      value={linkMaxViews}
                      onChange={(e) => setLinkMaxViews(e.target.value)}
                      placeholder="Ilimitado (ou nº)"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-12 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-1 text-[10px] text-slate-500">
                      <span>Atalhos de limite:</span>
                      {[
                        { v: '', l: 'Ilimitado' },
                        { v: '50', l: '50' },
                        { v: '100', l: '100' },
                        { v: '250', l: '250' },
                      ].map((q) => (
                        <button
                          key={q.l}
                          type="button"
                          onClick={() => setLinkMaxViews(q.v)}
                          className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
                        >
                          {q.l}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={generatingToken}
                      onClick={handleGenerateControlledToken}
                      className="px-4 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-black text-xs inline-flex items-center gap-1.5 shadow-sm disabled:opacity-60"
                    >
                      {generatingToken ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {generatingToken ? 'Gerando...' : 'Gerar & Copiar Link Protegido'}
                      </span>
                    </button>
                  </div>
                </div>

                {generatedControlledUrl && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] font-black uppercase text-emerald-800 block">
                        URL Protegida Pronta para Divulgação:
                      </span>
                      <code className="text-[11px] font-bold text-slate-900 break-all">
                        {generatedControlledUrl}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(generatedControlledUrl);
                        setCopiedTokenId('latest');
                        setTimeout(() => setCopiedTokenId(null), 2000);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] shrink-0"
                    >
                      {copiedTokenId === 'latest' ? 'Copiado!' : 'Copiar URL'}
                    </button>
                  </div>
                )}

                {tokenFeedback && (
                  <div
                    className={`p-2.5 rounded-xl text-[11px] font-bold ${
                      tokenFeedback.type === 'ok'
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-red-100 text-red-900'
                    }`}
                  >
                    {tokenFeedback.msg}
                  </div>
                )}

                {tokensList.length > 0 && (
                  <div className="bg-white rounded-2xl border border-indigo-100 divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {tokensList.map((tk) => {
                      const isExpired = tk.expires_at ? Date.now() > new Date(tk.expires_at).getTime() : false;
                      const isMaxed =
                        typeof tk.max_views === 'number' && tk.max_views > 0 && tk.views_count >= tk.max_views;
                      const statusBadge = tk.revoked
                        ? { label: 'Revogado', cls: 'bg-red-100 text-red-800' }
                        : isExpired
                        ? { label: 'Expirado', cls: 'bg-amber-100 text-amber-800' }
                        : isMaxed
                        ? { label: 'Limite atingido', cls: 'bg-amber-100 text-amber-800' }
                        : { label: 'Ativo', cls: 'bg-emerald-100 text-emerald-800' };

                      const tkUrl = buildControlledShareUrl(shareUrl, tk.token, tk.property_id);

                      return (
                        <div
                          key={tk.id}
                          className="p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-black text-slate-900 truncate">
                                {tk.label || tk.token}
                              </span>
                              <span className={`px-2 py-0.5 rounded-full font-black text-[9.5px] ${statusBadge.cls}`}>
                                {statusBadge.label}
                              </span>
                              <span className="text-[10px] text-slate-500 font-mono">
                                ?st={tk.token}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500">
                              <strong>{tk.views_count}</strong> acessos ({tk.unique_visitors_count} únicos)
                              {tk.max_views ? ` / máx ${tk.max_views}` : ' (sem limite)'} ·{' '}
                              {tk.expires_at
                                ? `Expira em ${new Date(tk.expires_at).toLocaleString('pt-BR', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : 'Sem prazo'}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard.writeText(tkUrl);
                                setCopiedTokenId(tk.id);
                                setTimeout(() => setCopiedTokenId(null), 2000);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold"
                            >
                              {copiedTokenId === tk.id ? 'Copiado!' : 'Copiar'}
                            </button>
                            {!tk.revoked ? (
                              <button
                                type="button"
                                onClick={() => handleRevokeToken(tk)}
                                className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-black inline-flex items-center gap-1"
                              >
                                <Ban className="w-3 h-3" />
                                <span>Revogar</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleReactivateToken(tk)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black"
                              >
                                Reativar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Gestão de Clientes / Usuários White-Label */}
          {user?.isManager && UUID_REGEX.test(tenant.id) && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-black text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-sky-600" /> Clientes / Usuários desta Empresa (White-Label)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Cada licenciado controla seus próprios usuários, acompanha o aceite LGPD e pode bloquear acessos em 1 clique.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadMembers}
                  disabled={loadingMembers}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingMembers ? 'animate-spin' : ''}`} />
                  <span>Atualizar lista</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-white border border-slate-200 rounded-xl p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Ativos</span>
                  <span className="text-sm font-black text-emerald-700">{membersSummary.active}</span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Bloqueados</span>
                  <span className="text-sm font-black text-red-700">{membersSummary.blocked}</span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Aceite LGPD</span>
                  <span className="text-sm font-black text-sky-700">{membersSummary.withConsent}</span>
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Filtrar por nome, e-mail ou telefone..."
                  className="w-full bg-white border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-xs font-medium text-slate-800"
                />
              </div>

              {membersError && (
                <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-xl text-[11px] font-bold">
                  {membersError}
                </div>
              )}

              {loadingMembers && membersList.length === 0 ? (
                <div className="text-center py-4 text-[11px] text-slate-500 font-bold">
                  Carregando clientes desta empresa...
                </div>
              ) : filteredMembers.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-3 text-center text-[11px] text-slate-500">
                  Nenhum usuário cadastrado ou encontrado nesta empresa ainda.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {filteredMembers.map((m) => {
                    const isAdminRow = m.role === 'superadmin' || m.role === 'tenant_admin';
                    const isBlocked = m.status === 'BLOCKED';
                    return (
                      <div
                        key={m.id}
                        className="bg-white border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-black text-slate-900 truncate">
                              {m.full_name || m.email || `Usuário ${m.user_id.slice(0, 8)}`}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md font-black text-[10px] ${
                                m.role === 'superadmin'
                                  ? 'bg-purple-100 text-purple-800'
                                  : m.role === 'tenant_admin'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : m.role === 'partner'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-sky-100 text-sky-800'
                              }`}
                            >
                              {m.role === 'superadmin'
                                ? 'Superadmin'
                                : m.role === 'tenant_admin'
                                ? 'Admin Empresa'
                                : m.role === 'partner'
                                ? 'Parceiro'
                                : 'Investidor'}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md font-black text-[10px] ${
                                isBlocked
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {isBlocked ? 'Bloqueado' : 'Ativo'}
                            </span>
                            {m.terms_accepted_at && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px]"
                                title={`Aceito em ${new Date(m.terms_accepted_at).toLocaleString('pt-BR')}`}
                              >
                                <ShieldCheck className="w-3 h-3" />
                                <span>LGPD {m.terms_version || 'OK'}</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate mt-0.5">
                            {m.email || m.user_id}
                            {m.phone ? ` · ${m.phone}` : ''}
                            {m.last_seen_at
                              ? ` · Último acesso: ${new Date(m.last_seen_at).toLocaleDateString('pt-BR')}`
                              : ''}
                          </div>
                        </div>

                        {!isAdminRow && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={updatingMemberId === m.id}
                              onClick={() => handleToggleMemberRole(m)}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold disabled:opacity-50"
                              title="Alternar entre Investidor e Parceiro"
                            >
                              {m.role === 'investor' ? 'Virar Parceiro' : 'Virar Investidor'}
                            </button>
                            <button
                              type="button"
                              disabled={updatingMemberId === m.id}
                              onClick={() => handleToggleMemberStatus(m)}
                              className={`px-2.5 py-1 rounded-lg font-black inline-flex items-center gap-1 disabled:opacity-50 ${
                                isBlocked
                                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                  : 'bg-red-50 hover:bg-red-100 text-red-700'
                              }`}
                            >
                              {isBlocked ? (
                                <span>Reativar</span>
                              ) : (
                                <>
                                  <Ban className="w-3 h-3" />
                                  <span>Bloquear</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Identidade do Tenant */}
          <div className="space-y-4">
            <h3 className="font-black text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-slate-500" /> Identidade Visual da Empresa Licenciada
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Nome da Plataforma</label>
                <input
                  type="text"
                  value={tenant.brandName}
                  onChange={(e) => updateTenant({ brandName: e.target.value })}
                  placeholder="Ex: ImobLeilões Pro"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-900 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Slogan / Subtítulo</label>
                <input
                  type="text"
                  value={tenant.tagline}
                  onChange={(e) => updateTenant({ tagline: e.target.value })}
                  placeholder="Ex: Plataforma de Ativos Imobiliários"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-medium text-slate-800 focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-900 block">Exibir Logotipo</span>
                  <span className="text-[11px] text-slate-500">
                    Desligado = 100% sem imagem de logo
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={tenant.showLogo}
                  onChange={(e) => updateTenant({ showLogo: e.target.checked })}
                  className="w-5 h-5 accent-blue-600 cursor-pointer"
                />
              </div>

              {tenant.showLogo && (
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 block">Logotipo da Contratante (URL ou Upload)</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={tenant.logoUrl || ''}
                      onChange={(e) => updateTenant({ logoUrl: e.target.value || null })}
                      placeholder="https://cliente.com.br/logo.png"
                      className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-medium text-slate-800"
                    />
                    <label
                      className="px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer flex items-center gap-1.5 shrink-0 transition-colors"
                      title="Enviar imagem PNG, JPG, SVG ou WebP (máx. 500 KB)"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (file.size > 512000) {
                            window.alert('Escolha um logotipo com no máximo 500 KB.');
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              updateTenant({ logoUrl: reader.result, showLogo: true });
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Preview automático Favicon + Ícone PWA */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex items-center gap-3">
              <img
                src={getTenantIconUrl(tenant)}
                alt="Ícone do app"
                className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200 p-0.5 shrink-0"
              />
              <div className="text-[11px] text-slate-600 leading-snug">
                <strong className="text-slate-900 block">Favicon e Ícone PWA automáticos</strong>
                Atualiza em tempo real a aba do navegador, notificações e o ícone instalável conforme a empresa contratante.
              </div>
            </div>

            {/* Paleta de Cores */}
            <div className="space-y-2">
              <label className="font-bold text-slate-700 block">Paleta Rápida do Tema</label>
              <div className="flex flex-wrap gap-2">
                {COLOR_SWATCHES.map((swatch) => {
                  const active = tenant.primaryColor === swatch.primary && tenant.accentColor === swatch.accent;
                  return (
                    <button
                      key={swatch.label}
                      onClick={() => updateTenant({ primaryColor: swatch.primary, accentColor: swatch.accent })}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all ${
                        active ? 'border-slate-900 bg-slate-100 shadow-xs' : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-black/10"
                        style={{ background: `linear-gradient(135deg, ${swatch.primary}, ${swatch.accent})` }}
                      />
                      <span>{swatch.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Monetização & Split Payment */}
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <h3 className="font-black text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-emerald-600" /> Regras de Split Payment (Monetização de Parceiros)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Fee do Proprietário da Plataforma (%)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={tenant.platformFeePct}
                  onChange={(e) => updateTenant({ platformFeePct: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-black text-slate-900"
                />
                <span className="text-[10px] text-slate-500 block">
                  Retido automaticamente na fonte a cada contratação na Área do Parceiro.
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Comissão do Licenciado White-Label (%)</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  value={tenant.tenantFeePct}
                  onChange={(e) => updateTenant({ tenantFeePct: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-black text-slate-900"
                />
                <span className="text-[10px] text-slate-500 block">
                  Opcional: permite ao comprador do White-Label também ganhar sobre serviços na sua base.
                </span>
              </div>
            </div>
          </div>

          {/* Feature Flags */}
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <h3 className="font-black text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Sliders className="w-4 h-4 text-slate-500" /> Módulos Habilitados para esta Empresa
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {FEATURE_LABELS.map((feat) => (
                <label
                  key={feat.key}
                  className={`p-3 rounded-2xl border flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                    feat.key === 'adminSync'
                      ? 'border-amber-200 bg-amber-50/50'
                      : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100/70'
                  }`}
                >
                  <div>
                    <span className="font-bold text-slate-900 flex items-center gap-1">
                      {feat.key === 'adminSync' && <Shield className="w-3.5 h-3.5 text-amber-600" />}
                      {feat.label}
                    </span>
                    <span className="text-[10px] text-slate-500 block mt-0.5">{feat.desc}</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={tenant.features[feat.key]}
                    onChange={(e) => updateTenant({ features: { [feat.key]: e.target.checked } })}
                    className="w-4 h-4 mt-0.5 accent-blue-600"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            onClick={resetTenant}
            className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1.5 px-3 py-2 rounded-xl hover:bg-slate-200/60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restaurar Padrão</span>
          </button>

          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl text-xs font-black text-white shadow-sm transition-opacity hover:opacity-90"
            style={{ backgroundColor: tenant.primaryColor }}
          >
            Aplicar e Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
