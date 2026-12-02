import { supabase } from '../lib/supabaseClient';
import type {
  LedgerCategory,
  LedgerEntry,
  LedgerEntryType,
  ManagedPropertyRecord,
  PropertyProposalNote,
  InvestorProfileRecord,
  RenovationItem,
  RenovationPhoto,
} from '../types/auction';

export const LEDGER_INFLOW_CATEGORIES: LedgerCategory[] = [
  'Aporte de Capital',
  'Venda do Imóvel',
  'Aluguel / Renda',
  'Reembolso / Restituição',
  'Outras Entradas',
];

export const LEDGER_OUTFLOW_CATEGORIES: LedgerCategory[] = [
  'Arrematação',
  'Comissão Leiloeiro',
  'ITBI',
  'Escritura & Cartório',
  'Honorários Advocatícios',
  'Mão de Obra Reforma',
  'Materiais Reforma',
  'Desocupação',
  'IPTU / Condomínio',
  'Corretagem de Venda',
  'Imposto de Renda',
  'Outros',
];

const INFLOW_SET = new Set<string>(LEDGER_INFLOW_CATEGORIES);

export function isInflowCategory(category: string): boolean {
  return INFLOW_SET.has(category);
}

export function resolveLedgerEntryType(entry: Pick<LedgerEntry, 'type' | 'category'>): LedgerEntryType {
  if (entry.type === 'INFLOW' || entry.type === 'OUTFLOW') return entry.type;
  return isInflowCategory(entry.category) ? 'INFLOW' : 'OUTFLOW';
}

export interface LedgerFinancialSummary {
  totalInflows: number;
  totalOutflows: number;
  netBalance: number;
  totalCapitalContributed: number;
  totalSalesRevenue: number;
  renovationSpent: number;
  renovationRemaining: number;
  isRenovationOverBudget: boolean;
  realizedProfit: number | null;
  realizedRoiPct: number | null;
}

const roundCents = (n: number) => Math.round(n * 100) / 100;

