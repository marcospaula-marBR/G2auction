import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Users,
  Briefcase,
  Building2,
  ShieldCheck,
  Edit3,
  Trash2,
  Check,
  X,
  RefreshCw,
  Search,
  PlusCircle,
  CheckCircle2,
  Ban,
  Camera,
  Upload,
  Clock,
  Copy,
  RotateCcw,
  Globe,
  Link2,
} from 'lucide-react';
import {
  fetchAdminStakeholders,
  updateAdminStakeholder,
  removeAdminStakeholderMembership,
  fetchPartnersFromSupabase,
  createPartnerInSupabase,
  updatePartnerInSupabase,
  deletePartnerInSupabase,
  fetchTenantsFromSupabase,
  createTenantInSupabase,
  updateTenantInSupabase,
  deleteTenantInSupabase,
  notifyPartnerValidationEvent,
  DEFAULT_PARTNER_AVATAR,
  type AdminStakeholderUser,
  type DbPartnerRecord,
  type DbTenantRecord,
  type StakeholderRole,
  type PartnerCategoryDb,
  type PartnerApprovalDb,
} from '../utils/adminStakeholdersService';
import {
  PLAN_CATALOG,
  TRIAL_DEFAULTS,
  evaluateTenantAccess,
  getSubscriptionStatusMeta,
  buildTenantAccessUrl,
  type TenantPlan,
  type TenantSubscriptionStatus,
} from '../utils/tenantBilling';
import { compressImageFileToDataUrl } from '../utils/tenantWorkspaceService';
import { useTenant } from '../config/tenant';

interface AdminStakeholdersPanelProps {
  currentUserId?: string;
  primaryColor: string;
}

type StakeholderTab = 'users' | 'partners' | 'tenants';

const ROLE_META: Record<StakeholderRole, { label: string; cls: string }> = {
  superadmin: { label: 'Superadmin', cls: 'bg-amber-500 text-slate-950' },
  tenant_admin: { label: 'Admin Empresa', cls: 'bg-indigo-600 text-white' },
  partner: { label: 'Parceiro', cls: 'bg-sky-600 text-white' },
  investor: { label: 'Investidor', cls: 'bg-emerald-600 text-white' },
};

function toDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

