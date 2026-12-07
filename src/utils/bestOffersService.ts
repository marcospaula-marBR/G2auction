export type LiquidityTier = 'ALTA' | 'MEDIA' | 'BAIXA';

export interface BestOfferCityEvaluation {
  cityKey: string;
  city: string;
  state: string;
  activeCount: number;
  avgDiscountPct: number;
  liquidityScore: number;
  liquidityRating: LiquidityTier;
  reason: string;
}

export interface BestOfferScoredProperty {
  [key: string]: any;
  _cityKey: string;
  _cityLiquidityScore: number;
  _cityLiquidityRating: LiquidityTier;
  _aiOfferScore: number;
  _aiOfferReason: string;
  _aiOfferRank?: number;
}

export interface BestOffersResponse {
  ok: boolean;
  aiMode: 'GEMINI_LIVE' | 'DETERMINISTIC';
  modelUsed: string;
  summary: string;
  totalScanned: number;
  recommendedCities: BestOfferCityEvaluation[];
  candidateProperties: BestOfferScoredProperty[];
  error?: string;
}

export async function fetchBestOffersIa(params: {
  state?: string;
  selectedBank?: string;
  propertyType?: string;
  priceMin?: number | null;
  priceMax?: number | null;
  discountMin?: number | null;
  financing?: boolean | null;
  excludedCities?: string[];
  liquidityLevels?: LiquidityTier[];
  tenantId?: string;
  userId?: string;
}): Promise<BestOffersResponse> {
  const resp = await fetch('/api/location-intelligence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'best-offers',
      ...params,
    }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.ok) {
    throw new Error(json?.error || `Falha HTTP ${resp.status} ao buscar melhores ofertas.`);
  }
  return json as BestOffersResponse;
}

/**
 * Seleciona até `topN` (padrão 10) melhores imóveis dentre as cidades aprovadas pelo usuário.
 * Evita concentração excessiva em uma única cidade quando há múltiplas cidades aprovadas,
 * mas preenche normalmente até `topN` caso poucas cidades estejam marcadas.
 */
export function selectTopOffersByApprovedCities(
  candidates: BestOfferScoredProperty[],
  approvedCityKeys: Set<string>,
  topN: number = 10,
  allowedLiquidityLevels?: Set<LiquidityTier>
): BestOfferScoredProperty[] {
  if (!Array.isArray(candidates) || candidates.length === 0 || approvedCityKeys.size === 0) {
    return [];
  }
  if (allowedLiquidityLevels && allowedLiquidityLevels.size === 0) {
    return [];
  }

  const eligible = candidates.filter((c) => {
    if (!approvedCityKeys.has(c._cityKey)) return false;
    if (allowedLiquidityLevels && !allowedLiquidityLevels.has(c._cityLiquidityRating)) {
      return false;
    }
    return true;
  });
  if (eligible.length === 0) return [];

  const distinctApproved = new Set(eligible.map((c) => c._cityKey)).size;
  const maxPerCityFirstPass = distinctApproved >= 3 ? 4 : topN;

  const picked: BestOfferScoredProperty[] = [];
  const pickedIds = new Set<string>();
  const countByCity = new Map<string, number>();

  for (const item of eligible) {
    if (picked.length >= topN) break;
    const itemId = String(item.id || item.source_property_id || Math.random());
    const curCityCount = countByCity.get(item._cityKey) || 0;
    if (curCityCount < maxPerCityFirstPass) {
      picked.push(item);
      pickedIds.add(itemId);
      countByCity.set(item._cityKey, curCityCount + 1);
    }
  }

  // Caso ainda falte preencher até topN, completa na ordem de score
  if (picked.length < topN) {
    for (const item of eligible) {
      if (picked.length >= topN) break;
      const itemId = String(item.id || item.source_property_id || '');
      if (itemId && pickedIds.has(itemId)) continue;
      picked.push(item);
      if (itemId) pickedIds.add(itemId);
    }
  }

  return picked.map((item, idx) => ({
    ...item,
    _aiOfferRank: idx + 1,
  }));
}
