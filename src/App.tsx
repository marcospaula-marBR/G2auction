import { useState, useEffect, useMemo, useRef } from 'react';
import { Header } from './components/Header';
import { AICopilot } from './components/AICopilot';
import { PropertyDetailModal } from './components/PropertyDetailModal';
import { MaxBidCalculator } from './components/MaxBidCalculator';
import { MyPropertiesHub } from './components/MyPropertiesHub';
import { PartnerNetwork } from './components/PartnerNetwork';
import { PortfolioDashboard } from './components/PortfolioDashboard';
import { PropertyReportModal } from './components/PropertyReportModal';
import { IntroSplash } from './components/IntroSplash';
import { PropertyCatalogPage } from './components/PropertyCatalogPage';
import { JourneyPage } from './components/JourneyPage';
import { WhiteLabelStudioModal } from './components/WhiteLabelStudioModal';
import { AuthModal } from './components/AuthModal';
import { RadarIAModal } from './components/RadarIAModal';
import { LocationIntelligenceModal } from './components/LocationIntelligenceModal';
import { TenantBillingBanner, TenantBlockedScreen } from './components/TenantBillingGate';
import { LandingPage } from './components/LandingPage';
import { LegalDocsModal } from './components/LegalDocsModal';
import type { LegalDocTab } from './data/legalDocuments';
import { TenantProvider, useTenant } from './config/tenant';
import { evaluateTenantAccess } from './utils/tenantBilling';
import { AuthProvider, useAuth } from './config/auth';
import { FavoritesProvider } from './config/favorites';

import { mockProperties } from './data/mockProperties';
import type { Property, LedgerEntry, UserProfile } from './types/auction';
import { queryPropertiesFromSupabase } from './lib/supabaseClient';
import { adaptCatalogItemToProperty } from './utils/propertyAdapter';
import { fetchPartnersFromSupabase } from './utils/adminStakeholdersService';
import {
  loadTenantLedgerEntries,
  createTenantLedgerEntry,
  updateTenantLedgerEntry,
  deleteTenantLedgerEntry,
  loadManagedProperties,
  saveManagedProperty,
} from './utils/tenantWorkspaceService';
import {
  startPwaUpdateWatcher,
  checkForPwaUpdate,
  applyPwaUpdate,
  type PwaUpdateInfo,
  type BeforeInstallPromptEvent,
} from './utils/pwaManager';
import {
  DEFAULT_RADAR_PROFILE,
  loadRadarProfile,
  saveRadarProfile,
  scorePropertiesAgainstRadar,
  type UserRadarProfile,
} from './utils/radarMatchEngine';
import { validateShareToken, type ShareTokenValidationResult } from './utils/shareTokensService';
import { Building2, Users, PieChart, Route, Landmark, CheckCircle2, AlertCircle, X, RefreshCw, Sparkles, Lock, Clock, FileText } from 'lucide-react';

const APP_VERSION = 'v3.39.2';
const INTRO_SEEN_KEY = 'auction_intro_seen_v1';