const PARTNER_STATUS_META: Record<PartnerApprovalDb, { label: string; cls: string }> = {
  APPROVED: { label: 'Homologado', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  PENDING: { label: 'Pendente', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  SUSPENDED: { label: 'Suspenso', cls: 'bg-red-100 text-red-800 border-red-200' },
};

const PARTNER_CATEGORIES: { value: PartnerCategoryDb; label: string }[] = [
  { value: 'CORRETOR', label: 'Corretor de Imóveis' },
  { value: 'ADVOGADO', label: 'Advogado Especialista' },
  { value: 'ADMINISTRADOR', label: 'Administrador Judicial/Imobiliário' },
  { value: 'DESPACHANTE', label: 'Despachante Imobiliário' },
  { value: 'PEDREIRO_REFORMA', label: 'Pedreiro / Reforma' },
  { value: 'ENGENHEIRO_ARQUITETO', label: 'Engenheiro / Arquiteto' },
  { value: 'AVALIADOR', label: 'Avaliador Imobiliário' },
];

export const AdminStakeholdersPanel: React.FC<AdminStakeholdersPanelProps> = ({
  currentUserId,
  primaryColor,
}) => {
  const { refreshTenantFromDb } = useTenant();
  const [tab, setTab] = useState<StakeholderTab>('users');
  const [loading, setLoading] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [search, setSearch] = useState<string>('');

  // Data
  const [users, setUsers] = useState<AdminStakeholderUser[]>([]);
  const [partners, setPartners] = useState<DbPartnerRecord[]>([]);
  const [tenants, setTenants] = useState<DbTenantRecord[]>([]);

  // Inline edits
  const [editUserId, setEditUserId] = useState<string | null>(null);
  const [editUserName, setEditUserName] = useState<string>('');
  const [editUserRole, setEditUserRole] = useState<StakeholderRole>('investor');

  const [editPartnerId, setEditPartnerId] = useState<string | null>(null);
  const [partnerTenantFilter, setPartnerTenantFilter] = useState<string>('ALL');
  const [editPartnerForm, setEditPartnerForm] = useState<{
    name: string;
    category: PartnerCategoryDb;
    registration_code: string;
    city: string;
    state: string;
    phone: string;
    email: string;
    pix_key: string;
    specialty: string;
    avatar_url: string;
    approval_status: PartnerApprovalDb;
  }>({
    name: '',
    category: 'CORRETOR',
    registration_code: '',
    city: '',
    state: 'SP',
    phone: '',
    email: '',
    pix_key: '',
    specialty: '',
    avatar_url: '',
    approval_status: 'APPROVED',
  });

  const [showNewPartner, setShowNewPartner] = useState<boolean>(false);
  const [newPartner, setNewPartner] = useState({
    tenantId: '00000000-0000-4000-8000-000000000002',
    name: '',
    category: 'CORRETOR' as PartnerCategoryDb,
    registrationCode: '',
    city: '',
    state: 'SP',
    phone: '',
    email: '',
    pixKey: '',
    specialty: '',
    avatarUrl: '',
    approvalStatus: 'APPROVED' as PartnerApprovalDb,
  });

  const [showNewTenant, setShowNewTenant] = useState<boolean>(false);
  const [copiedTenantSlug, setCopiedTenantSlug] = useState<string | null>(null);
  const [newTenant, setNewTenant] = useState<{
    brand_name: string;
    slug: string;
    custom_domain: string;
    support_email: string;
    plan: TenantPlan;
    subscription_status: TenantSubscriptionStatus;
    trial_days: number;
    ai_credits_limit: number;
    monthly_price_brl: string;
    billing_cta_url: string;
    billing_note: string;
  }>({
    brand_name: '',
    slug: '',
    custom_domain: '',
    support_email: '',
    plan: 'PRO',
    subscription_status: 'TRIAL',
    trial_days: TRIAL_DEFAULTS.defaultDays,
    ai_credits_limit: TRIAL_DEFAULTS.defaultAiCredits,
    monthly_price_brl: String(PLAN_CATALOG.PRO.monthlyPriceBrl),
    billing_cta_url: '',
    billing_note: '',
  });

  const [editTenantId, setEditTenantId] = useState<string | null>(null);
  const [editTenantForm, setEditTenantForm] = useState<{
    brand_name: string;
    custom_domain: string;
    support_email: string;
    plan: TenantPlan;
    apply_plan_features: boolean;
    subscription_status: TenantSubscriptionStatus;
    trial_ends_date: string;
    ai_credits_limit: number;
    monthly_price_brl: string;
    billing_cta_url: string;
    billing_note: string;
    platform_fee_pct: number;
    tenant_fee_pct: number;
    active: boolean;
  }>({
    brand_name: '',
    custom_domain: '',
    support_email: '',
    plan: 'STARTER',
    apply_plan_features: false,
    subscription_status: 'ACTIVE',
    trial_ends_date: '',
    ai_credits_limit: 150,
    monthly_price_brl: '',
    billing_cta_url: '',
    billing_note: '',
    platform_fee_pct: 10,
    tenant_fee_pct: 0,
    active: true,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, pRes, tRes] = await Promise.all([
        fetchAdminStakeholders(),
        fetchPartnersFromSupabase(),
        fetchTenantsFromSupabase(),
      ]);
      if (uRes.ok) setUsers(uRes.users);
      if (pRes.ok) setPartners(pRes.partners);
      if (tRes.ok) setTenants(tRes.tenants);
      if (!uRes.ok && uRes.error) {
        setFeedback({ type: 'error', text: uRes.error });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      `${u.full_name} ${u.email} ${u.member_role}`.toLowerCase().includes(q)
    );
  }, [users, search]);

  const tenantBrandMap = useMemo(() => {
    const map = new Map<string, string>();
    tenants.forEach((t) => map.set(t.id, t.brand_name));
    return map;
  }, [tenants]);

  const pendingPartnersCount = useMemo(
    () => partners.filter((p) => p.approval_status === 'PENDING').length,
    [partners]
  );

  const filteredPartners = useMemo(() => {
    const q = search.trim().toLowerCase();
    return partners.filter((p) => {
      if (partnerTenantFilter !== 'ALL' && p.tenant_id !== partnerTenantFilter) return false;
      if (!q) return true;
      return `${p.name} ${p.category} ${p.city} ${p.state} ${p.email || ''}`.toLowerCase().includes(q);
    });
  }, [partners, search, partnerTenantFilter]);

  const filteredTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter((t) =>
      `${t.brand_name} ${t.slug} ${t.support_email || ''}`.toLowerCase().includes(q)
    );
  }, [tenants, search]);

  // Handlers: Users
  const startEditUser = (u: AdminStakeholderUser) => {
    setEditUserId(u.user_id);
    setEditUserName(u.full_name || '');
    setEditUserRole(u.member_role);
  };

  const handleSaveUser = async (userId: string) => {
    setBusyId(userId);
    setFeedback(null);
    try {
      const res = await updateAdminStakeholder(userId, editUserRole, editUserName);
      if (res.ok) {
        setFeedback({ type: 'success', text: 'Stakeholder atualizado com sucesso!' });
        setEditUserId(null);
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao atualizar usuário.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveUser = async (u: AdminStakeholderUser) => {
    if (u.user_id === currentUserId) return;
    const confirmed = window.confirm(
      `Remover vínculo/acesso do stakeholder ${u.email}? O cadastro de parceiro e perfil de alertas também serão revogados.`
    );
    if (!confirmed) return;
    setBusyId(u.user_id);
    setFeedback(null);
    try {
      const res = await removeAdminStakeholderMembership(u.user_id);
      if (res.ok) {
        setFeedback({ type: 'success', text: `Acesso de ${u.email} removido.` });
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao remover stakeholder.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  // Handlers: Partners
  const startEditPartner = (p: DbPartnerRecord) => {
    setEditPartnerId(p.id);
    setEditPartnerForm({
      name: p.name,
      category: p.category,
      registration_code: p.registration_code || '',
      city: p.city,
      state: p.state,
      phone: p.phone || '',
      email: p.email || '',
      pix_key: p.pix_key || '',
      specialty: p.specialty || '',
      avatar_url: p.avatar_url || '',
      approval_status: p.approval_status,
    });
  };

  const handleSavePartner = async (partnerId: string) => {
    if (!editPartnerForm.name.trim() || !editPartnerForm.city.trim()) return;
    setBusyId(partnerId);
    setFeedback(null);
    try {
      const target = partners.find((x) => x.id === partnerId);
      const res = await updatePartnerInSupabase(
        partnerId,
        {
          name: editPartnerForm.name.trim(),
          category: editPartnerForm.category,
          registration_code: editPartnerForm.registration_code.trim() || null,
          city: editPartnerForm.city.trim(),
          state: editPartnerForm.state.trim().toUpperCase().slice(0, 2) || 'SP',
          phone: editPartnerForm.phone.trim() || null,
          email: editPartnerForm.email.trim() || null,
          pix_key: editPartnerForm.pix_key.trim() || null,
          specialty: editPartnerForm.specialty.trim() || null,
          avatar_url: editPartnerForm.avatar_url.trim() || null,
          approval_status: editPartnerForm.approval_status,
        },
        target?.tenant_id
      );
      if (res.ok) {
        if (
          target &&
          target.approval_status !== editPartnerForm.approval_status &&
          (editPartnerForm.approval_status === 'APPROVED' || editPartnerForm.approval_status === 'SUSPENDED')
        ) {
          notifyPartnerValidationEvent({
            event: editPartnerForm.approval_status === 'APPROVED' ? 'PARTNER_APPROVED' : 'PARTNER_SUSPENDED',
            partner: {
              name: editPartnerForm.name.trim(),
              category: editPartnerForm.category,
              city: editPartnerForm.city.trim(),
              state: editPartnerForm.state.trim(),
              email: editPartnerForm.email.trim(),
            },
            tenantBrandName: (target.tenant_id && tenantBrandMap.get(target.tenant_id)) || 'G2 AUCTION',
          });
        }
        setFeedback({ type: 'success', text: 'Parceiro atualizado no Supabase!' });
        setEditPartnerId(null);
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao atualizar parceiro.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickPartnerStatus = async (p: DbPartnerRecord, nextStatus: PartnerApprovalDb) => {
    setBusyId(p.id);
    setFeedback(null);
    try {
      const res = await updatePartnerInSupabase(p.id, { approval_status: nextStatus }, p.tenant_id);
      if (res.ok) {
        if (nextStatus === 'APPROVED' || nextStatus === 'SUSPENDED') {
          notifyPartnerValidationEvent({
            event: nextStatus === 'APPROVED' ? 'PARTNER_APPROVED' : 'PARTNER_SUSPENDED',
            partner: {
              name: p.name,
              category: p.category,
              city: p.city,
              state: p.state,
              email: p.email || undefined,
            },
            tenantBrandName: (p.tenant_id && tenantBrandMap.get(p.tenant_id)) || 'G2 AUCTION',
          });
        }
        setFeedback({
          type: 'success',
          text: `Parceiro ${p.name} alterado para ${PARTNER_STATUS_META[nextStatus].label}.`,
        });
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao alterar status.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePartner = async (p: DbPartnerRecord) => {
    const confirmed = window.confirm(`Excluir permanentemente o parceiro "${p.name}"?`);
    if (!confirmed) return;
    setBusyId(p.id);
    setFeedback(null);
    try {
      const res = await deletePartnerInSupabase(p.id);
      if (res.ok) {
        setFeedback({ type: 'success', text: `Parceiro "${p.name}" excluído.` });
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao excluir parceiro.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCreatePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPartner.name.trim() || !newPartner.city.trim()) return;
    setBusyId('new-partner');
    setFeedback(null);
    try {
      const res = await createPartnerInSupabase({
        tenantId: newPartner.tenantId,
        name: newPartner.name,
        category: newPartner.category,
        registrationCode: newPartner.registrationCode,
        city: newPartner.city,
        state: newPartner.state,
        phone: newPartner.phone,
        email: newPartner.email,
        pixKey: newPartner.pixKey,
        specialty: newPartner.specialty,
        avatarUrl: newPartner.avatarUrl || null,
        approvalStatus: newPartner.approvalStatus,
      });
      if (res.ok) {
        setFeedback({ type: 'success', text: `Parceiro "${newPartner.name}" cadastrado!` });
        setShowNewPartner(false);
        setNewPartner({
          tenantId: newPartner.tenantId,
          name: '',
          category: 'CORRETOR',
          registrationCode: '',
          city: '',
          state: 'SP',
          phone: '',
          email: '',
          pixKey: '',
          specialty: '',
          avatarUrl: '',
          approvalStatus: 'APPROVED',
        });
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Erro ao cadastrar parceiro.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  // Handlers: Empresas / White-Label
  const handleCopyTenantUrl = async (t: DbTenantRecord) => {
    const url = buildTenantAccessUrl(t.slug, t.custom_domain);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTenantSlug(t.slug);
      setTimeout(() => setCopiedTenantSlug(null), 2200);
    } catch {
      window.prompt(`Link de acesso da empresa ${t.brand_name}:`, url);
    }
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTenant.brand_name.trim() || !newTenant.slug.trim()) return;
    setBusyId('new-tenant');
    setFeedback(null);
    try {
      const planDef = PLAN_CATALOG[newTenant.plan];
      const isTrial = newTenant.subscription_status === 'TRIAL';
      const parsedPrice = newTenant.monthly_price_brl.trim()
        ? Number(newTenant.monthly_price_brl.replace(',', '.'))
        : planDef.monthlyPriceBrl;
      const res = await createTenantInSupabase({
        brand_name: newTenant.brand_name.trim(),
        slug: newTenant.slug.trim(),
        custom_domain: newTenant.custom_domain.trim() || null,
        support_email: newTenant.support_email.trim() || null,
        plan: newTenant.plan,
        features: planDef.defaultFeatures,
        subscription_status: newTenant.subscription_status,
        trial_ends_at: isTrial ? addDaysIso(Math.max(1, newTenant.trial_days || 7)) : null,
        ai_credits_limit: Math.max(0, Number(newTenant.ai_credits_limit || 0)),
        monthly_price_brl: Number.isFinite(parsedPrice) ? parsedPrice : planDef.monthlyPriceBrl,
        billing_cta_url: newTenant.billing_cta_url.trim() || null,
        billing_note: newTenant.billing_note.trim() || null,
        active: newTenant.subscription_status === 'TRIAL' || newTenant.subscription_status === 'ACTIVE',
      });
      if (res.ok && res.tenant) {
        setFeedback({
          type: 'success',
          text: `Empresa "${res.tenant.brand_name}" cadastrada (${
            isTrial ? `Degustação ${newTenant.trial_days} dias` : 'Ativa'
          }).`,
        });
        setShowNewTenant(false);
        setNewTenant({
          brand_name: '',
          slug: '',
          custom_domain: '',
          support_email: '',
          plan: 'PRO',
          subscription_status: 'TRIAL',
          trial_days: TRIAL_DEFAULTS.defaultDays,
          ai_credits_limit: TRIAL_DEFAULTS.defaultAiCredits,
          monthly_price_brl: String(PLAN_CATALOG.PRO.monthlyPriceBrl),
          billing_cta_url: '',
          billing_note: '',
        });
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Erro ao criar empresa.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const startEditTenant = (t: DbTenantRecord) => {
    setEditTenantId(t.id);
    setEditTenantForm({
      brand_name: t.brand_name,
      custom_domain: t.custom_domain || '',
      support_email: t.support_email || '',
      plan: t.plan,
      apply_plan_features: false,
      subscription_status: t.subscription_status || 'ACTIVE',
      trial_ends_date: toDateInputValue(t.trial_ends_at),
      ai_credits_limit: Number(t.ai_credits_limit ?? PLAN_CATALOG[t.plan].defaultAiCredits),
      monthly_price_brl:
        t.monthly_price_brl !== null && t.monthly_price_brl !== undefined
          ? String(t.monthly_price_brl)
          : '',
      billing_cta_url: t.billing_cta_url || '',
      billing_note: t.billing_note || '',
      platform_fee_pct: t.platform_fee_pct,
      tenant_fee_pct: t.tenant_fee_pct,
      active: t.active,
    });
  };

  const handleSaveTenant = async (tId: string) => {
    if (!editTenantForm.brand_name.trim()) return;
    setBusyId(tId);
    setFeedback(null);
    try {
      const parsedPrice = editTenantForm.monthly_price_brl.trim()
        ? Number(editTenantForm.monthly_price_brl.replace(',', '.'))
        : null;
      const patch: Parameters<typeof updateTenantInSupabase>[1] = {
        brand_name: editTenantForm.brand_name.trim(),
        custom_domain: editTenantForm.custom_domain.trim().toLowerCase() || null,
        support_email: editTenantForm.support_email.trim() || null,
        plan: editTenantForm.plan,
        subscription_status: editTenantForm.subscription_status,
        trial_ends_at:
          editTenantForm.subscription_status === 'TRIAL' && editTenantForm.trial_ends_date
            ? new Date(`${editTenantForm.trial_ends_date}T23:59:59Z`).toISOString()
            : null,
        ai_credits_limit: Math.max(0, Math.round(editTenantForm.ai_credits_limit)),
        monthly_price_brl: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
        billing_cta_url: editTenantForm.billing_cta_url.trim() || null,
        billing_note: editTenantForm.billing_note.trim() || null,
        platform_fee_pct: editTenantForm.platform_fee_pct,
        tenant_fee_pct: editTenantForm.tenant_fee_pct,
        active: editTenantForm.active,
      };
      if (editTenantForm.apply_plan_features) {
        patch.features = PLAN_CATALOG[editTenantForm.plan].defaultFeatures;
      }

      const res = await updateTenantInSupabase(tId, patch);
      if (res.ok) {
        setFeedback({ type: 'success', text: 'Empresa atualizada com sucesso!' });
        setEditTenantId(null);
        await Promise.all([loadAll(), refreshTenantFromDb()]);
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao atualizar empresa.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickExtendTrial = async (t: DbTenantRecord, days = 7) => {
    setBusyId(t.id);
    setFeedback(null);
    try {
      const baseMs =
        t.trial_ends_at && new Date(t.trial_ends_at).getTime() > Date.now()
          ? new Date(t.trial_ends_at).getTime()
          : Date.now();
      const nextEnd = new Date(baseMs + days * 86400000).toISOString();
      const res = await updateTenantInSupabase(t.id, {
        active: true,
        subscription_status: 'TRIAL',
        trial_ends_at: nextEnd,
      });
      if (res.ok) {
        setFeedback({ type: 'success', text: `Degustação de "${t.brand_name}" estendida em +${days} dias.` });
        await Promise.all([loadAll(), refreshTenantFromDb()]);
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao estender degustação.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickToggleTenantSuspension = async (t: DbTenantRecord) => {
    const isCurrentlyBlocked = !t.active || t.subscription_status === 'SUSPENDED';
    setBusyId(t.id);
    setFeedback(null);
    try {
      const res = await updateTenantInSupabase(
        t.id,
        isCurrentlyBlocked
          ? { active: true, subscription_status: 'ACTIVE' }
          : { active: false, subscription_status: 'SUSPENDED' }
      );
      if (res.ok) {
        setFeedback({
          type: 'success',
          text: isCurrentlyBlocked
            ? `Empresa "${t.brand_name}" reativada com sucesso.`
            : `Empresa "${t.brand_name}" suspensa por financeiro.`,
        });
        await Promise.all([loadAll(), refreshTenantFromDb()]);
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao alterar status financeiro.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleResetTenantAiCredits = async (t: DbTenantRecord) => {
    setBusyId(t.id);
    setFeedback(null);
    try {
      const res = await updateTenantInSupabase(t.id, { ai_credits_used: 0 });
      if (res.ok) {
        setFeedback({ type: 'success', text: `Créditos de IA de "${t.brand_name}" zerados.` });
        await Promise.all([loadAll(), refreshTenantFromDb()]);
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao zerar créditos de IA.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTenant = async (t: DbTenantRecord) => {
    const confirmed = window.confirm(
      `Excluir a empresa contratante "${t.brand_name}" (${t.slug})? Todos os registros vinculados podem ser removidos em cascata.`
    );
    if (!confirmed) return;
    setBusyId(t.id);
    setFeedback(null);
    try {
      const res = await deleteTenantInSupabase(t.id, t.slug);
      if (res.ok) {
        setFeedback({ type: 'success', text: `Empresa "${t.brand_name}" excluída.` });
        await loadAll();
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao excluir empresa.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden text-xs">
      <div className="p-5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="bg-amber-500 text-slate-950 text-[10px] font-black uppercase px-2 py-0.5 rounded-md flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> Superadmin
            </span>
            <span className="text-[11px] text-slate-300 font-bold">
              Controle completo de edição, papéis e exclusão
            </span>
          </div>
          <h3 className="text-base font-black">6. Gestão de Stakeholders (Admin)</h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar por nome, e-mail..."
              className="bg-slate-800 border border-slate-700 text-white placeholder:text-slate-400 rounded-xl pl-8 pr-3 py-1.5 text-[11px] font-medium"
            />
          </div>
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Sub-abas */}
      <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'users', label: `Usuários & Investidores (${users.length})`, icon: Users, badge: 0 },
            { id: 'partners', label: `Parceiros DB (${partners.length})`, icon: Briefcase, badge: pendingPartnersCount },
            { id: 'tenants', label: `Empresas White-Label (${tenants.length})`, icon: Building2, badge: 0 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as StakeholderTab)}
                className={`px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 transition-all ${
                  active
                    ? 'text-white shadow-2xs'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                }`}
                style={active ? { backgroundColor: primaryColor } : undefined}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-orange-500 text-white text-[10px] font-black">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {tab === 'partners' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={partnerTenantFilter}
              onChange={(e) => setPartnerTenantFilter(e.target.value)}
              className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-slate-800"
            >
              <option value="ALL">Todas as Empresas ({partners.length})</option>
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.brand_name} ({partners.filter((p) => p.tenant_id === t.id).length})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowNewPartner((v) => !v)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{showNewPartner ? 'Fechar Cadastro' : 'Novo Parceiro'}</span>
            </button>
          </div>
        )}

        {tab === 'tenants' && (
          <button
            type="button"
            onClick={() => setShowNewTenant((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>{showNewTenant ? 'Fechar Cadastro' : 'Nova Empresa / Degustação'}</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`mx-5 mt-4 p-3 rounded-xl border font-bold flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="p-0.5 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: USUÁRIOS / INVESTIDORES / PAPÉIS */}
      {tab === 'users' && (
        <div className="divide-y divide-slate-100">
          {filteredUsers.length === 0 ? (
            <div className="p-6 text-center text-slate-500">
              {loading ? 'Carregando stakeholders...' : 'Nenhum usuário encontrado.'}
            </div>
          ) : (
            filteredUsers.map((u) => {
              const isSelf = u.user_id === currentUserId;
              const isEditing = editUserId === u.user_id;
              const roleMeta = ROLE_META[u.member_role] || ROLE_META.investor;
              return (
                <div key={u.user_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    {isEditing ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-xl">
                        <input
                          type="text"
                          value={editUserName}
                          onChange={(e) => setEditUserName(e.target.value)}
                          placeholder="Nome completo"
                          className="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                        />
                        <select
                          value={editUserRole}
                          onChange={(e) => setEditUserRole(e.target.value as StakeholderRole)}
                          className="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                        >
                          <option value="superadmin">Superadmin (Admin Total)</option>
                          <option value="tenant_admin">Admin Tenant</option>
                          <option value="partner">Parceiro</option>
                          <option value="investor">Investidor / Cotista</option>
                        </select>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-slate-900">{u.full_name}</span>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${roleMeta.cls}`}>
                            {roleMeta.label}
                          </span>
                          {isSelf && (
                            <span className="text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                              Você (Admin)
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 block truncate">
                          {u.email} · Reservas: <strong>{u.intents_count}</strong> · Eventos Livro-Razão:{' '}
                          <strong>{u.ledger_events_count}</strong> · Criado em{' '}
                          {new Date(u.created_at).toLocaleDateString('pt-BR')}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === u.user_id}
                          onClick={() => handleSaveUser(u.user_id)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Salvar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditUserId(null)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditUser(u)}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          disabled={isSelf || busyId === u.user_id}
                          onClick={() => handleRemoveUser(u)}
                          title={isSelf ? 'Você não pode remover o próprio acesso admin' : 'Remover acesso do usuário'}
                          className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 font-bold flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Excluir Acesso</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: PARCEIROS CADASTRADOS NO SUPABASE */}
      {tab === 'partners' && (
        <div className="divide-y divide-slate-100">
          {showNewPartner && (
            <form onSubmit={handleCreatePartner} className="p-4 bg-emerald-50/40 space-y-3">
              <span className="font-black text-slate-900 block">Cadastrar Novo Parceiro no Supabase</span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  required
                  type="text"
                  value={newPartner.name}
                  onChange={(e) => setNewPartner((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Nome completo / empresa *"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                />
                <select
                  value={newPartner.category}
                  onChange={(e) => setNewPartner((p) => ({ ...p, category: e.target.value as PartnerCategoryDb }))}
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                >
                  {PARTNER_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newPartner.registrationCode}
                  onChange={(e) => setNewPartner((p) => ({ ...p, registrationCode: e.target.value }))}
                  placeholder="Registro (OAB / CRECI / CNPJ)"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                />
                <input
                  required
                  type="text"
                  value={newPartner.city}
                  onChange={(e) => setNewPartner((p) => ({ ...p, city: e.target.value }))}
                  placeholder="Cidade *"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                />
                <input
                  required
                  type="text"
                  maxLength={2}
                  value={newPartner.state}
                  onChange={(e) => setNewPartner((p) => ({ ...p, state: e.target.value.toUpperCase() }))}
                  placeholder="UF *"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold uppercase"
                />
                <input
                  type="text"
                  value={newPartner.phone}
                  onChange={(e) => setNewPartner((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="Telefone / WhatsApp"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                />
                <input
                  type="email"
                  value={newPartner.email}
                  onChange={(e) => setNewPartner((p) => ({ ...p, email: e.target.value }))}
                  placeholder="E-mail"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                />
                <input
                  type="text"
                  value={newPartner.pixKey}
                  onChange={(e) => setNewPartner((p) => ({ ...p, pixKey: e.target.value }))}
                  placeholder="Chave PIX (Split)"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                />
                <select
                  value={newPartner.tenantId}
                  onChange={(e) => setNewPartner((p) => ({ ...p, tenantId: e.target.value }))}
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      Tenant: {t.brand_name}
                    </option>
                  ))}
                </select>
                <label className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold text-slate-700 cursor-pointer flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{newPartner.avatarUrl ? 'Foto carregada ✓' : 'Enviar Foto'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const url = await compressImageFileToDataUrl(file, 256, 0.82);
                        setNewPartner((p) => ({ ...p, avatarUrl: url }));
                      } catch {
                        // ignore invalid file
                      }
                    }}
                  />
                </label>
                <select
                  value={newPartner.approvalStatus}
                  onChange={(e) =>
                    setNewPartner((p) => ({ ...p, approvalStatus: e.target.value as PartnerApprovalDb }))
                  }
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                >
                  <option value="APPROVED">Homologado</option>
                  <option value="PENDING">Pendente</option>
                  <option value="SUSPENDED">Suspenso</option>
                </select>
              </div>
              <input
                type="text"
                value={newPartner.specialty}
                onChange={(e) => setNewPartner((p) => ({ ...p, specialty: e.target.value }))}
                placeholder="Especialidade / descrição dos serviços"
                className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
              />
              <button
                type="submit"
                disabled={busyId === 'new-partner'}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black"
              >
                Salvar Parceiro
              </button>
            </form>
          )}

          {filteredPartners.length === 0 ? (
            <div className="p-6 text-center text-slate-500">
              Nenhum parceiro salvo no banco ainda. Você também pode editar/aprovar parceiros diretamente na aba <strong>Parceiros</strong> ou criar um novo acima.
            </div>
          ) : (
            filteredPartners.map((p) => {
              const isEditing = editPartnerId === p.id;
              const stMeta = PARTNER_STATUS_META[p.approval_status] || PARTNER_STATUS_META.PENDING;
              return (
                <div key={p.id} className="p-4 space-y-2">
                  {isEditing ? (
                    <div className="space-y-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={editPartnerForm.name}
                          onChange={(e) => setEditPartnerForm((f) => ({ ...f, name: e.target.value }))}
                          placeholder="Nome *"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                        />
                        <select
                          value={editPartnerForm.category}
                          onChange={(e) =>
                            setEditPartnerForm((f) => ({ ...f, category: e.target.value as PartnerCategoryDb }))
                          }
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                        >
                          {PARTNER_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={editPartnerForm.approval_status}
                          onChange={(e) =>
                            setEditPartnerForm((f) => ({
                              ...f,
                              approval_status: e.target.value as PartnerApprovalDb,
                            }))
                          }
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                        >
                          <option value="APPROVED">Homologado</option>
                          <option value="PENDING">Pendente</option>
                          <option value="SUSPENDED">Suspenso</option>
                        </select>
                        <input
                          type="text"
                          value={editPartnerForm.city}
                          onChange={(e) => setEditPartnerForm((f) => ({ ...f, city: e.target.value }))}
                          placeholder="Cidade *"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          maxLength={2}
                          value={editPartnerForm.state}
                          onChange={(e) =>
                            setEditPartnerForm((f) => ({ ...f, state: e.target.value.toUpperCase() }))
                          }
                          placeholder="UF"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 uppercase font-bold"
                        />
                        <input
                          type="text"
                          value={editPartnerForm.registration_code}
                          onChange={(e) =>
                            setEditPartnerForm((f) => ({ ...f, registration_code: e.target.value }))
                          }
                          placeholder="Registro"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          value={editPartnerForm.phone}
                          onChange={(e) => setEditPartnerForm((f) => ({ ...f, phone: e.target.value }))}
                          placeholder="Telefone"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                        />
                        <input
                          type="email"
                          value={editPartnerForm.email}
                          onChange={(e) => setEditPartnerForm((f) => ({ ...f, email: e.target.value }))}
                          placeholder="E-mail"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          value={editPartnerForm.pix_key}
                          onChange={(e) => setEditPartnerForm((f) => ({ ...f, pix_key: e.target.value }))}
                          placeholder="Chave PIX"
                          className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <img
                          src={editPartnerForm.avatar_url || DEFAULT_PARTNER_AVATAR}
                          alt={editPartnerForm.name}
                          className="w-10 h-10 rounded-xl object-cover border border-slate-300 bg-white"
                        />
                        <label className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white font-bold cursor-pointer flex items-center gap-1">
                          <Camera className="w-3.5 h-3.5" />
                          <span>Alterar Foto</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              try {
                                const url = await compressImageFileToDataUrl(file, 256, 0.82);
                                setEditPartnerForm((f) => ({ ...f, avatar_url: url }));
                              } catch {
                                // ignore invalid image
                              }
                            }}
                          />
                        </label>
                        {editPartnerForm.avatar_url && (
                          <button
                            type="button"
                            onClick={() => setEditPartnerForm((f) => ({ ...f, avatar_url: '' }))}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-200 text-slate-700 font-bold"
                          >
                            Remover Foto
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={editPartnerForm.specialty}
                        onChange={(e) => setEditPartnerForm((f) => ({ ...f, specialty: e.target.value }))}
                        placeholder="Especialidade"
                        className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => handleSavePartner(p.id)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> Salvar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditPartnerId(null)}
                          className="px-3 py-1.5 rounded-xl bg-slate-200 text-slate-700 font-bold"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <img
                          src={p.avatar_url || DEFAULT_PARTNER_AVATAR}
                          alt={p.name}
                          className="w-10 h-10 rounded-xl object-cover border border-slate-200 bg-slate-100 shrink-0"
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-slate-900">{p.name}</span>
                            <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                              {p.category}
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${stMeta.cls}`}>
                              {stMeta.label}
                            </span>
                            {p.tenant_id && tenantBrandMap.get(p.tenant_id) && (
                              <span className="text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200 px-2 py-0.5 rounded-full">
                                {tenantBrandMap.get(p.tenant_id)}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 block">
                            {p.city}/{p.state}
                            {p.registration_code ? ` · Reg: ${p.registration_code}` : ''}
                            {p.phone ? ` · ${p.phone}` : ''}
                            {p.pix_key ? ` · PIX: ${p.pix_key}` : ''}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {p.approval_status !== 'APPROVED' ? (
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleQuickPartnerStatus(p, 'APPROVED')}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Homologar
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleQuickPartnerStatus(p, 'SUSPENDED')}
                            className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold flex items-center gap-1"
                          >
                            <Ban className="w-3.5 h-3.5" /> Suspender
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEditPartner(p)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Editar
                        </button>
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => handleDeletePartner(p)}
                          className="px-2.5 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 font-bold flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Excluir
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: EMPRESAS CONTRATANTES / WHITE-LABEL */}
      {tab === 'tenants' && (
        <div className="divide-y divide-slate-100">
          {showNewTenant && (
            <form onSubmit={handleCreateTenant} className="p-4 bg-emerald-50/50 border-b border-emerald-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-black text-emerald-950 text-xs uppercase tracking-wider">
                  Cadastrar Nova Empresa Licenciada / Degustação
                </h4>
                <span className="text-[11px] text-emerald-800 font-medium">
                  Gera automaticamente o acesso por link (?tenant=slug), subdomínio ou domínio próprio.
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={newTenant.brand_name}
                  onChange={(e) => {
                    const val = e.target.value;
                    const suggestedSlug = val
                      .normalize('NFKD')
                      .replace(/[\u0300-\u036f]/g, '')
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-+|-+$/g, '');
                    setNewTenant((f) => ({
                      ...f,
                      brand_name: val,
                      slug: f.slug ? f.slug : suggestedSlug,
                    }));
                  }}
                  placeholder="Nome da Empresa / Marca *"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                />
                <input
                  type="text"
                  required
                  value={newTenant.slug}
                  onChange={(e) =>
                    setNewTenant((f) => ({
                      ...f,
                      slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                    }))
                  }
                  placeholder="Identificador URL / slug (ex: alpha-imoveis) *"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-mono"
                />
                <input
                  type="text"
                  value={newTenant.custom_domain}
                  onChange={(e) => setNewTenant((f) => ({ ...f, custom_domain: e.target.value }))}
                  placeholder="Domínio próprio (opcional: leiloes.site.com.br)"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2"
                />
                <input
                  type="email"
                  value={newTenant.support_email}
                  onChange={(e) => setNewTenant((f) => ({ ...f, support_email: e.target.value }))}
                  placeholder="E-mail de contato/suporte"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2"
                />
                <select
                  value={newTenant.plan}
                  onChange={(e) => {
                    const nextPlan = e.target.value as TenantPlan;
                    const planMeta = PLAN_CATALOG[nextPlan];
                    setNewTenant((f) => ({
                      ...f,
                      plan: nextPlan,
                      monthly_price_brl: String(planMeta.monthlyPriceBrl),
                      ai_credits_limit:
                        f.subscription_status === 'TRIAL'
                          ? TRIAL_DEFAULTS.defaultAiCredits
                          : planMeta.defaultAiCredits,
                    }));
                  }}
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                >
                  <option value="STARTER">Plano Starter (R$ 597/mês)</option>
                  <option value="PRO">Plano Pro (R$ 1.390/mês)</option>
                  <option value="ENTERPRISE">Plano Enterprise (R$ 2.990/mês)</option>
                </select>
                <select
                  value={newTenant.subscription_status}
                  onChange={(e) => {
                    const nextStatus = e.target.value as TenantSubscriptionStatus;
                    const planMeta = PLAN_CATALOG[newTenant.plan];
                    setNewTenant((f) => ({
                      ...f,
                      subscription_status: nextStatus,
                      ai_credits_limit:
                        nextStatus === 'TRIAL'
                          ? TRIAL_DEFAULTS.defaultAiCredits
                          : planMeta.defaultAiCredits,
                    }));
                  }}
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                >
                  <option value="TRIAL">Degustação (Trial)</option>
                  <option value="ACTIVE">Assinatura Ativa</option>
                </select>
                {newTenant.subscription_status === 'TRIAL' && (
                  <select
                    value={newTenant.trial_days}
                    onChange={(e) => setNewTenant((f) => ({ ...f, trial_days: Number(e.target.value) }))}
                    className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                  >
                    <option value={7}>Degustação de 7 dias</option>
                    <option value={14}>Degustação de 14 dias</option>
                    <option value={30}>Degustação de 30 dias</option>
                  </select>
                )}
                <input
                  type="number"
                  min={0}
                  value={newTenant.ai_credits_limit}
                  onChange={(e) =>
                    setNewTenant((f) => ({ ...f, ai_credits_limit: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  placeholder="Créditos IA/mês"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                />
                <input
                  type="text"
                  value={newTenant.monthly_price_brl}
                  onChange={(e) => setNewTenant((f) => ({ ...f, monthly_price_brl: e.target.value }))}
                  placeholder="Mensalidade (R$)"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                />
                <input
                  type="url"
                  value={newTenant.billing_cta_url}
                  onChange={(e) => setNewTenant((f) => ({ ...f, billing_cta_url: e.target.value }))}
                  placeholder="Link cobrança / WhatsApp (opcional)"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2 sm:col-span-2"
                />
                <input
                  type="text"
                  value={newTenant.billing_note}
                  onChange={(e) => setNewTenant((f) => ({ ...f, billing_note: e.target.value }))}
                  placeholder="Aviso financeiro / comercial (opcional)"
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-2"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewTenant(false)}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'new-tenant'}
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" /> Criar Empresa
                </button>
              </div>
            </form>
          )}

          {filteredTenants.length === 0 ? (
            <div className="p-6 text-center text-slate-500">Nenhuma empresa encontrada.</div>
          ) : (
            filteredTenants.map((t) => {
              const isCore = t.slug === 'g2' || t.slug === 'whitelabel';
              const isEditing = editTenantId === t.id;
              const access = evaluateTenantAccess({
                active: t.active,
                plan: t.plan,
                subscriptionStatus: t.subscription_status,
                trialEndsAt: t.trial_ends_at,
                aiCreditsLimit: t.ai_credits_limit,
                aiCreditsUsed: t.ai_credits_used,
                aiCreditsResetAt: t.ai_credits_reset_at,
              });
              const subMeta = getSubscriptionStatusMeta(t.subscription_status, access.trialDaysRemaining);
              const accessUrl = buildTenantAccessUrl(t.slug, t.custom_domain);
              const isBlockedOrSuspended = !t.active || t.subscription_status === 'SUSPENDED';

              return (
                <div key={t.id} className="p-4 space-y-2">
                  {isEditing ? (
                    <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Nome da Marca</label>
                          <input
                            type="text"
                            value={editTenantForm.brand_name}
                            onChange={(e) => setEditTenantForm((f) => ({ ...f, brand_name: e.target.value }))}
                            placeholder="Nome da Marca"
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Domínio Próprio (CNAME)</label>
                          <input
                            type="text"
                            value={editTenantForm.custom_domain}
                            onChange={(e) => setEditTenantForm((f) => ({ ...f, custom_domain: e.target.value }))}
                            placeholder="ex: leiloes.suaempresa.com.br"
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">E-mail de Suporte</label>
                          <input
                            type="email"
                            value={editTenantForm.support_email}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({ ...f, support_email: e.target.value }))
                            }
                            placeholder="E-mail suporte"
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Plano</label>
                          <select
                            value={editTenantForm.plan}
                            onChange={(e) => {
                              const nextPlan = e.target.value as TenantPlan;
                              const meta = PLAN_CATALOG[nextPlan];
                              setEditTenantForm((f) => ({
                                ...f,
                                plan: nextPlan,
                                ai_credits_limit: meta.defaultAiCredits,
                                monthly_price_brl: String(meta.monthlyPriceBrl),
                              }));
                            }}
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          >
                            <option value="STARTER">STARTER (R$ 597/mês)</option>
                            <option value="PRO">PRO (R$ 1.390/mês)</option>
                            <option value="ENTERPRISE">ENTERPRISE (R$ 2.990/mês)</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Status Financeiro</label>
                          <select
                            value={editTenantForm.subscription_status}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({
                                ...f,
                                subscription_status: e.target.value as TenantSubscriptionStatus,
                              }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          >
                            <option value="ACTIVE">Ativo (Pago)</option>
                            <option value="TRIAL">Degustação (Trial)</option>
                            <option value="PAST_DUE">Pendência (Aviso)</option>
                            <option value="SUSPENDED">Suspenso (Bloqueado)</option>
                            <option value="CANCELED">Cancelado (Bloqueado)</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Fim da Degustação</label>
                          <input
                            type="date"
                            disabled={editTenantForm.subscription_status !== 'TRIAL'}
                            value={editTenantForm.trial_ends_date}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({ ...f, trial_ends_date: e.target.value }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 disabled:opacity-45"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Cota IA Mensal</label>
                          <input
                            type="number"
                            min={0}
                            value={editTenantForm.ai_credits_limit}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({
                                ...f,
                                ai_credits_limit: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Mensalidade (R$)</label>
                          <input
                            type="text"
                            value={editTenantForm.monthly_price_brl}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({ ...f, monthly_price_brl: e.target.value }))
                            }
                            placeholder="Ex: 1390"
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Link Cobrança / WhatsApp</label>
                          <input
                            type="url"
                            value={editTenantForm.billing_cta_url}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({ ...f, billing_cta_url: e.target.value }))
                            }
                            placeholder="https://asaas.com/..."
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Fee Plataforma (%)</label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={50}
                            value={editTenantForm.platform_fee_pct}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({
                                ...f,
                                platform_fee_pct: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Fee Licenciado (%)</label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={30}
                            value={editTenantForm.tenant_fee_pct}
                            onChange={(e) =>
                              setEditTenantForm((f) => ({
                                ...f,
                                tenant_fee_pct: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                          />
                        </div>
                        <div className="flex flex-col justify-end gap-1.5">
                          <label className="flex items-center gap-2 font-bold text-slate-700">
                            <input
                              type="checkbox"
                              checked={editTenantForm.active}
                              onChange={(e) => setEditTenantForm((f) => ({ ...f, active: e.target.checked }))}
                            />
                            <span>Acesso Ativo</span>
                          </label>
                          <label className="flex items-center gap-2 font-bold text-indigo-800">
                            <input
                              type="checkbox"
                              checked={editTenantForm.apply_plan_features}
                              onChange={(e) =>
                                setEditTenantForm((f) => ({ ...f, apply_plan_features: e.target.checked }))
                              }
                            />
                            <span>Aplicar módulos padrão do plano</span>
                          </label>
                        </div>
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Aviso / Observação Financeira</label>
                        <input
                          type="text"
                          value={editTenantForm.billing_note}
                          onChange={(e) =>
                            setEditTenantForm((f) => ({ ...f, billing_note: e.target.value }))
                          }
                          placeholder="Exibir mensagem personalizada na tela de aviso ou bloqueio..."
                          className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === t.id}
                          onClick={() => handleSaveTenant(t.id)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> Salvar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditTenantId(null)}
                          className="px-3 py-1.5 rounded-xl bg-slate-200 text-slate-700 font-bold"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-slate-900 text-sm">{t.brand_name}</span>
                          <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                            {t.slug}
                          </span>
                          <span className="text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 rounded-full">
                            {t.plan}
                            {t.monthly_price_brl ? ` · R$ ${t.monthly_price_brl.toLocaleString('pt-BR')}` : ''}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${subMeta.badgeClass}`}>
                            {subMeta.label}
                          </span>
                          {!t.active && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-600 text-white">
                              Bloqueado
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            IA: {access.aiCreditsUsed}/{access.aiCreditsLimit}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="inline-flex items-center gap-1">
                            {t.custom_domain ? (
                              <>
                                <Globe className="w-3 h-3 text-sky-600" />
                                <strong className="text-slate-700">{t.custom_domain}</strong>
                              </>
                            ) : (
                              <>
                                <Link2 className="w-3 h-3 text-slate-400" />
                                <span>{accessUrl}</span>
                              </>
                            )}
                          </span>
                          <span>· Fee Plat.: {t.platform_fee_pct}% / Lic.: {t.tenant_fee_pct}%</span>
                          {t.support_email && <span>· {t.support_email}</span>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCopyTenantUrl(t)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                          title="Copiar link de acesso da empresa"
                        >
                          {copiedTenantSlug === t.slug ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedTenantSlug === t.slug ? 'Copiado!' : 'Link'}</span>
                        </button>
                        {!isCore && (
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleQuickExtendTrial(t, 7)}
                            className="px-2.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold flex items-center gap-1"
                            title="Estender degustação em +7 dias"
                          >
                            <Clock className="w-3.5 h-3.5" /> +7d Trial
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === t.id}
                          onClick={() => handleResetTenantAiCredits(t)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold flex items-center gap-1"
                          title="Zerar consumo mensal de créditos IA"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Zerar IA
                        </button>
                        {!isCore && (
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleQuickToggleTenantSuspension(t)}
                            className={`px-2.5 py-1.5 rounded-xl font-bold flex items-center gap-1 ${
                              isBlockedOrSuspended
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                : 'bg-amber-50 hover:bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isBlockedOrSuspended ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" /> Reativar
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" /> Suspender
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEditTenant(t)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Editar
                        </button>
                        <button
                          type="button"
                          disabled={isCore || busyId === t.id}
                          onClick={() => handleDeleteTenant(t)}
                          title={isCore ? 'Empresa base protegida contra exclusão' : 'Excluir empresa'}
                          className="px-2.5 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 font-bold flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Excluir
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
