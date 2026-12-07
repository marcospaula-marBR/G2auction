import type { Property, AcquisitionType, OccupancyStatus } from '../types/auction';
import { getCityCoordinates, getNeighborhoodCoordinates, clampCoordinatesToLand } from './cityCoordinates';
import { parseCaixaDescription, parseBrazilianNumber, extractHdnImovelFromUrl } from './caixaListImporter';
import { extractPropertyGarageAndFloor } from './propertyAuctionHelper';
import pgGeocodesData from '../data/praiaGrandeGeocodes.json';

const pgGeocodes = pgGeocodesData as Record<string, { lat: number; lng: number }>;

const PROPERTY_TYPE_FALLBACK_IMAGES: Record<string, string[]> = {
  Apartamento: [
    'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
  ],
  Casa: [
    'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1518780664697-55e3ad937233?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?auto=format&fit=crop&w=800&q=80',
  ],
  Comercial: [
    'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=800&q=80',
  ],
  Terreno: [
    'https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=800&q=80',
  ],
};

export function resolvePropertyPhotoUrl(prop: any): string {
  if (!prop || typeof prop !== 'object') return '';
  const direct = String(prop.main_photo_url || '').trim();
  if (/^https?:\/\//i.test(direct)) return direct;

  const firstImg =
    Array.isArray(prop.images) && prop.images.length > 0 ? String(prop.images[0] || '').trim() : '';

  const srcUpper = String(prop.source || prop.sourceCode || prop.bankName || '').toUpperCase();
  const sourceUrl = String(prop.source_url || prop.editalUrl || '');
  const isCaixa = srcUpper.includes('CAIXA') || /caixa\.gov\.br/i.test(sourceUrl);

  if (isCaixa) {
    if (/^https?:\/\/[^/]*caixa\.gov\.br/i.test(firstImg)) return firstImg;
    const hdn =
      extractHdnImovelFromUrl(sourceUrl) ||
      String(prop.source_property_id || prop.sourcePropertyId || prop.code || '').replace(
        /^G2-/i,
        ''
      );
    const digits = String(hdn || '').replace(/\D/g, '');
    if (digits.length >= 6) {
      return `https://venda-imoveis.caixa.gov.br/fotos/F${digits.padStart(13, '0')}21.jpg`;
    }
  }

  if (/^https?:\/\//i.test(firstImg)) return firstImg;
  return '';
}

/**
 * Converte um registro bruto do Supabase / CSV / Banco de Dados
 * para a interface Property completa que o Mapa 2D/3D e Descoberta utilizam.
 */
export function adaptCatalogItemToProperty(raw: any, index: number = 0): Property {
  const city = (raw.city || 'São Paulo').trim();
  const state = (raw.state || 'SP').trim().toUpperCase();
  const neighborhood = (raw.neighborhood || raw.bairro || '').trim();
  const rawAddress = (raw.address || raw.endereco || '').trim();

  // 1. Coordenadas base:
  // a) Se já existirem latitude/longitude numéricas no registro bruto
  // b) Ou se existir no dicionário de geocodificação de rua oficial (Mapbox)
  let baseLat: number;
  let baseLng: number;
  let hasExactCoords = false;
  let geocodePrecision: 'EXACT_ADDRESS' | 'STREET' | 'NEIGHBORHOOD' | 'CITY_CENTER' = 'CITY_CENTER';

  const rawLat = parseFloat(raw.latitude ?? raw.lat);
  const rawLng = parseFloat(raw.longitude ?? raw.lng);
  let matchedGeo = pgGeocodes[rawAddress];

  if (!matchedGeo && rawAddress) {
    // Tenta correspondência flexível se endereço tiver vírgula ou complemento
    for (const key of Object.keys(pgGeocodes)) {
      if (rawAddress.includes(key) || key.includes(rawAddress)) {
        matchedGeo = pgGeocodes[key];
        break;
      }
    }
  }

  if (!isNaN(rawLat) && !isNaN(rawLng) && rawLat !== 0 && rawLng !== 0) {
    baseLat = rawLat;
    baseLng = rawLng;
    hasExactCoords = true;
    const rawPrec = String(raw.geocode_precision || raw.geocodePrecision || '').toUpperCase();
    geocodePrecision =
      rawPrec === 'EXACT_ADDRESS' || rawPrec === 'STREET' || rawPrec === 'NEIGHBORHOOD' || rawPrec === 'CITY_CENTER'
        ? (rawPrec as any)
        : 'EXACT_ADDRESS';
  } else if (matchedGeo && typeof matchedGeo.lat === 'number') {
    baseLat = matchedGeo.lat;
    baseLng = matchedGeo.lng;
    hasExactCoords = true;
    geocodePrecision = 'EXACT_ADDRESS';
  } else {
    // 2. Busca por bairro específico calibrado
    const neighCoords = getNeighborhoodCoordinates(city, neighborhood);
    if (neighCoords) {
      baseLat = neighCoords.lat;
      baseLng = neighCoords.lng;
      geocodePrecision = 'NEIGHBORHOOD';
    } else {
      // 3. Centroide da cidade calibrado em terra firme
      const cityCoords = getCityCoordinates(city, state);
      baseLat = cityCoords.lat;
      baseLng = cityCoords.lng;
      geocodePrecision = 'CITY_CENTER';
    }
  }

  // Micro-offset geográfico apenas para centroide não calibrado; coordenadas do DB ou bairro calibrado são preservadas
  let finalLat = baseLat;
  let finalLng = baseLng;
  if (!hasExactCoords) {
    const seed = (raw.source_property_id ? parseInt(String(raw.source_property_id).replace(/\D/g, '').slice(-4), 10) : index) || index;
    const latOffset = Math.sin(seed * 0.73 + index) * 0.0015;
    const lngOffset = (Math.cos(seed * 0.81 + index) - 0.25) * 0.0015;
    finalLat += latOffset;
    finalLng += lngOffset;
  }

  // Trava de segurança geográfica: aplica trava costeira somente se NÃO tiver coordenadas exatas verificadas
  const safeCoords = hasExactCoords ? { lat: finalLat, lng: finalLng } : clampCoordinatesToLand(finalLat, finalLng, city);

  // Extrai dados detalhados da descrição se disponíveis
  const descFields = raw.description ? parseCaixaDescription(raw.description) : null;

  // Valores financeiros
  const saleValue = raw.sale_value 
    || raw.current_minimum_value 
    || parseBrazilianNumber(raw.raw_list_data?.['Preço'])
    || (raw.appraisal_value ? Math.round(raw.appraisal_value * 0.6) : 250000);

  const appraisalValue = raw.appraisal_value 
    || parseBrazilianNumber(raw.raw_list_data?.['Valor de avaliação'])
    || Math.round(saleValue * 1.45);

  const hasValidPrice = (saleValue > 0) && (Boolean(raw.sale_value) || Boolean(raw.current_minimum_value) || Boolean(raw.raw_list_data?.['Preço']));
  let discount = hasValidPrice 
    ? (raw.discount_percentage 
      || raw.calculated_discount_percentage 
      || (appraisalValue > 0 && saleValue > 0 ? Math.round(((appraisalValue - saleValue) / appraisalValue) * 100) : 0))
    : 0;
  if (discount >= 100 || discount < 0) discount = 0;

  // Modalidade de Venda
  let acqType: AcquisitionType = 'Leilão Extrajudicial';
  const modalityText = (raw.sale_modality || raw.raw_list_data?.['Modalidade de venda'] || '').toLowerCase();
  if (modalityText.includes('judicial')) {
    acqType = 'Leilão Judicial';
  } else if (modalityText.includes('venda direta') || modalityText.includes('venda online')) {
    acqType = 'Venda Direta Banco';
  }

  // Status de Ocupação real (não assume Ocupado se desconhecido)
  let occStatus: OccupancyStatus = 'Desconhecido';
  const rawOcc = String(raw.occupancy_status || raw.raw_list_data?.['Ocupação'] || '').trim().toUpperCase();
  if (rawOcc === 'VACANT' || rawOcc === 'DESOCUPADO') {
    occStatus = 'Desocupado';
  } else if (rawOcc === 'OCCUPIED' || rawOcc === 'OCUPADO') {
    occStatus = 'Ocupado';
  }

  // Tipo / Categoria
  const rawType = raw.property_type || descFields?.property_type || raw.raw_list_data?.['Tipo'] || 'Apartamento';
  const rawTypeLow = String(rawType).toLowerCase();
  const category = (rawTypeLow.includes('casa') || rawTypeLow.includes('sobrado') ? 'Casa'
    : rawTypeLow.includes('galpão') || rawTypeLow.includes('galpao') ? 'Galpão'
    : rawTypeLow.includes('terreno') || rawTypeLow.includes('lote') || rawTypeLow.includes('gleba') ? 'Terreno'
    : rawTypeLow.includes('comercial') || rawTypeLow.includes('sala') || rawTypeLow.includes('loja') || rawTypeLow.includes('prédio') || rawTypeLow.includes('predio') ? 'Comercial'
    : 'Apartamento') as any;

  // Áreas
  const area = raw.private_area 
    || raw.total_area 
    || descFields?.private_area 
    || descFields?.total_area 
    || (category === 'Casa' ? 120 : category === 'Terreno' ? 250 : category === 'Comercial' ? 45 : 68);

  const bedrooms = raw.bedrooms ?? descFields?.bedrooms ?? (category === 'Apartamento' ? 2 : category === 'Casa' ? 3 : 0);
  const gfInfo = extractPropertyGarageAndFloor(raw);
  const parkingSpaces = gfInfo.parkingSpaces ?? descFields?.parking_spaces ?? 1;

  // Identificação do Banco / Origem
  const sourceCode = (raw.source || '').toUpperCase();
  const sourceBank = sourceCode === 'SANTANDER' ? 'BANCO SANTANDER'
    : sourceCode === 'BRADESCO' ? 'BANCO BRADESCO'
    : sourceCode === 'ITAU' ? 'BANCO ITAÚ'
    : sourceCode === 'BB' ? 'BANCO DO BRASIL'
    : sourceCode === 'JUDICIAL' ? 'LEILÃO JUDICIAL'
    : sourceCode === 'ZUK' ? 'PORTAL ZUK'
    : sourceCode === 'MEGA' ? 'MEGA LEILÕES'
    : sourceCode === 'CAIXA' ? 'CAIXA ECONÔMICA FEDERAL'
    : (raw.originBank || 'CAIXA ECONÔMICA FEDERAL');

  const mappedOriginBank: Property['originBank'] = sourceCode === 'SANTANDER' ? 'Santander'
    : sourceCode === 'BRADESCO' ? 'Bradesco'
    : sourceCode === 'ITAU' ? 'Itaú'
    : sourceCode === 'BB' ? 'Banco do Brasil'
    : sourceCode === 'CAIXA' ? 'Caixa Econômica Federal'
    : 'Outro Banco';

  // Foto oficial ou fallback
  const hdnImovel = extractHdnImovelFromUrl(raw.source_url || '') || raw.source_property_id;
  const cleanHdn = String(hdnImovel || '').replace(/\D/g, '');
  const paddedCaixaHdn = cleanHdn ? cleanHdn.padStart(13, '0') : '';
  const officialCaixaPhoto = paddedCaixaHdn ? `https://venda-imoveis.caixa.gov.br/fotos/F${paddedCaixaHdn}21.jpg` : '';
  const mainPhoto = raw.main_photo_url || officialCaixaPhoto;
  const fallbackList = PROPERTY_TYPE_FALLBACK_IMAGES[category] || PROPERTY_TYPE_FALLBACK_IMAGES.Apartamento;
  const fallbackPhoto = fallbackList[index % fallbackList.length];

  return {
    id: raw.id || `prop-${raw.source_property_id || index}`,
    code: `G2-${raw.source_property_id || index}`,
    sourcePropertyId: raw.source_property_id ? String(raw.source_property_id) : undefined,
    sourceCode: sourceCode || 'CAIXA',
    title: raw.title || `${category} em ${city}`,
    description: raw.description || `Oportunidade ${sourceBank} em ${city}/${state}. Desconto de ${discount}%.`,
    category,
    acquisitionType: acqType,
    occupancyStatus: occStatus,
    address: {
      street: raw.address || `Bairro ${raw.neighborhood || 'Central'}`,
      number: '',
      neighborhood: raw.neighborhood || 'Bairro Central',
      city: city,
      state: state,
      zip: raw.zipcode || '00000-000',
      lat: safeCoords.lat,
      lng: safeCoords.lng,
      geocodePrecision,
    },
    appraisalValue: appraisalValue,
    firstAuctionPrice: raw.first_auction_value || (raw.has_both_auctions ? appraisalValue : 0),
    firstAuctionDate: raw.first_auction_date || raw.auction_date || '',
    secondAuctionPrice: raw.second_auction_value || saleValue,
    secondAuctionDate: raw.second_auction_date || '',
    hasBothAuctions: Boolean(raw.has_both_auctions || (raw.first_auction_date && raw.second_auction_date)),
    area: Math.round(Number(area)),
    bedrooms: Number(bedrooms),
    bathrooms: 2,
    parkingSpaces: Number(parkingSpaces),
    floor: gfInfo.floorNumber ?? undefined,
    auctioneerName: raw.auctioneer || (raw.source === 'CAIXA' ? 'Mega Leilões / Leiloeiro Oficial CAIXA' : raw.source === 'SANTANDER' ? 'Zukerman / Mega Leilões Santander' : 'Sodré Santoro / Biasi Bradesco'),
    auctioneerSite: raw.source_url || 'https://venda-imoveis.caixa.gov.br',
    isAuctioneerVerified: true,
    bankName: sourceBank,
    originBank: mappedOriginBank,
    debts: {
      iptu: Math.round(saleValue * 0.012),
      condominium: Math.round(saleValue * 0.008),
      legalDebts: 0,
      utilityDebts: 0,
      isBuyerResponsible: false,
    },
    estimatedMarketPrice: appraisalValue,
    askingPricePerM2Range: [Math.round(saleValue / (area || 1) * 0.9), Math.round(saleValue / (area || 1) * 1.3)],
    estimatedMarketPricePerM2: Math.round(appraisalValue / (area || 1)),
    acquisitionPricePerM2: Math.round(saleValue / (area || 1)),
    apparentDiscountPercentage: discount,
    opportunityScore: Math.min(10, Math.max(7, Math.round(discount / 10) + 3)),
    riskScore: occStatus === 'Desocupado' ? 2 : 4,
    liquidityScore: 8.5,
    locationScore: 8.0,
    legalComplexityScore: 3.5,
    renovationEstimate: Math.round(saleValue * 0.08),
    safetyIndex: {
      level: 'Risco Moderado',
      score: 0,
      recentIncidentsCount: 0,
      summary: 'Análise sob demanda na Ficha 360° (não auditado automaticamente)',
      provenance: 'REQUER VALIDAÇÃO',
    },
    floodRisk: {
      level: 'Moderado',
      distanceToRiskZoneMeters: 0,
      summary: 'Verificação hidrológica sob demanda (requer validação)',
    },
    noiseIndex: {
      level: 'Moderado',
      sources: [],
      summary: 'Verificação de entorno sob demanda via Street View',
    },
    urbanAmenities: {
      walkabilityScore: 0,
      schoolsNearby: 0,
      hospitalsNearby: 0,
      supermarketsNearby: 0,
      publicTransportNearby: 0,
    },
    newsIntelligence: [],
    comparables: [],
    images: mainPhoto ? [mainPhoto, fallbackPhoto] : [fallbackPhoto],
    editalUrl: raw.source_url || '',
    matriculaUrl: '',
    lifecycleStep: 2,
    isFinancable: raw.accepts_financing === true,
    minDownPaymentPercentage: 5,
  };
}
