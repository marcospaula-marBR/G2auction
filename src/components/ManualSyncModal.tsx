import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ExternalLink,
  Upload,
  ShieldCheck,
  Database,
  FileSpreadsheet,
  KeyRound,
} from 'lucide-react';
import {
  ALL_BRAZILIAN_UFS,
  clearCatalogCaches,
  fetchLatestCaixaImportStatusByUf,
  supabase,
  type LatestCaixaImportStatus,
} from '../lib/supabaseClient';
import {
  CAIXA_DOWNLOAD_LIST_PAGE_URL,
  detectInvalidCaixaCsvContent,
  extractUfFromFilename,
  groupParsedCaixaRowsByUf,
  parseCaixaCsv,
} from '../utils/caixaListImporter';
import { useTenant } from '../config/tenant';

type SyncBankKey = 'caixa' | 'bradesco' | 'mega' | 'zuk';
type UfScope = 'current' | 'main' | 'custom';

interface StepLog {
  id: string;
  bank: string;
  uf: string;
  state: 'pending' | 'running' | 'success' | 'captcha' | 'error';
  message: string;
  written?: number;
  removed?: number;
}

export interface UnifiedSyncPanelProps {
  defaultUf?: string;
  embedded?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
  onSyncCompleted?: () => void;
  onRefreshCatalog?: () => void;
  onGoToCatalog?: () => void;
}

interface ManualSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultUf?: string;
  onSyncCompleted?: () => void;
  onRefreshCatalog?: () => void;
  onGoToCatalog?: () => void;
}

const MAIN_UFS = ['SP', 'RJ', 'MG', 'PR', 'RS', 'SC'];
const BATCH_SIZE = 350;
const ADMIN_SECRET_SESSION_KEY = 'g2_admin_sync_secret_session';

const BANK_OPTIONS: { id: SyncBankKey; label: string; desc: string }[] = [
  { id: 'caixa', label: 'CAIXA Econômica', desc: 'Feed CSV oficial por UF' },
  { id: 'bradesco', label: 'Bradesco', desc: 'Vitrine oficial (API)' },
  { id: 'mega', label: 'Mega Leilões', desc: 'Itaú, Santander, Judiciais, Mega' },
  { id: 'zuk', label: 'Portal Zuk', desc: 'Santander, Itaú, BB, Bradesco, Zuk' },
];

async function decodeCsvFileSmart(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  // UTF-8 BOM (EF BB BF)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes);
  }
  const isoText = new TextDecoder('iso-8859-1').decode(bytes);
  // Fallback heurístico se o arquivo veio em UTF-8 sem BOM
  if (/Ã£|Ã§|Ã¡|Ã©|Ã­|Ã³|Ãº|Ãª|Ã´/.test(isoText)) {
    return new TextDecoder('utf-8').decode(bytes);
  }
  return isoText;
}