export function computeLedgerFinancialSummary(
  entries: LedgerEntry[],
  renovationEstimate: number = 0
): LedgerFinancialSummary {
  let totalInflows = 0;
  let totalOutflows = 0;
  let totalCapitalContributed = 0;
  let totalSalesRevenue = 0;
  let renovationSpent = 0;

  for (const e of entries || []) {
    const val = Math.max(0, Number(e.amount) || 0);
    const kind = resolveLedgerEntryType(e);
    if (kind === 'INFLOW') {
      totalInflows += val;
      if (e.category === 'Aporte de Capital') {
        totalCapitalContributed += val;
      } else if (e.category === 'Venda do Imóvel' || e.category === 'Aluguel / Renda') {
        totalSalesRevenue += val;
      }
    } else {
      totalOutflows += val;
      if (e.category === 'Mão de Obra Reforma' || e.category === 'Materiais Reforma') {
        renovationSpent += val;
      }
    }
  }

  totalInflows = roundCents(totalInflows);
  totalOutflows = roundCents(totalOutflows);
  totalCapitalContributed = roundCents(totalCapitalContributed);
  totalSalesRevenue = roundCents(totalSalesRevenue);
  renovationSpent = roundCents(renovationSpent);

  const est = Math.max(0, Number(renovationEstimate) || 0);
  const netBalance = roundCents(totalInflows - totalOutflows);
  const renovationRemaining = roundCents(est - renovationSpent);
  const isRenovationOverBudget = est > 0 && renovationSpent > est;

  const realizedProfit =
    totalSalesRevenue > 0 ? roundCents(totalSalesRevenue - totalOutflows) : null;
  const realizedRoiPct =
    totalSalesRevenue > 0 && totalOutflows > 0
      ? roundCents(((totalSalesRevenue - totalOutflows) / totalOutflows) * 100)
      : null;

  return {
    totalInflows,
    totalOutflows,
    netBalance,
    totalCapitalContributed,
    totalSalesRevenue,
    renovationSpent,
    renovationRemaining,
    isRenovationOverBudget,
    realizedProfit,
    realizedRoiPct,
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canUseSupabaseForTenant(tenantId?: string, isDemoSession?: boolean): boolean {
  return Boolean(supabase && tenantId && UUID_REGEX.test(tenantId) && !isDemoSession);
}

function getLedgerStorageKey(tenantId: string): string {
  return `g2_wl_ledger_${tenantId || 'default'}`;
}

function getRenovationItemsStorageKey(tenantId: string, propertyId: string): string {
  return `g2_wl_renovation_items_${tenantId || 'default'}_${propertyId || 'default'}`;
}

function getRenovationPhotosStorageKey(tenantId: string, propertyId: string): string {
  return `g2_wl_renovation_photos_${tenantId || 'default'}_${propertyId || 'default'}`;
}

function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage<T>(key: string, value: T): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function genLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Redimensiona e comprime imagem no navegador (para avatar de parceiro e fotos de obra).
 */
export async function compressImageFileToDataUrl(
  file: File,
  maxDimension: number = 480,
  quality: number = 0.82
): Promise<string> {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (JPG, PNG ou WebP).');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagem não suportado pelo navegador.'));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

// =====================================================================
// LIVRO CAIXA MULTI-TENANT
// =====================================================================
function mapDbLedgerRow(row: any): LedgerEntry {
  const category = (row.category || 'Outros') as LedgerEntry['category'];
  return {
    id: String(row.id),
    tenantId: row.tenant_id || undefined,
    propertyId: String(row.property_id),
    type: isInflowCategory(category) ? 'INFLOW' : 'OUTFLOW',
    category,
    amount: Number(row.amount || 0),
    date: String(row.entry_date || new Date().toISOString().split('T')[0]),
    supplier: String(row.supplier || ''),
    description: String(row.description || ''),
    provenance: (row.provenance || 'MANUAL') as LedgerEntry['provenance'],
    source: 'supabase',
  };
}

export async function loadTenantLedgerEntries(
  tenantId: string,
  _userId?: string,
  isDemoSession?: boolean
): Promise<LedgerEntry[]> {
  const localKey = getLedgerStorageKey(tenantId);
  const localItems = readJsonStorage<LedgerEntry[]>(localKey, []).map((e) => ({
    ...e,
    tenantId,
    source: e.source || 'local',
  }));

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase) {
    try {
      const { data, error } = await supabase
        .from('tenant_ledger_entries')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const dbEntries = data.map(mapDbLedgerRow);
        const dbIds = new Set(dbEntries.map((d) => d.id));
        const onlyLocal = localItems.filter((l) => !dbIds.has(l.id) && l.source !== 'supabase');
        return [...dbEntries, ...onlyLocal];
      }
    } catch {
      // fallback to tenant localStorage
    }
  }

  return localItems;
}

export async function createTenantLedgerEntry(
  tenantId: string,
  entry: Omit<LedgerEntry, 'id'>,
  userId?: string,
  isDemoSession?: boolean
): Promise<LedgerEntry> {
  const resolvedType = resolveLedgerEntryType(entry);
  const cleanEntry: LedgerEntry = {
    ...entry,
    id: genLocalId('led'),
    tenantId,
    type: resolvedType,
    amount: Math.max(0, Number(entry.amount) || 0),
    date: entry.date || new Date().toISOString().split('T')[0],
    supplier: entry.supplier?.trim() || 'Lançamento Direto',
    description: entry.description.trim(),
    source: 'local',
  };

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && userId) {
    try {
      const { data, error } = await supabase
        .from('tenant_ledger_entries')
        .insert({
          tenant_id: tenantId,
          user_id: userId,
          property_id: cleanEntry.propertyId,
          category: cleanEntry.category,
          amount: cleanEntry.amount,
          entry_date: cleanEntry.date,
          supplier: cleanEntry.supplier,
          description: cleanEntry.description,
          provenance: cleanEntry.provenance,
        })
        .select('*')
        .single();

      if (!error && data) {
        return mapDbLedgerRow(data);
      }
    } catch {
      // fallback to localStorage
    }
  }

  const localKey = getLedgerStorageKey(tenantId);
  const current = readJsonStorage<LedgerEntry[]>(localKey, []);
  writeJsonStorage(localKey, [cleanEntry, ...current]);
  return cleanEntry;
}

