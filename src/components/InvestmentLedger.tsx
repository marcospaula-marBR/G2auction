import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { LedgerEntry, LedgerEntryType, Property } from '../types/auction';
import { calculateBenchmarkReturns, formatCurrencyBRL } from '../utils/financial';
import { useTenant } from '../config/tenant';
import { useAuth } from '../config/auth';
import { fetchOfficialBcbRates, type OfficialBcbRates } from '../utils/bcbRatesService';
import { fetchInvestorPortalData, createCapitalCallOrExpense } from '../utils/investorService';
import { formatQuotas, type InvestmentVehicle } from '../utils/quotaEngine';
import {
  LEDGER_INFLOW_CATEGORIES,
  LEDGER_OUTFLOW_CATEGORIES,
  computeLedgerFinancialSummary,
  resolveLedgerEntryType,
  loadPropertyRenovationEstimate,
  savePropertyRenovationEstimate,
} from '../utils/tenantWorkspaceService';
import {
  Wallet, Plus, Mic, ShieldCheck, TrendingUp, BarChart2,
  Layers, CheckCircle2, Edit3, Trash2, Check, X, ArrowDownCircle, ArrowUpCircle,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';

interface InvestmentLedgerProps {
  property: Property;
  entries: LedgerEntry[];
  onAddEntry: (entry: Omit<LedgerEntry, 'id'>) => void | Promise<void>;
  onUpdateEntry?: (entry: LedgerEntry) => void | Promise<void>;
  onDeleteEntry?: (entryId: string) => void | Promise<void>;
  onOpenVoiceModal?: () => void;
  renovationEstimateOverride?: number;
  onUpdateRenovationEstimate?: (nextEstimate: number) => void;
  linkedVehicleIdDefault?: string;
}

export const InvestmentLedger: React.FC<InvestmentLedgerProps> = ({
  property,
  entries,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onOpenVoiceModal,
  renovationEstimateOverride,
  onUpdateRenovationEstimate,
  linkedVehicleIdDefault = '',
}) => {
  const { tenant } = useTenant();
  const { user } = useAuth();

  const [entryDate, setEntryDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [entryType, setEntryType] = useState<LedgerEntryType>('OUTFLOW');
  const [category, setCategory] = useState<LedgerEntry['category']>('Mão de Obra Reforma');
  const [amount, setAmount] = useState<number>(0);
  const [supplier, setSupplier] = useState('');
  const [description, setDescription] = useState('');

  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{
    date: string;
    type: LedgerEntryType;
    category: LedgerEntry['category'];
    supplier: string;
    description: string;
    amount: string;
  }>({
    date: '',
    type: 'OUTFLOW',
    category: 'Outros',
    supplier: '',
    description: '',
    amount: '0',
  });

  // Estimativa de Reforma Editável
  const [localRenovationEstimate, setLocalRenovationEstimate] = useState<number>(() =>
    loadPropertyRenovationEstimate(tenant.id, property.id, property.renovationEstimate || 0)
  );
  const [isEditingRenovationEst, setIsEditingRenovationEst] = useState<boolean>(false);
  const [renovationEstInput, setRenovationEstInput] = useState<string>('');

  useEffect(() => {
    const base =
      renovationEstimateOverride !== undefined
        ? renovationEstimateOverride
        : loadPropertyRenovationEstimate(tenant.id, property.id, property.renovationEstimate || 0);
    setLocalRenovationEstimate(base);
    setIsEditingRenovationEst(false);
  }, [tenant.id, property.id, property.renovationEstimate, renovationEstimateOverride]);

  const activeRenovationEstimate =
    renovationEstimateOverride !== undefined ? renovationEstimateOverride : localRenovationEstimate;

  const [bcbRates, setBcbRates] = useState<OfficialBcbRates | null>(null);
  const [vehicles, setVehicles] = useState<InvestmentVehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(linkedVehicleIdDefault || '');
  const [cloudExpenses, setCloudExpenses] = useState<LedgerEntry[]>([]);
  const [syncNotice, setSyncNotice] = useState<string>('');
  const hasInitializedVehicleRef = useRef<boolean>(false);

  useEffect(() => {
    setSelectedVehicleId(linkedVehicleIdDefault || '');
  }, [linkedVehicleIdDefault, property.id]);

  useEffect(() => {
    let active = true;
    fetchOfficialBcbRates().then((r) => {
      if (active) setBcbRates(r);
    });
    fetchInvestorPortalData(user?.id, user?.isDemoSession, user?.isManager).then((data) => {
      if (!active) return;
      setVehicles(data.vehicles);
      if (!hasInitializedVehicleRef.current && linkedVehicleIdDefault && data.vehicles.some((v) => v.id === linkedVehicleIdDefault)) {
        setSelectedVehicleId(linkedVehicleIdDefault);
        hasInitializedVehicleRef.current = true;
      }
      const mapped: LedgerEntry[] = data.ledgerEvents
        .filter(
          (ev) =>
            ev.event_type === 'EXPENSE' ||
            ev.event_type === 'DISTRIBUTION' ||
            ev.event_type === 'SUBSCRIPTION' ||
            ev.event_type === 'RENT_INCOME' ||
            ev.event_type === 'EXIT_SALE'
        )
        .map((ev) => ({
          id: ev.id,
          propertyId: ev.vehicle_id,
          type:
            ev.event_type === 'SUBSCRIPTION' ||
            ev.event_type === 'DISTRIBUTION' ||
            ev.event_type === 'RENT_INCOME' ||
            ev.event_type === 'EXIT_SALE'
              ? 'INFLOW'
              : 'OUTFLOW',
          category: (ev.category as LedgerEntry['category']) || 'Outros',
          amount: Math.abs(ev.amount_brl),
          date: ev.event_date,
          supplier: 'Rateio Cotas (Supabase)',
          description: ev.description,
          provenance: 'MANUAL',
        }));
      setCloudExpenses(mapped);
    });
    return () => {
      active = false;
    };
  }, [user?.id, user?.isDemoSession, user?.isManager, linkedVehicleIdDefault]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) || null,
    [vehicles, selectedVehicleId]
  );

  const propertyEntries = useMemo(() => {
    const local = entries.filter((e) => e.propertyId === property.id);
    if (!selectedVehicleId) return local;
    const fromVehicle = cloudExpenses.filter((e) => e.propertyId === selectedVehicleId);
    return [...fromVehicle, ...local];
  }, [entries, property.id, selectedVehicleId, cloudExpenses]);

  const summary = useMemo(
    () => computeLedgerFinancialSummary(propertyEntries, activeRenovationEstimate),
    [propertyEntries, activeRenovationEstimate]
  );

  const expensePerQuota =
    selectedVehicle && selectedVehicle.total_quotas_issued > 0
      ? summary.totalOutflows / selectedVehicle.total_quotas_issued
      : 0;

  const initialInvested = property.secondAuctionPrice + property.secondAuctionPrice * 0.09;
  const benchmarks = calculateBenchmarkReturns(initialInvested, 10, {
    cdiAnnualPct: bcbRates?.cdiAnnualPct,
    ipcaPlus6AnnualPct: bcbRates?.ipcaPlus6AnnualPct,
  });

  const projectedProfit = property.estimatedMarketPrice * 0.95 - (initialInvested + activeRenovationEstimate);
  const propertyRoi =
    summary.realizedRoiPct !== null
      ? summary.realizedRoiPct
      : initialInvested + activeRenovationEstimate > 0
      ? (projectedProfit / (initialInvested + activeRenovationEstimate)) * 100
      : 0;

  const benchmarkChartData = [
    { name: 'Poupança', ret: benchmarks[0].roiPercent, fill: '#94a3b8' },
    { name: 'CDB 100% CDI', ret: benchmarks[1].roiPercent, fill: '#64748b' },
    { name: 'IPCA + 6%', ret: benchmarks[2].roiPercent, fill: '#334155' },
    { name: 'Ibovespa', ret: benchmarks[3].roiPercent, fill: '#f59e0b' },
    {
      name: summary.realizedRoiPct !== null ? 'ROI Realizado' : 'Imóvel (Est.)',
      ret: Number(propertyRoi.toFixed(1)),
      fill: '#f97316',
    },
  ];

  const handleEntryTypeSwitch = (nextType: LedgerEntryType) => {
    setEntryType(nextType);
    const list = nextType === 'INFLOW' ? LEDGER_INFLOW_CATEGORIES : LEDGER_OUTFLOW_CATEGORIES;
    if (!list.includes(category)) {
      setCategory(list[0]);
    }
  };

  const handleSaveRenovationEstimate = () => {
    const parsed = Math.max(0, Number(renovationEstInput) || 0);
    const saved = savePropertyRenovationEstimate(tenant.id, property.id, parsed);
    setLocalRenovationEstimate(saved);
    onUpdateRenovationEstimate?.(saved);
    setIsEditingRenovationEst(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amount <= 0 || !description.trim()) return;

    await onAddEntry({
      propertyId: property.id,
      type: entryType,
      category,
      amount,
      date: entryDate || new Date().toISOString().split('T')[0],
      supplier: supplier.trim() || (entryType === 'INFLOW' ? 'Investidor / Comprador' : 'Fornecedor Direto'),
      description: description.trim(),
      provenance: 'MANUAL',
    });

    if (selectedVehicle && entryType === 'OUTFLOW' && (user?.isManager || tenant.features.adminSync)) {
      const res = await createCapitalCallOrExpense({
        vehicle: selectedVehicle,
        kind: 'EXPENSE',
        title: `${category}: ${description.trim()}${supplier.trim() ? ` (${supplier.trim()})` : ''}`,
        amountBrl: amount,
        category,
        createdByUserId: user?.id,
      });
      if (res.ok && res.ledgerEvent) {
        setCloudExpenses((prev) => [
          {
            id: res.ledgerEvent!.id,
            propertyId: selectedVehicle.id,
            type: 'OUTFLOW',
            category,
            amount,
            date: res.ledgerEvent!.event_date,
            supplier: supplier.trim() || 'Rateio Cotas (Supabase)',
            description: res.ledgerEvent!.description,
            provenance: 'MANUAL',
          },
          ...prev,
        ]);
        setSyncNotice(`Saída sincronizada com o Livro-Razão de Cotas (${selectedVehicle.name}).`);
        setTimeout(() => setSyncNotice(''), 4000);
      }
    }

    setAmount(0);
    setSupplier('');
    setDescription('');
  };

  const startEdit = (entry: LedgerEntry) => {
    const resolvedType = resolveLedgerEntryType(entry);
    setEditingEntryId(entry.id);
    setEditForm({
      date: entry.date,
      type: resolvedType,
      category: entry.category,
      supplier: entry.supplier,
      description: entry.description,
      amount: String(entry.amount),
    });
  };

  const handleSaveEdit = async (original: LedgerEntry) => {
    const val = Number(editForm.amount);
    if (!editForm.description.trim() || !Number.isFinite(val) || val <= 0 || !onUpdateEntry) return;
    await onUpdateEntry({
      ...original,
      date: editForm.date || original.date,
      type: editForm.type,
      category: editForm.category,
      supplier: editForm.supplier.trim() || 'Lançamento Direto',
      description: editForm.description.trim(),
      amount: val,
    });
    setEditingEntryId(null);
  };

  const handleDelete = async (entry: LedgerEntry) => {
    if (!onDeleteEntry) return;
    const confirmed = window.confirm(`Excluir o lançamento "${entry.description}" (${formatCurrencyBRL(entry.amount)})?`);
    if (!confirmed) return;
    await onDeleteEntry(entry.id);
  };

  const activeCategoryOptions =
    entryType === 'INFLOW' ? LEDGER_INFLOW_CATEGORIES : LEDGER_OUTFLOW_CATEGORIES;

  return (
    <div className="space-y-6">
      {/* Barra Superior + Vínculo Opcional com Cotas */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <Layers className="w-4 h-4 text-sky-600 shrink-0" />
          <div>
            <span className="font-black text-slate-900 block">
              Livro Caixa do Imóvel · {tenant.brandName}
            </span>
            <span className="text-[11px] text-slate-500">
              {selectedVehicle
                ? `${formatQuotas(selectedVehicle.total_quotas_issued, 2)} emitidas · Saídas/cota: ${formatCurrencyBRL(expensePerQuota)}`
                : 'Lançamentos de Entradas e Saídas exclusivos deste imóvel nesta empresa.'}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {bcbRates && (
            <span className="bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-1 rounded-full font-bold text-[10px]">
              BCB CDI: {bcbRates.cdiAnnualPct.toFixed(2).replace('.', ',')}% a.a.
            </span>
          )}
          <select
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5 font-bold text-slate-800"
          >
            <option value="">Somente Livro Caixa deste imóvel</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                Vincular cotas: {v.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {syncNotice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{syncNotice}</span>
        </div>
      )}

      {/* 4 Cards Auditados: Entradas, Saídas, Saldo, Reforma (Editável) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-emerald-200/80 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">Entradas (+)</span>
            <span className="text-xl font-black text-emerald-700">{formatCurrencyBRL(summary.totalInflows)}</span>
            <span className="text-[11px] text-slate-500 block mt-0.5">
              Aportes: {formatCurrencyBRL(summary.totalCapitalContributed)}
            </span>
          </div>
          <div className="w-11 h-11 bg-emerald-50 rounded-2xl flex items-center justify-center text-emerald-600 border border-emerald-200">
            <ArrowUpCircle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Saídas / Custos (-)</span>
            <span className="text-xl font-black text-slate-900">{formatCurrencyBRL(summary.totalOutflows)}</span>
            <span className="text-[11px] text-slate-500 block mt-0.5">
              {propertyEntries.length} lançamento(s) no extrato
            </span>
          </div>
          <div className="w-11 h-11 bg-orange-50 rounded-2xl flex items-center justify-center text-orange-600 border border-orange-200">
            <ArrowDownCircle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Saldo (Entradas − Saídas)
            </span>
            <span
              className={`text-xl font-black ${
                summary.netBalance >= 0 ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {summary.netBalance >= 0 ? '+' : ''}
              {formatCurrencyBRL(summary.netBalance)}
            </span>
            <span className="text-[11px] text-slate-500 block mt-0.5">
              {summary.realizedRoiPct !== null
                ? `ROI Realizado: ${summary.realizedRoiPct >= 0 ? '+' : ''}${summary.realizedRoiPct.toFixed(1)}%`
                : `ROI Est.: +${propertyRoi.toFixed(1)}%`}
            </span>
          </div>
          <div className="w-11 h-11 bg-sky-50 rounded-2xl flex items-center justify-center text-sky-600 border border-sky-200">
            <Wallet className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm flex flex-col justify-between gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Estimativa Reforma Inicial
              </span>
              {isEditingRenovationEst ? (
                <div className="flex items-center gap-1 mt-1">
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={renovationEstInput}
                    onChange={(e) => setRenovationEstInput(e.target.value)}
                    className="w-28 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-black text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleSaveRenovationEstimate}
                    className="p-1.5 rounded-lg bg-emerald-600 text-white"
                    title="Salvar estimativa"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingRenovationEst(false)}
                    className="p-1.5 rounded-lg bg-slate-200 text-slate-700"
                    title="Cancelar"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-xl font-black text-slate-900">
                    {formatCurrencyBRL(activeRenovationEstimate)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRenovationEstInput(String(activeRenovationEstimate));
                      setIsEditingRenovationEst(true);
                    }}
                    className="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600"
                    title="Editar estimativa inicial de reforma"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
            <div className="w-10 h-10 bg-emerald-50 rounded-2xl flex items-center justify-center text-emerald-600 border border-emerald-200 shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <span
            className={`text-[11px] font-bold ${
              summary.isRenovationOverBudget ? 'text-red-600' : 'text-emerald-700'
            }`}
          >
            Gasto em obra: {formatCurrencyBRL(summary.renovationSpent)} ·{' '}
            {summary.isRenovationOverBudget
              ? 'Excedido'
              : `Saldo: ${formatCurrencyBRL(summary.renovationRemaining)}`}
          </span>
        </div>
      </div>

      {/* Formulário de Novo Lançamento (Entrada ou Saída) */}
      <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center space-x-2">
              <Plus className="w-5 h-5 text-orange-600" />
              <h3 className="font-extrabold text-sm text-slate-900">Novo Lançamento no Livro Caixa</h3>
            </div>
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => handleEntryTypeSwitch('OUTFLOW')}
                className={`px-3 py-1 rounded-lg font-bold transition-all ${
                  entryType === 'OUTFLOW' ? 'bg-orange-600 text-white shadow-2xs' : 'text-slate-600'
                }`}
              >
                Saída (-)
              </button>
              <button
                type="button"
                onClick={() => handleEntryTypeSwitch('INFLOW')}
                className={`px-3 py-1 rounded-lg font-bold transition-all ${
                  entryType === 'INFLOW' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600'
                }`}
              >
                Entrada (+)
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenVoiceModal}
            className="bg-orange-50 hover:bg-orange-100 text-orange-700 text-xs font-bold px-3 py-1.5 rounded-xl border border-orange-200 flex items-center gap-1.5 transition-all shadow-2xs"
          >
            <Mic className="w-4 h-4 text-orange-600 animate-pulse" />
            <span>Lançar por Voz (pt-BR)</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="font-bold text-slate-600 block mb-1">Data:</label>
            <input
              type="date"
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800"
            />
          </div>

          <div>
            <label className="font-bold text-slate-600 block mb-1">
              Categoria ({entryType === 'INFLOW' ? 'Entrada' : 'Saída'}):
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as LedgerEntry['category'])}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800"
            >
              {activeCategoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-slate-600 block mb-1">Valor (R$):</label>
            <input
              required
              type="number"
              min={1}
              step="0.01"
              value={amount || ''}
              onChange={(e) => setAmount(Number(e.target.value))}
              placeholder="Ex: 2300"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-800"
            />
          </div>

          <div>
            <label className="font-bold text-slate-600 block mb-1">
              {entryType === 'INFLOW' ? 'Origem / Pagador:' : 'Fornecedor / Favorecido:'}
            </label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder={entryType === 'INFLOW' ? 'Ex: Investidor / Comprador' : 'Ex: Cartório / Empreiteiro'}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800"
            />
          </div>

          <div>
            <label className="font-bold text-slate-600 block mb-1">Descrição *:</label>
            <div className="flex gap-2">
              <input
                required
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={entryType === 'INFLOW' ? 'Ex: Aporte inicial / Venda' : 'Ex: Pagamento 1ª etapa'}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800"
              />
              <button
                type="submit"
                className={`text-white font-bold px-4 py-2 rounded-xl text-xs flex-shrink-0 ${
                  entryType === 'INFLOW' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-orange-600 hover:bg-orange-700'
                }`}
              >
                Registrar
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Tabela do Livro Caixa */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2 text-xs font-bold text-slate-700">
          <span>Extrato Financeiro — {property.title}</span>
          <span className="bg-emerald-100 text-emerald-800 text-[10px] px-2.5 py-0.5 rounded-full flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-600" /> {tenant.brandName} · Entradas &times; Saídas
          </span>
        </div>

        {propertyEntries.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-1">
            <Wallet className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-bold text-slate-700">Nenhum lançamento registrado neste imóvel.</p>
            <p>Registre aportes, arrematação, cartório, ITBI, reforma, corretagem e venda para acompanhar o saldo real.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/60 text-slate-500 font-extrabold uppercase tracking-wider text-[10px] border-b border-slate-200">
                  <th className="py-3 px-4">Data</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4">Categoria</th>
                  <th className="py-3 px-4">Parte / Favorecido</th>
                  <th className="py-3 px-4">Descrição</th>
                  <th className="py-3 px-4 text-right">Valor</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {propertyEntries.map((e) => {
                  const isCloudQuota = Boolean(selectedVehicleId && e.propertyId === selectedVehicleId);
                  const isEditing = editingEntryId === e.id;
                  const kind = resolveLedgerEntryType(e);
                  const editCats =
                    editForm.type === 'INFLOW' ? LEDGER_INFLOW_CATEGORIES : LEDGER_OUTFLOW_CATEGORIES;

                  if (isEditing) {
                    return (
                      <tr key={e.id} className="bg-amber-50/70">
                        <td className="py-2.5 px-3">
                          <input
                            type="date"
                            value={editForm.date}
                            onChange={(ev) => setEditForm((f) => ({ ...f, date: ev.target.value }))}
                            className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            value={editForm.type}
                            onChange={(ev) => {
                              const nextType = ev.target.value as LedgerEntryType;
                              const nextList =
                                nextType === 'INFLOW' ? LEDGER_INFLOW_CATEGORIES : LEDGER_OUTFLOW_CATEGORIES;
                              setEditForm((f) => ({
                                ...f,
                                type: nextType,
                                category: nextList.includes(f.category) ? f.category : nextList[0],
                              }));
                            }}
                            className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold"
                          >
                            <option value="OUTFLOW">Saída (-)</option>
                            <option value="INFLOW">Entrada (+)</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            value={editForm.category}
                            onChange={(ev) =>
                              setEditForm((f) => ({ ...f, category: ev.target.value as LedgerEntry['category'] }))
                            }
                            className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold"
                          >
                            {editCats.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            value={editForm.supplier}
                            onChange={(ev) => setEditForm((f) => ({ ...f, supplier: ev.target.value }))}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            value={editForm.description}
                            onChange={(ev) => setEditForm((f) => ({ ...f, description: ev.target.value }))}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            min={1}
                            step="0.01"
                            value={editForm.amount}
                            onChange={(ev) => setEditForm((f) => ({ ...f, amount: ev.target.value }))}
                            className="w-24 bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-black text-right"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(e)}
                            className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                            title="Salvar"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingEntryId(null)}
                            className="p-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800"
                            title="Cancelar"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={e.id} className="hover:bg-slate-50 font-medium">
                      <td className="py-3 px-4 font-bold text-slate-900">{e.date}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                            kind === 'INFLOW'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-orange-100 text-orange-800'
                          }`}
                        >
                          {kind === 'INFLOW' ? 'ENTRADA (+)' : 'SAÍDA (-)'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-800">{e.category}</td>
                      <td className="py-3 px-4">{e.supplier}</td>
                      <td className="py-3 px-4">{e.description}</td>
                      <td
                        className={`py-3 px-4 text-right font-black ${
                          kind === 'INFLOW' ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {kind === 'INFLOW' ? '+' : '-'} {formatCurrencyBRL(e.amount)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {!isCloudQuota && (onUpdateEntry || onDeleteEntry) ? (
                          <div className="inline-flex items-center gap-1">
                            {onUpdateEntry && (
                              <button
                                type="button"
                                onClick={() => startEdit(e)}
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                                title="Editar lançamento"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {onDeleteEntry && (
                              <button
                                type="button"
                                onClick={() => handleDelete(e)}
                                className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700"
                                title="Excluir lançamento"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400">Rateio</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Benchmark Financeiro Comparativo */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
              <BarChart2 className="w-4 h-4 text-sky-600" />
              <span>Benchmark de Rendimento vs Mercado Tradicional</span>
            </h3>
            <p className="text-xs text-slate-500">
              Comparativo do retorno da operação imobiliária com aplicações de renda fixa e variável no mesmo período.
            </p>
          </div>
        </div>

        <div className="h-64 w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={benchmarkChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fontWeight: 'bold' }} stroke="#64748b" />
              <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} stroke="#64748b" />
              <Tooltip formatter={(value: any) => [`${value}% ROI`, 'Retorno']} />
              <Bar dataKey="ret" radius={[8, 8, 0, 0]}>
                {benchmarkChartData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
