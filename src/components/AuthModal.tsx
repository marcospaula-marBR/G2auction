import React, { useState, useEffect } from 'react';
import {
  X,
  Mail,
  Lock,
  Sparkles,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  User,
  Briefcase,
  Phone,
  KeyRound,
  ArrowLeft,
} from 'lucide-react';
import { useAuth, type AccountRole } from '../config/auth';
import { useTenant } from '../config/tenant';
import { formatBrazilianPhone } from '../utils/phoneMask';
import { loadInvestorProfile, saveInvestorProfile } from '../utils/tenantWorkspaceService';
import type { LegalDocTab } from '../data/legalDocuments';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenLegalDoc?: (tab: LegalDocTab) => void;
}

const PARTNER_CATEGORIES = [
  { id: 'CORRETOR', label: 'Corretor de Imóveis' },
  { id: 'ADVOGADO', label: 'Advogado Imobiliário' },
  { id: 'ADMINISTRADOR', label: 'Administrador / Despachante' },
  { id: 'PEDREIRO_REFORMA', label: 'Pedreiro / Reforma' },
  { id: 'ENGENHEIRO_ARQUITETO', label: 'Engenheiro / Arquiteto / Avaliador' },
];

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onOpenLegalDoc }) => {
  const { tenant } = useTenant();
  const {
    isSupabaseConnected,
    isGoogleAuthEnabled,
    isPasswordRecoveryMode,
    clearPasswordRecoveryMode,
    sendPasswordResetEmail,
    updatePassword,
    signInWithMagicLink,
    signInWithPassword,
    signUpWithPassword,
    signInWithGoogle,
    signInDemoLocal,
  } = useAuth();

  const [accountRole, setAccountRole] = useState<AccountRole>('investor');
  const [partnerCategory, setPartnerCategory] = useState<string>('CORRETOR');
  const [mode, setMode] = useState<'magic' | 'password'>('magic');
  const [isSignUp, setIsSignUp] = useState(false);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isPasswordRecoveryMode) {
      setFeedback(null);
      setIsForgotPassword(false);
    }
  }, [isPasswordRecoveryMode]);

  if (!isOpen) return null;

  const isPartner = accountRole === 'partner';

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setFeedback({ type: 'error', text: 'A nova senha deve ter pelo menos 6 caracteres.' });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setFeedback({ type: 'error', text: 'As duas senhas digitadas não coincidem.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await updatePassword(newPassword);
      if (res.success) {
        setNewPassword('');
        setConfirmNewPassword('');
        onClose();
      } else {
        setFeedback({ type: 'error', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await sendPasswordResetEmail(email);
      setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;

    const needsLegalAcceptance =
      !isSupabaseConnected || mode === 'magic' || (mode === 'password' && isSignUp);
    if (needsLegalAcceptance && !acceptedLegal) {
      setFeedback({
        type: 'error',
        text: 'Marque a caixa confirmando que leu e concorda com os Termos de Uso, Política de Privacidade (LGPD) e Aviso de Risco.',
      });
      return;
    }

    setBusy(true);
    setFeedback(null);

    try {
      if (!isSupabaseConnected) {
        signInDemoLocal(email, name, accountRole, partnerCategory);
        if (accountRole === 'investor') {
          const base = loadInvestorProfile(tenant.id, { name, email });
          await saveInvestorProfile(
            tenant.id,
            {
              ...base,
              fullName: name.trim() || base.fullName,
              email: email.trim(),
              phone: phone.trim(),
              whatsapp: phone.trim(),
            },
            true
          );
        }
        onClose();
        return;
      }

      if (mode === 'magic') {
        const res = await signInWithMagicLink(email, accountRole, partnerCategory, acceptedLegal);
        setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
      } else if (isSignUp) {
        const res = await signUpWithPassword(
          email,
          password,
          name,
          accountRole,
          partnerCategory,
          phone,
          acceptedLegal
        );
        if (res.success && accountRole === 'investor') {
          const base = loadInvestorProfile(tenant.id, { name, email });
          await saveInvestorProfile(
            tenant.id,
            {
              ...base,
              fullName: name.trim() || base.fullName,
              email: email.trim(),
              phone: phone.trim(),
              whatsapp: phone.trim(),
            },
            false
          );
        }
        setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
      } else {
        const res = await signInWithPassword(email, password);
        if (res.success) {
          onClose();
        } else {
          setFeedback({ type: 'error', text: res.message });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    if (!acceptedLegal) {
      setFeedback({
        type: 'error',
        text: 'Antes de continuar com Google, confirme o aceite dos Termos de Uso, Privacidade (LGPD) e Aviso de Risco.',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    const res = await signInWithGoogle(accountRole, partnerCategory, acceptedLegal);
    if (!res.success) {
      setFeedback({ type: 'error', text: res.message });
      setBusy(false);
    }
  };

  const renderLegalConsentCheckbox = () => (
    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 cursor-pointer">
      <input
        type="checkbox"
        checked={acceptedLegal}
        onChange={(e) => setAcceptedLegal(e.target.checked)}
        className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
      />
      <span className="leading-relaxed">
        Li e aceito os{' '}
        <button
          type="button"
          onClick={() => onOpenLegalDoc?.('terms')}
          className="font-black text-sky-700 hover:text-sky-900 underline"
        >
          Termos de Uso
        </button>
        , a{' '}
        <button
          type="button"
          onClick={() => onOpenLegalDoc?.('privacy')}
          className="font-black text-sky-700 hover:text-sky-900 underline"
        >
          Política de Privacidade (LGPD)
        </button>{' '}
        e o{' '}
        <button
          type="button"
          onClick={() => onOpenLegalDoc?.('risk')}
          className="font-black text-sky-700 hover:text-sky-900 underline"
        >
          Aviso de Risco &amp; IA
        </button>
        .
      </span>
    </label>
  );

  if (isPasswordRecoveryMode) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
        <div className="bg-white w-full max-w-md rounded-3xl border border-slate-200 shadow-2xl overflow-hidden">
          <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-sky-400 block">
                Recuperação de Acesso • {tenant.brandName}
              </span>
              <h2 className="text-base font-black text-white">Definir Nova Senha</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                clearPasswordRecoveryMode();
                onClose();
              }}
              className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4 text-xs">
            <div className="bg-sky-50 border border-sky-200 text-sky-900 p-3 rounded-xl flex items-start gap-2">
              <KeyRound className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <span className="font-medium leading-relaxed">
                Seu link de recuperação foi validado. Crie abaixo uma nova senha de acesso (mínimo 6 caracteres).
              </span>
            </div>

            {feedback && (
              <div
                className={`p-3 rounded-xl border flex items-start gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <span className="font-medium leading-relaxed">{feedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveNewPassword} className="space-y-3">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Nova Senha *</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={6}
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-2.5 font-bold"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Confirmar Nova Senha *</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={6}
                    type="password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Repita a nova senha"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-2.5 font-bold"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 rounded-xl text-white font-black text-xs shadow-sm flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50"
                style={{ backgroundColor: tenant.primaryColor }}
              >
                <KeyRound className="w-4 h-4" />
                <span>{busy ? 'Salvando...' : 'Salvar Nova Senha'}</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-md max-h-[92vh] overflow-y-auto rounded-3xl border border-slate-200 shadow-2xl">
        {/* Header */}
        <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
          <div>
            <span
              className={`text-[10px] font-black uppercase tracking-wider block ${
                isPartner ? 'text-indigo-400' : 'text-sky-400'
              }`}
            >
              {isPartner ? 'Portal do Parceiro' : 'Acesso do Investidor'} • {tenant.brandName}
            </span>
            <h2 className="text-base font-black text-white">
              {isPartner ? 'Acesso de Especialista / Parceiro' : 'Entrar ou Criar Conta'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Seletor Investidor vs Parceiro */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setAccountRole('investor');
                setFeedback(null);
              }}
              className={`p-2.5 rounded-2xl border-2 text-left transition-all flex items-start gap-2 ${
                !isPartner
                  ? 'border-slate-900 bg-slate-50 shadow-2xs'
                  : 'border-slate-200 bg-white hover:border-slate-300 text-slate-600'
              }`}
            >
              <User className={`w-4 h-4 shrink-0 mt-0.5 ${!isPartner ? 'text-emerald-600' : 'text-slate-400'}`} />
              <div>
                <span className="font-black text-slate-900 block text-[11px]">Sou Investidor</span>
                <span className="text-[10px] text-slate-500 leading-tight block">
                  Buscar imóveis, Radar IA e jornada
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setAccountRole('partner');
                setFeedback(null);
              }}
              className={`p-2.5 rounded-2xl border-2 text-left transition-all flex items-start gap-2 ${
                isPartner
                  ? 'border-indigo-600 bg-indigo-50/70 shadow-2xs'
                  : 'border-slate-200 bg-white hover:border-slate-300 text-slate-600'
              }`}
            >
              <Briefcase className={`w-4 h-4 shrink-0 mt-0.5 ${isPartner ? 'text-indigo-600' : 'text-slate-400'}`} />
              <div>
                <span className="font-black text-slate-900 block text-[11px]">Sou Parceiro</span>
                <span className="text-[10px] text-slate-500 leading-tight block">
                  Prestar serviços e receber via Split
                </span>
              </div>
            </button>
          </div>
          {!isSupabaseConnected && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3.5 rounded-2xl space-y-1.5">
              <div className="font-black flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Supabase Auth aguardando variáveis no .env</span>
              </div>
              <p className="text-[11px] leading-relaxed">
                Ao adicionar <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no <code>.env</code>, o login real (Magic Link / Google) ativa automaticamente. Enquanto isso, entre abaixo no <strong>Modo Local</strong> para salvar seu Radar IA e testar notificações.
              </p>
            </div>
          )}

          {/* Seletor de Modo */}
          {isSupabaseConnected && (
            <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setMode('magic');
                  setFeedback(null);
                }}
                className={`py-2 rounded-lg font-bold transition-all ${
                  mode === 'magic' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                }`}
              >
                Magic Link (Sem Senha)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('password');
                  setFeedback(null);
                }}
                className={`py-2 rounded-lg font-bold transition-all ${
                  mode === 'password' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                }`}
              >
                E-mail e Senha
              </button>
            </div>
          )}

          {feedback && (
            <div
              className={`p-3 rounded-xl border flex items-start gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <span className="font-medium leading-relaxed">{feedback.text}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            {(!isSupabaseConnected || (mode === 'password' && isSignUp)) && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Nome Completo *</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ex: Carlos Eduardo"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-2.5 font-medium"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">WhatsApp / Telefone</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(formatBrazilianPhone(e.target.value))}
                      placeholder="(11) 99999-9999"
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-2.5 font-medium"
                    />
                  </div>
                </div>
              </div>
            )}

            {isPartner && (!isSupabaseConnected || mode === 'magic' || isSignUp) && (
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Especialidade do Parceiro</label>
                <select
                  value={partnerCategory}
                  onChange={(e) => setPartnerCategory(e.target.value)}
                  className="w-full bg-indigo-50/50 border border-indigo-200 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  {PARTNER_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label className="font-bold text-slate-700 block">E-mail</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="investidor@email.com"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-2.5 font-bold"
                />
              </div>
            </div>

            {isSupabaseConnected && mode === 'password' && !isForgotPassword && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700 block">Senha</label>
                  {!isSignUp && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsForgotPassword(true);
                        setFeedback(null);
                      }}
                      className="text-[11px] font-bold text-sky-700 hover:text-sky-900 underline"
                    >
                      Esqueci minha senha
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={6}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-3 py-2.5 font-bold"
                  />
                </div>
              </div>
            )}

            {!isForgotPassword &&
              (!isSupabaseConnected || mode === 'magic' || (mode === 'password' && isSignUp)) &&
              renderLegalConsentCheckbox()}

            {!isForgotPassword && (
              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 rounded-xl text-white font-black text-xs shadow-sm flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50"
                style={{ backgroundColor: tenant.primaryColor }}
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {!isSupabaseConnected
                    ? 'Entrar em Modo Local (Demo)'
                    : mode === 'magic'
                    ? 'Enviar Magic Link por E-mail'
                    : isSignUp
                    ? 'Criar Conta'
                    : 'Entrar na Plataforma'}
                </span>
              </button>
            )}
          </form>

          {isSupabaseConnected && isForgotPassword && (
            <form onSubmit={handleForgotSubmit} className="space-y-3 pt-1">
              <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl text-[11px] text-slate-600 leading-relaxed">
                Digite seu e-mail acima e clique no botão abaixo. Enviaremos um link seguro para você cadastrar uma nova senha.
              </div>
              <button
                type="submit"
                disabled={busy || !email.trim()}
                className="w-full py-3 rounded-xl text-white font-black text-xs shadow-sm flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50"
                style={{ backgroundColor: tenant.primaryColor }}
              >
                <KeyRound className="w-4 h-4" />
                <span>{busy ? 'Enviando...' : 'Enviar Link de Recuperação de Senha'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsForgotPassword(false);
                  setFeedback(null);
                }}
                className="w-full py-2 text-center font-bold text-slate-600 hover:text-slate-900 flex items-center justify-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Voltar ao login com senha</span>
              </button>
            </form>
          )}

          {isSupabaseConnected && mode === 'password' && !isForgotPassword && (
            <button
              type="button"
              onClick={() => {
                setIsSignUp(!isSignUp);
                setFeedback(null);
              }}
              className="w-full text-center font-bold text-slate-600 hover:text-slate-900 py-1"
            >
              {isSignUp ? 'Já tem conta? Fazer login' : 'Não tem conta? Criar gratuitamente'}
            </button>
          )}

          {isSupabaseConnected && isGoogleAuthEnabled && !isForgotPassword && (
            <>
              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-200" />
                <span className="flex-shrink mx-3 text-[10px] font-bold uppercase text-slate-400">ou</span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              {mode === 'password' && !isSignUp && renderLegalConsentCheckbox()}

              <button
                type="button"
                onClick={handleGoogle}
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Continuar com Google</span>
              </button>
            </>
          )}

          {isSupabaseConnected && !isGoogleAuthEnabled && (
            <p className="text-[11px] text-center text-slate-400 pt-1">
              Acesso disponível via Magic Link ou E-mail e Senha.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
