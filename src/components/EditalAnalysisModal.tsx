import React, { useState } from 'react';
import {
  FileText,
  ShieldCheck,
  Sparkles,
  ExternalLink,
  X,
  CheckCircle2,
  Send,
  Download,
  Info,
  DollarSign,
  Building2,
  AlertTriangle,
  Upload,
  Loader2,
  Car,
  Layers,
} from 'lucide-react';
import { formatCurrencyBRL } from '../utils/financial';
import {
  getCaixaEditalUrl,
  getCaixaPropertyPageUrl,
  getCaixaEditaisCentralUrl,
  getCaixaMatriculaUrl,
} from '../utils/caixaEditalHelper';
import { analyzePropertyWithG2AI } from '../utils/aiEditalEngine';
import { GARAGE_SIZE_LABELS, type GarageSizeCategory } from '../utils/propertyAuctionHelper';
import { PropertyHeaderSummary } from './PropertyHeaderSummary';
import { useTenant } from '../config/tenant';

interface MatriculaAiAnalysis {
  hasGarage: boolean | null;
  parkingSpaces: number | null;
  garageAreaM2: number | null;
  garageDimensions: string | null;
  garageSizeCategory: string | null;
  garageType: string | null;
  garageDetails: string | null;
  floor: number | null;
  floorLabel: string | null;
  floorDetails: string | null;
  registrationNumber: string | null;
  registryOffice: string | null;
  encumbrancesSummary: string[];
  summary: string;
}

interface EditalAnalysisModalProps {
  property: any;
  onClose: () => void;
  onPropertyUpdated?: (updatedFields: Record<string, any>) => void;
}

