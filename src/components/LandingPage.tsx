import React, { useState } from 'react';
import {
  Building2,
  Check,
  Sparkles,
  ShieldCheck,
  MapPin,
  FileText,
  Lock,
  Clock,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Route,
  CreditCard,
  LogIn,
  Globe,
} from 'lucide-react';
import { useTenant } from '../config/tenant';
import { PLAN_CATALOG, TRIAL_DEFAULTS, type TenantPlan } from '../utils/tenantBilling';
import type { LegalDocTab } from '../data/legalDocuments';

interface LandingPageProps {
  onEnterApp: () => void;
  onOpenAuth: () => void;
  onOpenLegalDoc?: (tab: LegalDocTab) => void;
}

const FAQ_ITEMS = [
  {
    q: 'Como funciona o período de degustação gratuita?',
    a: `Liberamos ${TRIAL_DEFAULTS.defaultDays} dias de teste com ${TRIAL_DEFAULTS.defaultAiCredits} análises completas de IA (Raio-X Local, Matrícula IA e Comitê IA) para você e sua equipe testarem o fluxo completo com imóveis reais.`,
  },
  {
    q: 'Posso usar minha própria marca e domínio (White-Label)?',
    a: 'Sim! No plano Starter você já opera com marca própria via link ou subdomínio. Nos planos Pro e Enterprise, conectamos seu domínio customizado (ex: leiloes.suaimobiliaria.com.br) com logotipo, cores e relatórios em PDF 100% na sua identidade visual.',
  },
  {
    q: 'Como evito que links compartilhados viralizem sem assinatura?',
    a: 'A plataforma combina 3 camadas: (1) links compartilháveis de imóveis com expiração automática assinada (24h, 72h ou 7 dias), (2) limite de 3 prévias para visitantes não logados, e (3) travamento automático de empresa por data de trial ou vencimento no White-Label.',
  },
  {
    q: 'Quais bancos e fontes alimentam o catálogo?',
    a: 'CAIXA Econômica Federal (via importação CSV oficial e sincronização inteligente), Bradesco, Santander, Itaú, Banco do Brasil, Mega Leilões, Portal Zuk e leilões judiciais homologados.',
  },
  {
    q: 'Os relatórios PDF já incluem origem da minha empresa?',
    a: 'Sim! Todos os PDFs (Dossiê Completo, Favoritos/Selecionados, Comitê IA e Extrato do Cotista) levam automaticamente a marca, o link clicável do imóvel e o endereço oficial da sua plataforma caso o arquivo seja encaminhado a terceiros.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onEnterApp,
  onOpenAuth,
  onOpenLegalDoc,
}) => {
  const { tenant } = useTenant();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const plansOrder: TenantPlan[] = ['STARTER', 'PRO', 'ENTERPRISE'];

  const buildSubscribeHref = (planId: TenantPlan) => {
    const plan = PLAN_CATALOG[planId];
    const monthlyEquivalent =
      billingCycle === 'annual' ? Math.round(plan.monthlyPriceBrl * 0.8) : plan.monthlyPriceBrl;
    if (tenant.billingCtaUrl && /^https?:\/\//i.test(tenant.billingCtaUrl.trim())) {
      return tenant.billingCtaUrl.trim();
    }
    const email = (tenant.supportEmail || 'comercial@g2auction.com.br').trim();
    const subject = encodeURIComponent(
      `Assinatura ${plan.label} (${billingCycle === 'annual' ? 'Anual' : 'Mensal'} - R$ ${monthlyEquivalent}/mês) - ${tenant.brandName}`
    );
    const body = encodeURIComponent(
      `Olá equipe ${tenant.brandName},\n\nGostaria de contratar/ativar o plano ${plan.label} no ciclo ${
        billingCycle === 'annual' ? 'Anual (-20%)' : 'Mensal'
      }.\n\nEmpresa / Nome:\nTelefone / WhatsApp:`
    );
    return `mailto:${email}?subject=${subject}&body=${body}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            {tenant.showLogo && tenant.logoUrl ? (
              <img
                src={tenant.logoUrl}
                alt={tenant.brandName}
                className="h-9 w-auto object-contain rounded-xl"
              />
            ) : (
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-xs"
                style={{
                  background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
                }}
              >
                <Building2 className="w-4 h-4" />
              </div>
            )}
            <span className="font-black text-base tracking-tight text-slate-900">
              {tenant.brandName}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-bold text-slate-600">
            <a href="#recursos" className="hover:text-slate-900 transition-colors">
              Recursos
            </a>
            <a href="#planos" className="hover:text-slate-900 transition-colors">
              Planos e Preços
            </a>
            <a href="#protecao" className="hover:text-slate-900 transition-colors">
              Proteção Anti-Vazamento
            </a>
            <a href="#faq" className="hover:text-slate-900 transition-colors">
              Dúvidas Frequentes
            </a>
            {onOpenLegalDoc && (
              <button
                type="button"
                onClick={() => onOpenLegalDoc('terms')}
                className="hover:text-slate-900 transition-colors cursor-pointer"
              >
                Termos &amp; LGPD
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs inline-flex items-center gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Entrar</span>
            </button>
            <button
              type="button"
              onClick={onEnterApp}
              className="px-4 py-2 rounded-xl text-white font-black text-xs shadow-sm inline-flex items-center gap-1.5"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <span>Acessar Catálogo</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-white py-16 sm:py-24 px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl mx-auto text-center space-y-6">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-black text-sky-300">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>Plataforma Inteligente Multi-Bancos · Pronta para White-Label</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-tight max-w-4xl mx-auto">
            Encontre, audite e lucre com imóveis de leilão antes da concorrência
          </h1>

          <p className="text-sm sm:text-base text-slate-300 max-w-2xl mx-auto leading-relaxed">
            Centralize oportunidades da CAIXA, Bradesco, Santander, Itaú, Banco do Brasil e leilões judiciais com mapa 3D calibrado, análise jurídica e urbana por IA, calculadoras de ROI e relatórios PDF compartilháveis em 1 clique.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <a
              href="#planos"
              className="px-6 py-3.5 rounded-2xl text-white font-black text-sm shadow-xl inline-flex items-center gap-2 transition-transform active:scale-95"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <CreditCard className="w-4 h-4" />
              <span>Ver Planos Comerciais</span>
            </a>
            <button
              type="button"
              onClick={onEnterApp}
              className="px-6 py-3.5 rounded-2xl bg-white hover:bg-slate-100 text-slate-900 font-black text-sm shadow-lg inline-flex items-center gap-2 transition-transform active:scale-95"
            >
              <span>Testar {TRIAL_DEFAULTS.defaultDays} Dias Grátis no Catálogo</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-3xl mx-auto pt-6 text-left">
            {[
              { label: 'Bancos & Leiloeiros', value: 'CAIXA, Santander, BB, Bradesco, Zuk & Mega' },
              { label: 'Inteligência Artificial', value: 'Raio-X Local IBGE + Matrícula IA + Comitê' },
              { label: 'Relatórios em 1 Clique', value: 'PDF direto + WhatsApp c/ foto e origem' },
              { label: 'Gestão Pós-Arremate', value: 'Jornada, Livro Caixa, Obras & Cotistas' },
            ].map((item) => (
              <div
                key={item.label}
                className="bg-white/5 border border-white/10 rounded-2xl p-3.5 backdrop-blur-xs"
              >
                <span className="text-[10px] font-black uppercase tracking-wider text-sky-300 block">
                  {item.label}
                </span>
                <span className="text-xs font-bold text-slate-100 mt-1 block leading-snug">
                  {item.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Recursos Section */}
      <section id="recursos" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-10">
        <div className="text-center max-w-2xl mx-auto space-y-2">
          <span className="text-xs font-black uppercase tracking-wider text-sky-700">
            Tecnologia de Ponta a Ponta
          </span>
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
            Tudo que investidores e assessorias precisam em um só sistema
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[
            {
              icon: MapPin,
              title: 'Mapa 2D / 3D Calibrado no Endereço',
              desc: 'Geocodificação precisa com cache permanente e destaque por nível de confiança, desconto real e camada 3D por satélite.',
            },
            {
              icon: Sparkles,
              title: 'Raio-X Local IA + Leitor de Matrícula',
              desc: 'Cruza liquidez da região, riscos de enchente, segurança, IBGE e débitos ocultos da matrícula para definir o lance máximo seguro.',
            },
            {
              icon: FileText,
              title: 'PDFs Prontos + Envio WhatsApp',
              desc: 'Gere dossiês individuais, comparativos de IA ou lista de Favoritos + Selecionados já com foto real, fase do leilão e link clicável de origem.',
            },
            {
              icon: Route,
              title: 'Jornada Guiada do Arrematante',
              desc: 'Acompanhe do primeiro lance até imissão na posse, reforma, despesas no Livro Caixa e cálculo de ROI/TIR em 3 cenários.',
            },
            {
              icon: Globe,
              title: 'White-Label Multi-Empresa',
              desc: 'Escale sua consultoria ou rede com subdomínio/domínio próprio, identidade visual customizada e controle de cotas IA por cliente.',
            },
            {
              icon: ShieldCheck,
              title: 'Área do Investidor (SPE / SCP)',
              desc: 'Gerencie cotas, chamadas de capital, livro-razão auditável e extratos em PDF comparando o retorno com o CDI oficial do Banco Central (BCB).',
            },
          ].map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-2.5"
              >
                <div
                  className="w-10 h-10 rounded-2xl flex items-center justify-center text-white"
                  style={{
                    background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
                  }}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-black text-base text-slate-900">{feat.title}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{feat.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Pricing Section */}
      <section id="planos" className="bg-white border-y border-slate-200 py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto space-y-10">
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <span className="text-xs font-black uppercase tracking-wider text-emerald-700">
              Planos &amp; Licenciamento White-Label
            </span>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
              Escolha o plano ideal para sua operação
            </h2>

            {/* Toggle Mensal / Anual */}
            <div className="inline-flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200 text-xs font-black">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-4 py-2 rounded-xl transition-all ${
                  billingCycle === 'monthly'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cobrança Mensal
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('annual')}
                className={`px-4 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                  billingCycle === 'annual'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>Plano Anual</span>
                <span className="px-1.5 py-0.5 rounded-full bg-amber-300 text-slate-950 text-[10px]">
                  -20%
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
            {plansOrder.map((planId) => {
              const plan = PLAN_CATALOG[planId];
              const isPopular = planId === 'PRO';
              const price =
                billingCycle === 'annual'
                  ? Math.round(plan.monthlyPriceBrl * 0.8)
                  : plan.monthlyPriceBrl;
              const annualSavings = (plan.monthlyPriceBrl - price) * 12;

              const featureLines = [
                `Até ${plan.defaultAiCredits} análises completas de IA / mês`,
                ...(plan.defaultFeatures.bestOffersIa
                  ? [
                      'Diferencial: Melhores Ofertas IA — Top 10 por Liquidez (Alta/Média/Baixa) com seleção múltipla de cidades',
                    ]
                  : []),
                plan.allowsCustomDomain
                  ? 'Domínio próprio + SSL + Marca White-Label completa'
                  : 'Subdomínio / Link dedicado com sua marca',
                'Catálogo Multi-Bancos (CAIXA, BB, Santander, Bradesco, Zuk, Mega)',
                'Mapa 2D/3D, Calculadora Lance Máximo e PDFs em 1 clique',
                ...(plan.defaultFeatures.ledger
                  ? ['Meus Imóveis: Livro Caixa, Obras & Orçamentos']
                  : []),
                ...(plan.defaultFeatures.partners ? ['Rede de Parceiros & Despachantes'] : []),
                ...(plan.defaultFeatures.portfolio
                  ? ['Área do Investidor (Cotas SPE/SCP, Livro-Razão & Índices do Banco Central — CDI/IPCA)']
                  : []),
              ];

              return (
                <div
                  key={plan.id}
                  className={`rounded-3xl p-6 sm:p-7 flex flex-col justify-between transition-shadow ${
                    isPopular
                      ? 'bg-slate-900 text-white border-2 border-emerald-500 shadow-2xl'
                      : 'bg-slate-50 text-slate-900 border border-slate-200 shadow-xs'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-black uppercase tracking-wider ${
                          isPopular ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                      >
                        Plano {plan.label}
                      </span>
                      {isPopular && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-black">
                          MAIS POPULAR
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl sm:text-4xl font-black">
                          R$ {price.toLocaleString('pt-BR')}
                        </span>
                        <span className={`text-xs font-bold ${isPopular ? 'text-slate-400' : 'text-slate-500'}`}>
                          /mês
                        </span>
                      </div>
                      {billingCycle === 'annual' && (
                        <span className="text-[11px] font-bold text-emerald-500 block mt-1">
                          Economia de R$ {annualSavings.toLocaleString('pt-BR')}/ano no ciclo anual
                        </span>
                      )}
                      <p
                        className={`text-xs mt-2 leading-relaxed ${
                          isPopular ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {plan.summary}
                      </p>
                    </div>

                    <ul className="space-y-2 pt-2 border-t border-slate-200/20 text-xs">
                      {featureLines.map((line) => {
                        const isDiff = line.startsWith('Diferencial:');
                        return (
                          <li
                            key={line}
                            className={`flex items-start gap-2 ${
                              isDiff
                                ? isPopular
                                  ? 'bg-emerald-500/15 border border-emerald-400/40 rounded-xl p-2 font-bold text-emerald-100'
                                  : 'bg-emerald-50 border border-emerald-200 rounded-xl p-2 font-bold text-emerald-950'
                                : ''
                            }`}
                          >
                            <Check
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                isPopular ? 'text-emerald-400' : 'text-emerald-600'
                              }`}
                            />
                            <span>
                              {isDiff && (
                                <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[9px] font-black uppercase">
                                  Diferencial {plan.id === 'PRO' ? 'PRO' : 'TOP'}
                                </span>
                              )}
                              {isDiff ? line.replace(/^Diferencial:\s*/i, '') : line}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  <div className="pt-6 space-y-2">
                    <a
                      href={buildSubscribeHref(plan.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`w-full py-3 px-4 rounded-2xl font-black text-xs flex items-center justify-center gap-2 transition-all ${
                        isPopular
                          ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <span>Contratar {plan.label}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={onEnterApp}
                      className={`w-full py-2.5 px-4 rounded-2xl font-bold text-[11px] border transition-colors ${
                        isPopular
                          ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                          : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Iniciar degustação gratuita ({TRIAL_DEFAULTS.defaultDays} dias)
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Anti-Viralization / Link Protection Section */}
      <section id="protecao" className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="bg-gradient-to-br from-slate-900 to-indigo-950 text-white rounded-3xl p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center shadow-xl">
          <div className="lg:col-span-7 space-y-4">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-400/30 text-amber-300 text-[11px] font-black">
              <Lock className="w-3.5 h-3.5" /> Controle Anti-Viralização de Links
            </span>
            <h2 className="text-2xl sm:text-3xl font-black leading-tight">
              Divulgue oportunidades sem perder o controle das suas assinaturas
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Quando você compartilha um imóvel no WhatsApp ou envia um PDF que circula entre grupos, a plataforma protege sua propriedade comercial com três travas automáticas:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs">
              <div className="bg-white/10 rounded-2xl p-3.5 space-y-1">
                <Clock className="w-4 h-4 text-sky-300" />
                <strong className="block">Links Expiráveis</strong>
                <span className="text-slate-300 text-[11px]">
                  Defina validade de 24h, 72h ou 7 dias com assinatura verificada contra adulteração.
                </span>
              </div>
              <div className="bg-white/10 rounded-2xl p-3.5 space-y-1">
                <ShieldCheck className="w-4 h-4 text-emerald-300" />
                <strong className="block">Limite de Prévias</strong>
                <span className="text-slate-300 text-[11px]">
                  Visitantes sem login veem até 3 imóveis e são convidados a assinar ou entrar.
                </span>
              </div>
              <div className="bg-white/10 rounded-2xl p-3.5 space-y-1">
                <FileText className="w-4 h-4 text-amber-300" />
                <strong className="block">PDF com Link de Origem</strong>
                <span className="text-slate-300 text-[11px]">
                  Todo PDF viralizado exibe sua marca e direciona novos interessados para seus planos.
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white text-slate-900 rounded-3xl p-6 space-y-4 shadow-lg">
            <h3 className="font-black text-base">Pronto para ter sua própria operação?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Acesse agora o catálogo ao vivo, gere seu primeiro dossiê com fotos e teste os links temporários.
            </p>
            <button
              type="button"
              onClick={onEnterApp}
              className="w-full py-3 px-4 rounded-2xl text-white font-black text-xs flex items-center justify-center gap-2 shadow-md"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <span>Entrar no App Agora</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 pb-16 space-y-4">
        <h2 className="text-2xl font-black text-center text-slate-900 mb-6">
          Perguntas Frequentes
        </h2>
        {FAQ_ITEMS.map((item, idx) => {
          const isOpen = openFaqIdx === idx;
          return (
            <div
              key={item.q}
              className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
            >
              <button
                type="button"
                onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left font-black text-xs sm:text-sm text-slate-900 hover:bg-slate-50"
              >
                <span>{item.q}</span>
                {isOpen ? (
                  <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                )}
              </button>
              {isOpen && (
                <div className="px-5 pb-4 text-xs text-slate-600 leading-relaxed border-t border-slate-100 pt-3">
                  {item.a}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Footer Legal & LGPD */}
      <footer className="bg-white border-t border-slate-200 py-6 px-4 sm:px-6 text-xs text-slate-500">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="font-bold text-slate-700">
            © {new Date().getFullYear()} {tenant.brandName}. Todos os direitos reservados.
          </div>
          {onOpenLegalDoc && (
            <div className="flex flex-wrap items-center justify-center gap-4 font-bold text-slate-600">
              <button
                type="button"
                onClick={() => onOpenLegalDoc('terms')}
                className="hover:text-slate-900 underline"
              >
                Termos de Uso
              </button>
              <button
                type="button"
                onClick={() => onOpenLegalDoc('privacy')}
                className="hover:text-slate-900 underline"
              >
                Privacidade (LGPD)
              </button>
              <button
                type="button"
                onClick={() => onOpenLegalDoc('dpa')}
                className="hover:text-slate-900 underline"
              >
                Anexo White-Label (DPA)
              </button>
              <button
                type="button"
                onClick={() => onOpenLegalDoc('risk')}
                className="hover:text-slate-900 underline"
              >
                Aviso de Risco &amp; IA
              </button>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
};
