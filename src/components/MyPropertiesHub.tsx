import React, { useState, useEffect, useMemo } from 'react';
import type {
  LedgerEntry,
  ManagedPropertyRecord,
  ManagedPropertyStatus,
  Property,
  PropertyProposalNote,
} from '../types/auction';
import { useTenant } from '../config/tenant';
import { useAuth } from '../config/auth';
import { useFavorites } from '../config/favorites';
import { fetchFreshFavoriteProperties } from '../utils/favoritesService';
import { adaptCatalogItemToProperty } from '../utils/propertyAdapter';
import { formatCurrencyBRL } from '../utils/financial';
import {
  computeLedgerFinancialSummary,
  loadManagedProperties,
  saveManagedProperty,
  deleteManagedProperty,
  loadPropertyProposals,
  savePropertyProposal,
  deletePropertyProposal,
} from '../utils/tenantWorkspaceService';
import { InvestmentLedger } from './InvestmentLedger';
import { RenovationManager } from './RenovationManager';
import {
  Building2, Plus, ArrowLeft, Wallet, Wrench, FileText,
  Trash2, Edit3, Check, X, Heart, MapPin, Landmark, ClipboardList,
} from 'lucide-react';

interface MyPropertiesHubProps {
  catalogProperties: Property[];
  selectedCatalogProperty?: Property;
  ledgerEntries: LedgerEntry[];
  onAddLedgerEntry: (entry: Omit<LedgerEntry, 'id'>) => void | Promise<void>;
  onUpdateLedgerEntry: (entry: LedgerEntry) => void | Promise<void>;
  onDeleteLedgerEntry: (entryId: string) => void | Promise<void>;
  onOpenVoiceModal?: () => void;
  initialOpenPropertyId?: string | null;
}

