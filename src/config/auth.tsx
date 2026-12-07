import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { useTenant } from './tenant';
import { LEGAL_TERMS_VERSION } from '../data/legalDocuments';

export type AccountRole = 'investor' | 'partner';
export type MemberRole = 'superadmin' | 'tenant_admin' | 'partner' | 'investor';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  phone?: string;
  accountRole: AccountRole;
  memberRole?: MemberRole;
  partnerCategory?: string;
  isManager: boolean;
  isBlockedInTenant?: boolean;
  isDemoSession: boolean;
}

export interface AuthNotice {
  type: 'success' | 'error';
  text: string;
}

interface AuthResult {
  success: boolean;
  message: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isSupabaseConnected: boolean;
  isGoogleAuthEnabled: boolean;
  authNotice: AuthNotice | null;
  clearAuthNotice: () => void;
  isPasswordRecoveryMode: boolean;
  clearPasswordRecoveryMode: () => void;
  sendPasswordResetEmail: (email: string) => Promise<AuthResult>;
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  recordLegalConsent: (opts?: {
    email?: string;
    userId?: string;
    tenantId?: string;
    acceptedVersion?: string;
  }) => Promise<void>;
  signInWithMagicLink: (
    email: string,
    role?: AccountRole,
    partnerCategory?: string,
    acceptedLegal?: boolean
  ) => Promise<AuthResult>;
  signInWithPassword: (email: string, password: string) => Promise<AuthResult>;
  signUpWithPassword: (
    email: string,
    password: string,
    name: string,
    role?: AccountRole,
    partnerCategory?: string,
    phone?: string,
    acceptedLegal?: boolean
  ) => Promise<AuthResult>;
  signInWithGoogle: (
    role?: AccountRole,
    partnerCategory?: string,
    acceptedLegal?: boolean
  ) => Promise<AuthResult>;
  signInDemoLocal: (email: string, name?: string, role?: AccountRole, partnerCategory?: string) => void;
  switchAccountRole: (role: AccountRole) => Promise<void>;
  signOut: () => Promise<void>;
}

const DEMO_USER_STORAGE_KEY = 'auction_demo_user_v1';
const PENDING_ROLE_STORAGE_KEY = 'auction_pending_role_v1';
const PENDING_LEGAL_CONSENT_KEY = 'auction_pending_legal_consent_v1';
const DEFAULT_G2_TENANT_ID = '00000000-0000-4000-8000-000000000002';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function resolveTargetTenantId(candidate?: string | null): string {
  const clean = typeof candidate === 'string' ? candidate.trim() : '';
  return UUID_REGEX.test(clean) ? clean : DEFAULT_G2_TENANT_ID;
}

