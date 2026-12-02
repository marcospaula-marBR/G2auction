import { supabase } from '../lib/supabaseClient';
import type { LedgerEntry, RenovationItem, RenovationPhoto } from '../types/auction';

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
  return {
    id: String(row.id),
    tenantId: row.tenant_id || undefined,
    propertyId: String(row.property_id),
    category: (row.category || 'Outros') as LedgerEntry['category'],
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
  const cleanEntry: LedgerEntry = {
    ...entry,
    id: genLocalId('led'),
    tenantId,
    amount: Math.max(0, Number(entry.amount) || 0),
    date: entry.date || new Date().toISOString().split('T')[0],
    supplier: entry.supplier?.trim() || 'Fornecedor Direto',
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
    amount: Math.max(0, Number(entry.amount) || 0),
    supplier: entry.supplier?.trim() || 'Fornecedor Direto',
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