export async function updateTenantLedgerEntry(
  tenantId: string,
  entry: LedgerEntry,
  isDemoSession?: boolean
): Promise<LedgerEntry> {
  const updated: LedgerEntry = {
    ...entry,
    tenantId,
    type: resolveLedgerEntryType(entry),
    amount: Math.max(0, Number(entry.amount) || 0),
    supplier: entry.supplier?.trim() || 'Lançamento Direto',
    description: entry.description.trim(),
  };

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && UUID_REGEX.test(entry.id)) {
    try {
      const { data, error } = await supabase
        .from('tenant_ledger_entries')
        .update({
          category: updated.category,
          amount: updated.amount,
          entry_date: updated.date,
          supplier: updated.supplier,
          description: updated.description,
          updated_at: new Date().toISOString(),
        })
        .eq('id', entry.id)
        .eq('tenant_id', tenantId)
        .select('*')
        .single();

      if (!error && data) {
        return mapDbLedgerRow(data);
      }
    } catch {
      // fallback to localStorage
    }
  }

  const localKey = getLedgerStorageKey(tenantId);
  const current = readJsonStorage<LedgerEntry[]>(localKey, []);
  const exists = current.some((e) => e.id === entry.id);
  const next = exists ? current.map((e) => (e.id === entry.id ? updated : e)) : [updated, ...current];
  writeJsonStorage(localKey, next);
  return updated;
}

export async function deleteTenantLedgerEntry(
  tenantId: string,
  entryId: string,
  isDemoSession?: boolean
): Promise<void> {
  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && UUID_REGEX.test(entryId)) {
    try {
      await supabase
        .from('tenant_ledger_entries')
        .delete()
        .eq('id', entryId)
        .eq('tenant_id', tenantId);
    } catch {
      // continue cleaning local cache
    }
  }

  const localKey = getLedgerStorageKey(tenantId);
  const current = readJsonStorage<LedgerEntry[]>(localKey, []);
  writeJsonStorage(
    localKey,
    current.filter((e) => e.id !== entryId)
  );
}

// =====================================================================
// CAMPO & OBRA MULTI-TENANT (TAREFAS + FOTOS)
// =====================================================================
function mapDbRenovationItem(row: any): RenovationItem {
  return {
    id: String(row.id),
    tenantId: row.tenant_id || undefined,
    propertyId: String(row.property_id),
    category: String(row.category || 'Geral'),
    task: String(row.task || ''),
    estimatedCost: Number(row.estimated_cost || 0),
    status: (row.status || 'Pendente') as RenovationItem['status'],
    assignedContractor: String(row.assigned_contractor || ''),
    source: 'supabase',
  };
}

function mapDbRenovationPhoto(row: any): RenovationPhoto {
  return {
    id: String(row.id),
    tenantId: row.tenant_id || undefined,
    propertyId: String(row.property_id),
    label: String(row.label || 'Registro da Obra'),
    stage: (row.stage || 'ANTES') as RenovationPhoto['stage'],
    imageDataUrl: String(row.image_data_url || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
    source: 'supabase',
  };
}

export async function loadTenantRenovationItems(
  tenantId: string,
  propertyId: string,
  isDemoSession?: boolean
): Promise<RenovationItem[]> {
  const localKey = getRenovationItemsStorageKey(tenantId, propertyId);
  const localItems = readJsonStorage<RenovationItem[]>(localKey, []).map((i) => ({
    ...i,
    tenantId,
    source: i.source || 'local',
  }));

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase) {
    try {
      const { data, error } = await supabase
        .from('tenant_renovation_items')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('property_id', propertyId)
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const dbItems = data.map(mapDbRenovationItem);
        const dbIds = new Set(dbItems.map((d) => d.id));
        const onlyLocal = localItems.filter((l) => !dbIds.has(l.id) && l.source !== 'supabase');
        return [...dbItems, ...onlyLocal];
      }
    } catch {
      // fallback to localStorage
    }
  }

  return localItems;
}