function AppContent() {
  const { tenant } = useTenant();
  const { user, authNotice, clearAuthNotice, isPasswordRecoveryMode, signOut } = useAuth();
  const [adminBillingBypass, setAdminBillingBypass] = useState(false);

  const [shareTokenStatus, setShareTokenStatus] = useState<ShareTokenValidationResult | null>(null);
  const validatedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const st = new URLSearchParams(window.location.search).get('st')?.trim();
    if (!st || validatedTokenRef.current === st) return;
    validatedTokenRef.current = st;

    validateShareToken(st).then((res) => {
      setShareTokenStatus(res);
    });
  }, []);

  const tenantAccess = useMemo(() => evaluateTenantAccess(tenant), [tenant]);

  useEffect(() => {
    setAdminBillingBypass(false);
  }, [tenant.id]);

  const [properties, setProperties] = useState<Property[]>(mockProperties);
  const [selectedProperty, setSelectedProperty] = useState<Property | undefined>(mockProperties[0]);

  // PWA Service Worker + Install Prompt + Auto Update Watcher
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [pwaUpdate, setPwaUpdate] = useState<PwaUpdateInfo | null>(null);
  const [isApplyingPwaUpdate, setIsApplyingPwaUpdate] = useState(false);
  const [pwaCheckFeedback, setPwaCheckFeedback] = useState<string | null>(null);

  useEffect(() => {
    const stopWatcher = startPwaUpdateWatcher(APP_VERSION, (info) => {
      setPwaUpdate(info);
    });

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => {
      stopWatcher();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  const handleApplyPwaUpdate = async () => {
    setIsApplyingPwaUpdate(true);
    await applyPwaUpdate();
  };

  const handleManualCheckPwaUpdate = async () => {
    const info = await checkForPwaUpdate(APP_VERSION);
    if (info.available) {
      setPwaUpdate(info);
      setPwaCheckFeedback(null);
    } else {
      setPwaCheckFeedback(`Você já está na versão mais recente (${APP_VERSION}).`);
      window.setTimeout(() => setPwaCheckFeedback(null), 4000);
    }
  };

  const handleInstallPwa = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  // Carrega amostra enxuta (24 itens) no boot; PropertyCatalogPage alimenta a lista ativa via onPropertiesLoaded
  useEffect(() => {
    async function loadInitialSample() {
      try {
        const res = await queryPropertiesFromSupabase({ pageSize: 24, state: 'SP' });
        if (res && res.data && res.data.length > 0) {
          const adapted = res.data.map((p: any, idx: number) => adaptCatalogItemToProperty(p, idx));
          setProperties(adapted);
          setSelectedProperty((prev) => prev || adapted[0]);
        }
      } catch (err: any) {
        console.warn('[App Boot Load]', err.message);
      }
    }
    loadInitialSample();
  }, []);

  const [isLandingOpen, setIsLandingOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const sp = new URLSearchParams(window.location.search);
    return (
      sp.get('planos') === '1' ||
      sp.get('lp') === '1' ||
      window.location.hash === '#planos'
    );
  });

  const handleCloseLanding = () => {
    setIsLandingOpen(false);
    if (typeof window !== 'undefined') {
      try {
        const u = new URL(window.location.href);
        if (u.searchParams.has('planos') || u.searchParams.has('lp') || u.hash === '#planos') {
          u.searchParams.delete('planos');
          u.searchParams.delete('lp');
          if (u.hash === '#planos') u.hash = '';
          window.history.replaceState({}, '', u.toString());
        }
      } catch {
        // ignore URL cleanup error
      }
    }
  };

  const [isIntroVisible, setIsIntroVisible] = useState<boolean>(() => {
    if (!tenant.showIntroSplash) return false;
    try {
      return !localStorage.getItem(INTRO_SEEN_KEY);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!tenant.showIntroSplash) {
      setIsIntroVisible(false);
    }
  }, [tenant.showIntroSplash]);

  type MainTab = 'imoveis' | 'jornada' | 'partners' | 'meus-imoveis' | 'portfolio';
  const [activeMainTab, setActiveMainTab] = useState<MainTab>('imoveis');
  const [openManagedPropertyId, setOpenManagedPropertyId] = useState<string | null>(null);

  // Modais
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [isWhiteLabelOpen, setIsWhiteLabelOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isRadarOpen, setIsRadarOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isMaxBidOpen, setIsMaxBidOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [locationAiProperty, setLocationAiProperty] = useState<Property | null>(null);
  const [legalModalTab, setLegalModalTab] = useState<LegalDocTab | null>(null);

  useEffect(() => {
    if (isPasswordRecoveryMode) {
      setIsAuthOpen(true);
    }
  }, [isPasswordRecoveryMode]);

  // Perfil do Radar IA (carregado do Supabase se logado, ou localStorage)
  const [radarProfile, setRadarProfile] = useState<UserRadarProfile>(DEFAULT_RADAR_PROFILE);

  useEffect(() => {
    loadRadarProfile(user?.id, user?.isDemoSession).then((loaded) => {
      setRadarProfile(loaded);
    });
  }, [user?.id, user?.isDemoSession]);

  const radarMatches = useMemo(
    () => scorePropertiesAgainstRadar(properties, radarProfile),
    [properties, radarProfile]
  );

  // Livro Caixa isolado por tenant (sem dados fictícios pré-populados)
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [pendingPartnersCount, setPendingPartnersCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    loadTenantLedgerEntries(tenant.id, user?.id, user?.isDemoSession).then((entries) => {
      if (active) setLedgerEntries(entries);
    });
    return () => {
      active = false;
    };
  }, [tenant.id, user?.id, user?.isDemoSession]);

  useEffect(() => {
    let active = true;
    const canManage = Boolean(user?.isManager || tenant.features.adminSync);
    if (!canManage) {
      setPendingPartnersCount(0);
      return;
    }
    fetchPartnersFromSupabase(tenant.id).then((res) => {
      if (!active || !res.ok) return;
      setPendingPartnersCount(res.partners.filter((p) => p.approval_status === 'PENDING').length);
    });
    return () => {
      active = false;
    };
  }, [tenant.id, tenant.features.adminSync, user?.isManager, user?.id]);

  const [userProfile] = useState<UserProfile>({
    id: 'usr-1',
    name: 'Investidor',
    role: 'Flipper Profissional',
    totalCapital: 2500000,
    allocatedCapital: 1240000,
    activeInvestmentsCount: 3,
    targetRoi: 30,
    targetIrr: 34.2,
  });

  const handleCompleteIntro = () => {
    try {
      localStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      // ignore
    }
    setIsIntroVisible(false);
  };

  const handleAddLedgerEntry = async (entry: Omit<LedgerEntry, 'id'>) => {
    const saved = await createTenantLedgerEntry(tenant.id, entry, user?.id, user?.isDemoSession);
    setLedgerEntries((prev) => [saved, ...prev]);
  };

  const handleUpdateLedgerEntry = async (entry: LedgerEntry) => {
    const updated = await updateTenantLedgerEntry(tenant.id, entry, user?.isDemoSession);
    setLedgerEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
  };

  const handleDeleteLedgerEntry = async (entryId: string) => {
    await deleteTenantLedgerEntry(tenant.id, entryId, user?.isDemoSession);
    setLedgerEntries((prev) => prev.filter((e) => e.id !== entryId));
  };

  const handlePromoteToMyProperties = (prop: Property) => {
    const existing = loadManagedProperties(tenant.id).find(
      (m) => m.id === prop.id || m.sourcePropertyId === prop.id
    );
    if (!existing) {
      const now = new Date().toISOString();
      saveManagedProperty(tenant.id, {
        id: prop.id,
        tenantId: tenant.id,
        sourcePropertyId: prop.id,
        title: prop.title,
        address: prop.address.street,
        city: prop.address.city,
        state: prop.address.state,
        neighborhood: prop.address.neighborhood,
        bankName: prop.bankName,
        imageUrl: prop.images?.[0],
        status: 'ARREMATADO',
        acquisitionPrice: prop.secondAuctionPrice || 0,
        appraisalValue: prop.appraisalValue || 0,
        estimatedMarketPrice: prop.estimatedMarketPrice || 0,
        renovationEstimate: 0,
        createdAt: now,
        updatedAt: now,
      });
    }
    setOpenManagedPropertyId(existing ? existing.id : prop.id);
    setActiveMainTab('meus-imoveis');
  };

  const handleRegisterVoiceExpense = (voiceText: string) => {
    handleAddLedgerEntry({
      propertyId: selectedProperty?.id || properties[0].id,
      category: 'Mão de Obra Reforma',
      amount: 2300,
      date: new Date().toISOString().split('T')[0],
      supplier: 'Lançado por Voz',
      description: `Lançamento por Voz: "${voiceText}"`,
      provenance: 'VOICE_REGISTERED',
    });
  };

  const navItems = useMemo(() => {
    const items: { id: MainTab; label: string; icon: React.ElementType; visible: boolean; highlight?: boolean }[] = [
      { id: 'imoveis', label: 'Imóveis & Mapa', icon: Landmark, visible: true },
      { id: 'jornada', label: 'Minha Jornada', icon: Route, visible: tenant.features.journey, highlight: true },
      { id: 'partners', label: 'Parceiros', icon: Users, visible: tenant.features.partners },
      {
        id: 'meus-imoveis',
        label: 'Meus Imóveis',
        icon: Building2,
        visible: tenant.features.ledger || tenant.features.renovation,
      },
      { id: 'portfolio', label: 'Área do Investidor', icon: PieChart, visible: tenant.features.portfolio },
    ];
    return items.filter((item) => item.visible);
  }, [tenant.features]);

  useEffect(() => {
    if (!navItems.some((item) => item.id === activeMainTab)) {
      setActiveMainTab('imoveis');
    }
  }, [navItems, activeMainTab]);

  useEffect(() => {
    if (authNotice?.type === 'success' && user?.accountRole === 'partner' && tenant.features.partners) {
      setActiveMainTab('partners');
    }
  }, [authNotice, user?.accountRole, tenant.features.partners]);

  if (isLandingOpen) {
    return (
      <>
        <LandingPage
          onEnterApp={handleCloseLanding}
          onOpenAuth={() => setIsAuthOpen(true)}
          onOpenLegalDoc={(tab) => setLegalModalTab(tab)}
        />
        <AuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          onOpenLegalDoc={(tab) => setLegalModalTab(tab)}
        />
        <LegalDocsModal
          isOpen={Boolean(legalModalTab)}
          initialTab={legalModalTab || 'terms'}
          onClose={() => setLegalModalTab(null)}
        />
      </>
    );
  }

  if (shareTokenStatus && !shareTokenStatus.ok && !user) {
    const reasonText =
      shareTokenStatus.reason === 'REVOKED'
        ? 'Este link de divulgação foi revogado pelo administrador e não está mais disponível para visitantes.'
        : shareTokenStatus.reason === 'MAX_VIEWS_REACHED'
        ? `Este link atingiu o limite máximo de ${shareTokenStatus.maxViews ?? 'acessos'} visualizações permitidas.`
        : shareTokenStatus.reason === 'EXPIRED'
        ? `O prazo de acesso público deste link expirou${
            shareTokenStatus.expiresAt
              ? ` em ${new Date(shareTokenStatus.expiresAt).toLocaleString('pt-BR')}`
              : ''
          }.`
        : 'Este link de convite é inválido ou já foi encerrado.';

    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-white flex items-center justify-center p-4">
        <div className="bg-white text-slate-900 w-full max-w-lg rounded-3xl border border-slate-200 shadow-2xl overflow-hidden">
          <div
            className="p-6 text-white flex items-center justify-between gap-4"
            style={{
              background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
            }}
          >
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-white/80 block">
                {tenant.brandName} · Controle Anti-Viralização
              </span>
              <h2 className="text-lg font-black mt-0.5">
                {shareTokenStatus.reason === 'REVOKED'
                  ? 'Link de Divulgação Revogado'
                  : shareTokenStatus.reason === 'MAX_VIEWS_REACHED'
                  ? 'Limite de Acessos Atingido'
                  : shareTokenStatus.reason === 'EXPIRED'
                  ? 'Link de Acesso Expirado'
                  : 'Link de Acesso Indisponível'}
              </h2>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
          </div>

          <div className="p-6 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
            {shareTokenStatus.label && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-800 font-bold text-xs">
                <span>Campanha / Turma: {shareTokenStatus.label}</span>
              </div>
            )}
            <p>{reasonText}</p>
            <p className="text-xs text-slate-500">
              Para continuar pesquisando leilões, usando o Radar IA, Raio-X Local e gerando PDFs, assine um plano ou entre com sua conta.
            </p>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setIsLandingOpen(true)}
                className="flex-1 py-3 px-4 rounded-2xl text-white font-black text-xs sm:text-sm shadow-md flex items-center justify-center gap-2"
                style={{
                  background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
                }}
              >
                <Sparkles className="w-4 h-4" />
                <span>Conhecer os Planos</span>
              </button>
              <button
                type="button"
                onClick={() => setIsAuthOpen(true)}
                className="flex-1 py-3 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2"
              >
                <span>Já sou assinante — Entrar</span>
              </button>
            </div>
          </div>
        </div>
        <AuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          onOpenLegalDoc={(tab) => setLegalModalTab(tab)}
        />
        <LegalDocsModal
          isOpen={Boolean(legalModalTab)}
          initialTab={legalModalTab || 'terms'}
          onClose={() => setLegalModalTab(null)}
        />
      </div>
    );
  }

  if (user?.isBlockedInTenant && !user?.isManager) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="bg-white text-slate-900 w-full max-w-md rounded-3xl border border-slate-200 shadow-2xl overflow-hidden">
          <div className="p-6 bg-red-600 text-white flex items-center justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-red-100 block">
                {tenant.brandName} · Controle de Acesso
              </span>
              <h2 className="text-lg font-black mt-0.5">Acesso Suspenso pelo Administrador</h2>
            </div>
            <Lock className="w-6 h-6 text-white shrink-0" />
          </div>
          <div className="p-6 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <p>
              Sua conta (<strong>{user.email}</strong>) está temporariamente bloqueada para acessar o ambiente de{' '}
              <strong>{tenant.brandName}</strong>.
            </p>
            <p className="text-xs text-slate-500">
              Entre em contato com o suporte responsável pelo e-mail{' '}
              <strong>{tenant.supportEmail || 'suporte@g2auction.com.br'}</strong> para reativar seu acesso.
            </p>
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={() => signOut()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs"
              >
                Sair desta Conta
              </button>
              <button
                type="button"
                onClick={() => setLegalModalTab('terms')}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs"
              >
                Ver Termos de Uso
              </button>
            </div>
          </div>
        </div>
        <LegalDocsModal
          isOpen={Boolean(legalModalTab)}
          initialTab={legalModalTab || 'terms'}
          onClose={() => setLegalModalTab(null)}
        />
      </div>
    );
  }

  if (tenantAccess.isBlocked && !adminBillingBypass) {
    return (
      <>
        <TenantBlockedScreen
          isManager={Boolean(user?.isManager)}
          onBypassForAdmin={() => setAdminBillingBypass(true)}
          onOpenAuth={() => setIsAuthOpen(true)}
          onOpenPlans={() => setIsLandingOpen(true)}
        />
        <AuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          onOpenLegalDoc={(tab) => setLegalModalTab(tab)}
        />
        <LegalDocsModal
          isOpen={Boolean(legalModalTab)}
          initialTab={legalModalTab || 'terms'}
          onClose={() => setLegalModalTab(null)}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {isIntroVisible && (
        <IntroSplash version={APP_VERSION} onComplete={handleCompleteIntro} />
      )}

      {tenantAccess.isBlocked && adminBillingBypass && (
        <div className="bg-red-700 text-white px-4 py-2 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <span>
            Modo Inspeção Admin ativo — esta empresa ({tenant.brandName}) está atualmente bloqueada para clientes finais.
          </span>
          <button
            type="button"
            onClick={() => setAdminBillingBypass(false)}
            className="px-2.5 py-1 rounded-lg bg-white text-red-900 font-black"
          >
            Sair do modo inspeção
          </button>
        </div>
      )}

      <Header
        onOpenCopilot={() => setIsCopilotOpen(true)}
        onOpenWhiteLabel={() => setIsWhiteLabelOpen(true)}
        onOpenPlans={() => setIsLandingOpen(true)}
        onOpenRadar={() => setIsRadarOpen(true)}
        onOpenAuth={() => setIsAuthOpen(true)}
        canInstallPwa={Boolean(deferredPrompt)}
        onInstallPwa={handleInstallPwa}
        onReplayIntro={() => setIsIntroVisible(true)}
        hasAppUpdate={Boolean(pwaUpdate?.available)}
        onApplyUpdate={handleApplyPwaUpdate}
        onCheckForUpdate={handleManualCheckPwaUpdate}
        unreadNotifications={radarMatches.length}
        version={APP_VERSION}
      />

      <TenantBillingBanner onOpenPlans={() => setIsLandingOpen(true)} />

      {shareTokenStatus?.ok && !user && (
        <div className="bg-indigo-950 text-indigo-100 px-4 py-2 border-b border-indigo-900 text-xs">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold">
              <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              <span>
                Acesso de demonstração{shareTokenStatus.label ? ` (${shareTokenStatus.label})` : ''}
                {shareTokenStatus.expiresAt
                  ? ` · Válido até ${new Date(shareTokenStatus.expiresAt).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : ''}
                {shareTokenStatus.maxViews
                  ? ` · Acesso ${shareTokenStatus.viewsCount ?? 1}/${shareTokenStatus.maxViews}`
                  : ''}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setIsLandingOpen(true)}
              className="px-3 py-1 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-[11px]"
            >
              Ver Planos &amp; Assinar
            </button>
          </div>
        </div>
      )}

      {pwaUpdate?.available && (
        <div className="bg-emerald-700 text-white px-4 py-2.5 border-b border-emerald-800 shadow-xs">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                Nova versão do aplicativo disponível
                {pwaUpdate.latestVersion ? ` (${pwaUpdate.latestVersion})` : ''} — atualize para carregar os recursos mais recentes.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleApplyPwaUpdate}
                disabled={isApplyingPwaUpdate}
                className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-900 font-black text-xs flex items-center gap-1.5 shadow-xs transition-all disabled:opacity-70"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isApplyingPwaUpdate ? 'animate-spin' : ''}`} />
                <span>{isApplyingPwaUpdate ? 'Atualizando...' : 'Atualizar agora'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPwaUpdate(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-emerald-100"
                title="Dispensar aviso"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {pwaCheckFeedback && !pwaUpdate?.available && (
        <div className="bg-slate-900 text-slate-100 px-4 py-2 text-xs text-center font-bold">
          {pwaCheckFeedback}
        </div>
      )}

      {/* Navigation Bar */}
      <nav className="bg-white border-b border-slate-200 px-4 sm:px-8 py-2.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between overflow-x-auto scrollbar-none gap-2">
          <div className="flex items-center space-x-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeMainTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveMainTab(item.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 flex-shrink-0 ${
                    isActive
                      ? 'text-white shadow-sm'
                      : item.highlight
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                  style={
                    isActive
                      ? {
                          background: item.highlight
                            ? 'linear-gradient(135deg, #059669, #0d9488)'
                            : `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
                        }
                      : undefined
                  }
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.id === 'partners' && pendingPartnersCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-orange-500 text-white text-[10px] font-black leading-none">
                      {pendingPartnersCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setLegalModalTab('terms')}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-1.5 flex-shrink-0 transition-colors"
            title="Termos de Uso, Política de Privacidade (LGPD), DPA White-Label e Aviso de Risco"
          >
            <FileText className="w-3.5 h-3.5 text-slate-600" />
            <span>Termos &amp; LGPD</span>
          </button>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-6 space-y-6">
        {authNotice && (
          <div
            className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 text-xs shadow-2xs ${
              authNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {authNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1.5">
                <p className="font-bold leading-relaxed">{authNotice.text}</p>
                {authNotice.type === 'error' && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAuthNotice();
                      setIsAuthOpen(true);
                    }}
                    className="inline-flex items-center px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] transition-colors"
                  >
                    Abrir Login
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={clearAuthNotice}
              className="p-1 rounded-lg hover:bg-black/5 text-current opacity-70 hover:opacity-100 shrink-0"
              title="Fechar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeMainTab === 'imoveis' && (
          <PropertyCatalogPage
            onPropertiesLoaded={(adapted) => {
              if (adapted.length > 0) {
                setProperties(adapted);
                setSelectedProperty((prev) => prev || adapted[0]);
              }
            }}
            onOpenJourney={(prop) => {
              const adapted = adaptCatalogItemToProperty(prop);
              setSelectedProperty(adapted);
              setActiveMainTab('jornada');
            }}
            onOpenDetail360={(prop) => {
              setSelectedProperty(prop);
              setIsDetailModalOpen(true);
            }}
            onOpenMaxBid={(prop) => {
              setSelectedProperty(prop);
              setIsMaxBidOpen(true);
            }}
            onOpenPlans={() => setIsLandingOpen(true)}
            onOpenAuth={() => setIsAuthOpen(true)}
          />
        )}

        {activeMainTab === 'jornada' && selectedProperty && (
          <JourneyPage
            property={selectedProperty}
            availableProperties={properties}
            onSelectProperty={setSelectedProperty}
            onOpenMaxBid={(p) => {
              setSelectedProperty(p);
              setIsMaxBidOpen(true);
            }}
            onNavigateToCatalog={() => setActiveMainTab('imoveis')}
            onNavigateToMap={() => setActiveMainTab('imoveis')}
            onPromoteToMyProperties={handlePromoteToMyProperties}
          />
        )}

        {activeMainTab === 'jornada' && !selectedProperty && (
          <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center">
            <Route className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h3 className="font-black text-slate-700 text-lg mb-1">Selecione um Imóvel</h3>
            <p className="text-sm text-slate-500">
              Acesse a aba "Imóveis & Mapa" e escolha um imóvel para iniciar sua jornada.
            </p>
            <button
              onClick={() => setActiveMainTab('imoveis')}
              className="mt-4 px-5 py-2.5 text-white font-bold text-sm rounded-xl"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              Ver Catálogo
            </button>
          </div>
        )}

        {activeMainTab === 'partners' && (
          <PartnerNetwork onPendingCountChange={setPendingPartnersCount} />
        )}

        {activeMainTab === 'meus-imoveis' && (
          <MyPropertiesHub
            catalogProperties={properties}
            selectedCatalogProperty={selectedProperty}
            ledgerEntries={ledgerEntries}
            onAddLedgerEntry={handleAddLedgerEntry}
            onUpdateLedgerEntry={handleUpdateLedgerEntry}
            onDeleteLedgerEntry={handleDeleteLedgerEntry}
            onOpenVoiceModal={() => setIsCopilotOpen(true)}
            initialOpenPropertyId={openManagedPropertyId}
          />
        )}

        {activeMainTab === 'portfolio' && (
          <PortfolioDashboard
            userProfile={userProfile}
            properties={properties}
            onSelectProperty={(p) => {
              setSelectedProperty(p);
              setIsDetailModalOpen(true);
            }}
            onOpenAuth={() => setIsAuthOpen(true)}
            ledgerEntries={ledgerEntries}
          />
        )}
      </main>

      {/* Modais Globais */}
      {isCopilotOpen && (
        <AICopilot
          isOpen={isCopilotOpen}
          onClose={() => setIsCopilotOpen(false)}
          properties={properties}
          onSelectProperty={(p) => {
            setSelectedProperty(p);
            setIsDetailModalOpen(true);
          }}
          onRegisterVoiceExpense={handleRegisterVoiceExpense}
        />
      )}

      <WhiteLabelStudioModal
        isOpen={isWhiteLabelOpen}
        onClose={() => setIsWhiteLabelOpen(false)}
      />

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onOpenLegalDoc={(tab) => setLegalModalTab(tab)}
      />

      <LegalDocsModal
        isOpen={Boolean(legalModalTab)}
        initialTab={legalModalTab || 'terms'}
        onClose={() => setLegalModalTab(null)}
      />

      <RadarIAModal
        isOpen={isRadarOpen}
        onClose={() => setIsRadarOpen(false)}
        profile={radarProfile}
        onChangeProfile={setRadarProfile}
        onSaveProfile={() => saveRadarProfile(radarProfile, user?.id, tenant.id, user?.isDemoSession)}
        matches={radarMatches}
        canInstallPwa={Boolean(deferredPrompt)}
        onInstallPwa={handleInstallPwa}
        onOpenAuth={() => {
          setIsRadarOpen(false);
          setIsAuthOpen(true);
        }}
        onSelectProperty={(p) => {
          setSelectedProperty(p);
          setIsDetailModalOpen(true);
        }}
        onOpenJourney={(p) => {
          setSelectedProperty(p);
          setActiveMainTab('jornada');
        }}
        onOpenLocationIntelligence={(p) => {
          setLocationAiProperty(p);
        }}
      />

      <LocationIntelligenceModal
        property={locationAiProperty}
        onClose={() => setLocationAiProperty(null)}
      />

      {isDetailModalOpen && selectedProperty && (
        <PropertyDetailModal
          property={selectedProperty}
          onClose={() => setIsDetailModalOpen(false)}
          onOpenMaxBid={() => setIsMaxBidOpen(true)}
          onOpenReport={() => setIsReportOpen(true)}
        />
      )}

      {isMaxBidOpen && selectedProperty && (
        <MaxBidCalculator
          property={selectedProperty}
          onClose={() => setIsMaxBidOpen(false)}
        />
      )}

      {isReportOpen && selectedProperty && (
        <PropertyReportModal
          property={selectedProperty}
          onClose={() => setIsReportOpen(false)}
        />
      )}

      {/* Footer (100% White-Label Aware) */}
      <footer className="bg-white border-t border-slate-200 py-5 px-4 text-center text-xs text-slate-500 mt-10">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5 font-bold text-slate-800">
            {tenant.showLogo && tenant.logoUrl && (
              <img src={tenant.logoUrl} alt={tenant.brandName} className="h-7 w-auto object-contain rounded-lg" />
            )}
            <span>{tenant.brandName}</span>
            <span className="text-slate-400 font-normal">— {tenant.tagline}</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setIsLandingOpen(true)}
              className="text-sky-700 hover:text-sky-900 font-bold underline"
            >
              Planos &amp; White-Label
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('terms')}
              className="text-slate-600 hover:text-slate-900 font-bold underline"
            >
              Termos de Uso
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('privacy')}
              className="text-slate-600 hover:text-slate-900 font-bold underline"
            >
              Privacidade (LGPD)
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('dpa')}
              className="text-slate-600 hover:text-slate-900 font-bold underline"
            >
              White-Label (DPA)
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('risk')}
              className="text-slate-600 hover:text-slate-900 font-bold underline"
            >
              Aviso de Risco &amp; IA
            </button>
            <p>
              © {new Date().getFullYear()} {tenant.brandName} ({APP_VERSION}). Plataforma de Leilões Imobiliários.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <TenantProvider>
      <AuthProvider>
        <FavoritesProvider>
          <AppContent />
        </FavoritesProvider>
      </AuthProvider>
    </TenantProvider>
  );
}

export default App;
