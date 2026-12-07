import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  Sparkles,
  Loader2,
  MapPin,
  Droplets,
  Zap,
  ShieldCheck,
  ShoppingBag,
  Bus,
  GraduationCap,
  HeartPulse,
  Trees,
  TrendingUp,
  Clock,
  MessageSquareQuote,
  Globe,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
  Landmark,
  Printer,
  Scale,
  Building2,
  Download,
  MessageCircle,
} from 'lucide-react';
import { useTenant } from '../config/tenant';
import {
  openLocationFullReportPdf,
  downloadAndOpenLocationFullReportPdf,
  shareLocationFullReportPdfOnWhatsApp,
} from '../utils/locationFullReportPdf';
import { buildPropertyPortalLinks } from '../utils/portalLinksHelper';
import { getAuctionValues } from '../utils/propertyAuctionHelper';

export interface LocationAiDossier {
  generatedAt: string;
  aiMode: 'GEMINI_LIVE' | 'DETERMINISTIC_FALLBACK' | string;
  modelUsed: string;
  usedWebGrounding: boolean;
  hasAiRiskAudit?: boolean;
  aiDiagnostic?: {
    status: 'OK' | 'KEY_MISSING' | 'API_ERROR' | string;
    envVarName?: string | null;
    detail?: string | null;
  } | null;
  locationLabel: string;
  ibge?: {
    city: string;
    uf: string;
    population: number | null;
    densityHabKm2?: number | null;
    gdpThousandsBrl?: number | null;
    gdpPerCapitaBrl?: number | null;
    gdpYear?: string | null;
    microrregiao: string | null;
    ibgeCode?: string | null;
    panoramaUrl?: string | null;
  } | null;
  internalStats?: {
    cityActiveCount: number;
    neighborhoodActiveCount: number;
    cityMedianPerM2?: number | null;
    citySampleSize?: number;
    neighborhoodMedianPerM2?: number | null;
    neighborhoodSampleSize?: number;
  };
  marketValuation?: {
    pricePerM2Min?: number | null;
    pricePerM2Avg?: number | null;
    pricePerM2Max?: number | null;
    rentPerM2Avg?: number | null;
    valuationSource?: 'PESQUISA_WEB_IA' | 'BASE_G2_BAIRRO' | 'BASE_G2_CIDADE' | 'SEM_REFERENCIA' | string;
    sourceBasis?: string;
    areaM2?: number | null;
    offerPrice?: number | null;
    offerPerM2?: number | null;
    activePhase?: 'FIRST' | 'SECOND' | 'SINGLE' | 'DIRECT' | string;
    activePhaseLabel?: string;
    secondPhasePrice?: number | null;
    bankAppraisal?: number | null;
    bankAppraisalPerM2?: number | null;
    estimatedMarketValue?: number | null;
    realDiscountVsMarketPct?: number | null;
    bankVsMarketDeltaPct?: number | null;
    bankEvaluationVerdict?: 'SUBAVALIADO' | 'COMPATIVEL' | 'SOBREAVALIADO' | 'SEM_DADOS' | string;
    bankEvaluationNote?: string;
  } | null;
  floorInfo?: {
    isApplicable: boolean;
    floorNumber?: number | null;
    floorLabel?: string | null;
    confidence?:
      | 'MATRICULA_IA'
      | 'CONFIRMADO'
      | 'ESTIMADO_UNIDADE'
      | 'PESQUISA_WEB_IA'
      | 'A_CONFIRMAR'
      | 'NAO_APLICAVEL'
      | string;
    hasElevator?: 'SIM' | 'NAO' | 'NAO_CONFIRMADO' | 'NAO_APLICAVEL' | string;
    summary?: string | null;
  } | null;
  officialLinks?: {
    ibgePanoramaUrl?: string | null;
    sspSpUrl?: string | null;
    mapsUrl?: string | null;
  } | null;
  webSources?: { title: string; url: string }[];
  webQueries?: string[];
  overallLocationScore: number;
  overallVerdict: 'EXCELENTE' | 'BOM' | 'ATENCAO' | 'ALTO_RISCO' | string;
  executiveSummary: string;
  liquidity: {
    rating: 'ALTA' | 'MEDIA' | 'BAIXA' | string;
    avgSaleDaysMin?: number | null;
    avgSaleDaysMax?: number | null;
    avgSaleTimeLabel: string;
    avgRentDaysLabel?: string;
    demandProfile: string;
    condoAndNeighborhoodLiquidity: string;
  };
  localReputation?: {
    sentiment: 'POSITIVA' | 'MISTA' | 'NEGATIVA' | 'SEM_DADOS' | string;
    summary: string;
    highlights?: string[];
    complaints?: string[];
  } | null;
  floodRisk?: {
    level: 'BAIXO' | 'MODERADO' | 'ALTO' | 'CRITICO' | 'SEM_REGISTRO' | string;
    hasRecentNews?: boolean;
    summary: string;
    recentIncidents?: string[];
  } | null;
  powerOutageRisk?: {
    level: 'BAIXO' | 'MODERADO' | 'ALTO' | 'SEM_REGISTRO' | string;
    utilityCompany?: string;
    hasRecentNews?: boolean;
    summary: string;
    recentIncidents?: string[];
  } | null;
  safetyIndex?: {
    level: 'ALTA' | 'MEDIA' | 'BAIXA' | 'SEM_REGISTRO' | string;
    score0to10?: number | null;
    summary: string;
    riskFactors?: string[];
  } | null;
  urbanInfrastructure?: {
    walkabilityScore0to10?: number | null;
    commerceAndServices?: string;
    publicTransport?: string;
    schoolsAndEducation?: string;
    healthAndHospitals?: string;
    leisureAndNoise?: string;
  } | null;
  prePurchaseAlerts?: string[];
}