export const UnifiedSyncPanel: React.FC<UnifiedSyncPanelProps> = ({
  defaultUf = 'SP',
  embedded = false,
  isOpen = true,
  onClose,
  onSyncCompleted,
  onRefreshCatalog,
  onGoToCatalog,
}) => {
  const { tenant } = useTenant();
  const [ufScope, setUfScope] = useState<UfScope>('current');
  const [customUf, setCustomUf] = useState<string>(defaultUf || 'SP');
  const [selectedBanks, setSelectedBanks] = useState<SyncBankKey[]>(['caixa', 'bradesco', 'mega', 'zuk']);
  const [isRunning, setIsRunning] = useState(false);
  const [stepLogs, setStepLogs] = useState<StepLog[]>([]);
  const [summaryBanner, setSummaryBanner] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
  const [captchaBlockedUfs, setCaptchaBlockedUfs] = useState<string[]>([]);
  const [isUploadingCsv, setIsUploadingCsv] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string>('');
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);
  const [showSecretInput, setShowSecretInput] = useState(false);
  const [adminSecret, setAdminSecret] = useState<string>(() => {
    try {
      return sessionStorage.getItem(ADMIN_SECRET_SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [latestCaixaStatus, setLatestCaixaStatus] = useState<LatestCaixaImportStatus | null>(null);
  const multiFileInputRef = useRef<HTMLInputElement | null>(null);

  const effectivePreviewUf = ufScope === 'custom' ? customUf : defaultUf || 'SP';
  const activeViewOpen = embedded || isOpen;

  useEffect(() => {
    if (!activeViewOpen) return;
    setCustomUf(defaultUf || 'SP');
    fetchLatestCaixaImportStatusByUf(defaultUf || 'SP').then(setLatestCaixaStatus);
  }, [activeViewOpen, defaultUf]);

  useEffect(() => {
    if (!activeViewOpen) return;
    fetchLatestCaixaImportStatusByUf(effectivePreviewUf).then(setLatestCaixaStatus);
  }, [activeViewOpen, effectivePreviewUf]);

  if (!activeViewOpen) return null;

  const toggleBank = (id: SyncBankKey) => {
    if (isRunning || isUploadingCsv) return;
    setSelectedBanks((prev) =>
      prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]
    );
  };

  const resolveTargetUfs = (): string[] => {
    if (ufScope === 'main') return MAIN_UFS;
    if (ufScope === 'custom') return [customUf || 'SP'];
    return [defaultUf || 'SP'];
  };

  const handleAdminSecretChange = (val: string) => {
    setAdminSecret(val);
    try {
      if (val) sessionStorage.setItem(ADMIN_SECRET_SESSION_KEY, val);
      else sessionStorage.removeItem(ADMIN_SECRET_SESSION_KEY);
    } catch {
      // ignore storage failure
    }
  };

  const handleRunSync = async () => {
    if (selectedBanks.length === 0 || isRunning || isUploadingCsv) return;
    const targetUfs = resolveTargetUfs();

    const initialSteps: StepLog[] = [];
    for (const uf of targetUfs) {
      for (const bank of selectedBanks) {
        initialSteps.push({
          id: `${bank}-${uf}`,
          bank: bank.toUpperCase(),
          uf,
          state: 'pending',
          message: 'Aguardando...',
        });
      }
    }
    initialSteps.push({
      id: 'cleanup',
      bank: 'LIMPEZA',
      uf: targetUfs.length === 1 ? targetUfs[0] : 'ALL',
      state: 'pending',
      message: 'Aguardando conclusão das coletas...',
    });

    setStepLogs(initialSteps);
    setSummaryBanner(null);
    setCaptchaBlockedUfs([]);
    setIsRunning(true);

    let totalWritten = 0;
    let totalRemoved = 0;
    let hasAnySuccess = false;
    const blockedCaixaUfs: string[] = [];

    const updateStep = (id: string, patch: Partial<StepLog>) => {
      setStepLogs((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    };

    try {
      for (const uf of targetUfs) {
        for (const bank of selectedBanks) {
          const stepId = `${bank}-${uf}`;
          updateStep(stepId, { state: 'running', message: `Consultando ${bank.toUpperCase()} (${uf})...` });
          try {
            const resp = await fetch(`/api/sync-banks?bank=${encodeURIComponent(bank)}&uf=${encodeURIComponent(uf)}`, {
              method: 'POST',
            });
            const data = await resp.json();

            const isCaixaBlocked =
              bank === 'caixa' &&
              (data?.status === 'CAPTCHA_BLOCKED' ||
                data?.status === 'WAF_BLOCKED' ||
                data?.requiresManualCsv === true);

            if (isCaixaBlocked) {
              if (!blockedCaixaUfs.includes(uf)) {
                blockedCaixaUfs.push(uf);
              }
              updateStep(stepId, {
                state: 'captcha',
                message:
                  data?.message ||
                  'A CAIXA bloqueou a requisição em nuvem (HTTP 403 / WAF). Importe o CSV oficial no painel acima.',
                written: 0,
                removed: 0,
              });
            } else if (resp.ok && (data?.ok || data?.written > 0 || data?.status === 'SUCCESS')) {
              hasAnySuccess = true;
              const written = Number(data?.written || 0);
              const removed = Number(data?.removed || 0);
              totalWritten += written;
              totalRemoved += removed;
              updateStep(stepId, {
                state: 'success',
                message: data?.message || `${written} sincronizados`,
                written,
                removed,
              });
            } else {
              updateStep(stepId, {
                state: 'error',
                message: data?.message || `Falha HTTP ${resp.status}`,
              });
            }
          } catch (err: any) {
            updateStep(stepId, {
              state: 'error',
              message: err?.message || 'Erro de rede na chamada /api/sync-banks',
            });
          }
        }
      }

      const cleanupUf = targetUfs.length === 1 ? targetUfs[0] : 'ALL';
      updateStep('cleanup', { state: 'running', message: 'Encerrando leilões vencidos e deduplicando...' });
      try {
        const cleanResp = await fetch(`/api/sync-banks?bank=cleanup&uf=${encodeURIComponent(cleanupUf)}`, {
          method: 'POST',
        });
        const cleanData = await cleanResp.json();
        const cleanRemoved = Number(cleanData?.removed || 0);
        totalRemoved += cleanRemoved;
        updateStep('cleanup', {
          state: cleanResp.ok ? 'success' : 'error',
          message: cleanData?.message || 'Limpeza executada.',
          removed: cleanRemoved,
        });
      } catch (err: any) {
        updateStep('cleanup', {
          state: 'error',
          message: err?.message || 'Erro na limpeza final.',
        });
      }

      setCaptchaBlockedUfs(blockedCaixaUfs);
      clearCatalogCaches();
      (onRefreshCatalog || onSyncCompleted)?.();
      fetchLatestCaixaImportStatusByUf(effectivePreviewUf).then(setLatestCaixaStatus);

      setSummaryBanner({
        type: blockedCaixaUfs.length > 0 && !hasAnySuccess ? 'warning' : 'success',
        text: `Sincronização concluída: ${totalWritten.toLocaleString('pt-BR')} imóveis atualizados e ${totalRemoved.toLocaleString('pt-BR')} encerrados/deduplicados.${
          blockedCaixaUfs.length > 0
            ? ` Atenção: CAIXA bloqueada pelo WAF no servidor em nuvem em ${blockedCaixaUfs.join(', ')} (use o Passo 1-2-3 CAIXA acima).`
            : ''
        }`,
      });
    } finally {
      setIsRunning(false);
    }
  };

  const processCsvFilesUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0 || isRunning || isUploadingCsv) return;

    setIsUploadingCsv(true);
    setSummaryBanner(null);
    setUploadProgressText('Preparando leitura dos arquivos...');

    try {
      // Obtém JWT do gestor logado ou usa x-admin-secret informado
      const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (supabase) {
        try {
          const { data } = await supabase.auth.getSession();
          const token = data?.session?.access_token;
          if (token) authHeaders.Authorization = `Bearer ${token}`;
        } catch {
          // ignore
        }
      }
      if (adminSecret.trim()) {
        authHeaders['x-admin-secret'] = adminSecret.trim();
      }

      if (!authHeaders.Authorization && !authHeaders['x-admin-secret']) {
        setShowSecretInput(true);
        throw new Error(
          'Sessão administrativa necessária. Faça login como gestor da plataforma ou informe a Chave de Operador (ADMIN_SECRET_KEY) no botão "Chave Admin" acima.'
        );
      }

      let grandTotalWritten = 0;
      let grandTotalRemoved = 0;
      const importedUfs = new Set<string>();
      const newStepLogs: StepLog[] = [];

      for (const file of files) {
        setUploadProgressText(`Validando ${file.name}...`);
        const content = await decodeCsvFileSmart(file);

        const validationError = detectInvalidCaixaCsvContent(content);
        if (validationError) {
          throw new Error(`${file.name}: ${validationError}`);
        }

        const detectedHint = extractUfFromFilename(file.name) || effectivePreviewUf || 'SP';
        const parseResult = parseCaixaCsv(content, detectedHint, file.name);
        if (!parseResult.rows || parseResult.rows.length === 0) {
          throw new Error(`${file.name}: Nenhum registro válido de imóvel encontrado no CSV.`);
        }

        const grouped = groupParsedCaixaRowsByUf(parseResult.rows);
        const ufsInFile = Object.keys(grouped);
        if (ufsInFile.length === 0) {
          throw new Error(`${file.name}: Não foi possível identificar a UF dos imóveis neste CSV.`);
        }

        for (const uf of ufsInFile) {
          const ufRows = grouped[uf];
          // Dedup local por source_property_id
          const dedupMap = new Map<string, (typeof ufRows)[number]>();
          for (const row of ufRows) {
            dedupMap.set(row.source_property_id, row);
          }
          const uniqueRows = Array.from(dedupMap.values());
          const allActiveIds = uniqueRows.map((r) => r.source_property_id);
          const totalBatches = Math.max(1, Math.ceil(uniqueRows.length / BATCH_SIZE));

          let ufWritten = 0;
          let ufRemoved = 0;

          for (let b = 0; b < totalBatches; b++) {
            const slice = uniqueRows.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
            const isFinalBatch = b === totalBatches - 1;

            setUploadProgressText(
              `Enviando ${uf} — lote ${b + 1}/${totalBatches} (${Math.min(
                (b + 1) * BATCH_SIZE,
                uniqueRows.length
              ).toLocaleString('pt-BR')}/${uniqueRows.length.toLocaleString('pt-BR')} imóveis)...`
            );

            const resp = await fetch('/api/import-caixa-csv', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                mode: 'batch',
                uf,
                rows: slice,
                isFinalBatch,
                activeSourceIds: isFinalBatch ? allActiveIds : undefined,
                totalRowsInUf: uniqueRows.length,
                invalidRowsInUf: parseResult.invalid_rows_count,
                sourceGeneratedAt: parseResult.metadata.source_generated_at,
                fileHash: parseResult.metadata.source_file_hash,
                fileName: file.name,
                sourceChannel: 'admin-modal-upload',
              }),
            });

            const json = await resp.json().catch(() => ({}));
            if (!resp.ok || !json?.ok) {
              if (resp.status === 401 || resp.status === 403) {
                setShowSecretInput(true);
              }
              throw new Error(json?.error || `Falha HTTP ${resp.status} ao enviar lote da UF ${uf}.`);
            }

            ufWritten += Number(json.upserted || slice.length);
            ufRemoved += Number(json.removed || 0);
          }

          importedUfs.add(uf);
          grandTotalWritten += ufWritten;
          grandTotalRemoved += ufRemoved;

          newStepLogs.push({
            id: `caixa-${uf}`,
            bank: 'CAIXA (CSV)',
            uf,
            state: 'success',
            written: ufWritten,
            removed: ufRemoved,
            message: `${ufWritten.toLocaleString('pt-BR')} imóveis atualizados via ${file.name} (${ufRemoved} removidos).`,
          });
        }
      }

      setStepLogs((prev) => {
        const merged = [...prev];
        for (const nl of newStepLogs) {
          const idx = merged.findIndex((s) => s.id === nl.id);
          if (idx >= 0) merged[idx] = nl;
          else merged.unshift(nl);
        }
        return merged;
      });

      setCaptchaBlockedUfs((prev) => prev.filter((u) => !importedUfs.has(u)));
      clearCatalogCaches();
      (onRefreshCatalog || onSyncCompleted)?.();
      fetchLatestCaixaImportStatusByUf(effectivePreviewUf).then(setLatestCaixaStatus);

      setSummaryBanner({
        type: 'success',
        text: `Importação CAIXA concluída (${Array.from(importedUfs).join(', ')}): ${grandTotalWritten.toLocaleString(
          'pt-BR'
        )} imóveis atualizados e ${grandTotalRemoved.toLocaleString('pt-BR')} encerrados para todos os usuários!`,
      });
    } catch (err: any) {
      setSummaryBanner({
        type: 'warning',
        text: err?.message || 'Não foi possível importar o(s) arquivo(s) CSV da CAIXA.',
      });
    } finally {
      setIsUploadingCsv(false);
      setUploadProgressText('');
      if (multiFileInputRef.current) multiFileInputRef.current.value = '';
    }
  };

  const formatCaixaStatusBadge = (status: string) => {
    switch (status) {
      case 'SUCCESS':
        return { label: 'Atualizado', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
      case 'WAF_BLOCKED':
        return { label: 'Bloqueio WAF (nuvem)', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
      case 'CAPTCHA_BLOCKED':
        return { label: 'CAPTCHA (nuvem)', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
      case 'ERROR':
        return { label: 'Erro na última tentativa', cls: 'bg-red-100 text-red-800 border-red-200' };
      default:
        return { label: status, cls: 'bg-slate-200 text-slate-800 border-slate-300' };
    }
  };

  const innerContent = (
      <div
        className={
          embedded
            ? 'bg-white w-full rounded-3xl border border-slate-200 shadow-sm overflow-hidden flex flex-col'
            : 'bg-white w-full max-w-2xl rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]'
        }
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-2xl flex items-center justify-center text-white shadow-sm"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              <RefreshCw className={`w-5 h-5 ${isRunning || isUploadingCsv ? 'animate-spin' : ''}`} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight">
                Sincronização Unificada &amp; Importação Oficial CAIXA
              </h2>
              <p className="text-xs text-slate-300">
                Área única para importar CSVs oficiais da CAIXA (UF ou Brasil Geral) e sincronizar demais bancos em nuvem.
              </p>
            </div>
          </div>
          {!embedded && onClose && (
            <button
              type="button"
              onClick={onClose}
              disabled={isRunning || isUploadingCsv}
              className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 disabled:opacity-50"
              title="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className={`p-5 sm:p-6 space-y-5 text-xs ${embedded ? '' : 'overflow-y-auto'}`}>
          {/* Painel Principal CAIXA: 3 Passos + Drag & Drop Multi-UF/Nacional */}
          <div className="bg-sky-50/80 border border-sky-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <FileSpreadsheet className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-black text-sky-950 block">
                    Importação Oficial CAIXA — Multi-UF ou Brasil Geral (Lista_imoveis_geral.csv)
                  </span>
                  <p className="text-[11px] text-sky-900 mt-0.5 leading-relaxed">
                    A CAIXA exige sessão de navegador válida para gerar o CSV. Esta tela permanece aberta enquanto você baixa o CSV em outra aba e envia os arquivos aqui:
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSecretInput((v) => !v)}
                className="px-2 py-1 rounded-lg bg-white border border-sky-200 text-sky-800 font-bold text-[10px] flex items-center gap-1 shrink-0 hover:bg-sky-100"
                title="Opcional caso não esteja logado como superadmin no Supabase"
              >
                <KeyRound className="w-3 h-3" />
                <span>Chave Admin</span>
              </button>
            </div>

            {showSecretInput && (
              <div className="bg-white border border-sky-200 rounded-xl p-2.5 flex items-center gap-2">
                <KeyRound className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <input
                  type="password"
                  value={adminSecret}
                  onChange={(e) => handleAdminSecretChange(e.target.value)}
                  placeholder="ADMIN_SECRET_KEY (opcional se já logado como gestor)"
                  className="flex-1 text-xs bg-transparent outline-none text-slate-900"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <a
                href={CAIXA_DOWNLOAD_LIST_PAGE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold shadow-xs"
              >
                <span>1. Baixar CSV na CAIXA (nova aba)</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
              <div className="px-3 py-2 rounded-xl bg-white border border-sky-200 text-slate-700 leading-snug">
                <strong className="text-slate-900 block">2. Escolher UF ou Geral</strong>
                Baixe o CSV no site oficial — esta página não fecha nem sai daqui.
              </div>
              <button
                type="button"
                disabled={isUploadingCsv || isRunning}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  multiFileInputRef.current?.click();
                }}
                className="px-3 py-2 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-left leading-snug font-bold shadow-xs disabled:opacity-50"
              >
                <strong className="block">3. Selecionar CSV salvo</strong>
                <span className="text-[10.5px] font-medium text-sky-100">
                  Clique aqui ou solte na área tracejada abaixo.
                </span>
              </button>
            </div>

            {/* Zona Drag & Drop */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isUploadingCsv && !isRunning) setIsDraggingCsv(true);
              }}
              onDragLeave={() => setIsDraggingCsv(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingCsv(false);
                if (e.dataTransfer.files?.length) {
                  processCsvFilesUpload(e.dataTransfer.files);
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (!isUploadingCsv && !isRunning) multiFileInputRef.current?.click();
              }}
              className={`border-2 border-dashed rounded-2xl p-4 text-center cursor-pointer transition-all ${
                isDraggingCsv
                  ? 'border-sky-600 bg-sky-100/80'
                  : 'border-sky-300 bg-white/90 hover:border-sky-500 hover:bg-white'
              } ${isUploadingCsv || isRunning ? 'opacity-60 pointer-events-none' : ''}`}
            >
              <input
                ref={multiFileInputRef}
                type="file"
                accept=".csv,text/csv"
                multiple
                className="hidden"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    processCsvFilesUpload(e.target.files);
                  }
                }}
              />
              {isUploadingCsv ? (
                <div className="flex flex-col items-center gap-1.5 py-1">
                  <Loader2 className="w-6 h-6 text-sky-600 animate-spin" />
                  <span className="font-black text-sky-950">{uploadProgressText || 'Importando lotes...'}</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1 py-1">
                  <Upload className="w-5 h-5 text-sky-700" />
                  <span className="font-black text-slate-900">
                    Arraste um ou mais CSVs da CAIXA aqui (ou clique para selecionar no computador)
                  </span>
                  <span className="text-[10.5px] text-slate-500">
                    Aceita <code className="font-bold">Lista_imoveis_SP.csv</code>, múltiplas UFs ou{' '}
                    <code className="font-bold">Lista_imoveis_geral.csv</code> (todos os estados de uma vez)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Escopo de UF para Sync em Nuvem */}
          <div className="space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 block">
              1. Escopo Geográfico — Sincronização em Nuvem (Demais Bancos)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isRunning || isUploadingCsv}
                onClick={() => setUfScope('current')}
                className={`p-3 rounded-2xl border text-left transition-all ${
                  ufScope === 'current'
                    ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="font-black block">UF Atual ({defaultUf || 'SP'})</span>
                <span className={`text-[10px] ${ufScope === 'current' ? 'text-slate-300' : 'text-slate-500'}`}>
                  Rápido (~5–15s)
                </span>
              </button>

              <button
                type="button"
                disabled={isRunning || isUploadingCsv}
                onClick={() => setUfScope('main')}
                className={`p-3 rounded-2xl border text-left transition-all ${
                  ufScope === 'main'
                    ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="font-black block">Principais (6 UFs)</span>
                <span className={`text-[10px] ${ufScope === 'main' ? 'text-slate-300' : 'text-slate-500'}`}>
                  SP, RJ, MG, PR, RS, SC
                </span>
              </button>

              <div
                onClick={() => !isRunning && !isUploadingCsv && setUfScope('custom')}
                className={`p-3 rounded-2xl border transition-all cursor-pointer ${
                  ufScope === 'custom'
                    ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="font-black block mb-1">Outra UF</span>
                <select
                  value={customUf}
                  disabled={isRunning || isUploadingCsv}
                  onChange={(e) => {
                    setUfScope('custom');
                    setCustomUf(e.target.value);
                  }}
                  className="w-full rounded-lg px-2 py-1 text-xs font-bold bg-white text-slate-900 border border-slate-300"
                >
                  {ALL_BRAZILIAN_UFS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {latestCaixaStatus && (() => {
              const badge = formatCaixaStatusBadge(latestCaixaStatus.status);
              const activeBaseDate =
                latestCaixaStatus.source_generated_at || latestCaixaStatus.last_success_generated_at || null;
              return (
                <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>CAIXA ({latestCaixaStatus.uf}):</span>
                    <span className={`px-2 py-0.5 rounded-full border font-extrabold text-[10px] ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {activeBaseDate && (
                      <span className="text-slate-700 font-semibold">
                        · Base ativa {activeBaseDate.split('-').reverse().join('/')}
                      </span>
                    )}
                  </span>
                  <span>
                    {new Date(latestCaixaStatus.created_at).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              );
            })()}
          </div>

          {/* Fontes */}
          <div className="space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 block">
              2. Fontes e Leiloeiros para Sincronizar em Nuvem
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {BANK_OPTIONS.map((bank) => {
                const checked = selectedBanks.includes(bank.id);
                return (
                  <label
                    key={bank.id}
                    className={`flex items-start gap-2.5 p-3 rounded-2xl border cursor-pointer transition-all ${
                      checked
                        ? 'bg-emerald-50/70 border-emerald-300 text-slate-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isRunning || isUploadingCsv}
                      onChange={() => toggleBank(bank.id)}
                      className="mt-0.5 rounded accent-emerald-600"
                    />
                    <div>
                      <span className="font-black block">{bank.label}</span>
                      <span className="text-[10px] text-slate-500">{bank.desc}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Progresso */}
          {stepLogs.length > 0 && (
            <div className="space-y-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-600 block">
                Progresso da Execução
              </span>
              <div className="bg-slate-50 border border-slate-200 rounded-2xl divide-y divide-slate-200 max-h-60 overflow-y-auto">
                {stepLogs.map((step) => (
                  <div key={step.id} className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      {step.state === 'running' && (
                        <Loader2 className="w-4 h-4 text-sky-600 animate-spin shrink-0 mt-0.5" />
                      )}
                      {step.state === 'success' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      )}
                      {step.state === 'captcha' && (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      )}
                      {step.state === 'error' && (
                        <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                      )}
                      {step.state === 'pending' && (
                        <span className="w-2 h-2 rounded-full bg-slate-300 shrink-0 mt-1.5 ml-1 mr-1" />
                      )}
                      <div className="min-w-0">
                        <span className="font-black text-slate-900">
                          {step.bank} ({step.uf})
                        </span>
                        <p className="text-[11px] text-slate-600 leading-snug">{step.message}</p>
                      </div>
                    </div>
                    {typeof step.written === 'number' && step.state === 'success' && (
                      <span className="text-[10px] font-black text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                        +{step.written}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {captchaBlockedUfs.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-[11px] text-amber-900">
                <strong className="text-amber-950 block">
                  WAF da CAIXA bloqueou o servidor em nuvem para: {captchaBlockedUfs.join(', ')}
                </strong>
                Use o painel <strong>Importação Oficial CAIXA</strong> no topo deste modal (ou a extensão Chrome / script local) para atualizar estas UFs sem bloqueio.
              </div>
            </div>
          )}

          {summaryBanner && (
            <div
              className={`p-3.5 rounded-2xl border font-bold flex flex-wrap items-center justify-between gap-3 ${
                summaryBanner.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="flex items-start gap-2 flex-1 min-w-[200px]">
                {summaryBanner.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span>{summaryBanner.text}</span>
              </div>
              {summaryBanner.type === 'success' && onGoToCatalog && (
                <button
                  type="button"
                  onClick={onGoToCatalog}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shrink-0"
                >
                  Ir para o Catálogo atualizado
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          {!embedded && onClose ? (
            <button
              type="button"
              onClick={onClose}
              disabled={isRunning || isUploadingCsv}
              className="px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs disabled:opacity-50"
            >
              Fechar
            </button>
          ) : (
            <span className="text-[11px] font-bold text-slate-500">
              Você permanece nesta tela após importar ou sincronizar.
            </span>
          )}

          <button
            type="button"
            onClick={handleRunSync}
            disabled={isRunning || isUploadingCsv || selectedBanks.length === 0}
            className="px-5 py-2.5 rounded-xl text-white font-black text-xs shadow-md flex items-center gap-2 transition-all active:scale-95 disabled:opacity-50"
            style={{
              background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
            }}
          >
            {isRunning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Sincronizando...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>Sincronizar Bancos em Nuvem</span>
              </>
            )}
          </button>
        </div>
      </div>
  );

  if (embedded) {
    return innerContent;
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm p-3 sm:p-4 flex items-center justify-center overflow-y-auto">
      {innerContent}
    </div>
  );
};

export const ManualSyncModal: React.FC<ManualSyncModalProps> = (props) => (
  <UnifiedSyncPanel {...props} embedded={false} />
);