function formatAuthError(msg: string): string {
  const lower = msg.toLowerCase();
  if (
    lower.includes('error sending confirmation email') ||
    lower.includes('error sending magic link email')
  ) {
    return 'Erro ao enviar e-mail pelo SMTP do Supabase. Confira no painel do Supabase (Authentication → SMTP Settings) se a Porta está em 587 (ou 465), o usuário é o e-mail completo e a senha é uma Senha de App de 16 caracteres do Google.';
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Login com Google ainda não está habilitado no painel do Supabase (Authentication → Providers → Google). Use Magic Link ou E-mail e Senha enquanto o provedor Google não for ativado.';
  }
  return msg;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function savePendingRole(role: AccountRole, partnerCategory?: string) {
  try {
    localStorage.setItem(
      PENDING_ROLE_STORAGE_KEY,
      JSON.stringify({ role, category: partnerCategory || null, ts: Date.now() })
    );
  } catch {
    // ignore
  }
}

function readPendingRole(): { role: AccountRole; category?: string } | null {
  try {
    const raw = localStorage.getItem(PENDING_ROLE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.role === 'partner' || parsed?.role === 'investor') {
      return {
        role: parsed.role,
        category: typeof parsed.category === 'string' ? parsed.category : undefined,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function clearPendingRole() {
  try {
    localStorage.removeItem(PENDING_ROLE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function savePendingLegalConsent(version: string) {
  try {
    localStorage.setItem(
      PENDING_LEGAL_CONSENT_KEY,
      JSON.stringify({ version, acceptedAt: new Date().toISOString() })
    );
  } catch {
    // ignore
  }
}

function consumePendingLegalConsent(): { version: string; acceptedAt: string } | null {
  try {
    const raw = localStorage.getItem(PENDING_LEGAL_CONSENT_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_LEGAL_CONSENT_KEY);
    const parsed = JSON.parse(raw);
    if (parsed?.version) {
      return {
        version: String(parsed.version),
        acceptedAt: String(parsed.acceptedAt || new Date().toISOString()),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

async function fetchIsManager(userId: string, tenantId?: string): Promise<boolean> {
  if (!supabase || !userId) return false;
  const targetTenantId = resolveTargetTenantId(tenantId);
  try {
    const { data, error } = await supabase
      .from('tenant_members')
      .select('role, tenant_id')
      .eq('user_id', userId)
      .in('role', ['superadmin', 'tenant_admin']);
    if (error || !Array.isArray(data)) return false;
    return data.some(
      (r) => r.role === 'superadmin' || (r.role === 'tenant_admin' && r.tenant_id === targetTenantId)
    );
  } catch {
    return false;
  }
}

async function fetchMemberRole(
  userId: string,
  tenantId?: string
): Promise<{ isManager: boolean; memberRole?: MemberRole; isBlockedInTenant: boolean }> {
  if (!supabase || !userId) return { isManager: false, isBlockedInTenant: false };
  const targetTenantId = resolveTargetTenantId(tenantId);
  try {
    const { data, error } = await supabase
      .from('tenant_members')
      .select('role, tenant_id, status')
      .eq('user_id', userId);
    if (error || !Array.isArray(data) || data.length === 0) {
      return { isManager: false, isBlockedInTenant: false };
    }
    const isSuperadmin = data.some((r) => r.role === 'superadmin');
    const tenantRows = data.filter((r) => r.tenant_id === targetTenantId);
    const isTenantAdmin = tenantRows.some((r) => r.role === 'tenant_admin');
    const isManager = isSuperadmin || isTenantAdmin;

    const relevantRoles = (isSuperadmin
      ? ['superadmin']
      : tenantRows.length > 0
      ? tenantRows.map((r) => String(r.role))
      : data.map((r) => String(r.role))) as MemberRole[];

    const priority: MemberRole[] = ['superadmin', 'tenant_admin', 'partner', 'investor'];
    const highest = priority.find((p) => relevantRoles.includes(p)) || relevantRoles[0];
    const isBlockedInTenant =
      !isManager && tenantRows.some((r) => String(r.status || 'ACTIVE').toUpperCase() === 'BLOCKED');

    return {
      isManager,
      memberRole: highest,
      isBlockedInTenant,
    };
  } catch {
    return { isManager: false, isBlockedInTenant: false };
  }
}

async function persistLegalConsentsInDb(opts: {
  userId: string;
  tenantId?: string;
  email?: string;
  version?: string;
  acceptedAt?: string;
}) {
  if (!supabase || !opts.userId) return;
  const targetTenantId = resolveTargetTenantId(opts.tenantId);
  const docVersion = opts.version || LEGAL_TERMS_VERSION;
  const acceptedIso = opts.acceptedAt || new Date().toISOString();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 220) : null;

  try {
    const rows = (['TERMS_OF_USE', 'PRIVACY_LGPD', 'AI_RISK_DISCLAIMER'] as const).map((docType) => ({
      user_id: opts.userId,
      tenant_id: targetTenantId,
      email: opts.email || null,
      document_type: docType,
      document_version: docVersion,
      accepted_at: acceptedIso,
      user_agent: ua,
    }));
    await supabase.from('legal_consents').insert(rows);
  } catch {
    // best-effort audit insert
  }
}

async function syncRoleMembership(
  userId: string,
  role: AccountRole,
  targetTenantId?: string,
  meta?: {
    email?: string;
    fullName?: string;
    phone?: string;
    acceptedLegalVersion?: string;
    acceptedLegalAt?: string;
  }
) {
  if (!supabase || !userId) return;
  const resolvedTenantId = resolveTargetTenantId(targetTenantId);
  const nowIso = new Date().toISOString();
  try {
    // Nunca rebaixar superadmin / tenant_admin ao alternar visão Investidor/Parceiro ou ao logar
    if (await fetchIsManager(userId, resolvedTenantId)) return;

    const payload: Record<string, any> = {
      tenant_id: resolvedTenantId,
      user_id: userId,
      role,
      last_seen_at: nowIso,
      updated_at: nowIso,
    };
    if (meta?.email) payload.email = meta.email;
    if (meta?.fullName) payload.full_name = meta.fullName;
    if (meta?.phone) payload.phone = meta.phone;
    if (meta?.acceptedLegalVersion) {
      const ts = meta.acceptedLegalAt || nowIso;
      payload.terms_version = meta.acceptedLegalVersion;
      payload.terms_accepted_at = ts;
      payload.privacy_accepted_at = ts;
    }

    await supabase.from('tenant_members').upsert(payload, { onConflict: 'tenant_id,user_id' });
  } catch {
    // best-effort sync
  }
}

function buildAuthUserFromSupabase(
  sbUser: { id: string; email?: string; user_metadata?: Record<string, any> },
  overrideRole?: AccountRole,
  overrideCategory?: string
): AuthUser {
  const metaRole = sbUser.user_metadata?.account_type === 'partner' ? 'partner' : 'investor';
  const accountRole = overrideRole || metaRole;
  const partnerCategory =
    overrideCategory ||
    (typeof sbUser.user_metadata?.partner_category === 'string'
      ? sbUser.user_metadata.partner_category
      : undefined);

  return {
    id: sbUser.id,
    email: sbUser.email || '',
    name:
      (sbUser.user_metadata?.full_name as string) ||
      (sbUser.user_metadata?.name as string) ||
      (sbUser.email ? sbUser.email.split('@')[0] : accountRole === 'partner' ? 'Parceiro' : 'Investidor'),
    accountRole,
    partnerCategory,
    isManager: false,
    isDemoSession: false,
  };
}

function loadLocalDemoUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(DEMO_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.email) {
      return {
        ...parsed,
        accountRole: parsed.accountRole === 'partner' ? 'partner' : 'investor',
        isManager: Boolean(parsed.isManager),
      } as AuthUser;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { tenant } = useTenant();
  const activeTenantIdRef = useRef<string>(resolveTargetTenantId(tenant?.id));
  activeTenantIdRef.current = resolveTargetTenantId(tenant?.id);

  const [user, setUser] = useState<AuthUser | null>(() => loadLocalDemoUser());
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [isGoogleAuthEnabled, setIsGoogleAuthEnabled] = useState<boolean>(false);
  const [authNotice, setAuthNotice] = useState<AuthNotice | null>(null);
  const [isPasswordRecoveryMode, setIsPasswordRecoveryMode] = useState<boolean>(false);
  const arrivedFromAuthLinkRef = useRef<boolean>(false);

  useEffect(() => {
    const url = (import.meta as any).env?.VITE_SUPABASE_URL;
    const anonKey = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY;
    if (!isSupabaseConfigured || !url || !anonKey) return;
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: anonKey } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setIsGoogleAuthEnabled(Boolean(data?.external?.google));
      })
      .catch(() => setIsGoogleAuthEnabled(false));
  }, []);

  const clearAuthNotice = useCallback(() => setAuthNotice(null), []);
  const clearPasswordRecoveryMode = useCallback(() => setIsPasswordRecoveryMode(false), []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));

    const isRecoveryLink =
      hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery';
    if (isRecoveryLink) {
      setIsPasswordRecoveryMode(true);
    }

    const hasTokenOrCode =
      hashParams.has('access_token') ||
      searchParams.has('code') ||
      hashParams.get('type') === 'signup' ||
      hashParams.get('type') === 'magiclink' ||
      searchParams.get('type') === 'signup' ||
      searchParams.get('type') === 'magiclink';
    if (hasTokenOrCode && !isRecoveryLink) {
      arrivedFromAuthLinkRef.current = true;
    }

    const err = searchParams.get('error') || hashParams.get('error');
    const errCode = searchParams.get('error_code') || hashParams.get('error_code') || '';
    const errDesc =
      searchParams.get('error_description') || hashParams.get('error_description') || err || '';

    if (err || errCode || errDesc) {
      const lower = `${errCode} ${errDesc}`.toLowerCase();
      if (errCode === 'otp_expired' || lower.includes('invalid or has expired')) {
        setAuthNotice({
          type: 'error',
          text: 'O link de confirmação expirou ou já foi consumido (muito comum no Outlook/Safe Links ou quando o SMTP do Supabase falha após enviar). Tente entrar novamente ou use E-mail e Senha.',
        });
      } else {
        setAuthNotice({
          type: 'error',
          text: `Não foi possível concluir o login pelo link: ${decodeURIComponent(errDesc.replace(/\+/g, ' '))}`,
        });
      }
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    const client = supabase;
    let isMounted = true;

    client.auth.getSession().then(async ({ data }) => {
      if (!isMounted) return;
      const sbUser = data.session?.user;
      if (sbUser) {
        const pending = readPendingRole();
        const resolved = buildAuthUserFromSupabase(sbUser, pending?.role, pending?.category);
        const roleInfo = await fetchMemberRole(sbUser.id, activeTenantIdRef.current);
        if (!isMounted) return;
        setUser({
          ...resolved,
          isManager: roleInfo.isManager,
          memberRole: roleInfo.memberRole,
          isBlockedInTenant: roleInfo.isBlockedInTenant,
        });
      }
      setLoading(false);
    });

    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecoveryMode(true);
      }

      const sbUser = session?.user;
      if (sbUser) {
        try {
          localStorage.removeItem(DEMO_USER_STORAGE_KEY);
        } catch {
          // ignore
        }

        const pending = readPendingRole();
        const pendingLegal = consumePendingLegalConsent();
        const metaRole: AccountRole =
          sbUser.user_metadata?.account_type === 'partner' ? 'partner' : 'investor';
        const effectiveRole: AccountRole = pending?.role || metaRole;
        const effectiveCategory =
          pending?.category ||
          (typeof sbUser.user_metadata?.partner_category === 'string'
            ? sbUser.user_metadata.partner_category
            : undefined);

        const resolvedUser = buildAuthUserFromSupabase(sbUser, effectiveRole, effectiveCategory);
        setUser(resolvedUser);
        const targetTenantId = activeTenantIdRef.current;
        fetchMemberRole(sbUser.id, targetTenantId).then((roleInfo) => {
          if (isMounted) {
            setUser((prev) =>
              prev && prev.id === sbUser.id
                ? {
                    ...prev,
                    isManager: roleInfo.isManager,
                    memberRole: roleInfo.memberRole,
                    isBlockedInTenant: roleInfo.isBlockedInTenant,
                  }
                : prev
            );
          }
        });

        if (pending && (pending.role !== metaRole || (pending.category && pending.category !== sbUser.user_metadata?.partner_category))) {
          client.auth
            .updateUser({
              data: {
                account_type: effectiveRole,
                ...(effectiveCategory ? { partner_category: effectiveCategory } : {}),
              },
            })
            .catch(() => {});
        }
        clearPendingRole();

        if (event === 'SIGNED_IN' || pendingLegal) {
          const fullName =
            (sbUser.user_metadata?.full_name as string) ||
            (sbUser.user_metadata?.name as string) ||
            undefined;
          const phone =
            (sbUser.user_metadata?.whatsapp as string) ||
            (sbUser.user_metadata?.phone as string) ||
            undefined;
          const legalVer =
            pendingLegal?.version || (sbUser.user_metadata?.legal_terms_version as string | undefined);
          const legalAt =
            pendingLegal?.acceptedAt || (sbUser.user_metadata?.legal_terms_accepted_at as string | undefined);

          syncRoleMembership(sbUser.id, effectiveRole, targetTenantId, {
            email: sbUser.email,
            fullName,
            phone,
            acceptedLegalVersion: legalVer,
            acceptedLegalAt: legalAt,
          });

          if (pendingLegal) {
            persistLegalConsentsInDb({
              userId: sbUser.id,
              tenantId: targetTenantId,
              email: sbUser.email,
              version: pendingLegal.version,
              acceptedAt: pendingLegal.acceptedAt,
            });
          }
        }

        const hasUrlToken =
          typeof window !== 'undefined' &&
          (window.location.hash.includes('access_token=') || window.location.search.includes('code='));

        if (event === 'SIGNED_IN' && (arrivedFromAuthLinkRef.current || hasUrlToken)) {
          const perfilLabel = effectiveRole === 'partner' ? 'Parceiro' : 'Investidor';
          setAuthNotice({
            type: 'success',
            text: `Login confirmado (${perfilLabel})! Conectado como ${sbUser.email || perfilLabel}.`,
          });
          arrivedFromAuthLinkRef.current = false;
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }
      } else {
        setUser(loadLocalDemoUser());
      }
    });

    return () => {
      isMounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signInWithMagicLink = useCallback(
    async (
      email: string,
      role: AccountRole = 'investor',
      partnerCategory?: string,
      acceptedLegal: boolean = false
    ): Promise<AuthResult> => {
      if (!supabase) {
        return {
          success: false,
          message: 'Supabase não configurado no .env. Use o Modo Local (Demo) para testar.',
        };
      }
      savePendingRole(role, role === 'partner' ? partnerCategory : undefined);
      if (acceptedLegal) {
        savePendingLegalConsent(LEGAL_TERMS_VERSION);
      }
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo:
            typeof window !== 'undefined'
              ? `${window.location.origin}${window.location.pathname}${window.location.search}`
              : undefined,
          data: {
            account_type: role,
            ...(role === 'partner' && partnerCategory ? { partner_category: partnerCategory } : {}),
            ...(acceptedLegal
              ? {
                  legal_terms_version: LEGAL_TERMS_VERSION,
                  legal_terms_accepted_at: new Date().toISOString(),
                }
              : {}),
          },
        },
      });
      if (error) {
        clearPendingRole();
        return { success: false, message: formatAuthError(error.message) };
      }
      return {
        success: true,
        message: `Enviamos um link mágico de acesso (${role === 'partner' ? 'Parceiro' : 'Investidor'}) para o seu e-mail. Verifique sua caixa de entrada!`,
      };
    },
    []
  );

  const signInWithPassword = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    if (!supabase) {
      return { success: false, message: 'Supabase não configurado no .env.' };
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      return { success: false, message: formatAuthError(error.message) };
    }
    return { success: true, message: 'Login realizado com sucesso!' };
  }, []);

  const signUpWithPassword = useCallback(
    async (
      email: string,
      password: string,
      name: string,
      role: AccountRole = 'investor',
      partnerCategory?: string,
      phone?: string,
      acceptedLegal: boolean = false
    ): Promise<AuthResult> => {
      if (!supabase) {
        return { success: false, message: 'Supabase não configurado no .env.' };
      }
      const acceptedAt = new Date().toISOString();
      savePendingRole(role, role === 'partner' ? partnerCategory : undefined);
      if (acceptedLegal) {
        savePendingLegalConsent(LEGAL_TERMS_VERSION);
      }
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo:
            typeof window !== 'undefined'
              ? `${window.location.origin}${window.location.pathname}${window.location.search}`
              : undefined,
          data: {
            full_name: name.trim(),
            account_type: role,
            ...(phone?.trim() ? { phone: phone.trim(), whatsapp: phone.trim() } : {}),
            ...(role === 'partner' && partnerCategory ? { partner_category: partnerCategory } : {}),
            ...(acceptedLegal
              ? {
                  legal_terms_version: LEGAL_TERMS_VERSION,
                  legal_terms_accepted_at: acceptedAt,
                }
              : {}),
          },
        },
      });
      if (error) {
        clearPendingRole();
        return { success: false, message: formatAuthError(error.message) };
      }
      if (acceptedLegal && data?.session?.user?.id) {
        await persistLegalConsentsInDb({
          userId: data.session.user.id,
          tenantId: activeTenantIdRef.current,
          email: email.trim(),
          version: LEGAL_TERMS_VERSION,
          acceptedAt,
        });
      }
      return {
        success: true,
        message: 'Conta criada! Caso necessário, confirme o link enviado para o seu e-mail.',
      };
    },
    []
  );

  const signInWithGoogle = useCallback(
    async (
      role: AccountRole = 'investor',
      partnerCategory?: string,
      acceptedLegal: boolean = false
    ): Promise<AuthResult> => {
      if (!supabase) {
        return { success: false, message: 'Supabase não configurado no .env.' };
      }
      savePendingRole(role, role === 'partner' ? partnerCategory : undefined);
      if (acceptedLegal) {
        savePendingLegalConsent(LEGAL_TERMS_VERSION);
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo:
            typeof window !== 'undefined'
              ? `${window.location.origin}${window.location.pathname}${window.location.search}`
              : undefined,
        },
      });
      if (error) {
        clearPendingRole();
        return { success: false, message: formatAuthError(error.message) };
      }
      return { success: true, message: 'Redirecionando para o Google...' };
    },
    []
  );

  const sendPasswordResetEmail = useCallback(async (email: string): Promise<AuthResult> => {
    if (!supabase) {
      return { success: false, message: 'Supabase não configurado no .env.' };
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      return { success: false, message: 'Informe o e-mail cadastrado para receber o link.' };
    }
    const redirectTo =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}${window.location.search}`
        : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
    if (error) {
      return { success: false, message: formatAuthError(error.message) };
    }
    return {
      success: true,
      message:
        'Enviamos um link de redefinição de senha para o seu e-mail. Abra o link recebido para cadastrar sua nova senha.',
    };
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthResult> => {
    if (!supabase) {
      return { success: false, message: 'Supabase não configurado no .env.' };
    }
    if (!newPassword || newPassword.length < 6) {
      return { success: false, message: 'A nova senha deve ter pelo menos 6 caracteres.' };
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      return { success: false, message: formatAuthError(error.message) };
    }
    setIsPasswordRecoveryMode(false);
    setAuthNotice({
      type: 'success',
      text: 'Senha atualizada com sucesso! Você já pode acessar a plataforma normalmente.',
    });
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${window.location.search}`
      );
    }
    return { success: true, message: 'Senha atualizada com sucesso!' };
  }, []);

  const recordLegalConsent = useCallback(
    async (opts?: { email?: string; userId?: string; tenantId?: string; acceptedVersion?: string }) => {
      const uid = opts?.userId || user?.id;
      if (!uid) return;
      await persistLegalConsentsInDb({
        userId: uid,
        tenantId: opts?.tenantId || activeTenantIdRef.current,
        email: opts?.email || user?.email,
        version: opts?.acceptedVersion || LEGAL_TERMS_VERSION,
      });
    },
    [user?.id, user?.email]
  );

  const signInDemoLocal = useCallback(
    (email: string, name?: string, role: AccountRole = 'investor', partnerCategory?: string) => {
      const cleanEmail = email.trim() || (role === 'partner' ? 'parceiro@demo.local' : 'investidor@demo.local');
      const demoUser: AuthUser = {
        id: `demo-${cleanEmail.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        email: cleanEmail,
        name: (name && name.trim()) || cleanEmail.split('@')[0],
        accountRole: role,
        partnerCategory: role === 'partner' ? partnerCategory : undefined,
        isManager: false,
        isDemoSession: true,
      };
      try {
        localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(demoUser));
      } catch {
        // ignore
      }
      setUser(demoUser);
    },
    []
  );

  const switchAccountRole = useCallback(async (role: AccountRole) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, accountRole: role };
      if (prev.isDemoSession) {
        try {
          localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });

    if (supabase) {
      try {
        const { data } = await supabase.auth.updateUser({
          data: { account_type: role },
        });
        if (data?.user?.id) {
          await syncRoleMembership(data.user.id, role, activeTenantIdRef.current);
        }
      } catch {
        // ignore
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    clearPendingRole();
    try {
      localStorage.removeItem(DEMO_USER_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isSupabaseConnected: isSupabaseConfigured,
        isGoogleAuthEnabled,
        authNotice,
        clearAuthNotice,
        isPasswordRecoveryMode,
        clearPasswordRecoveryMode,
        sendPasswordResetEmail,
        updatePassword,
        recordLegalConsent,
        signInWithMagicLink,
        signInWithPassword,
        signUpWithPassword,
        signInWithGoogle,
        signInDemoLocal,
        switchAccountRole,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider');
  }
  return ctx;
}
