import React, { useState, useEffect, useMemo } from 'react';
import type { LedgerEntry, Property } from '../types/auction';
import { calculateBenchmarkReturns, formatCurrencyBRL } from '../utils/financial';
import { useTenant } from '../config/tenant';
import { useAuth } from '../config/auth';
import { fetchOfficialBcbRates, type OfficialBcbRates } from '../utils/bcbRatesService';
import { fetchInvestorPortalData, createCapitalCallOrExpense } from '../utils/investorService';
import { formatQuotas, type InvestmentVehicle } from '../utils/quotaEngine';
import {
  Wallet, Plus, Mic, ShieldCheck, TrendingUp, BarChart2,
  Layers, CheckCircle2, Edit3, Trash2, Check, X,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';

interface InvestmentLedgerProps {
  property: Property;
  entries: LedgerEntry[];
  onAddEntry: (entry: Omit<LedgerEntry, 'id'>) => void | Promise<void>;
  onUpdateEntry?: (entry: LedgerEntry) => void | Promise<void>;
  onDeleteEntry?: (entryId: string) => void | Promise<void>;
  onOpenVoiceModal?: () => void;
}

const LEDGER_CATEGORIES: LedgerEntry['category'][] = [
  'Arrematação',
  'Comissão Leiloeiro',
  'ITBI',
  'Escritura & Cartório',
  'Honorários Advocatícios',
  'Mão de Obra Reforma',
  'Materiais Reforma',
  'Desocupação',
  'IPTU / Condomínio',
  'Outros',
];

export const InvestmentLedger: React.FC<InvestmentLedgerProps> = ({
  property,
  entries,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onOpenVoiceModal,
}) => {
  const { tenant } = useTenant();
  const { user } = useAuth();

  const [entryDate, setEntryDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [category, setCategory] = useState<LedgerEntry['category']>('Mão de Obra Reforma');
  const [amount, setAmount] = useState<number>(0);
  const [supplier, setSupplier] = useState('');
  const [description, setDescription] = useState('');

  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{
    date: string;
    category: LedgerEntry['category'];
    supplier: string;
    description: string;
    amount: string;
  }>({
    date: '',
    category: 'Outros',
    supplier: '',
    description: '',
    amount: '0',
  });

  const [bcbRates, setBcbRates] = useState<OfficialBcbRates | null>(null);
  const [vehicles, setVehicles] = useState<InvestmentVehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [cloudExpenses, setCloudExpenses] = useState<LedgerEntry[]>([]);
  const [syncNotice, setSyncNotice] = useState<string>('');

  useEffect(() => {
    let active = true;
    fetchOfficialBcbRates().then((r) => {
      if (active) setBcbRates(r);
    });
    fetchInvestorPortalData(user?.id, user?.isDemoSession, user?.isManager).then((data) => {
      if (!active) return;
      setVehicles(data.vehicles);
      if (!selectedVehicleId && data.vehicles.length > 0) {
        setSelectedVehicleId(data.vehicles[0].id);
      }
      const mapped: LedgerEntry[] = data.ledgerEvents
        .filter((ev) => ev.event_type === 'EXPENSE')
        .map((ev) => ({
          id: ev.id,
          propertyId: ev.vehicle_id,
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
  }, [user?.id, user?.isDemoSession, user?.isManager, selectedVehicleId]);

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

  const totalExpenses = propertyEntries.reduce((acc, curr) => acc + curr.amount, 0);
  const expensePerQuota =
    selectedVehicle && selectedVehicle.total_quotas_issued > 0
      ? totalExpenses / selectedVehicle.total_quotas_issued
      : 0;
  const initialInvested = property.secondAuctionPrice + property.secondAuctionPrice * 0.09;

  const benchmarks = calculateBenchmarkReturns(initialInvested, 10, {
    cdiAnnualPct: bcbRates?.cdiAnnualPct,
    ipcaPlus6AnnualPct: bcbRates?.ipcaPlus6AnnualPct,
  });

  const expectedPropertyProfit = property.estimatedMarketPrice * 0.95 - (initialInvested + property.renovationEstimate);
  const propertyRoi =
    initialInvested + property.renovationEstimate > 0
      ? (expectedPropertyProfit / (initialInvested + property.renovationEstimate)) * 100
      : 0;

  const benchmarkChartData = [
    { name: 'Poupança', ret: benchmarks[0].roiPercent, fill: '#94a3b8' },
    { name: 'CDB 100% CDI', ret: benchmarks[1].roiPercent, fill: '#64748b' },
    { name: 'IPCA + 6%', ret: benchmarks[2].roiPercent, fill: '#334155' },
    { name: 'Ibovespa', ret: benchmarks[3].roiPercent, fill: '#f59e0b' },
    { name: 'Imóvel (Base)', ret: Number(propertyRoi.toFixed(1)), fill: '#f97316' },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amount <= 0 || !description.trim()) return;

    await onAddEntry({
      propertyId: property.id,
      category,
      amount,
      date: entryDate || new Date().toISOString().split('T')[0],
      supplier: supplier.trim() || 'Fornecedor Direto',
      description: description.trim(),
      provenance: 'MANUAL',
    });

    if (selectedVehicle && (user?.isManager || tenant.features.adminSync)) {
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
            category,
            amount,
            date: res.ledgerEvent!.event_date,
            supplier: supplier.trim() || 'Rateio Cotas (Supabase)',
            description: res.ledgerEvent!.description,
            provenance: 'MANUAL',
          },
          ...prev,
        ]);
        setSyncNotice(`Despesa persistida no Livro-Razão de Cotas (${selectedVehicle.name}).`);
        setTimeout(() => setSyncNotice(''), 4000);
      }
    }

    setAmount(0);
    setSupplier('');
    setDescription('');
  };

  const startEdit = (entry: LedgerEntry) => {
    setEditingEntryId(entry.id);
    setEditForm({
      date: entry.date,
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
      category: editForm.category,
      supplier: editForm.supplier.trim() || 'Fornecedor Direto',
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

  return (
    <div className="space-y-6">
      {/* Barra de Vínculo com Operação em Cotas + Benchmark BCB */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <Layers className="w-4 h-4 text-sky-600 shrink-0" />
          <div>
            <span className="font-black text-slate-900 block">
              Livro Caixa exclusivo · {tenant.brandName}
            </span>
            <span className="text-[11px] text-slate-500">
              {selectedVehicle
                ? `${formatQuotas(selectedVehicle.total_quotas_issued, 2)} emitidas · Impacto: ${formatCurrencyBRL(expensePerQuota)} por cota`
                : 'Lançamentos isolados para este tenant e imóvel (editáveis).'}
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
            <option value="">Somente Livro Caixa do Tenant</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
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

      {/* Cards de Métricas do Livro Caixa */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total Lançado (Livro Caixa)</span>
            <span className="text-2xl font-black text-slate-900">{formatCurrencyBRL(totalExpenses)}</span>
            <span className="text-xs text-slate-500 font-medium block mt-0.5">{propertyEntries.length} lançamento(s) registrado(s)</span>
          </div>
          <div className="w-12 h-12 bg-orange-50 rounded-2xl flex items-center justify-center text-orange-600 border border-orange-200">
            <Wallet className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Estimativa Reforma Inicial</span>
            <span className="text-2xl font-black text-slate-800">{formatCurrencyBRL(property.renovationEstimate)}</span>
            <span className={`text-xs font-bold block mt-0.5 ${totalExpenses > property.renovationEstimate ? 'text-red-600' : 'text-emerald-600'}`}>
              {totalExpenses > property.renovationEstimate ? 'Atenção: Orçamento Excedido' : 'Dentro do Orçamento'}
            </span>
          </div>
          <div className="w-12 h-12 bg-emerald-50 rounded-2xl flex items-center justify-center text-emerald-600 border border-emerald-200">
            <TrendingUp className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">ROI Imobiliário vs CDB</span>
            <span className="text-2xl font-black text-emerald-600">+{propertyRoi.toFixed(1)}%</span>
            <span className="text-xs text-slate-500 block mt-0.5">Supera CDB em +{(propertyRoi - benchmarks[1].roiPercent).toFixed(1)}%</span>
          </div>
          <div className="w-12 h-12 bg-sky-50 rounded-2xl flex items-center justify-center text-sky-600 border border-sky-200">
            <BarChart2 className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Formulário de Novo Lançamento e Ativador por Voz */}
      <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center space-x-2">
            <Plus className="w-5 h-5 text-orange-600" />
            <h3 className="font-extrabold text-sm text-slate-900">Novo Lançamento no Livro Caixa</h3>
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
            <label className="font-bold text-slate-600 block mb-1">Categoria:</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as LedgerEntry['category'])}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800"
            >
              {LEDGER_CATEGORIES.map((cat) => (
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
            <label className="font-bold text-slate-600 block mb-1">Fornecedor / Favorecido:</label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="Ex: Cartório / Empreiteiro"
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
                placeholder="Ex: Pagamento 1ª etapa"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800"
              />
              <button
                type="submit"
                className="bg-orange-600 hover:bg-orange-700 text-white font-bold px-4 py-2 rounded-xl text-xs flex-shrink-0"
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
          <span>Histórico do Livro Caixa — {property.title}</span>
          <span className="bg-emerald-100 text-emerald-800 text-[10px] px-2.5 py-0.5 rounded-full flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-600" /> {tenant.brandName} · Editável e Isolado
          </span>
        </div>

        {propertyEntries.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-1">
            <Wallet className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-bold text-slate-700">Nenhum lançamento registrado neste imóvel para {tenant.brandName}.</p>
            <p>Use o formulário acima ou o comando de voz para registrar arrematação, cartório, ITBI ou reforma.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/60 text-slate-500 font-extrabold uppercase tracking-wider text-[10px] border-b border-slate-200">
                  <th className="py-3 px-4">Data</th>
                  <th className="py-3 px-4">Categoria</th>
                  <th className="py-3 px-4">Fornecedor</th>
                  <th className="py-3 px-4">Descrição</th>
                  <th className="py-3 px-4">Origem</th>
                  <th className="py-3 px-4 text-right">Valor</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {propertyEntries.map((e) => {
                  const isCloudQuota = Boolean(selectedVehicleId && e.propertyId === selectedVehicleId);
                  const isEditing = editingEntryId === e.id;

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
                            value={editForm.category}
                            onChange={(ev) =>
                              setEditForm((f) => ({ ...f, category: ev.target.value as LedgerEntry['category'] }))
                            }
                            className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold"
                          >
                            {LEDGER_CATEGORIES.map((cat) => (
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
                        <td className="py-2.5 px-3 text-[10px] text-slate-500">Editando</td>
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
                      <td className="py-3 px-4 font-bold text-orange-600">{e.category}</td>
                      <td className="py-3 px-4">{e.supplier}</td>
                      <td className="py-3 px-4">{e.description}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                            e.provenance === 'VOICE_REGISTERED'
                              ? 'bg-purple-100 text-purple-800'
                              : isCloudQuota
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {e.provenance === 'VOICE_REGISTERED' ? '🎤 VOZ' : isCloudQuota ? 'COTAS' : 'MANUAL'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-black text-slate-900">{formatCurrencyBRL(e.amount)}</td>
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
        <div>
          <h3 className="font-black text-slate-900 text-base">Benchmark de Rendimento vs Mercado Tradicional</h3>
          <p className="text-xs text-slate-500">Comparativo do ROI líquido do investimento imobiliário com aplicações de renda fixa e variável no mesmo período.</p>
        </div>

        <div className="h-64 w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={benchmarkChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fontWeight: 'bold' }} stroke="#64748b" />
              <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} stroke="#64748b" />
              <Tooltip formatter={(value: any) => [`${value}% ROI`, 'Retorno Estimado']} />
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