export async function createTenantRenovationItem(
  tenantId: string,
  item: Omit<RenovationItem, 'id'>,
  userId?: string,
  isDemoSession?: boolean
): Promise<RenovationItem> {
  const cleanItem: RenovationItem = {
    ...item,
    id: genLocalId('ren'),
    tenantId,
    estimatedCost: Math.max(0, Number(item.estimatedCost) || 0),
    task: item.task.trim(),
    category: item.category.trim() || 'Geral',
    assignedContractor: item.assignedContractor.trim() || 'A definir',
    source: 'local',
  };

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && userId) {
    try {
      const { data, error } = await supabase
        .from('tenant_renovation_items')
        .insert({
          tenant_id: tenantId,
          user_id: userId,
          property_id: cleanItem.propertyId,
          category: cleanItem.category,
          task: cleanItem.task,
          estimated_cost: cleanItem.estimatedCost,
          status: cleanItem.status,
          assigned_contractor: cleanItem.assignedContractor,
        })
        .select('*')
        .single();

      if (!error && data) {
        return mapDbRenovationItem(data);
      }
    } catch {
      // fallback to localStorage
    }
  }

  const localKey = getRenovationItemsStorageKey(tenantId, item.propertyId);
  const current = readJsonStorage<RenovationItem[]>(localKey, []);
  writeJsonStorage(localKey, [cleanItem, ...current]);
  return cleanItem;
}

export async function updateTenantRenovationItem(
  tenantId: string,
  item: RenovationItem,
  isDemoSession?: boolean
): Promise<RenovationItem> {
  const updated: RenovationItem = {
    ...item,
    tenantId,
    estimatedCost: Math.max(0, Number(item.estimatedCost) || 0),
    task: item.task.trim(),
    category: item.category.trim() || 'Geral',
    assignedContractor: item.assignedContractor.trim() || 'A definir',
  };

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && UUID_REGEX.test(item.id)) {
    try {
      const { data, error } = await supabase
        .from('tenant_renovation_items')
        .update({
          category: updated.category,
          task: updated.task,
          estimated_cost: updated.estimatedCost,
          status: updated.status,
          assigned_contractor: updated.assignedContractor,
          updated_at: new Date().toISOString(),
        })
        .eq('id', item.id)
        .eq('tenant_id', tenantId)
        .select('*')
        .single();

      if (!error && data) {
        return mapDbRenovationItem(data);
      }
    } catch {
      // fallback to localStorage
    }
  }

  const localKey = getRenovationItemsStorageKey(tenantId, item.propertyId);
  const current = readJsonStorage<RenovationItem[]>(localKey, []);
  const exists = current.some((i) => i.id === item.id);
  const next = exists ? current.map((i) => (i.id === item.id ? updated : i)) : [updated, ...current];
  writeJsonStorage(localKey, next);
  return updated;
}

export async function deleteTenantRenovationItem(
  tenantId: string,
  propertyId: string,
  itemId: string,
  isDemoSession?: boolean
): Promise<void> {
  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && UUID_REGEX.test(itemId)) {
    try {
      await supabase
        .from('tenant_renovation_items')
        .delete()
        .eq('id', itemId)
        .eq('tenant_id', tenantId);
    } catch {
      // continue cleaning local cache
    }
  }

  const localKey = getRenovationItemsStorageKey(tenantId, propertyId);
  const current = readJsonStorage<RenovationItem[]>(localKey, []);
  writeJsonStorage(
    localKey,
    current.filter((i) => i.id !== itemId)
  );
}

export async function loadTenantRenovationPhotos(
  tenantId: string,
  propertyId: string,
  isDemoSession?: boolean
): Promise<RenovationPhoto[]> {
  const localKey = getRenovationPhotosStorageKey(tenantId, propertyId);
  const localPhotos = readJsonStorage<RenovationPhoto[]>(localKey, []).map((p) => ({
    ...p,
    tenantId,
    source: p.source || 'local',
  }));

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase) {
    try {
      const { data, error } = await supabase
        .from('tenant_renovation_photos')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('property_id', propertyId)
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const dbPhotos = data.map(mapDbRenovationPhoto);
        const dbIds = new Set(dbPhotos.map((d) => d.id));
        const onlyLocal = localPhotos.filter((l) => !dbIds.has(l.id) && l.source !== 'supabase');
        return [...dbPhotos, ...onlyLocal];
      }
    } catch {
      // fallback to localStorage
    }
  }

  return localPhotos;
}