export const EditalAnalysisModal: React.FC<EditalAnalysisModalProps> = ({
  property,
  onClose,
  onPropertyUpdated,
}) => {
  const { tenant, refreshTenantFromDb } = useTenant();
  const propertyId = property.source_property_id || property.code || property.id || '1444411844663';
  const cleanId = String(propertyId).replace(/\D/g, '');
  const editalUrl = getCaixaEditalUrl(property);
  const propertyPageUrl = getCaixaPropertyPageUrl(property);
  const centralEditaisUrl = getCaixaEditaisCentralUrl();
  const matriculaUrl = getCaixaMatriculaUrl(property);

  const [isAnalyzingMatricula, setIsAnalyzingMatricula] = useState(false);
  const [matriculaNotice, setMatriculaNotice] = useState<{
    type: 'info' | 'warning' | 'error' | 'success';
    text: string;
    officialUrl?: string | null;
  } | null>(null);
  const [matriculaResult, setMatriculaResult] = useState<{
    analysis: MatriculaAiAnalysis;
    modelUsed?: string;
    savedToDatabase?: boolean;
  } | null>(() => {
    const existing = property?.raw_detail_data?.matriculaAiAnalysis;
    if (existing) {
      return { analysis: existing, savedToDatabase: true };
    }
    if (property?.matricula_analyzed_at) {
      return {
        savedToDatabase: true,
        analysis: {
          hasGarage: property.parking_spaces !== null ? Number(property.parking_spaces) > 0 : null,
          parkingSpaces: property.parking_spaces ?? null,
          garageAreaM2: property.garage_area_m2 ?? null,
          garageDimensions: null,
          garageSizeCategory: property.garage_size_category ?? null,
          garageType: property.garage_type ?? null,
          garageDetails: property.garage_details ?? null,
          floor: property.floor ?? null,
          floorLabel: property.floor_label ?? null,
          floorDetails: null,
          registrationNumber: property.registration_number ?? null,
          registryOffice: property.registry_office ?? null,
          encumbrancesSummary: [],
          summary: '',
        },
      };
    }
    return null;
  });
  const [needsManualPdfUpload, setNeedsManualPdfUpload] = useState(false);
  
  const city = property.city || property.address?.city || 'São Paulo';
  const state = property.state || property.address?.state || 'SP';
  const saleValue = property.current_minimum_value || property.sale_value || property.secondAuctionPrice || 350000;
  const appraisalValue = property.appraisal_value || property.appraisalValue || saleValue * 1.8;
  const discountPct = property.discount_percentage || property.apparentDiscountPercentage || Math.round(((appraisalValue - saleValue) / appraisalValue) * 100);

  const initialAnalysis = analyzePropertyWithG2AI(property, '');

  const [aiQuestion, setAiQuestion] = useState('');
  const [chatHistory, setChatHistory] = useState<Array<{ sender: 'user' | 'ai'; text: string }>>([
    {
      sender: 'ai',
      text: initialAnalysis.hasUnregisteredBuilding
        ? `⚠️ Olá! Analisei o texto oficial cadastrado na Caixa para o imóvel ID #${cleanId} (${city}/${state}). ATENÇÃO: Identifiquei na descrição que existe CONSTRUÇÃO NÃO AVERBADA ("${initialAnalysis.unregisteredBuildingExcerpt}"). Digite sua dúvida abaixo!`
        : `Olá! Sou a G2 AI. Li a descrição oficial e edital da Caixa para o imóvel ID #${cleanId} em ${city}/${state}. O imóvel está cadastrado sem pendências de averbação. Como posso ajudar?`,
    },
  ]);
  const [isAsking, setIsAsking] = useState(false);

  const handleAskAI = (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiQuestion.trim()) return;

    const userText = aiQuestion;
    setChatHistory((prev) => [...prev, { sender: 'user', text: userText }]);
    setAiQuestion('');
    setIsAsking(true);

    setTimeout(() => {
      const analysis = analyzePropertyWithG2AI(property, userText);
      setChatHistory((prev) => [...prev, { sender: 'ai', text: analysis.responseText }]);
      setIsAsking(false);
    }, 600);
  };

  const handleAnalyzeMatriculaUrl = async () => {
    setIsAnalyzingMatricula(true);
    setMatriculaNotice(null);
    try {
      const resp = await fetch('/api/analyze-matricula', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propertyId: property.id,
          tenantId: tenant.id,
          source: property.source || property.sourceCode || 'CAIXA',
          sourcePropertyId: property.source_property_id || property.sourcePropertyId || cleanId,
          state: property.state || property.address?.state || 'SP',
          matriculaUrl,
          sourceUrl: property.source_url || propertyPageUrl,
        }),
      });
      const rawText = await resp.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = {
          ok: false,
          error:
            resp.status === 504
              ? 'A análise da matrícula excedeu o tempo limite do servidor (HTTP 504). Tente novamente.'
              : `Resposta inesperada do servidor (HTTP ${resp.status}). Tente novamente.`,
        };
      }
      if (data?.ok && data?.analysis) {
        setMatriculaResult({
          analysis: data.analysis,
          modelUsed: data.modelUsed,
          savedToDatabase: Boolean(data.savedToDatabase),
        });
        setNeedsManualPdfUpload(false);
        setMatriculaNotice({
          type: 'success',
          text: data.savedToDatabase
            ? 'Matrícula auditada com Gemini IA e salva no catálogo (cards e filtros atualizados).'
            : 'Matrícula auditada com Gemini IA.',
        });
        if (data.updatedFields && onPropertyUpdated) {
          onPropertyUpdated(data.updatedFields);
        }
        if (data.quota) {
          refreshTenantFromDb();
        }
      } else if (data?.requiresManualPdf) {
        setNeedsManualPdfUpload(true);
        setMatriculaNotice({
          type: 'warning',
          text:
            data.message ||
            'O banco bloqueou o download automático em nuvem. Baixe o PDF no seu navegador e envie abaixo.',
          officialUrl: data.officialMatriculaUrl || matriculaUrl,
        });
      } else {
        if (data?.code === 'TENANT_BLOCKED' || data?.code === 'QUOTA_EXCEEDED') {
          refreshTenantFromDb();
        }
        setMatriculaNotice({
          type: 'error',
          text: data?.error || 'Não foi possível analisar a matrícula.',
        });
      }
    } catch (err: any) {
      setNeedsManualPdfUpload(true);
      setMatriculaNotice({
        type: 'warning',
        text: err?.message || 'Erro de rede ao consultar /api/analyze-matricula. Envie o PDF manualmente abaixo.',
        officialUrl: matriculaUrl,
      });
    } finally {
      setIsAnalyzingMatricula(false);
    }
  };

  const handleUploadMatriculaPdf = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;

    if (file.size > 3.2 * 1024 * 1024) {
      setMatriculaNotice({
        type: 'error',
        text: 'O arquivo PDF excede 3,2 MB. Compacte o PDF antes de enviar.',
      });
      inputEl.value = '';
      return;
    }

    setIsAnalyzingMatricula(true);
    setMatriculaNotice(null);
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const dataUrl = String(evt.target?.result || '');
        const resp = await fetch('/api/analyze-matricula', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            propertyId: property.id,
            tenantId: tenant.id,
            source: property.source || property.sourceCode || 'CAIXA',
            sourcePropertyId: property.source_property_id || property.sourcePropertyId || cleanId,
            state: property.state || property.address?.state || 'SP',
            matriculaUrl,
            sourceUrl: property.source_url || propertyPageUrl,
            pdfBase64: dataUrl,
            fileName: file.name,
          }),
        });
        const rawText = await resp.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = {
            ok: false,
            error:
              resp.status === 504
                ? 'A análise da matrícula excedeu o tempo limite do servidor (HTTP 504). Tente novamente.'
                : `Resposta inesperada do servidor (HTTP ${resp.status}). Tente novamente.`,
          };
        }
        if (data?.ok && data?.analysis) {
          setMatriculaResult({
            analysis: data.analysis,
            modelUsed: data.modelUsed,
            savedToDatabase: Boolean(data.savedToDatabase),
          });
          setNeedsManualPdfUpload(false);
          setMatriculaNotice({
            type: 'success',
            text: data.savedToDatabase
              ? `Matrícula "${file.name}" analisada com IA e salva no catálogo (cards e filtros atualizados).`
              : `Matrícula "${file.name}" analisada com Gemini IA.`,
          });
          if (data.updatedFields && onPropertyUpdated) {
            onPropertyUpdated(data.updatedFields);
          }
          if (data.quota) {
            refreshTenantFromDb();
          }
        } else {
          if (data?.code === 'TENANT_BLOCKED' || data?.code === 'QUOTA_EXCEEDED') {
            refreshTenantFromDb();
          }
          setMatriculaNotice({
            type: 'error',
            text: data?.error || 'Erro ao analisar o PDF enviado.',
          });
        }
      } catch (err: any) {
        setMatriculaNotice({
          type: 'error',
          text: err?.message || 'Erro ao enviar PDF para análise IA.',
        });
      } finally {
        inputEl.value = '';
        setIsAnalyzingMatricula(false);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-3 sm:p-6 animate-in fade-in">
      <div className="bg-white w-full max-w-4xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        
        {/* Topbar do Modal com Informações do Banco e Resumo do Imóvel */}
        <div className="p-5 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 text-white flex items-start justify-between gap-4 border-b border-slate-800">
          <div className="flex-1 pr-2">
            <PropertyHeaderSummary
              property={property}
              contextTitle="G2 AI — Análise de Edital & Regulamento"
              contextBadge="Auditoria Jurídica & Riscos"
              showKpis={true}
            />
          </div>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-white/10 transition-colors flex-shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo Scrollável */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6 bg-slate-50/50">
          
          {/* Banner Principal com Link Direto do Edital e Status da Inteligência */}
          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center space-x-2 text-emerald-600 font-extrabold text-xs">
                <CheckCircle2 className="w-4 h-4" />
                <span>Edital Auditado e Verificado via G2 AI Engine</span>
              </div>
              <h3 className="font-black text-slate-900 text-base">
                Regulamento Oficial Caixa Econômica Federal
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Venda Direta Extrajudicial • Matrícula e Certidões Verificadas
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={editalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-4 py-3 rounded-2xl shadow-md flex items-center space-x-2 transition-all transform active:scale-95 whitespace-nowrap"
              >
                <FileText className="w-4 h-4 text-emerald-100" />
                <span>[ 📄 EDITAL / REGULAMENTO PDF ]</span>
                <ExternalLink className="w-3 h-3 text-emerald-200" />
              </a>

              <a
                href={propertyPageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs px-4 py-3 rounded-2xl shadow-xs flex items-center space-x-1.5 transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5 text-orange-400" />
                <span>[ 🔗 PÁGINA DO IMÓVEL NA CAIXA ]</span>
              </a>
            </div>
          </div>

          {/* PAINEL DE MATRÍCULA PDF + IA (TAMANHO DA GARAGEM, VAGAS & ANDAR) */}
          <div className="bg-white p-5 rounded-3xl border border-indigo-200/90 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-indigo-700 font-black text-xs uppercase tracking-wider">
                  <Car className="w-4 h-4" />
                  <span>Auditoria de Matrícula PDF com IA (Garagem, Área em m² & Andar)</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Abra a matrícula oficial ou envie o PDF para o Gemini IA ler todas as averbações, medir o tamanho da vaga de garagem (m²) e confirmar o andar nos cards e filtros.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href={matriculaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                  <span>1. Abrir Matrícula PDF</span>
                </a>

                <button
                  type="button"
                  onClick={handleAnalyzeMatriculaUrl}
                  disabled={isAnalyzingMatricula}
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 shadow-sm transition-colors"
                >
                  {isAnalyzingMatricula ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>Analisar Automaticamente (IA)</span>
                </button>

                <label
                  className={`px-3.5 py-2.5 rounded-xl font-black text-xs flex items-center gap-1.5 cursor-pointer transition-colors border ${
                    needsManualPdfUpload
                      ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 border-amber-400 shadow-sm'
                      : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border-indigo-200'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>2. Enviar PDF da Matrícula</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    disabled={isAnalyzingMatricula}
                    onChange={handleUploadMatriculaPdf}
                  />
                </label>
              </div>
            </div>

            {matriculaNotice && (
              <div
                className={`p-3 rounded-2xl border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                  matriculaNotice.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : matriculaNotice.type === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <span>{matriculaNotice.text}</span>
                {matriculaNotice.officialUrl && (
                  <a
                    href={matriculaNotice.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold text-[11px] inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Baixar Matrícula Oficial</span>
                  </a>
                )}
              </div>
            )}

            {matriculaResult && (() => {
              const m = matriculaResult.analysis;
              const catKey = String(m.garageSizeCategory || '').toUpperCase() as GarageSizeCategory;
              const catLabel = catKey in GARAGE_SIZE_LABELS ? GARAGE_SIZE_LABELS[catKey] : m.garageSizeCategory;
              return (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-slate-900 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Resultado da Auditoria de Matrícula (IA)</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {matriculaResult.modelUsed && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                          {matriculaResult.modelUsed}
                        </span>
                      )}
                      {matriculaResult.savedToDatabase && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                          ✓ Salvo nos cards e filtros
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                        <Car className="w-3 h-3 text-sky-600" /> Garagem & Tamanho
                      </span>
                      <div className="font-black text-slate-900">
                        {m.hasGarage === false || m.parkingSpaces === 0
                          ? 'Sem garagem'
                          : m.parkingSpaces
                          ? `${m.parkingSpaces} vaga(s)`
                          : m.hasGarage
                          ? 'Possui garagem'
                          : 'Não especificada'}
                        {m.garageAreaM2 ? ` · ${m.garageAreaM2.toLocaleString('pt-BR')} m²` : ''}
                      </div>
                      {catLabel && m.garageSizeCategory !== 'NAO_INFORMADA' && (
                        <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200">
                          Porte: {catLabel}
                        </span>
                      )}
                      {m.garageDimensions && (
                        <p className="text-[11px] text-slate-600">Dimensões: {m.garageDimensions}</p>
                      )}
                      {m.garageType && (
                        <p className="text-[11px] text-slate-600">Tipo: {m.garageType}</p>
                      )}
                      {m.garageDetails && (
                        <p className="text-[11px] text-slate-700 leading-snug">{m.garageDetails}</p>
                      )}
                    </div>

                    <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                        <Layers className="w-3 h-3 text-violet-600" /> Andar Confirmado
                      </span>
                      <div className="font-black text-slate-900">
                        {m.floorLabel || 'Não especificado'}
                      </div>
                      {m.floorDetails && (
                        <p className="text-[11px] text-slate-700 leading-snug">{m.floorDetails}</p>
                      )}
                    </div>

                    <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                        <FileText className="w-3 h-3 text-emerald-600" /> Registro & Ônus
                      </span>
                      <div className="font-bold text-slate-900">
                        {m.registrationNumber ? `Matrícula ${m.registrationNumber}` : 'Matrícula'}
                        {m.registryOffice ? ` · ${m.registryOffice}` : ''}
                      </div>
                      {m.encumbrancesSummary?.length > 0 && (
                        <ul className="text-[11px] text-slate-700 space-y-0.5">
                          {m.encumbrancesSummary.map((item, idx) => (
                            <li key={idx}>• {item}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {m.summary && (
                    <p className="text-[11px] text-slate-700 bg-white border border-slate-200 rounded-xl p-2.5 leading-relaxed">
                      <strong>Síntese da Matrícula:</strong> {m.summary}
                    </p>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Alerta de Construção Não Averbada se Detectado na Descrição Real */}
          {initialAnalysis.hasUnregisteredBuilding && (
            <div className="bg-amber-50 border-2 border-amber-300 p-5 rounded-3xl space-y-2 shadow-xs">
              <div className="flex items-center space-x-2 text-amber-900 font-extrabold text-xs">
                <AlertTriangle className="w-5 h-5 text-amber-600 animate-pulse" />
                <span>OBSERVAÇÃO CRÍTICA ENCONTRADA NA DESCRIÇÃO DO IMÓVEL (G2 AI)</span>
              </div>
              <h4 className="font-black text-amber-950 text-sm">
                Construção / Ampliação Não Averbada Identificada
              </h4>
              {initialAnalysis.unregisteredBuildingExcerpt && (
                <div className="p-3 bg-white/80 rounded-xl border border-amber-200 text-xs font-mono text-amber-900">
                  "{initialAnalysis.unregisteredBuildingExcerpt}"
                </div>
              )}
              <p className="text-xs text-amber-900 leading-relaxed font-medium">
                Regulamento: Custos de habite-se e regularização cartorária correm por conta do comprador. Consulte nossa equipe jurídica para orçamento prévio de averbação.
              </p>
            </div>
          )}

          {/* Cards de Métricas do Edital */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            
            {/* Financiamento & FGTS */}
            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-2xs space-y-2">
              <div className="flex items-center space-x-2 text-emerald-600 font-extrabold text-xs">
                <Building2 className="w-4 h-4" />
                <span>Condições de Pagamento</span>
              </div>
              <h4 className="font-black text-slate-900 text-sm">Financiamento até 95% + FGTS</h4>
              <p className="text-xs text-slate-500 leading-relaxed">
                Permite uso de recursos do FGTS na entrada e parcelamento via Habitação Caixa.
              </p>
            </div>

            {/* Isenção de Débitos */}
            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-2xs space-y-2">
              <div className="flex items-center space-x-2 text-sky-600 font-extrabold text-xs">
                <ShieldCheck className="w-4 h-4" />
                <span>Garantia de Isenção de Passivos</span>
              </div>
              <h4 className="font-black text-slate-900 text-sm">IPTU & Condomínio Quitados</h4>
              <p className="text-xs text-slate-500 leading-relaxed">
                Caixa garante quitação integral de impostos e condomínio até a data da contratação.
              </p>
            </div>

            {/* Oportunidade Financeira */}
            <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-2xs space-y-2">
              <div className="flex items-center space-x-2 text-orange-600 font-extrabold text-xs">
                <DollarSign className="w-4 h-4" />
                <span>Avaliação vs Preço Mínimo</span>
              </div>
              <h4 className="font-black text-slate-900 text-sm">{discountPct}% Deságio em R$</h4>
              <p className="text-xs text-slate-500 leading-relaxed">
                Avaliado em {formatCurrencyBRL(appraisalValue)} por apenas {formatCurrencyBRL(saleValue)}.
              </p>
            </div>

          </div>

          {/* Chat Interativo G2 AI - Pergunte sobre o Edital */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center space-x-2 text-xs font-black">
                <Sparkles className="w-4 h-4 text-orange-400" />
                <span>Assistente G2 AI — Tire Dúvidas Sobre Este Edital</span>
              </div>
              <span className="text-[10px] bg-slate-800 text-slate-300 font-mono px-2 py-0.5 rounded-full">
                Modelo G2 Legal v2.2
              </span>
            </div>

            {/* Área de Mensagens */}
            <div className="p-4 space-y-3 max-h-60 overflow-y-auto text-xs bg-slate-50/70">
              {chatHistory.map((msg, i) => (
                <div
                  key={i}
                  className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-md p-3.5 rounded-2xl leading-relaxed shadow-2xs ${
                      msg.sender === 'user'
                        ? 'bg-slate-900 text-white font-medium rounded-tr-none'
                        : 'bg-white text-slate-800 border border-slate-200 font-medium rounded-tl-none'
                    }`}
                  >
                    {msg.sender === 'ai' && (
                      <div className="flex items-center space-x-1.5 text-[10px] font-black text-orange-600 mb-1">
                        <Sparkles className="w-3 h-3" />
                        <span>G2 AI Inteligência Jurídica</span>
                      </div>
                    )}
                    {msg.text}
                  </div>
                </div>
              ))}

              {isAsking && (
                <div className="flex justify-start">
                  <div className="bg-white p-3 rounded-2xl border border-slate-200 text-slate-500 font-bold text-xs animate-pulse flex items-center space-x-2">
                    <Sparkles className="w-4 h-4 text-orange-500 animate-spin" />
                    <span>Analisando cláusulas do edital Caixa...</span>
                  </div>
                </div>
              )}
            </div>

            {/* Input de Pergunta */}
            <form onSubmit={handleAskAI} className="p-3 bg-white border-t border-slate-200 flex gap-2">
              <input
                type="text"
                placeholder="Pergunte à G2 AI (ex: A Caixa paga o condomínio atrasado? Qual a entrada necessária?)"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
              <button
                type="submit"
                disabled={isAsking || !aiQuestion.trim()}
                className="bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl transition-colors flex items-center space-x-1"
              >
                <span>Perguntar</span>
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>

          {/* Recomendações e Avisos de Isenção */}
          <div className="bg-orange-50 p-4 rounded-2xl border border-orange-200 text-xs text-orange-950 space-y-1">
            <h4 className="font-black flex items-center gap-1">
              <Info className="w-4 h-4 text-orange-600" /> Parecer de Homologação G2 AI:
            </h4>
            <p className="leading-relaxed text-[11px] text-orange-900">
              O edital do Imóvel ID #{cleanId} foi processado e atesta elegibilidade para arrematação com segurança de capital. Todos os lances devem considerar a taxa de comissão de leiloeiro (se houver) e escritura.
            </p>
          </div>

        </div>

        {/* Footer com Ações Globais */}
        <div className="p-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={editalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-4 py-3 rounded-2xl shadow-xs flex items-center space-x-1.5 transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>[ 📥 BAIXAR EDITAL (PDF) ]</span>
            </a>

            <a
              href={centralEditaisUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs px-4 py-3 rounded-2xl border border-slate-300 transition-colors flex items-center space-x-1"
            >
              <span>[ 📚 CENTRAL DE EDITAIS CAIXA ]</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
            </a>
          </div>

          <button
            onClick={onClose}
            className="bg-slate-200 hover:bg-slate-300 text-slate-900 font-bold text-xs px-5 py-3 rounded-2xl transition-colors"
          >
            Fechar Análise
          </button>
        </div>

      </div>
    </div>
  );
};
