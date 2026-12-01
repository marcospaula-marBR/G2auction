import { supabase, CATALOG_LEAN_COLUMNS } from '../lib/supabaseClient';

export interface FavoriteRecord {
  property_key: string;
  property_id: string | null;
  source: string;
  source_property_id: string;
  property_snapshot: Record<string, any>;
  created_at: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORAGE_PREFIX = 'g2_user_favorites_v1_';

function getStorageKey(userId?: string | null): string {
  return `${STORAGE_PREFIX}${userId || 'guest'}`;
}

export function normalizeCanonicalSource(prop: any): string {
  const raw = String(
    prop?.source ||
      prop?.sourceCode ||
      prop?.originBank ||
      prop?.bankName ||
      'CAIXA'
  )
    .trim()
    .toUpperCase();

  if (raw.includes('SANTANDER')) return 'SANTANDER';
  if (raw.includes('BRADESCO')) return 'BRADESCO';
  if (raw.includes('ITAÚ') || raw.includes('ITAU')) return 'ITAU';
  if (raw === 'BB' || raw.includes('BANCO DO BRASIL') || raw === 'BRASIL') return 'BB';
  if (raw.includes('JUDICIAL')) return 'JUDICIAL';
  if (raw.includes('ZUK')) return 'ZUK';
  if (raw.includes('MEGA')) return 'MEGA';
  if (raw.includes('CAIXA') || raw === 'CEF') return 'CAIXA';
  return raw || 'CAIXA';
}

export function extractSourcePropertyId(prop: any): string {
  if (prop?.source_property_id) return String(prop.source_property_id).trim();
  if (prop?.sourcePropertyId) return String(prop.sourcePropertyId).trim();
  if (prop?.code && typeof prop.code === 'string') {
    const cleaned = prop.code.replace(/^G2-/i, '').trim();
    if (cleaned) return cleaned;
  }
  if (prop?.hdnimovel) return String(prop.hdnimovel).trim();
  if (prop?.id) return String(prop.id).trim();
  return '';
}

export function getFavoritePropertyKey(prop: any): string {
  if (!prop) return '';
  if (typeof prop === 'string') return prop;
  const source = normalizeCanonicalSource(prop);
  const sourcePropId = extractSourcePropertyId(prop);
  if (!sourcePropId) return '';
  return `${source}::${sourcePropId}`;
}

function isCatalogShaped(prop: any): boolean {
  return (
    prop &&
    (prop.current_minimum_value !== undefined ||
      prop.source_property_id !== undefined ||
      prop.sale_modality !== undefined)
  );
}

export function buildFavoriteSnapshot(prop: any): Record<string, any> {
  if (!prop) return {};
  const source = normalizeCanonicalSource(prop);
  const sourcePropertyId = extractSourcePropertyId(prop);

  if (isCatalogShaped(prop)) {
    return {
      id: prop.id || null,
      source,
      source_property_id: sourcePropertyId,
      title: prop.title || null,
      state: prop.state || null,
      city: prop.city || null,
      neighborhood: prop.neighborhood || null,
      address: prop.address || null,
      property_type: prop.property_type || null,
      sale_modality: prop.sale_modality || null,
      appraisal_value: prop.appraisal_value ?? null,
      sale_value: prop.sale_value ?? null,
      current_minimum_value: prop.current_minimum_value ?? prop.sale_value ?? null,
      first_auction_value: prop.first_auction_value ?? null,
      second_auction_value: prop.second_auction_value ?? null,
      discount_percentage: prop.discount_percentage ?? null,
      calculated_discount_percentage: prop.calculated_discount_percentage ?? null,
      private_area: prop.private_area ?? null,
      total_area: prop.total_area ?? null,
      land_area: prop.land_area ?? null,
      bedrooms: prop.bedrooms ?? null,
      parking_spaces: prop.parking_spaces ?? null,
      floor: prop.floor ?? null,
      floor_label: prop.floor_label ?? null,
      garage_area_m2: prop.garage_area_m2 ?? null,
      garage_size_category: prop.garage_size_category ?? null,
      garage_type: prop.garage_type ?? null,
      garage_details: prop.garage_details ?? null,
      matricula_url: prop.matricula_url ?? null,
      matricula_analyzed_at: prop.matricula_analyzed_at ?? null,
      accepts_financing: prop.accepts_financing ?? null,
      occupancy_status: prop.occupancy_status ?? null,
      description: prop.description ?? null,
      source_url: prop.source_url ?? null,
      main_photo_url: prop.main_photo_url ?? null,
      first_auction_date: prop.first_auction_date ?? null,
      second_auction_date: prop.second_auction_date ?? null,
      auction_date: prop.auction_date ?? null,
      auctioneer: prop.auctioneer ?? null,
      payment_conditions: prop.payment_conditions ?? null,
      status: prop.status || 'ACTIVE',
    };
  }

  // Converte objeto Property adaptado (ex: PropertyDetailModal) para formato de catálogo
  const saleVal = prop.secondAuctionPrice || prop.firstAuctionPrice || 0;
  const occStatus =
    prop.occupancyStatus === 'Desocupado'
      ? 'VACANT'
      : prop.occupancyStatus === 'Ocupado'
      ? 'OCCUPIED'
      : 'UNKNOWN';

  return {
    id: prop.id || null,
    source,
    source_property_id: sourcePropertyId,
    title: prop.title || null,
    state: prop.address?.state || null,
    city: prop.address?.city || null,
    neighborhood: prop.address?.neighborhood || null,
    address: prop.address?.street || null,
    property_type: prop.category || 'Imóvel',
    sale_modality: prop.caixaModalidad || prop.acquisitionType || null,
    appraisal_value: prop.appraisalValue ?? null,
    sale_value: saleVal || null,
    current_minimum_value: saleVal || null,
    first_auction_value: prop.firstAuctionPrice || null,
    second_auction_value: prop.secondAuctionPrice || null,
    discount_percentage: prop.apparentDiscountPercentage ?? null,
    calculated_discount_percentage: prop.apparentDiscountPercentage ?? null,
    private_area: prop.area ?? null,
    total_area: prop.area ?? null,
    land_area: null,
    bedrooms: prop.bedrooms ?? null,
    parking_spaces: prop.parkingSpaces ?? null,
    accepts_financing: prop.isFinancable ?? null,
    occupancy_status: occStatus,
    description: prop.description ?? null,
    source_url: prop.editalUrl || prop.auctioneerSite || null,
    main_photo_url: Array.isArray(prop.images) ? prop.images[0] || null : null,
    first_auction_date: prop.firstAuctionDate || null,
    second_auction_date: prop.secondAuctionDate || null,
    auction_date: prop.secondAuctionDate || prop.firstAuctionDate || null,
    auctioneer: prop.auctioneerName || null,
    payment_conditions: prop.paymentConditions || null,
    status: 'ACTIVE',
  };
}

export function createFavoriteRecord(prop: any): FavoriteRecord | null {
  const propertyKey = getFavoritePropertyKey(prop);
  if (!propertyKey) return null;
  const source = normalizeCanonicalSource(prop);
  const sourcePropertyId = extractSourcePropertyId(prop);
  const rawId = prop?.id ? String(prop.id) : null;
  const propertyId = rawId && UUID_REGEX.test(rawId) ? rawId : null;

  return {
    property_key: propertyKey,
    property_id: propertyId,
    source,
    source_property_id: sourcePropertyId,
    property_snapshot: buildFavoriteSnapshot(prop),
    created_at: new Date().toISOString(),
  };
}

export function loadLocalFavorites(userId?: string | null): FavoriteRecord[] {
  try {
    const raw = localStorage.getItem(getStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalFavorites(items: FavoriteRecord[], userId?: string | null): void {
  try {
    localStorage.setItem(getStorageKey(userId), JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export async function addFavoriteToCloud(
  record: FavoriteRecord,
  userId: string,
  tenantId?: string | null
): Promise<boolean> {
  if (!supabase || !userId) return false;
  try {
    const payload: Record<string, any> = {
      user_id: userId,
      tenant_id: tenantId && UUID_REGEX.test(tenantId) ? tenantId : null,
      property_key: record.property_key,
      property_id: record.property_id && UUID_REGEX.test(record.property_id) ? record.property_id : null,
      source: record.source,
      source_property_id: record.source_property_id,
      property_snapshot: record.property_snapshot || {},
    };
    const { error } = await supabase
      .from('user_favorites')
      .upsert(payload, { onConflict: 'user_id,property_key' });
    return !error;
  } catch {
    return false;
  }
}

export async function removeFavoriteFromCloud(propertyKey: string, userId: string): Promise<boolean> {
  if (!supabase || !userId || !propertyKey) return false;
  try {
    const { error } = await supabase
      .from('user_favorites')
      .delete()
      .eq('user_id', userId)
      .eq('property_key', propertyKey);
    return !error;
  } catch {
    return false;
  }
}

export async function clearFavoritesInCloud(userId: string): Promise<boolean> {
  if (!supabase || !userId) return false;
  try {
    const { error } = await supabase
      .from('user_favorites')
      .delete()
      .eq('user_id', userId);
    return !error;
  } catch {
    return false;
  }
}

export async function loadUserFavorites(
  userId?: string | null,
  isDemoSession?: boolean,
  tenantId?: string | null
): Promise<{ items: FavoriteRecord[]; syncedWithCloud: boolean }> {
  const localForUser = loadLocalFavorites(userId);

  if (supabase && userId && !isDemoSession) {
    try {
      const { data, error } = await supabase
        .from('user_favorites')
        .select('property_key, property_id, source, source_property_id, property_snapshot, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const cloudItems: FavoriteRecord[] = data.map((row: any) => ({
          property_key: row.property_key,
          property_id: row.property_id || null,
          source: row.source || 'CAIXA',
          source_property_id: row.source_property_id,
          property_snapshot: row.property_snapshot || {},
          created_at: row.created_at || new Date().toISOString(),
        }));

        // Se o usuário salvou favoritos como convidado antes de fazer login, mescla na nuvem
        const guestItems = loadLocalFavorites(null);
        const cloudKeySet = new Set(cloudItems.map((c) => c.property_key));
        const pendingGuest = guestItems.filter((g) => g.property_key && !cloudKeySet.has(g.property_key));

        if (pendingGuest.length > 0) {
          await Promise.all(
            pendingGuest.map((item) => addFavoriteToCloud(item, userId, tenantId))
          );
          saveLocalFavorites([], null);
          const merged = [...pendingGuest, ...cloudItems];
          saveLocalFavorites(merged, userId);
          return { items: merged, syncedWithCloud: true };
        }

        saveLocalFavorites(cloudItems, userId);
        return { items: cloudItems, syncedWithCloud: true };
      }
    } catch {
      // fallback to local cache
    }
  }

  return { items: localForUser, syncedWithCloud: false };
}

export async function fetchFreshFavoriteProperties(favorites: FavoriteRecord[]): Promise<any[]> {
  if (!favorites || favorites.length === 0) return [];

  const byKey = new Map<string, any>();

  if (supabase) {
    try {
      const sourceIds = Array.from(
        new Set(favorites.map((f) => f.source_property_id).filter(Boolean))
      );

      if (sourceIds.length > 0) {
        const { data, error } = await supabase
          .from('properties')
          .select(CATALOG_LEAN_COLUMNS)
          .in('source_property_id', sourceIds);

        if (!error && Array.isArray(data)) {
          for (const row of data as any[]) {
            const key = getFavoritePropertyKey(row);
            if (key) {
              const prev = byKey.get(key);
              if (!prev || row.status === 'ACTIVE') {
                byKey.set(key, row);
              }
            }
          }
        }
      }
    } catch {
      // fallback para snapshot salvo
    }
  }

  return favorites
    .map((fav) => {
      const fresh = byKey.get(fav.property_key);
      if (fresh) {
        return {
          ...fresh,
          _favoriteCreatedAt: fav.created_at,
          _isInactiveFavorite: Boolean(fresh.status && fresh.status !== 'ACTIVE'),
        };
      }
      if (fav.property_snapshot && Object.keys(fav.property_snapshot).length > 0) {
        return {
          ...fav.property_snapshot,
          source: fav.property_snapshot.source || fav.source,
          source_property_id: fav.property_snapshot.source_property_id || fav.source_property_id,
          _favoriteCreatedAt: fav.created_at,
          _isInactiveFavorite: Boolean(
            fav.property_snapshot.status && fav.property_snapshot.status !== 'ACTIVE'
          ),
        };
      }
      return null;
    })
    .filter(Boolean);
}