function getRiskBadgeStyle(level?: string): string {
  const up = String(level || '').toUpperCase();
  if (
    up === 'BAIXO' ||
    up === 'ALTA' ||
    up === 'EXCELENTE' ||
    up === 'POSITIVA' ||
    up === 'SUBAVALIADO'
  ) {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (up === 'BOM' || up === 'COMPATIVEL') {
    return 'bg-sky-50 text-sky-800 border-sky-200';
  }
  if (
    up === 'ALTO' ||
    up === 'CRITICO' ||
    up === 'BAIXA' ||
    up === 'ALTO_RISCO' ||
    up === 'NEGATIVA' ||
    up === 'SOBREAVALIADO'
  ) {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  if (up === 'SEM_REGISTRO' || up === 'SEM_DADOS') {
    return 'bg-slate-100 text-slate-700 border-slate-300';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function formatBrlWhole(val?: number | null): string {
  if (!val || !Number.isFinite(val) || val <= 0) return 'N/I';
  return `R$ ${Math.round(val).toLocaleString('pt-BR')}`;
}

function formatFloorConfidence(conf?: string): string {
  switch (String(conf || '').toUpperCase()) {
    case 'MATRICULA_IA':
      return 'Confirmado via Matrícula IA';
    case 'CONFIRMADO':
      return 'Confirmado na descrição oficial';
    case 'ESTIMADO_UNIDADE':
      return 'Estimado pelo nº da unidade';
    case 'PESQUISA_WEB_IA':
      return 'Identificado na Pesquisa Web IA';
    case 'A_CONFIRMAR':
      return 'A confirmar na matrícula';
    default:
      return conf || 'A confirmar';
  }
}

function formatRiskLabel(level?: string): string {
  const up = String(level || '').toUpperCase();
  if (up === 'SEM_REGISTRO') return 'SEM REGISTRO';
  if (up === 'SEM_DADOS') return 'SEM DADOS';
  if (up === 'ALTO_RISCO') return 'ALTO RISCO';
  return level || 'N/I';
}

function formatGdpBrl(gdpThousandsBrl?: number | null): string {
  if (!gdpThousandsBrl || gdpThousandsBrl <= 0) return '—';
  const totalBrl = gdpThousandsBrl * 1000;
  if (totalBrl >= 1e9) {
    return `R$ ${(totalBrl / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bi`;
  }
  return `R$ ${(totalBrl / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
}

async function parseJsonSafe(resp: Response): Promise<any> {
  const raw = await resp.text();
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {
      ok: false,
      error:
        resp.status === 504
          ? 'A consulta IA excedeu o tempo limite do servidor (HTTP 504). Tente novamente.'
          : `Resposta inesperada do servidor (HTTP ${resp.status}). Tente novamente.`,
    };
  }
}

export const LocationIntelligencePanel: React.FC<{
  property: any;
  autoRunIfNoCache?: boolean;
}> = ({ property, autoRunIfNoCache = false }) => {
  const { tenant, refreshTenantFromDb } = useTenant();
  const [dossier, setDossier] = useState<LocationAiDossier | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingCache, setCheckingCache] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<'download' | 'whatsapp' | null>(null);
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);

  const runLookup = useCallback(
    async (opts: { forceRefresh?: boolean; cacheOnly?: boolean } = {}) => {
      if (!property) return;
      if (opts.cacheOnly) {
        setCheckingCache(true);
      } else {
        setLoading(true);
        setErrorMsg(null);
      }
      try {
        const resp = await fetch('/api/location-intelligence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property,
            tenantId: tenant.id,
            forceRefresh: Boolean(opts.forceRefresh),
            cacheOnly: Boolean(opts.cacheOnly),
          }),
        });
        const data = await parseJsonSafe(resp);
        if (!resp.ok || !data?.ok) {
          if (data?.code === 'TENANT_BLOCKED' || data?.code === 'QUOTA_EXCEEDED') {
            refreshTenantFromDb();
          }
          if (!opts.cacheOnly) {
            setErrorMsg(data?.error || `Falha HTTP ${resp.status} ao analisar localização.`);
          }
          return;
        }
        if (data.dossier) {
          setDossier(data.dossier);
          setFromCache(Boolean(data.fromCache));
          if (!data.fromCache && data.quota) {
            refreshTenantFromDb();
          }
        } else if (opts.cacheOnly && autoRunIfNoCache) {
          setCheckingCache(false);
          setLoading(true);
          const freshResp = await fetch('/api/location-intelligence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ property, tenantId: tenant.id, forceRefresh: false, cacheOnly: false }),
          });
          const freshData = await parseJsonSafe(freshResp);
          if (freshResp.ok && freshData?.ok && freshData.dossier) {
            setDossier(freshData.dossier);
            setFromCache(Boolean(freshData.fromCache));
            if (freshData.quota) {
              refreshTenantFromDb();
            }
          } else if (!freshResp.ok || !freshData?.ok) {
            if (freshData?.code === 'TENANT_BLOCKED' || freshData?.code === 'QUOTA_EXCEEDED') {
              refreshTenantFromDb();
            }
            setErrorMsg(freshData?.error || 'Erro ao pesquisar dados públicos do local.');
          }
        }
      } catch (err: any) {
        if (!opts.cacheOnly) {
          setErrorMsg(err?.message || 'Erro de rede ao consultar /api/location-intelligence.');
        }
      } finally {
        setCheckingCache(false);
        setLoading(false);
      }
    },
    [property, autoRunIfNoCache, tenant.id, refreshTenantFromDb]
  );

  useEffect(() => {
    setDossier(null);
    setFromCache(false);
    setErrorMsg(null);
    runLookup({ cacheOnly: true });
  }, [runLookup]);

  const isAiLive = dossier?.aiMode === 'GEMINI_LIVE';
  const ibgePanoramaHref =
    dossier?.officialLinks?.ibgePanoramaUrl || dossier?.ibge?.panoramaUrl || null;
  const sspSpHref = dossier?.officialLinks?.sspSpUrl || null;
  const mapsHref = dossier?.officialLinks?.mapsUrl || null;
  const portalLinks = property ? buildPropertyPortalLinks(property) : null;

  const liveOffer = useMemo(() => {
    const mv = dossier?.marketValuation || null;
    const av = getAuctionValues(property || {});
    const effOffer =
      av.activeMinimumPrice > 0
        ? av.activeMinimumPrice
        : mv?.offerPrice ?? null;
    const effArea =
      mv?.areaM2 ||
      Number(property?.private_area || property?.total_area || property?.land_area || property?.area || 0) ||
      null;
    const effOfferPerM2 =
      effArea && effArea > 0 && effOffer ? Math.round(effOffer / effArea) : mv?.offerPerM2 ?? null;
    const effDiscountVsMarket =
      mv?.estimatedMarketValue && effOffer && mv.estimatedMarketValue > 0
        ? Math.round(((mv.estimatedMarketValue - effOffer) / mv.estimatedMarketValue) * 100)
        : mv?.realDiscountVsMarketPct ?? null;

    return {
      activePhase: av.activePhase,
      activePhaseLabel: av.activePhaseLabel,
      secondAuctionValue: av.secondAuctionValue,
      offerPrice: effOffer,
      offerPerM2: effOfferPerM2,
      realDiscountVsMarketPct: effDiscountVsMarket,
    };
  }, [property, dossier]);

  return (
    <div className="space-y-4 text-xs">
      {/* Barra de Ação */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-amber-300 font-black text-[10px] uppercase tracking-wider">
            <Globe className="w-3.5 h-3.5" />
            <span>Raio-X IA de Localização, Liquidez &amp; Dados Oficiais</span>
          </div>
          <p className="text-[11px] text-slate-300 leading-snug">
            Pesquisa ao vivo com IA sobre liquidez, prazo médio de venda, reputação, riscos locais e infraestrutura, integrada aos dados públicos oficiais do IBGE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {dossier && !loading && !checkingCache && (
            <>
              <button
                type="button"
                disabled={pdfBusy !== null}
                onClick={async () => {
                  setPdfBusy('download');
                  setPdfFeedback(null);
                  try {
                    const res = await downloadAndOpenLocationFullReportPdf(property, dossier, tenant);
                    setPdfFeedback(
                      res.opened
                        ? `PDF "${res.filename}" baixado e aberto em nova aba!`
                        : `PDF "${res.filename}" baixado no seu dispositivo.`
                    );
                  } catch (err: any) {
                    setPdfFeedback(err?.message || 'Erro ao gerar PDF.');
                  } finally {
                    setPdfBusy(null);
                  }
                }}
                className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs shadow-md flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-60"
                title="Baixar arquivo PDF e abrir imediatamente em nova aba"
              >
                {pdfBusy === 'download' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span>{pdfBusy === 'download' ? 'Gerando PDF...' : 'Baixar e Abrir PDF'}</span>
              </button>

              <button
                type="button"
                disabled={pdfBusy !== null}
                onClick={async () => {
                  setPdfBusy('whatsapp');
                  setPdfFeedback(null);
                  try {
                    const res = await shareLocationFullReportPdfOnWhatsApp(property, dossier, tenant);
                    if (res.ok) {
                      setPdfFeedback(
                        res.method === 'native_file_share'
                          ? `PDF "${res.filename}" compartilhado via WhatsApp!`
                          : `PDF "${res.filename}" baixado e WhatsApp aberto — anexe o arquivo na conversa.`
                      );
                    }
                  } catch (err: any) {
                    setPdfFeedback(err?.message || 'Erro ao enviar PDF para WhatsApp.');
                  } finally {
                    setPdfBusy(null);
                  }
                }}
                className="px-3.5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs shadow-md flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-60"
                title="Enviar relatório PDF + resumo para o WhatsApp"
              >
                {pdfBusy === 'whatsapp' ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />}
                <span>{pdfBusy === 'whatsapp' ? 'Preparando...' : 'WhatsApp (PDF)'}</span>
              </button>

              <button
                type="button"
                onClick={() => openLocationFullReportPdf(property, dossier, tenant)}
                className="px-2.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-1 transition-all"
                title="Visualizar para impressão"
              >
                <Printer className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => runLookup({ forceRefresh: Boolean(dossier) })}
            disabled={loading || checkingCache}
            className="px-4 py-2.5 rounded-xl text-white font-black text-xs shadow-md flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-95 disabled:opacity-50"
            style={{
              background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
            }}
          >
            {loading || checkingCache ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{checkingCache ? 'Verificando...' : 'Pesquisando Web IA...'}</span>
              </>
            ) : dossier ? (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>Atualizar Pesquisa Web IA</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Pesquisar Local &amp; Riscos com IA</span>
              </>
            )}
          </button>
        </div>
      </div>

      {pdfFeedback && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-2xl p-3 font-bold flex items-center justify-between gap-2">
          <span>{pdfFeedback}</span>
          <button
            type="button"
            onClick={() => setPdfFeedback(null)}
            className="text-emerald-700 hover:text-emerald-900 font-black px-1.5"
          >
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-900 rounded-2xl p-3 font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!dossier && !loading && !checkingCache && (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-center space-y-2">
          <MapPin className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="font-black text-slate-800 text-sm">
            Auditoria Pública Sob Demanda Pronta
          </div>
          <p className="text-slate-600 max-w-lg mx-auto leading-relaxed">
            Clique em <strong>&quot;Pesquisar Local &amp; Riscos com IA&quot;</strong> acima para consultar em tempo real os indicadores oficiais do IBGE, liquidez da região, prazo médio de revenda, avaliações locais, enchentes, energia, segurança e infraestrutura urbana.
          </p>
        </div>
      )}

      {dossier && (
        <div className="space-y-4">
          {/* Resumo Executivo & Score */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-black px-3 py-1 rounded-full bg-slate-900 text-white">
                  Score Local: {dossier.overallLocationScore}/100
                </span>
                <span
                  className={`text-[10px] font-black px-2.5 py-1 rounded-full border ${getRiskBadgeStyle(
                    dossier.overallVerdict
                  )}`}
                >
                  {formatRiskLabel(dossier.overallVerdict)}
                </span>
                <span
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                    dossier.usedWebGrounding
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : isAiLive
                      ? 'bg-sky-50 text-sky-800 border-sky-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {dossier.usedWebGrounding
                    ? `IA + Web ao Vivo (${dossier.modelUsed})`
                    : isAiLive
                    ? `IA (${dossier.modelUsed})`
                    : 'Dados Oficiais + Base Local'}
                </span>
                {fromCache && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                    Cache salvo
                  </span>
                )}
              </div>

              {dossier.ibge?.population && (
                <span className="text-[11px] font-bold text-slate-500">
                  IBGE: {dossier.ibge.population.toLocaleString('pt-BR')} hab.
                  {dossier.ibge.microrregiao ? ` · ${dossier.ibge.microrregiao}` : ''}
                </span>
              )}
            </div>

            <p className="text-slate-700 leading-relaxed font-medium">{dossier.executiveSummary}</p>

            {!isAiLive && dossier.aiDiagnostic && (
              <div className="bg-amber-50/90 border border-amber-200 text-amber-950 rounded-xl p-3 flex items-start gap-2 text-[11px]">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-black">
                    {dossier.aiDiagnostic.status === 'API_ERROR'
                      ? 'Falha na chamada à API Gemini — exibindo apenas dados oficiais verificados'
                      : 'Pesquisa web IA não executada no servidor — exibindo apenas dados oficiais verificados'}
                  </div>
                  {dossier.aiDiagnostic.detail && (
                    <div className="text-amber-900">
                      Diagnóstico técnico: {dossier.aiDiagnostic.detail}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Avaliação Regional de R$/m² & Confronto vs Avaliação Banco/Leiloeiro */}
          {dossier.marketValuation && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-slate-900 text-xs uppercase flex items-center gap-1.5">
                  <Scale className="w-4 h-4 text-orange-600" />
                  <span>Avaliação de Mercado da Região (Indicador R$/m²)</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    {dossier.marketValuation.valuationSource === 'PESQUISA_WEB_IA'
                      ? 'Fonte: Pesquisa Web IA'
                      : dossier.marketValuation.valuationSource === 'BASE_G2_BAIRRO'
                      ? 'Fonte: Mediana Base G2 (Bairro)'
                      : dossier.marketValuation.valuationSource === 'BASE_G2_CIDADE'
                      ? 'Fonte: Mediana Base G2 (Cidade)'
                      : 'Sem referência automática de m²'}
                  </span>
                  {dossier.marketValuation.bankEvaluationVerdict &&
                    dossier.marketValuation.bankEvaluationVerdict !== 'SEM_DADOS' && (
                      <span
                        className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${getRiskBadgeStyle(
                          dossier.marketValuation.bankEvaluationVerdict
                        )}`}
                      >
                        Banco/Leiloeiro: {dossier.marketValuation.bankEvaluationVerdict}
                      </span>
                    )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div
                  className={`rounded-xl p-2.5 border ${
                    liveOffer.activePhase === 'FIRST'
                      ? 'bg-sky-50/80 border-sky-200'
                      : 'bg-slate-50 border-slate-200/80'
                  }`}
                >
                  <span
                    className={`text-[9px] font-bold uppercase block ${
                      liveOffer.activePhase === 'FIRST' ? 'text-sky-800' : 'text-slate-500'
                    }`}
                  >
                    {liveOffer.activePhase === 'FIRST'
                      ? 'Lance Atual · 1ª Fase'
                      : liveOffer.activePhase === 'SECOND'
                      ? 'Lance Atual · 2ª Fase'
                      : liveOffer.activePhase === 'SINGLE'
                      ? 'Lance Atual · Leilão'
                      : 'Oferta / Venda Direta'}
                  </span>
                  <span
                    className={`font-black text-sm block ${
                      liveOffer.activePhase === 'FIRST' ? 'text-sky-900' : 'text-slate-900'
                    }`}
                  >
                    {formatBrlWhole(liveOffer.offerPrice)}
                  </span>
                  <span className="text-[10px] font-bold text-slate-600 block">
                    {liveOffer.offerPerM2
                      ? `${formatBrlWhole(liveOffer.offerPerM2)}/m²`
                      : dossier.marketValuation.areaM2
                      ? `${dossier.marketValuation.areaM2} m²`
                      : 'm² N/I'}
                  </span>
                  {liveOffer.activePhase === 'FIRST' &&
                    liveOffer.secondAuctionValue &&
                    liveOffer.secondAuctionValue !== liveOffer.offerPrice && (
                      <span className="text-[9.5px] font-bold text-emerald-700 block mt-0.5">
                        2ª Fase: {formatBrlWhole(liveOffer.secondAuctionValue)}
                      </span>
                    )}
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    Avaliação Banco / Leiloeiro
                  </span>
                  <span className="font-black text-slate-900 text-sm block">
                    {formatBrlWhole(dossier.marketValuation.bankAppraisal)}
                  </span>
                  <span className="text-[10px] font-bold text-slate-600">
                    {dossier.marketValuation.bankAppraisalPerM2
                      ? `${formatBrlWhole(dossier.marketValuation.bankAppraisalPerM2)}/m²`
                      : 'Sem avaliação por m²'}
                  </span>
                </div>

                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-emerald-800 block">
                    Estimativa Mercado Regional
                  </span>
                  <span className="font-black text-emerald-950 text-sm block">
                    {dossier.marketValuation.pricePerM2Avg
                      ? `${formatBrlWhole(dossier.marketValuation.pricePerM2Avg)}/m²`
                      : 'N/I'}
                  </span>
                  <span className="text-[10px] font-bold text-emerald-900">
                    {dossier.marketValuation.estimatedMarketValue
                      ? `Total est.: ${formatBrlWhole(dossier.marketValuation.estimatedMarketValue)}`
                      : dossier.marketValuation.pricePerM2Min && dossier.marketValuation.pricePerM2Max
                      ? `Faixa: ${formatBrlWhole(dossier.marketValuation.pricePerM2Min)}–${formatBrlWhole(
                          dossier.marketValuation.pricePerM2Max
                        )}/m²`
                      : 'Consulte os portais'}
                  </span>
                </div>

                <div className="bg-orange-50/70 border border-orange-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-orange-800 block">
                    Deságio Real Est. vs Mercado
                  </span>
                  <span className="font-black text-orange-950 text-sm block">
                    {typeof liveOffer.realDiscountVsMarketPct === 'number'
                      ? liveOffer.realDiscountVsMarketPct < 0
                        ? `+${Math.abs(liveOffer.realDiscountVsMarketPct)}% acima mercado`
                        : `${liveOffer.realDiscountVsMarketPct}% OFF`
                      : 'N/I'}
                  </span>
                  <span className="text-[10px] font-bold text-orange-900">
                    {typeof dossier.marketValuation.rentPerM2Avg === 'number'
                      ? `Locação est.: ${formatBrlWhole(dossier.marketValuation.rentPerM2Avg)}/m²`
                      : dossier.marketValuation.pricePerM2Min && dossier.marketValuation.pricePerM2Max
                      ? `Mín–Máx: ${formatBrlWhole(dossier.marketValuation.pricePerM2Min)}–${formatBrlWhole(
                          dossier.marketValuation.pricePerM2Max
                        )}`
                      : 'Comparativo regional'}
                  </span>
                </div>
              </div>

              {dossier.marketValuation.bankEvaluationNote && (
                <p className="text-slate-700 leading-relaxed font-medium bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  {dossier.marketValuation.bankEvaluationNote}
                  {dossier.marketValuation.sourceBasis ? ` (${dossier.marketValuation.sourceBasis})` : ''}
                </p>
              )}

              {portalLinks && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[10px] font-black uppercase text-slate-500 mr-1">
                    Conferir anúncios ativos na região:
                  </span>
                  <a
                    href={portalLinks.zapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 font-bold text-[10px] inline-flex items-center gap-1"
                  >
                    <span>ZAP Imóveis</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href={portalLinks.vivaRealUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 font-bold text-[10px] inline-flex items-center gap-1"
                  >
                    <span>VivaReal</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href={portalLinks.quintoAndarUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold text-[10px] inline-flex items-center gap-1"
                  >
                    <span>QuintoAndar</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href={portalLinks.olxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-900 border border-orange-200 font-bold text-[10px] inline-flex items-center gap-1"
                  >
                    <span>OLX</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Andar / Pavimento & Elevador (quando aplicável ao tipo de imóvel) */}
          {dossier.floorInfo?.isApplicable && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-slate-900 text-xs uppercase flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-indigo-600" />
                  <span>Andar / Pavimento &amp; Elevador</span>
                </span>
                <span
                  className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                    dossier.floorInfo.confidence === 'MATRICULA_IA' ||
                    dossier.floorInfo.confidence === 'CONFIRMADO'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {formatFloorConfidence(dossier.floorInfo.confidence)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-indigo-800 block">
                    Pavimento Identificado
                  </span>
                  <span className="font-black text-indigo-950 text-sm">
                    {dossier.floorInfo.floorLabel || 'Não especificado'}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    Elevador no Edifício
                  </span>
                  <span className="font-black text-slate-900 text-sm">
                    {dossier.floorInfo.hasElevator === 'SIM'
                      ? 'Sim (confirmado)'
                      : dossier.floorInfo.hasElevator === 'NAO'
                      ? 'Sem elevador'
                      : 'A confirmar no edital/local'}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 sm:col-span-1">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    Impacto na Liquidez
                  </span>
                  <span className="text-[11px] font-medium text-slate-700 leading-snug block">
                    {dossier.floorInfo.summary || 'Avaliar posição solar, ruído de rua e necessidade de escadas.'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Dados Públicos Oficiais (IBGE + Portais Públicos Oficiais) */}
          {dossier.ibge && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-slate-900 text-xs uppercase flex items-center gap-1.5">
                  <Landmark className="w-4 h-4 text-sky-700" />
                  <span>
                    Dados Públicos Oficiais do Município — {dossier.ibge.city}/{dossier.ibge.uf} (IBGE)
                  </span>
                </span>
                {dossier.ibge.ibgeCode && (
                  <span className="text-[10px] font-bold text-slate-500">
                    Código IBGE: {dossier.ibge.ibgeCode}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    População (Censo IBGE)
                  </span>
                  <span className="font-black text-slate-900 text-sm">
                    {dossier.ibge.population
                      ? `${dossier.ibge.population.toLocaleString('pt-BR')} hab.`
                      : 'N/I'}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    Densidade Demográfica
                  </span>
                  <span className="font-black text-slate-900 text-sm">
                    {dossier.ibge.densityHabKm2
                      ? `${dossier.ibge.densityHabKm2.toLocaleString('pt-BR', {
                          maximumFractionDigits: 1,
                        })} hab/km²`
                      : 'N/I'}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    PIB Municipal {dossier.ibge.gdpYear ? `(${dossier.ibge.gdpYear})` : ''}
                  </span>
                  <span className="font-black text-slate-900 text-sm">
                    {formatGdpBrl(dossier.ibge.gdpThousandsBrl)}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                  <span className="text-[9px] font-bold uppercase text-slate-500 block">
                    PIB per capita est.
                  </span>
                  <span className="font-black text-slate-900 text-sm">
                    {dossier.ibge.gdpPerCapitaBrl
                      ? `R$ ${dossier.ibge.gdpPerCapitaBrl.toLocaleString('pt-BR')}`
                      : 'N/I'}
                  </span>
                </div>
              </div>

              {(ibgePanoramaHref || sspSpHref || mapsHref) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {ibgePanoramaHref && (
                    <a
                      href={ibgePanoramaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 font-bold text-[11px] inline-flex items-center gap-1"
                    >
                      <span>IBGE Cidades@ (Panorama Oficial)</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {sspSpHref && (
                    <a
                      href={sspSpHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold text-[11px] inline-flex items-center gap-1"
                    >
                      <span>SSP/SP (Estatísticas Criminais Oficiais)</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {mapsHref && (
                    <a
                      href={mapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold text-[11px] inline-flex items-center gap-1"
                    >
                      <span>Ver Endereço &amp; Entorno no Maps</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Liquidez & Prazo Médio de Venda + Reputação Local (quando IA respondeu) */}
          <div className={`grid grid-cols-1 ${isAiLive && dossier.localReputation ? 'md:grid-cols-2' : ''} gap-3`}>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-slate-900 text-xs uppercase flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  <span>Liquidez &amp; Prazo Médio de Venda</span>
                </span>
                <span
                  className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${getRiskBadgeStyle(
                    dossier.liquidity?.rating
                  )}`}
                >
                  Liquidez {dossier.liquidity?.rating || 'MEDIA'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl p-2.5">
                <div>
                  <span className="text-[9px] font-bold uppercase text-emerald-800 flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Prazo Médio Venda
                  </span>
                  <span className="font-black text-emerald-950 text-sm">
                    {dossier.liquidity?.avgSaleTimeLabel || 'A confirmar'}
                  </span>
                </div>
                <div>
                  <span className="text-[9px] font-bold uppercase text-emerald-800 block">
                    Prazo Médio Locação
                  </span>
                  <span className="font-black text-slate-900 text-sm">
                    {dossier.liquidity?.avgRentDaysLabel || 'A confirmar'}
                  </span>
                </div>
              </div>

              <p className="text-slate-700 leading-relaxed">
                <strong>Bairro &amp; Condomínio:</strong> {dossier.liquidity?.condoAndNeighborhoodLiquidity}
              </p>
              <p className="text-slate-600 leading-relaxed">
                <strong>Demanda Típica:</strong> {dossier.liquidity?.demandProfile}
              </p>
            </div>

            {isAiLive && dossier.localReputation && (
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-slate-900 text-xs uppercase flex items-center gap-1.5">
                    <MessageSquareQuote className="w-4 h-4 text-indigo-600" />
                    <span>Avaliações &amp; Reputação do Local</span>
                  </span>
                  <span
                    className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${getRiskBadgeStyle(
                      dossier.localReputation?.sentiment
                    )}`}
                  >
                    {formatRiskLabel(dossier.localReputation?.sentiment)}
                  </span>
                </div>

                <p className="text-slate-700 leading-relaxed">{dossier.localReputation?.summary}</p>

                {dossier.localReputation?.highlights && dossier.localReputation.highlights.length > 0 && (
                  <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-xl p-2.5 space-y-0.5">
                    <span className="font-black text-[10px] uppercase text-emerald-900 block">
                      Pontos positivos citados
                    </span>
                    <ul className="text-emerald-950 space-y-0.5">
                      {dossier.localReputation.highlights.map((h, i) => (
                        <li key={i}>• {h}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {dossier.localReputation?.complaints && dossier.localReputation.complaints.length > 0 && (
                  <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-2.5 space-y-0.5">
                    <span className="font-black text-[10px] uppercase text-amber-900 block">
                      Pontos de atenção / Queixas
                    </span>
                    <ul className="text-amber-950 space-y-0.5">
                      {dossier.localReputation.complaints.map((c, i) => (
                        <li key={i}>• {c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 3 Riscos Públicos: Enchentes, Falta de Energia e Segurança (somente com pesquisa IA ativa) */}
          {isAiLive && (dossier.floodRisk || dossier.powerOutageRisk || dossier.safetyIndex) && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {dossier.floodRisk && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-sky-900 flex items-center gap-1.5">
                      <Droplets className="w-4 h-4 text-sky-600" />
                      <span>Enchentes / Alagamentos</span>
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${getRiskBadgeStyle(
                        dossier.floodRisk?.level
                      )}`}
                    >
                      {formatRiskLabel(dossier.floodRisk?.level)}
                    </span>
                  </div>
                  <p className="text-slate-700 leading-relaxed">{dossier.floodRisk?.summary}</p>
                  {dossier.floodRisk?.recentIncidents && dossier.floodRisk.recentIncidents.length > 0 && (
                    <ul className="text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-1.5">
                      {dossier.floodRisk.recentIncidents.map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {dossier.powerOutageRisk && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-amber-900 flex items-center gap-1.5">
                      <Zap className="w-4 h-4 text-amber-600" />
                      <span>Falta de Energia</span>
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${getRiskBadgeStyle(
                        dossier.powerOutageRisk?.level
                      )}`}
                    >
                      {formatRiskLabel(dossier.powerOutageRisk?.level)}
                    </span>
                  </div>
                  {dossier.powerOutageRisk?.utilityCompany && (
                    <div className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md inline-block">
                      Concessionária: {dossier.powerOutageRisk.utilityCompany}
                    </div>
                  )}
                  <p className="text-slate-700 leading-relaxed">{dossier.powerOutageRisk?.summary}</p>
                  {dossier.powerOutageRisk?.recentIncidents &&
                    dossier.powerOutageRisk.recentIncidents.length > 0 && (
                      <ul className="text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-1.5">
                        {dossier.powerOutageRisk.recentIncidents.map((item, idx) => (
                          <li key={idx}>• {item}</li>
                        ))}
                      </ul>
                    )}
                </div>
              )}

              {dossier.safetyIndex && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-emerald-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>Índice de Segurança</span>
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${getRiskBadgeStyle(
                        dossier.safetyIndex?.level
                      )}`}
                    >
                      {formatRiskLabel(dossier.safetyIndex?.level)}
                      {typeof dossier.safetyIndex?.score0to10 === 'number'
                        ? ` · ${dossier.safetyIndex.score0to10.toFixed(1)}/10`
                        : ''}
                    </span>
                  </div>
                  <p className="text-slate-700 leading-relaxed">{dossier.safetyIndex?.summary}</p>
                  {dossier.safetyIndex?.riskFactors && dossier.safetyIndex.riskFactors.length > 0 && (
                    <ul className="text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-1.5">
                      {dossier.safetyIndex.riskFactors.map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Infraestrutura Urbana (quando pesquisada pela IA) */}
          {isAiLive && dossier.urbanInfrastructure && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-slate-900 text-xs uppercase">
                  Infraestrutura Urbana &amp; Entorno (Informação Pública)
                </span>
                {typeof dossier.urbanInfrastructure.walkabilityScore0to10 === 'number' && (
                  <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                    Walkability / Conveniência: {dossier.urbanInfrastructure.walkabilityScore0to10.toFixed(1)}/10
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <ShoppingBag className="w-3.5 h-3.5 text-orange-600" /> Comércio &amp; Serviços
                  </span>
                  <p className="text-slate-600 leading-snug">{dossier.urbanInfrastructure.commerceAndServices}</p>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <Bus className="w-3.5 h-3.5 text-sky-600" /> Transporte Público &amp; Vias
                  </span>
                  <p className="text-slate-600 leading-snug">{dossier.urbanInfrastructure.publicTransport}</p>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <GraduationCap className="w-3.5 h-3.5 text-indigo-600" /> Escolas &amp; Educação
                  </span>
                  <p className="text-slate-600 leading-snug">{dossier.urbanInfrastructure.schoolsAndEducation}</p>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <HeartPulse className="w-3.5 h-3.5 text-rose-600" /> Saúde &amp; Hospitais
                  </span>
                  <p className="text-slate-600 leading-snug">{dossier.urbanInfrastructure.healthAndHospitals}</p>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1 sm:col-span-2 lg:col-span-2">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <Trees className="w-3.5 h-3.5 text-emerald-600" /> Lazer, Parques &amp; Perfil de Ruído
                  </span>
                  <p className="text-slate-600 leading-snug">{dossier.urbanInfrastructure.leisureAndNoise}</p>
                </div>
              </div>
            </div>
          )}

          {/* Checklist Pré-Compra */}
          {dossier.prePurchaseAlerts && dossier.prePurchaseAlerts.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-1.5">
              <span className="font-black text-amber-950 text-[11px] uppercase flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>Checklist Prático Pré-Compra no Local</span>
              </span>
              <ul className="text-amber-950 space-y-1">
                {dossier.prePurchaseAlerts.map((a, idx) => (
                  <li key={idx}>• {a}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Fontes Web Consultadas ao Vivo pelo Gemini */}
          {dossier.webSources && dossier.webSources.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
              <span className="font-black text-slate-900 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-emerald-600" />
                <span>Fontes Web Consultadas ao Vivo ({dossier.webSources.length})</span>
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {dossier.webSources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-sky-700 hover:underline flex items-center gap-1 truncate"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{src.title}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface LocationIntelligenceModalProps {
  property: any | null;
  onClose: () => void;
}

export const LocationIntelligenceModal: React.FC<LocationIntelligenceModalProps> = ({
  property,
  onClose,
}) => {
  if (!property) return null;

  const city = property.city || property.address?.city || 'São Paulo';
  const state = property.state || property.address?.state || 'SP';
  const neighborhood = property.neighborhood || property.address?.neighborhood;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm p-3 sm:p-5 flex items-center justify-center overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between gap-3">
          <div>
            <span className="text-[10px] font-black uppercase text-amber-300 tracking-wider">
              Inteligência Urbana &amp; Riscos Públicos
            </span>
            <h2 className="text-base sm:text-lg font-black leading-snug">
              {property.title || `${property.property_type || 'Imóvel'} — ${city}/${state}`}
            </h2>
            <p className="text-xs text-slate-300">
              {neighborhood ? `${neighborhood} — ` : ''}
              {city}/{state}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 shrink-0"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto bg-slate-50/50">
          <LocationIntelligencePanel property={property} autoRunIfNoCache={true} />
        </div>

        <div className="px-6 py-3.5 bg-white border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-900 font-bold text-xs"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