const STATUS_META: Record<ManagedPropertyStatus, { label: string; cls: string }> = {
  EM_ANALISE: { label: 'Em Análise', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  ARREMATADO: { label: 'Arrematado', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  EM_REFORMA: { label: 'Em Reforma', cls: 'bg-orange-100 text-orange-800 border-orange-200' },
  A_VENDA: { label: 'À Venda', cls: 'bg-sky-100 text-sky-800 border-sky-200' },
  VENDIDO: { label: 'Vendido', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
};

function managedRecordToPropertyAdapter(rec: ManagedPropertyRecord): Property {
  return {
    id: rec.id,
    code: rec.sourcePropertyId || rec.id,
    title: rec.title,
    description: rec.notes || rec.title,
    category: 'Apartamento',
    address: {
      street: rec.address,
      number: '',
      neighborhood: rec.neighborhood || '',
      city: rec.city,
      state: rec.state,
      zip: '',
      lat: -23.5505,
      lng: -46.6333,
    },
    acquisitionType: 'Venda Direta Banco',
    occupancyStatus: 'Desconhecido',
    appraisalValue: rec.appraisalValue || rec.acquisitionPrice,
    firstAuctionPrice: rec.appraisalValue || rec.acquisitionPrice,
    firstAuctionDate: rec.auctionDate || rec.createdAt.split('T')[0],
    secondAuctionPrice: rec.acquisitionPrice,
    secondAuctionDate: rec.auctionDate || rec.createdAt.split('T')[0],
    estimatedMarketPrice: rec.estimatedMarketPrice || rec.appraisalValue || rec.acquisitionPrice,
    askingPricePerM2Range: [0, 0],
    estimatedMarketPricePerM2: 0,
    acquisitionPricePerM2: 0,
    apparentDiscountPercentage: 0,
    area: 0,
    bedrooms: 0,
    bathrooms: 0,
    parkingSpaces: 0,
    auctioneerName: rec.bankName || 'Leilão',
    auctioneerSite: '',
    isAuctioneerVerified: true,
    bankName: rec.bankName || 'Leilão',
    debts: { iptu: 0, condominium: 0, legalDebts: 0, utilityDebts: 0, isBuyerResponsible: false },
    opportunityScore: 80,
    riskScore: 30,
    liquidityScore: 75,
    locationScore: 75,
    legalComplexityScore: 30,
    renovationEstimate: rec.renovationEstimate,
    safetyIndex: { level: 'Risco Moderado', score: 7, recentIncidentsCount: 0, summary: '', provenance: 'REQUER VALIDAÇÃO' },
    floodRisk: { level: 'Mínimo', distanceToRiskZoneMeters: 1000, summary: '' },
    noiseIndex: { level: 'Moderado', sources: [], summary: '' },
    urbanAmenities: { walkabilityScore: 70, schoolsNearby: 0, hospitalsNearby: 0, supermarketsNearby: 0, publicTransportNearby: 0 },
    newsIntelligence: [],
    comparables: [],
    images: rec.imageUrl ? [rec.imageUrl] : [],
    editalUrl: '',
    matriculaUrl: '',
    lifecycleStep: 1,
    isFinancable: false,
    minDownPaymentPercentage: 20,
  };
}

export const MyPropertiesHub: React.FC<MyPropertiesHubProps> = ({
  catalogProperties,
  selectedCatalogProperty,
  ledgerEntries,
  onAddLedgerEntry,
  onUpdateLedgerEntry,
  onDeleteLedgerEntry,
  onOpenVoiceModal,
  initialOpenPropertyId,
}) => {
  const { tenant } = useTenant();
  const { user } = useAuth();
  const { favorites } = useFavorites();

  const [managedList, setManagedList] = useState<ManagedPropertyRecord[]>(() =>
    loadManagedProperties(tenant.id)
  );
  const [activePropertyId, setActivePropertyId] = useState<string | null>(initialOpenPropertyId || null);
  const [dossierTab, setDossierTab] = useState<'resumo' | 'caixa' | 'obra' | 'propostas'>('resumo');

  // Novo imóvel manual
  const [showNewForm, setShowNewForm] = useState<boolean>(false);
  const [showFavoritesPicker, setShowFavoritesPicker] = useState<boolean>(false);
  const [favoriteProps, setFavoriteProps] = useState<Property[]>([]);
  const [newForm, setNewForm] = useState({
    title: '',
    address: '',
    city: '',
    state: 'SP',
    status: 'ARREMATADO' as ManagedPropertyStatus,
    acquisitionPrice: '',
    appraisalValue: '',
    estimatedMarketPrice: '',
    renovationEstimate: '0',
    notes: '',
  });

  // Edição rápida dos dados na ficha
  const [isEditingMeta, setIsEditingMeta] = useState<boolean>(false);
  const [metaForm, setMetaForm] = useState({
    title: '',
    address: '',
    city: '',
    state: 'SP',
    acquisitionPrice: '0',
    appraisalValue: '0',
    estimatedMarketPrice: '0',
    renovationEstimate: '0',
    notes: '',
  });

  // Propostas & Histórico
  const [proposals, setProposals] = useState<PropertyProposalNote[]>([]);
  const [proposalForm, setProposalForm] = useState({
    date: new Date().toISOString().split('T')[0],
    kind: 'PROPOSTA' as PropertyProposalNote['kind'],
    title: '',
    amount: '',
    counterparty: '',
    status: 'ABERTA' as NonNullable<PropertyProposalNote['status']>,
    details: '',
  });

  useEffect(() => {
    setManagedList(loadManagedProperties(tenant.id));
    setActivePropertyId(initialOpenPropertyId || null);
  }, [tenant.id, initialOpenPropertyId]);

  useEffect(() => {
    if (!showFavoritesPicker) return;
    if (favorites.length === 0) {
      setFavoriteProps([]);
      return;
    }
    fetchFreshFavoriteProperties(favorites).then((rows) => {
      setFavoriteProps(rows.map((r, i) => adaptCatalogItemToProperty(r, i)));
    });
  }, [showFavoritesPicker, favorites]);

  const activeRecord = useMemo(
    () => managedList.find((m) => m.id === activePropertyId) || null,
    [managedList, activePropertyId]
  );

  useEffect(() => {
    if (!activeRecord) {
      setProposals([]);
      return;
    }
    setProposals(loadPropertyProposals(tenant.id, activeRecord.id));
    setIsEditingMeta(false);
  }, [tenant.id, activeRecord?.id]);

  const portfolioTotals = useMemo(() => {
    let totalInflows = 0;
    let totalOutflows = 0;
    for (const prop of managedList) {
      const propEntries = ledgerEntries.filter((e) => e.propertyId === prop.id);
      const s = computeLedgerFinancialSummary(propEntries, prop.renovationEstimate);
      totalInflows += s.totalInflows;
      totalOutflows += s.totalOutflows;
    }
    return {
      count: managedList.length,
      totalInflows,
      totalOutflows,
      netBalance: totalInflows - totalOutflows,
    };
  }, [managedList, ledgerEntries]);

  const handleCreateManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newForm.title.trim() || !newForm.city.trim()) return;
    const now = new Date().toISOString();
    const record: ManagedPropertyRecord = {
      id: `mprop-${Date.now()}`,
      tenantId: tenant.id,
      title: newForm.title.trim(),
      address: newForm.address.trim() || newForm.city.trim(),
      city: newForm.city.trim(),
      state: newForm.state.trim().toUpperCase().slice(0, 2) || 'SP',
      status: newForm.status,
      acquisitionPrice: Math.max(0, Number(newForm.acquisitionPrice) || 0),
      appraisalValue: Math.max(0, Number(newForm.appraisalValue) || 0),
      estimatedMarketPrice: Math.max(0, Number(newForm.estimatedMarketPrice) || 0),
      renovationEstimate: Math.max(0, Number(newForm.renovationEstimate) || 0),
      notes: newForm.notes.trim(),
      createdAt: now,
      updatedAt: now,
    };
    const next = saveManagedProperty(tenant.id, record);
    setManagedList(next);
    setNewForm({
      title: '',
      address: '',
      city: '',
      state: 'SP',
      status: 'ARREMATADO',
      acquisitionPrice: '',
      appraisalValue: '',
      estimatedMarketPrice: '',
      renovationEstimate: '0',
      notes: '',
    });
    setShowNewForm(false);
    setActivePropertyId(record.id);
    setDossierTab('resumo');
  };

  const handleImportCatalogProperty = (prop: Property) => {
    const existing = managedList.find((m) => m.id === prop.id || m.sourcePropertyId === prop.id);
    if (existing) {
      setShowFavoritesPicker(false);
      setActivePropertyId(existing.id);
      setDossierTab('resumo');
      return;
    }
    const now = new Date().toISOString();
    const record: ManagedPropertyRecord = {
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
    };
    const next = saveManagedProperty(tenant.id, record);
    setManagedList(next);
    setShowFavoritesPicker(false);
    setActivePropertyId(record.id);
    setDossierTab('resumo');
  };

  const handleDeleteProperty = (rec: ManagedPropertyRecord) => {
    const confirmed = window.confirm(`Remover "${rec.title}" da lista de Meus Imóveis em ${tenant.brandName}?`);
    if (!confirmed) return;
    const next = deleteManagedProperty(tenant.id, rec.id);
    setManagedList(next);
    if (activePropertyId === rec.id) setActivePropertyId(null);
  };

  const handleUpdateRecordPatch = (patch: Partial<ManagedPropertyRecord>) => {
    if (!activeRecord) return;
    const nextRec: ManagedPropertyRecord = { ...activeRecord, ...patch };
    const next = saveManagedProperty(tenant.id, nextRec);
    setManagedList(next);
  };

  const importableList = useMemo(() => {
    const seen = new Set<string>();
    const combined: Property[] = [];
    for (const p of [...favoriteProps, ...(selectedCatalogProperty ? [selectedCatalogProperty] : []), ...catalogProperties.slice(0, 6)]) {
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      combined.push(p);
    }
    return combined;
  }, [favoriteProps, selectedCatalogProperty, catalogProperties]);

  // =========================================================================
  // VISÃO FICHA COMPLETA DO IMÓVEL SELECIONADO
  // =========================================================================
  if (activeRecord) {
    const adaptedProp = managedRecordToPropertyAdapter(activeRecord);
    const propEntries = ledgerEntries.filter((e) => e.propertyId === activeRecord.id);
    const fin = computeLedgerFinancialSummary(propEntries, activeRecord.renovationEstimate);
    const stMeta = STATUS_META[activeRecord.status];

    return (
      <div className="space-y-5">
        {/* Topo da Ficha */}
        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setActivePropertyId(null)}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar para Meus Imóveis</span>
            </button>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-500">Status da Operação:</span>
              <select
                value={activeRecord.status}
                onChange={(e) => handleUpdateRecordPatch({ status: e.target.value as ManagedPropertyStatus })}
                className={`px-3 py-1.5 rounded-xl border font-black ${stMeta.cls}`}
              >
                {Object.entries(STATUS_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div>
              <h2 className="text-lg sm:text-xl font-black text-slate-900">{activeRecord.title}</h2>
              <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                <MapPin className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span>{activeRecord.address} — {activeRecord.city}/{activeRecord.state}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Entradas</span>
                <strong className="text-emerald-700 font-black">{formatCurrencyBRL(fin.totalInflows)}</strong>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Saídas</span>
                <strong className="text-slate-900 font-black">{formatCurrencyBRL(fin.totalOutflows)}</strong>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Saldo</span>
                <strong className={`font-black ${fin.netBalance >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                  {formatCurrencyBRL(fin.netBalance)}
                </strong>
              </div>
            </div>
          </div>

          {/* Sub-abas da Ficha */}
          <div className="flex flex-wrap gap-1.5 pt-2">
            {[
              { id: 'resumo', label: 'Resumo & Dados', icon: Building2 },
              { id: 'caixa', label: `Livro Caixa (${propEntries.length})`, icon: Wallet },
              { id: 'obra', label: 'Obra & Fotos', icon: Wrench },
              { id: 'propostas', label: `Propostas & Histórico (${proposals.length})`, icon: ClipboardList },
            ].map((t) => {
              const Icon = t.icon;
              const active = dossierTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDossierTab(t.id as typeof dossierTab)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
                    active ? 'text-white shadow-2xs' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                  style={active ? { backgroundColor: tenant.primaryColor } : undefined}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-aba 1: Resumo & Edição dos Dados da Ficha */}
        {dossierTab === 'resumo' && (
          <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-5 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-black text-slate-900 text-sm">Ficha Técnica &amp; Parâmetros do Imóvel</h3>
              {!isEditingMeta && (
                <button
                  type="button"
                  onClick={() => {
                    setMetaForm({
                      title: activeRecord.title,
                      address: activeRecord.address,
                      city: activeRecord.city,
                      state: activeRecord.state,
                      acquisitionPrice: String(activeRecord.acquisitionPrice),
                      appraisalValue: String(activeRecord.appraisalValue),
                      estimatedMarketPrice: String(activeRecord.estimatedMarketPrice),
                      renovationEstimate: String(activeRecord.renovationEstimate),
                      notes: activeRecord.notes || '',
                    });
                    setIsEditingMeta(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold flex items-center gap-1"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Editar Ficha
                </button>
              )}
            </div>

            {isEditingMeta ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="font-bold text-slate-700 block">Título do Imóvel *</label>
                  <input
                    type="text"
                    value={metaForm.title}
                    onChange={(e) => setMetaForm((f) => ({ ...f, title: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Estimativa de Reforma (R$)</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={metaForm.renovationEstimate}
                    onChange={(e) => setMetaForm((f) => ({ ...f, renovationEstimate: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-black"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Endereço</label>
                  <input
                    type="text"
                    value={metaForm.address}
                    onChange={(e) => setMetaForm((f) => ({ ...f, address: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Cidade</label>
                  <input
                    type="text"
                    value={metaForm.city}
                    onChange={(e) => setMetaForm((f) => ({ ...f, city: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">UF</label>
                  <input
                    type="text"
                    maxLength={2}
                    value={metaForm.state}
                    onChange={(e) => setMetaForm((f) => ({ ...f, state: e.target.value.toUpperCase() }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 uppercase font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Valor de Arrematação (R$)</label>
                  <input
                    type="number"
                    min={0}
                    value={metaForm.acquisitionPrice}
                    onChange={(e) => setMetaForm((f) => ({ ...f, acquisitionPrice: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Avaliação / Mercado (R$)</label>
                  <input
                    type="number"
                    min={0}
                    value={metaForm.estimatedMarketPrice}
                    onChange={(e) => setMetaForm((f) => ({ ...f, estimatedMarketPrice: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label className="font-bold text-slate-700 block">Anotações Gerais</label>
                  <textarea
                    rows={2}
                    value={metaForm.notes}
                    onChange={(e) => setMetaForm((f) => ({ ...f, notes: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"
                  />
                </div>
                <div className="sm:col-span-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleUpdateRecordPatch({
                        title: metaForm.title.trim() || activeRecord.title,
                        address: metaForm.address.trim() || activeRecord.address,
                        city: metaForm.city.trim() || activeRecord.city,
                        state: metaForm.state.trim().toUpperCase().slice(0, 2) || activeRecord.state,
                        acquisitionPrice: Math.max(0, Number(metaForm.acquisitionPrice) || 0),
                        estimatedMarketPrice: Math.max(0, Number(metaForm.estimatedMarketPrice) || 0),
                        renovationEstimate: Math.max(0, Number(metaForm.renovationEstimate) || 0),
                        notes: metaForm.notes.trim(),
                      });
                      setIsEditingMeta(false);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" /> Salvar Ficha
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingMeta(false)}
                    className="px-4 py-2 rounded-xl bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" /> Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Valor Arrematado</span>
                  <strong className="text-sm font-black text-slate-900">{formatCurrencyBRL(activeRecord.acquisitionPrice)}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Venda Estimada</span>
                  <strong className="text-sm font-black text-emerald-700">{formatCurrencyBRL(activeRecord.estimatedMarketPrice)}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Orçamento de Reforma</span>
                  <strong className="text-sm font-black text-orange-600">{formatCurrencyBRL(activeRecord.renovationEstimate)}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Gasto Real em Obra</span>
                  <strong className="text-sm font-black text-slate-900">{formatCurrencyBRL(fin.renovationSpent)}</strong>
                </div>
                {activeRecord.notes && (
                  <div className="col-span-2 sm:col-span-4 p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 text-amber-950">
                    <strong className="block mb-0.5">Observações do Imóvel:</strong>
                    <span>{activeRecord.notes}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Sub-aba 2: Livro Caixa específico deste imóvel */}
        {dossierTab === 'caixa' && (
          <InvestmentLedger
            property={adaptedProp}
            entries={ledgerEntries}
            onAddEntry={onAddLedgerEntry}
            onUpdateEntry={onUpdateLedgerEntry}
            onDeleteEntry={onDeleteLedgerEntry}
            onOpenVoiceModal={onOpenVoiceModal}
            renovationEstimateOverride={activeRecord.renovationEstimate}
            onUpdateRenovationEstimate={(val) => handleUpdateRecordPatch({ renovationEstimate: val })}
            linkedVehicleIdDefault={activeRecord.linkedVehicleId}
          />
        )}

        {/* Sub-aba 3: Campo & Obra específico deste imóvel */}
        {dossierTab === 'obra' && <RenovationManager property={adaptedProp} />}

        {/* Sub-aba 4: Propostas, Lances & Histórico */}
        {dossierTab === 'propostas' && (
          <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-5 text-xs">
            <div>
              <h3 className="font-black text-slate-900 text-sm">Propostas de Compra/Venda, Lances e Histórico</h3>
              <p className="text-slate-500 text-[11px] mt-0.5">
                Registre lances realizados, propostas recebidas na revenda, vistorias e marcos jurídicos de {activeRecord.title}.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!proposalForm.title.trim()) return;
                const next = savePropertyProposal(tenant.id, activeRecord.id, {
                  date: proposalForm.date,
                  kind: proposalForm.kind,
                  title: proposalForm.title.trim(),
                  amount: proposalForm.amount ? Number(proposalForm.amount) : undefined,
                  counterparty: proposalForm.counterparty.trim() || undefined,
                  status: proposalForm.status,
                  details: proposalForm.details.trim() || undefined,
                });
                setProposals(next);
                setProposalForm((f) => ({ ...f, title: '', amount: '', counterparty: '', details: '' }));
              }}
              className="bg-slate-50 border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="font-bold text-slate-700 block mb-1">Data</label>
                <input
                  type="date"
                  value={proposalForm.date}
                  onChange={(e) => setProposalForm((f) => ({ ...f, date: e.target.value }))}
                  className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Tipo</label>
                <select
                  value={proposalForm.kind}
                  onChange={(e) =>
                    setProposalForm((f) => ({ ...f, kind: e.target.value as PropertyProposalNote['kind'] }))
                  }
                  className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                >
                  <option value="PROPOSTA">Proposta Recebida</option>
                  <option value="LANCE">Lance em Leilão</option>
                  <option value="VISTORIA">Vistoria / Desocupação</option>
                  <option value="JURIDICO">Marco Jurídico / Matrícula</option>
                  <option value="OBSERVACAO">Observação</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Título / Resumo *</label>
                <input
                  required
                  type="text"
                  value={proposalForm.title}
                  onChange={(e) => setProposalForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="Ex: Proposta de compra à vista / Registro da carta"
                  className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-medium"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Valor (R$, opcional)</label>
                <input
                  type="number"
                  min={0}
                  value={proposalForm.amount}
                  onChange={(e) => setProposalForm((f) => ({ ...f, amount: e.target.value }))}
                  placeholder="0"
                  className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-bold"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Interessado / Corretor / Cartório</label>
                <input
                  type="text"
                  value={proposalForm.counterparty}
                  onChange={(e) => setProposalForm((f) => ({ ...f, counterparty: e.target.value }))}
                  placeholder="Ex: Imobiliária XPTO / 4º CRI"
                  className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Detalhes</label>
                <input
                  type="text"
                  value={proposalForm.details}
                  onChange={(e) => setProposalForm((f) => ({ ...f, details: e.target.value }))}
                  placeholder="Condições de pagamento, prazos..."
                  className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-white font-black"
                style={{ backgroundColor: tenant.primaryColor }}
              >
                Registrar Evento
              </button>
            </form>

            {proposals.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                Nenhum registro de proposta ou histórico adicionado ainda para este imóvel.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                {proposals.map((item) => (
                  <div key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-500">{item.date}</span>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {item.kind}
                        </span>
                        <span className="font-black text-slate-900">{item.title}</span>
                      </div>
                      {(item.counterparty || item.details) && (
                        <p className="text-[11px] text-slate-500">
                          {item.counterparty ? `Parte: ${item.counterparty}` : ''}
                          {item.counterparty && item.details ? ' · ' : ''}
                          {item.details || ''}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      {typeof item.amount === 'number' && item.amount > 0 && (
                        <strong className="font-black text-emerald-700">{formatCurrencyBRL(item.amount)}</strong>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setProposals(deletePropertyProposal(tenant.id, activeRecord.id, item.id))
                        }
                        className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700"
                        title="Excluir registro"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VISÃO LISTA: MEUS IMÓVEIS DA EMPRESA
  // =========================================================================
  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <span
              className="text-[10px] font-black uppercase tracking-wider text-white px-2.5 py-1 rounded-full inline-block mb-1.5"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              Gestão Pós-Arrematação · {tenant.brandName}
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900">
              Meus Imóveis (Livro Caixa, Obra, Propostas &amp; Histórico)
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Centralize a ficha completa de cada imóvel arrematado ou em estudo por {user?.name || 'sua equipe'} nesta empresa.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setShowFavoritesPicker((v) => !v);
                setShowNewForm(false);
              }}
              className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5"
            >
              <Heart className="w-3.5 h-3.5 text-rose-400" />
              <span>Importar dos Favoritos / Catálogo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNewForm((v) => !v);
                setShowFavoritesPicker(false);
              }}
              className="px-4 py-2.5 rounded-xl text-white font-black text-xs flex items-center gap-1.5 shadow-xs"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              <Plus className="w-4 h-4" />
              <span>Cadastrar Imóvel</span>
            </button>
          </div>
        </div>

        {/* KPIs Consolidados */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Imóveis em Ficha</span>
            <strong className="text-lg font-black text-slate-900">{portfolioTotals.count}</strong>
          </div>
          <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Entradas Totais</span>
            <strong className="text-lg font-black text-emerald-700">{formatCurrencyBRL(portfolioTotals.totalInflows)}</strong>
          </div>
          <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Saídas / Custos</span>
            <strong className="text-lg font-black text-slate-900">{formatCurrencyBRL(portfolioTotals.totalOutflows)}</strong>
          </div>
          <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Saldo Consolidado</span>
            <strong className={`text-lg font-black ${portfolioTotals.netBalance >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
              {formatCurrencyBRL(portfolioTotals.netBalance)}
            </strong>
          </div>
        </div>
      </div>

      {/* Seletor rápido de Favoritos / Catálogo */}
      {showFavoritesPicker && (
        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-black text-slate-900">Selecione um imóvel favoritado ou recente para criar ficha em Meus Imóveis</h3>
            <button type="button" onClick={() => setShowFavoritesPicker(false)} className="text-slate-500 font-bold">
              Fechar
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto">
            {importableList.map((prop) => (
              <div
                key={prop.id}
                className="p-3 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <span className="font-black text-slate-900 block truncate">{prop.title}</span>
                  <span className="text-[11px] text-slate-500 block">
                    {prop.address.city}/{prop.address.state} · {formatCurrencyBRL(prop.secondAuctionPrice)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleImportCatalogProperty(prop)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shrink-0"
                >
                  Criar Ficha
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Formulário Manual */}
      {showNewForm && (
        <form
          onSubmit={handleCreateManual}
          className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <div className="sm:col-span-2 space-y-1">
            <label className="font-bold text-slate-700 block">Nome / Identificação do Imóvel *</label>
            <input
              required
              type="text"
              value={newForm.title}
              onChange={(e) => setNewForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Ex: Apto 42 Ed. Paulista — Praça da República"
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div className="space-y-1">
            <label className="font-bold text-slate-700 block">Cidade *</label>
            <input
              required
              type="text"
              value={newForm.city}
              onChange={(e) => setNewForm((f) => ({ ...f, city: e.target.value }))}
              placeholder="São Paulo"
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div className="space-y-1">
            <label className="font-bold text-slate-700 block">UF</label>
            <input
              type="text"
              maxLength={2}
              value={newForm.state}
              onChange={(e) => setNewForm((f) => ({ ...f, state: e.target.value.toUpperCase() }))}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold uppercase"
            />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="font-bold text-slate-700 block">Endereço Completo</label>
            <input
              type="text"
              value={newForm.address}
              onChange={(e) => setNewForm((f) => ({ ...f, address: e.target.value }))}
              placeholder="Rua, número e complemento"
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="font-bold text-slate-700 block">Valor Arrematado (R$)</label>
            <input
              type="number"
              min={0}
              value={newForm.acquisitionPrice}
              onChange={(e) => setNewForm((f) => ({ ...f, acquisitionPrice: e.target.value }))}
              placeholder="250000"
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div className="space-y-1">
            <label className="font-bold text-slate-700 block">Estimativa de Reforma (R$)</label>
            <input
              type="number"
              min={0}
              value={newForm.renovationEstimate}
              onChange={(e) => setNewForm((f) => ({ ...f, renovationEstimate: e.target.value }))}
              placeholder="0"
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div className="sm:col-span-4 flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-4 py-2 rounded-xl bg-slate-200 text-slate-800 font-bold"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl text-white font-black"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              Salvar e Abrir Ficha
            </button>
          </div>
        </form>
      )}

      {/* Lista de Imóveis em Gestão */}
      {managedList.length === 0 ? (
        <div className="bg-white p-10 rounded-3xl border border-slate-200 text-center space-y-3">
          <Landmark className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="font-black text-slate-800 text-base">
            Nenhum imóvel adicionado em Meus Imóveis ({tenant.brandName})
          </h3>
          <p className="text-xs text-slate-500 max-w-lg mx-auto">
            Cada empresa mantém sua própria carteira isolada de imóveis arrematados ou em acompanhamento, com Livro Caixa (Entradas e Saídas), cronograma/fotos de obra e histórico de propostas.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {managedList.map((rec) => {
            const propEntries = ledgerEntries.filter((e) => e.propertyId === rec.id);
            const s = computeLedgerFinancialSummary(propEntries, rec.renovationEstimate);
            const st = STATUS_META[rec.status];
            return (
              <div
                key={rec.id}
                className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-4 text-xs"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${st.cls}`}>
                      {st.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteProperty(rec)}
                      className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700"
                      title="Remover imóvel"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <h3 className="font-black text-slate-900 text-base leading-snug">{rec.title}</h3>
                  <p className="text-[11px] text-slate-500 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                    <span>{rec.address} — {rec.city}/{rec.state}</span>
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-100 text-center">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Arrematação</span>
                    <strong className="text-slate-900 font-black">{formatCurrencyBRL(rec.acquisitionPrice)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Entradas / Saídas</span>
                    <strong className="text-slate-900 font-black">{propEntries.length} lanç.</strong>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Saldo Caixa</span>
                    <strong className={`font-black ${s.netBalance >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {formatCurrencyBRL(s.netBalance)}
                    </strong>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setActivePropertyId(rec.id);
                    setDossierTab('resumo');
                  }}
                  className="w-full py-2.5 rounded-xl text-white font-black flex items-center justify-center gap-1.5"
                  style={{ backgroundColor: tenant.primaryColor }}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Abrir Ficha Completa (Caixa, Obra &amp; Propostas)</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