export async function createTenantRenovationPhoto(
  tenantId: string,
  photo: Omit<RenovationPhoto, 'id' | 'createdAt'>,
  userId?: string,
  isDemoSession?: boolean
): Promise<RenovationPhoto> {
  const cleanPhoto: RenovationPhoto = {
    ...photo,
    id: genLocalId('rph'),
    tenantId,
    label: photo.label.trim() || 'Registro da Obra',
    createdAt: new Date().toISOString(),
    source: 'local',
  };

  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && userId) {
    try {
      const { data, error } = await supabase
        .from('tenant_renovation_photos')
        .insert({
          tenant_id: tenantId,
          user_id: userId,
          property_id: cleanPhoto.propertyId,
          label: cleanPhoto.label,
          stage: cleanPhoto.stage,
          image_data_url: cleanPhoto.imageDataUrl,
        })
        .select('*')
        .single();

      if (!error && data) {
        return mapDbRenovationPhoto(data);
      }
    } catch {
      // fallback to localStorage
    }
  }

  const localKey = getRenovationPhotosStorageKey(tenantId, photo.propertyId);
  const current = readJsonStorage<RenovationPhoto[]>(localKey, []);
  writeJsonStorage(localKey, [cleanPhoto, ...current]);
  return cleanPhoto;
}

export async function deleteTenantRenovationPhoto(
  tenantId: string,
  propertyId: string,
  photoId: string,
  isDemoSession?: boolean
): Promise<void> {
  if (canUseSupabaseForTenant(tenantId, isDemoSession) && supabase && UUID_REGEX.test(photoId)) {
    try {
      await supabase
        .from('tenant_renovation_photos')
        .delete()
        .eq('id', photoId)
        .eq('tenant_id', tenantId);
    } catch {
      // continue cleaning local cache
    }
  }

  const localKey = getRenovationPhotosStorageKey(tenantId, propertyId);
  const current = readJsonStorage<RenovationPhoto[]>(localKey, []);
  writeJsonStorage(
    localKey,
    current.filter((p) => p.id !== photoId)
  );
}

// =====================================================================
// ESTIMATIVA DE REFORMA EDITÁVEL (FALLBACK POR EMPRESA + IMÓVEL)
// =====================================================================
function getRenovationEstimateStorageKey(tenantId: string, propertyId: string): string {
  return `g2_wl_reno_est_${tenantId || 'default'}_${propertyId || 'default'}`;
}

export function loadPropertyRenovationEstimate(
  tenantId: string,
  propertyId: string,
  defaultValue: number
): number {
  const stored = readJsonStorage<number | null>(
    getRenovationEstimateStorageKey(tenantId, propertyId),
    null
  );
  return typeof stored === 'number' && Number.isFinite(stored) && stored >= 0 ? stored : defaultValue;
}

export function savePropertyRenovationEstimate(
  tenantId: string,
  propertyId: string,
  value: number
): number {
  const clean = Math.max(0, Math.round((Number(value) || 0) * 100) / 100);
  writeJsonStorage(getRenovationEstimateStorageKey(tenantId, propertyId), clean);
  return clean;
}

// =====================================================================
// MEUS IMÓVEIS (FICHAS DE IMÓVEIS ARREMATADOS / EM GESTÃO POR EMPRESA)
// =====================================================================
function getManagedPropertiesKey(tenantId: string): string {
  return `g2_wl_managed_props_${tenantId || 'default'}`;
}

export function loadManagedProperties(tenantId: string): ManagedPropertyRecord[] {
  return readJsonStorage<ManagedPropertyRecord[]>(getManagedPropertiesKey(tenantId), []);
}

export function saveManagedProperty(
  tenantId: string,
  record: ManagedPropertyRecord
): ManagedPropertyRecord[] {
  const current = loadManagedProperties(tenantId);
  const clean: ManagedPropertyRecord = {
    ...record,
    tenantId,
    updatedAt: new Date().toISOString(),
  };
  const exists = current.some((p) => p.id === clean.id);
  const next = exists ? current.map((p) => (p.id === clean.id ? clean : p)) : [clean, ...current];
  writeJsonStorage(getManagedPropertiesKey(tenantId), next);
  return next;
}

export function deleteManagedProperty(
  tenantId: string,
  propertyId: string
): ManagedPropertyRecord[] {
  const next = loadManagedProperties(tenantId).filter((p) => p.id !== propertyId);
  writeJsonStorage(getManagedPropertiesKey(tenantId), next);
  return next;
}

// =====================================================================
// PROPOSTAS, LANCES & HISTÓRICO DE CADA IMÓVEL (POR EMPRESA)
// =====================================================================
function getProposalsKey(tenantId: string, propertyId: string): string {
  return `g2_wl_prop_notes_${tenantId || 'default'}_${propertyId || 'default'}`;
}

export function loadPropertyProposals(
  tenantId: string,
  propertyId: string
): PropertyProposalNote[] {
  return readJsonStorage<PropertyProposalNote[]>(getProposalsKey(tenantId, propertyId), []);
}

export function savePropertyProposal(
  tenantId: string,
  propertyId: string,
  item: Omit<PropertyProposalNote, 'id' | 'propertyId'> & { id?: string }
): PropertyProposalNote[] {
  const current = loadPropertyProposals(tenantId, propertyId);
  const clean: PropertyProposalNote = {
    ...item,
    id: item.id || genLocalId('note'),
    propertyId,
  };
  const exists = current.some((x) => x.id === clean.id);
  const next = exists ? current.map((x) => (x.id === clean.id ? clean : x)) : [clean, ...current];
  writeJsonStorage(getProposalsKey(tenantId, propertyId), next);
  return next;
}

export function deletePropertyProposal(
  tenantId: string,
  propertyId: string,
  noteId: string
): PropertyProposalNote[] {
  const next = loadPropertyProposals(tenantId, propertyId).filter((x) => x.id !== noteId);
  writeJsonStorage(getProposalsKey(tenantId, propertyId), next);
  return next;
}

// =====================================================================
// CADASTRO DO INVESTIDOR (POR EMPRESA + USUÁRIO)
// =====================================================================
function getInvestorProfileKey(tenantId: string, userId?: string): string {
  return `g2_wl_investor_profile_${tenantId || 'default'}_${userId || 'anon'}`;
}

export function loadInvestorProfile(
  tenantId: string,
  user?: { id?: string; name?: string; email?: string } | null
): InvestorProfileRecord {
  const stored = readJsonStorage<Partial<InvestorProfileRecord> | null>(
    getInvestorProfileKey(tenantId, user?.id),
    null
  );
  return {
    id: stored?.id || `inv-${user?.id || 'local'}`,
    tenantId,
    userId: user?.id,
    fullName: stored?.fullName || user?.name || '',
    documentCode: stored?.documentCode || '',
    email: stored?.email || user?.email || '',
    phone: stored?.phone || '',
    whatsapp: stored?.whatsapp || '',
    city: stored?.city || '',
    state: stored?.state || 'SP',
    avatar: stored?.avatar || '',
    availableCapital: Number(stored?.availableCapital ?? 500000),
    riskProfile: stored?.riskProfile || 'MODERADO',
    targetRoiPct: Number(stored?.targetRoiPct ?? 25),
    updatedAt: stored?.updatedAt || new Date().toISOString(),
  };
}

export async function saveInvestorProfile(
  tenantId: string,
  profile: InvestorProfileRecord,
  isDemoSession?: boolean
): Promise<InvestorProfileRecord> {
  const clean: InvestorProfileRecord = {
    ...profile,
    tenantId,
    state: (profile.state || 'SP').toUpperCase().slice(0, 2),
    updatedAt: new Date().toISOString(),
  };
  writeJsonStorage(getInvestorProfileKey(tenantId, profile.userId), clean);

  if (supabase && !isDemoSession && profile.userId) {
    try {
      await supabase.auth.updateUser({
        data: {
          full_name: clean.fullName,
          phone: clean.phone,
          whatsapp: clean.whatsapp,
          city: clean.city,
          state: clean.state,
        },
      });
    } catch {
      // ignore metadata sync errors
    }
  }

  return clean;
}
