import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Search,
  Filter,
  RefreshCw,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Building2,
  MapPin,
  BadgePercent,
  ArrowUpDown,
  X,
  Sparkles,
  Calculator,
  CreditCard,
  AlertCircle,
  Route,
  Map as MapIcon,
  LayoutGrid,
  Columns2,
  FileText,
  Check,
  Heart,
  Car,
  Layers,
  Globe,
  Share2,
  MessageCircle,
  Copy,
  ClipboardList,
  Lock,
  Clock,
} from 'lucide-react';

import {
  supabase,
  CATALOG_LEAN_COLUMNS,
  queryPropertiesFromSupabase,
  fetchDistinctStatesFromSupabase,
  fetchDistinctCitiesByStateFromSupabase,
  fetchDistinctNeighborhoodsFromSupabase,
  fetchDistinctPropertyTypesFromSupabase,
  fetchDistinctSaleModalitiesFromSupabase,
  fetchCatalogSummaryStatsFromSupabase,
  fetchBankFreshnessFromSupabase,
  clearCatalogCaches,
  type BankFreshnessInfo,
  type PropertyFilterParams,
} from '../lib/supabaseClient';

import type { Property } from '../types/auction';
import { adaptCatalogItemToProperty } from '../utils/propertyAdapter';
import { formatCurrencyBRL } from '../utils/financial';
import { cleanCaixaAddressForMaps } from '../utils/addressSanitizer';
import { getCaixaPropertyPageUrl } from '../utils/caixaEditalHelper';
import { extractHdnImovelFromUrl } from '../utils/caixaListImporter';
import {
  getAuctionValues,
  getPaymentConditions,
  formatStandardPropertyId,
  extractCleanPropertyAddress,
  extractPropertyLocationTokens,
  extractPropertyGarageAndFloor,
  GARAGE_SIZE_LABELS,
  type GarageSizeCategory,
  type FloorRangeCategory,
} from '../utils/propertyAuctionHelper';
import { EditalAnalysisModal } from './EditalAnalysisModal';
import { FinanciamentoCaixaModal } from './FinanciamentoCaixaModal';
import { BancosAdminPage } from './BancosAdminPage';
import { AiInvestmentReportModal } from './AiInvestmentReportModal';
import { LocationIntelligenceModal } from './LocationIntelligenceModal';
import { CuratedSelectionReportModal } from './CuratedSelectionReportModal';
import { PropertyMap } from './PropertyMap';
import { useTenant } from '../config/tenant';
import { useAuth } from '../config/auth';
import { useFavorites } from '../config/favorites';
import { fetchFreshFavoriteProperties, getFavoritePropertyKey } from '../utils/favoritesService';
import { buildPropertyPortalLinks } from '../utils/portalLinksHelper';
import {
  buildPropertyWhatsAppUrl,
  copyPropertyShareLink,
  validateShareLinkParams,
  buildPlatformHomeUrl,
  getCanonicalShareId,
  type ShareLinkExpiryHours,
} from '../utils/propertyShare';
import { createShareToken, buildControlledShareUrl } from '../utils/shareTokensService';
import {
  fetchBestOffersIa,
  selectTopOffersByApprovedCities,
  type BestOfferCityEvaluation,
  type BestOfferScoredProperty,
  type LiquidityTier,
} from '../utils/bestOffersService';

function sortAndFilterFavoriteItems(
  items: any[],
  selectedBank: string,
  sortBy: string,
  areaType: 'private_area' | 'total_area' | 'land_area',
  garageFilter: '' | 'WITH_GARAGE' | 'TWO_PLUS' | 'WITHOUT_GARAGE',
  garageSizeFilter: GarageSizeCategory | '',
  floorRangeFilter: FloorRangeCategory | '',
  floorExactInput: string
): any[] {
  let filtered =
    selectedBank && selectedBank !== 'ALL'
      ? items.filter((p) => (p.source || 'CAIXA').toUpperCase() === selectedBank.toUpperCase())
      : items;

  const exactNum = floorExactInput.trim() !== '' ? Number(floorExactInput) : null;
  if (garageFilter || garageSizeFilter || floorRangeFilter || (exactNum !== null && !Number.isNaN(exactNum))) {
    filtered = filtered.filter((p) => {
      const gf = extractPropertyGarageAndFloor(p);
      if (garageFilter === 'WITH_GARAGE' && !(gf.parkingSpaces !== null && gf.parkingSpaces >= 1)) return false;
      if (garageFilter === 'TWO_PLUS' && !(gf.parkingSpaces !== null && gf.parkingSpaces >= 2)) return false;
      if (garageFilter === 'WITHOUT_GARAGE' && gf.parkingSpaces !== 0) return false;
      if (garageSizeFilter && gf.garageSizeCategory !== garageSizeFilter) return false;
      if (exactNum !== null && !Number.isNaN(exactNum)) {
        if (gf.floorNumber !== exactNum) return false;
      } else if (floorRangeFilter && gf.floorCategory !== floorRangeFilter) {
        return false;
      }
      return true;
    });
  }

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (sortBy) {
      case 'price_asc':
        return (Number(a.current_minimum_value || a.sale_value || 0) || Infinity) -
          (Number(b.current_minimum_value || b.sale_value || 0) || Infinity);
      case 'appraisal_desc':
        return Number(b.appraisal_value || 0) - Number(a.appraisal_value || 0);
      case 'area_desc':
        return Number(b[areaType] || b.private_area || b.total_area || 0) -
          Number(a[areaType] || a.private_area || a.total_area || 0);
      case 'neighborhood_asc':
        return String(a.neighborhood || '').localeCompare(String(b.neighborhood || ''), 'pt-BR');
      case 'address_asc':
        return String(a.address || '').localeCompare(String(b.address || ''), 'pt-BR');
      case 'recent_desc':
        return String(b._favoriteCreatedAt || '').localeCompare(String(a._favoriteCreatedAt || ''));
      case 'discount_desc':
      default:
        return Number(b.discount_percentage || 0) - Number(a.discount_percentage || 0);
    }
  });
  return sorted;
}

interface PropertyCatalogPageProps {
  onOpenAdmin?: () => void;
  onOpenJourney?: (property: any) => void;
  onPropertiesLoaded?: (adapted: Property[]) => void;
  onOpenMaxBid?: (property: Property) => void;
  onOpenDetail360?: (property: Property) => void;
  onOpenPlans?: () => void;
  onOpenAuth?: () => void;
}

export const PropertyCatalogPage: React.FC<PropertyCatalogPageProps> = ({
  onOpenAdmin: _onOpenAdmin,
  onOpenJourney,
  onPropertiesLoaded,
  onOpenMaxBid: _onOpenMaxBid,
  onOpenDetail360,
  onOpenPlans,
  onOpenAuth,
}) => {
  const { tenant, refreshTenantFromDb } = useTenant();
  const { user } = useAuth();
  const {
    favorites,
    favoritesCount,
    isFavorite,
    toggleFavorite,
    isCloudSynced: isFavoritesCloudSynced,
  } = useFavorites();
  const canShowAdminSyncTab = tenant.features.adminSync || Boolean(user?.isManager);
  const canUseBestOffersIa = Boolean(user?.isManager || tenant.features.bestOffersIa !== false);
  const [isBestOffersUpgradeOpen, setIsBestOffersUpgradeOpen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'catalog' | 'sync'>('catalog');
  const [onlyFavorites, setOnlyFavorites] = useState<boolean>(false);
  const [favoritePropertiesData, setFavoritePropertiesData] = useState<any[]>([]);
  const [loadingFavorites, setLoadingFavorites] = useState<boolean>(false);
  const [isBestOffersMode, setIsBestOffersMode] = useState<boolean>(false);
  const [loadingBestOffers, setLoadingBestOffers] = useState<boolean>(false);
  const [bestOffersError, setBestOffersError] = useState<string | null>(null);
  const [bestOffersAiMode, setBestOffersAiMode] = useState<'GEMINI_LIVE' | 'DETERMINISTIC' | null>(null);
  const [bestOffersSummary, setBestOffersSummary] = useState<string>('');
  const [bestOffersCities, setBestOffersCities] = useState<BestOfferCityEvaluation[]>([]);
  const [approvedOfferCityKeys, setApprovedOfferCityKeys] = useState<Set<string>>(new Set());
  const [selectedLiquidityLevels, setSelectedLiquidityLevels] = useState<Set<LiquidityTier>>(
    () => new Set<LiquidityTier>(['ALTA', 'MEDIA', 'BAIXA'])
  );
  const [bestOffersCandidates, setBestOffersCandidates] = useState<BestOfferScoredProperty[]>([]);
  const [selectedForAiReport, setSelectedForAiReport] = useState<any[]>([]);
  const [isAiReportModalOpen, setIsAiReportModalOpen] = useState<boolean>(false);
  const [isCuratedReportOpen, setIsCuratedReportOpen] = useState<boolean>(false);
  const [openShareKey, setOpenShareKey] = useState<string | null>(null);
  const [copiedShareKey, setCopiedShareKey] = useState<string | null>(null);
  const [shareExpiryHours, setShareExpiryHours] = useState<ShareLinkExpiryHours>(72);
  const [shareGateState, setShareGateState] = useState<{
    reason: 'EXPIRED' | 'INVALID' | 'LIMIT_REACHED';
    expiresAt: Date | null;
  } | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'split' | 'map'>('grid');
  const [activeMapLayer, setActiveMapLayer] = useState<'default' | 'price' | 'flood' | 'safety' | 'noise' | '3d'>('default');
  const [isAdvancedFiltersOpen, setIsAdvancedFiltersOpen] = useState<boolean>(false);
  // Estatísticas Resumidas da Base e Frescor por Banco
  const [summaryStats, setSummaryStats] = useState<{
    totalActiveCount: number;
    lastImportDate: string | null;
    lastImportGeneratedAt: string | null;
  }>({
    totalActiveCount: 0,
    lastImportDate: null,
    lastImportGeneratedAt: null,
  });
  const [bankFreshness, setBankFreshness] = useState<BankFreshnessInfo[]>([]);

  // Opções Dinâmicas para os Selects (Seções 19, 20, 27, 28)
  const [availableStates, setAvailableStates] = useState<string[]>([]);
  const [availableCities, setAvailableCities] = useState<string[]>([]);
  const [availableNeighborhoods, setAvailableNeighborhoods] = useState<string[]>([]);
  const [availableTypes, setAvailableTypes] = useState<string[]>([]);
  const [availableModalities, setAvailableModalities] = useState<string[]>([]);

  // Estados dos Filtros (Seção 18 a 30)
  const [selectedState, setSelectedState] = useState<string>('SP');
  const [selectedCity, setSelectedCity] = useState<string>('');
  const [selectedNeighborhood, setSelectedNeighborhood] = useState<string>('');
  const [streetFilter, setStreetFilter] = useState<string>('');
  const [condominiumFilter, setCondominiumFilter] = useState<string>('');
  const skipNextCityResetRef = useRef<boolean>(false);
  const [selectedBank, setSelectedBank] = useState<string>('ALL');
  const [priceMinInput, setPriceMinInput] = useState<string>('');
  const [priceMaxInput, setPriceMaxInput] = useState<string>('');
  const [appraisalMinInput, setAppraisalMinInput] = useState<string>('');
  const [appraisalMaxInput, setAppraisalMaxInput] = useState<string>('');
  const [discountMin, setDiscountMin] = useState<number | undefined>(undefined);
  const [financing, setFinancing] = useState<boolean | null>(null);
  const [occupancy, setOccupancy] = useState<'OCCUPIED' | 'VACANT' | 'UNKNOWN' | null>(null);
  const [areaType, setAreaType] = useState<'private_area' | 'total_area' | 'land_area'>('private_area');
  const [areaMinInput, setAreaMinInput] = useState<string>('');
  const [areaMaxInput, setAreaMaxInput] = useState<string>('');
  const [propertyType, setPropertyType] = useState<string>('Todos');
  const [saleModality, setSaleModality] = useState<string>('Todas');
  const [garageFilter, setGarageFilter] = useState<'' | 'WITH_GARAGE' | 'TWO_PLUS' | 'WITHOUT_GARAGE'>('');
  const [garageSizeFilter, setGarageSizeFilter] = useState<GarageSizeCategory | ''>('');
  const [floorRangeFilter, setFloorRangeFilter] = useState<FloorRangeCategory | ''>('');
  const [floorExactInput, setFloorExactInput] = useState<string>('');

  // Ordenação e Paginação (Seção 32 & 33)
  const [sortBy, setSortBy] = useState<
    'discount_desc' | 'price_asc' | 'appraisal_desc' | 'area_desc' | 'recent_desc' | 'neighborhood_asc' | 'address_asc'
  >('discount_desc');
  const [page, setPage] = useState<number>(1);
  const pageSize = 24;

  // Estados de Dados do Catálogo
  const [properties, setProperties] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [isMemoryFallback, setIsMemoryFallback] = useState<boolean>(false);

  // Modal de Detalhes do Imóvel (Seção 38)
  const [selectedDetailProperty, setSelectedDetailProperty] = useState<any | null>(null);

  // Modal de Análise de Edital via G2 AI
  const [selectedEditalProperty, setSelectedEditalProperty] = useState<any | null>(null);

  // Modal de Raio-X Local IA (Liquidez, Enchentes, Energia, Segurança e Infraestrutura)
  const [selectedLocationProperty, setSelectedLocationProperty] = useState<any | null>(null);

  // Modal do Simulador de Financiamento CAIXA
  const [selectedFinancingProperty, setSelectedFinancingProperty] = useState<any | null>(null);

  // Carregar estatísticas e opções dos selects no primeiro render
  useEffect(() => {
    async function loadInitialOptions() {
      const [statsRes, freshnessRes] = await Promise.all([
        fetchCatalogSummaryStatsFromSupabase(),
        fetchBankFreshnessFromSupabase(),
      ]);
      setSummaryStats(statsRes);
      setBankFreshness(freshnessRes);

      const states = await fetchDistinctStatesFromSupabase();
      setAvailableStates(states);
      if (states.length > 0 && !states.includes('SP')) {
        setSelectedState(states[0]);
      }

      const types = await fetchDistinctPropertyTypesFromSupabase();
      setAvailableTypes(types);

      const mods = await fetchDistinctSaleModalitiesFromSupabase();
      setAvailableModalities(mods);
    }
    loadInitialOptions();
  }, []);

  // Deep-link de compartilhamento (?imovel=<id>&exp=...&sig=...): valida expiração e limite gratuito antes de abrir
  useEffect(() => {
    if (typeof window === 'undefined' || !supabase) return;
    const validation = validateShareLinkParams(window.location.search, tenant.slug);
    if (!validation.isSharedLink || !validation.imovelId) return;

    if (!user) {
      if (validation.isExpired || validation.isTampered) {
        setShareGateState({
          reason: validation.isExpired ? 'EXPIRED' : 'INVALID',
          expiresAt: validation.expiresAt,
        });
        return;
      }

      try {
        const storageKey = 'g2_anon_shared_views_v1';
        const raw = localStorage.getItem(storageKey);
        const viewed: string[] = raw ? JSON.parse(raw) : [];
        const uniqueViewed = Array.isArray(viewed) ? viewed : [];
        if (!uniqueViewed.includes(validation.imovelId)) {
          if (uniqueViewed.length >= 3) {
            setShareGateState({
              reason: 'LIMIT_REACHED',
              expiresAt: validation.expiresAt,
            });
            return;
          }
          localStorage.setItem(storageKey, JSON.stringify([...uniqueViewed, validation.imovelId]));
        }
      } catch {
        // segue normalmente se storage estiver indisponível
      }
    }

    setShareGateState(null);
    const imovelParam = validation.imovelId;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(imovelParam);
    const col = isUuid ? 'id' : 'source_property_id';
    supabase
      .from('properties')
      .select(CATALOG_LEAN_COLUMNS)
      .eq(col, imovelParam)
      .limit(1)
      .maybeSingle()
      .then(
        ({ data }) => {
          if (data) {
            setSelectedDetailProperty(data);
          }
        },
        () => {
          // ignora link inválido silenciosamente
        }
      );
  }, [tenant.slug, user]);

  // Carregar cidades dependentes sempre que o estado selecionado mudar (Seção 20)
  useEffect(() => {
    async function loadCities() {
      if (selectedState) {
        const cities = await fetchDistinctCitiesByStateFromSupabase(selectedState);
        setAvailableCities(cities);
        if (skipNextCityResetRef.current) {
          skipNextCityResetRef.current = false;
        } else {
          setSelectedCity(''); // Limpar cidade ao trocar de estado (Seção 20)
          setSelectedNeighborhood('');
        }
      } else {
        setAvailableCities([]);
        setSelectedCity('');
        setSelectedNeighborhood('');
      }
    }
    loadCities();
  }, [selectedState]);

  // Carregar bairros dependentes sempre que UF ou Cidade mudar
  useEffect(() => {
    async function loadNeighborhoods() {
      if (selectedState) {
        const neighs = await fetchDistinctNeighborhoodsFromSupabase(selectedState, selectedCity);
        setAvailableNeighborhoods(neighs);
      } else {
        setAvailableNeighborhoods([]);
      }
    }
    loadNeighborhoods();
  }, [selectedState, selectedCity]);

  // Função principal de busca ao Supabase
  const executeSearch = useCallback(async (targetPage: number = 1) => {
    setLoading(true);
    setPage(targetPage);

    try {
      const params: PropertyFilterParams = {
        state: selectedState || undefined,
        city: selectedCity || undefined,
        neighborhood: selectedNeighborhood || undefined,
        street: streetFilter || undefined,
        condominium: condominiumFilter || undefined,
        source: selectedBank !== 'ALL' ? selectedBank : undefined,
        priceMin: priceMinInput ? Number(priceMinInput) : undefined,
        priceMax: priceMaxInput ? Number(priceMaxInput) : undefined,
        appraisalMin: appraisalMinInput ? Number(appraisalMinInput) : undefined,
        appraisalMax: appraisalMaxInput ? Number(appraisalMaxInput) : undefined,
        discountMin: discountMin !== undefined ? discountMin : undefined,
        financing: financing,
        occupancy: occupancy,
        areaType: areaType,
        areaMin: areaMinInput ? Number(areaMinInput) : undefined,
        areaMax: areaMaxInput ? Number(areaMaxInput) : undefined,
        propertyType: propertyType !== 'Todos' ? propertyType : undefined,
        saleModality: saleModality !== 'Todas' ? saleModality : undefined,
        garage: garageFilter || null,
        garageSize: garageSizeFilter || null,
        floorRange: floorRangeFilter || null,
        floorExact: floorExactInput.trim() !== '' ? Number(floorExactInput) : null,
        sortBy: sortBy,
        page: targetPage,
        pageSize: pageSize,
      };

      const res = await queryPropertiesFromSupabase(params);

      const loaded = res?.data || [];
      setProperties(loaded);
      setTotalCount(res?.totalCount || 0);
      setTotalPages(res?.totalPages || 1);
      setIsMemoryFallback(Boolean(res?.isMemoryFallback));

      if (onPropertiesLoaded && loaded.length > 0) {
        onPropertiesLoaded(loaded.map((item: any, idx: number) => adaptCatalogItemToProperty(item, idx)));
      }
    } catch (err) {
      console.error('[executeSearch Error]', err);
    } finally {
      setLoading(false);
    }
  }, [
    selectedState,
    selectedCity,
    selectedNeighborhood,
    streetFilter,
    condominiumFilter,
    selectedBank,
    priceMinInput,
    priceMaxInput,
    appraisalMinInput,
    appraisalMaxInput,
    discountMin,
    financing,
    occupancy,
    areaType,
    areaMinInput,
    areaMaxInput,
    propertyType,
    saleModality,
    garageFilter,
    garageSizeFilter,
    floorRangeFilter,
    floorExactInput,
    sortBy,
    pageSize,
  ]);

  // Volta para o catálogo se adminSync for desabilitado
  useEffect(() => {
    if (!canShowAdminSyncTab && activeTab === 'sync') {
      setActiveTab('catalog');
    }
  }, [canShowAdminSyncTab, activeTab]);

  const refreshCatalogMetadata = useCallback(async () => {
    clearCatalogCaches();
    const [statsRes, freshnessRes, states, types, mods] = await Promise.all([
      fetchCatalogSummaryStatsFromSupabase(),
      fetchBankFreshnessFromSupabase(),
      fetchDistinctStatesFromSupabase(),
      fetchDistinctPropertyTypesFromSupabase(),
      fetchDistinctSaleModalitiesFromSupabase(),
    ]);
    setSummaryStats(statsRes);
    setBankFreshness(freshnessRes);
    setAvailableStates(states);
    setAvailableTypes(types);
    setAvailableModalities(mods);
    if (selectedState) {
      const cities = await fetchDistinctCitiesByStateFromSupabase(selectedState);
      setAvailableCities(cities);
    }
  }, [selectedState]);

  // Se mapa for desabilitado no tenant, força modo grid
  useEffect(() => {
    if (!tenant.features.map && viewMode !== 'grid') {
      setViewMode('grid');
    }
  }, [tenant.features.map, viewMode]);

  // Carrega dados atualizados dos favoritos quando o filtro Favoritos estiver ativo
  useEffect(() => {
    if (!onlyFavorites) return;
    let active = true;
    setLoadingFavorites(true);
    fetchFreshFavoriteProperties(favorites)
      .then((rows) => {
        if (active) setFavoritePropertiesData(rows);
      })
      .finally(() => {
        if (active) setLoadingFavorites(false);
      });
    return () => {
      active = false;
    };
  }, [onlyFavorites, favorites]);

  const sortedFilteredFavorites = useMemo(() => {
    const activeFavKeys = new Set(favorites.map((f) => f.property_key));
    const stillFavorited = favoritePropertiesData.filter((item) =>
      activeFavKeys.has(getFavoritePropertyKey(item))
    );
    return sortAndFilterFavoriteItems(
      stillFavorited,
      selectedBank,
      sortBy,
      areaType,
      garageFilter,
      garageSizeFilter,
      floorRangeFilter,
      floorExactInput
    );
  }, [
    favoritePropertiesData,
    favorites,
    selectedBank,
    sortBy,
    areaType,
    garageFilter,
    garageSizeFilter,
    floorRangeFilter,
    floorExactInput,
  ]);

  const visibleBestOffersCities = useMemo(
    () => bestOffersCities.filter((c) => selectedLiquidityLevels.has(c.liquidityRating)),
    [bestOffersCities, selectedLiquidityLevels]
  );

  const bestOffersTop10 = useMemo(
    () =>
      selectTopOffersByApprovedCities(
        bestOffersCandidates,
        approvedOfferCityKeys,
        10,
        selectedLiquidityLevels
      ),
    [bestOffersCandidates, approvedOfferCityKeys, selectedLiquidityLevels]
  );

  const toggleLiquidityLevel = (level: LiquidityTier) => {
    setSelectedLiquidityLevels((prev) => {
      const next = new Set(prev);
      if (next.has(level)) next.delete(level);
      else next.add(level);
      return next;
    });
  };

  const handleRunBestOffers = useCallback(
    async (opts?: { excludeUnchecked?: boolean; overrideLevels?: LiquidityTier[] }) => {
      setOnlyFavorites(false);
      setIsBestOffersMode(true);
      setLoadingBestOffers(true);
      setBestOffersError(null);

      const excludedCities = opts?.excludeUnchecked
        ? bestOffersCities
            .filter((c) => !approvedOfferCityKeys.has(c.cityKey))
            .map((c) => c.cityKey)
        : [];
      const activeLevels = opts?.overrideLevels || Array.from(selectedLiquidityLevels);

      try {
        const res = await fetchBestOffersIa({
          state: selectedState || undefined,
          selectedBank,
          propertyType,
          priceMin: priceMinInput ? Number(priceMinInput) : null,
          priceMax: priceMaxInput ? Number(priceMaxInput) : null,
          discountMin: discountMin ?? null,
          financing,
          excludedCities,
          liquidityLevels: activeLevels,
          tenantId: tenant.id,
          userId: user?.id,
        });

        refreshTenantFromDb().catch(() => {});

        setBestOffersAiMode(res.aiMode);
        setBestOffersSummary(res.summary);
        setBestOffersCities(res.recommendedCities || []);
        setBestOffersCandidates(res.candidateProperties || []);
        const nextCityKeys = new Set((res.recommendedCities || []).map((c) => c.cityKey));
        setApprovedOfferCityKeys(nextCityKeys);

        const initialTop10 = selectTopOffersByApprovedCities(
          res.candidateProperties || [],
          nextCityKeys,
          10,
          new Set(activeLevels)
        );
        if (onPropertiesLoaded && initialTop10.length > 0) {
          onPropertiesLoaded(
            initialTop10.map((item: any, idx: number) => adaptCatalogItemToProperty(item, idx))
          );
        }
      } catch (err: any) {
        setBestOffersError(err?.message || 'Erro ao buscar melhores ofertas com IA.');
      } finally {
        setLoadingBestOffers(false);
      }
    },
    [
      approvedOfferCityKeys,
      bestOffersCities,
      discountMin,
      financing,
      onPropertiesLoaded,
      priceMaxInput,
      priceMinInput,
      propertyType,
      selectedBank,
      selectedLiquidityLevels,
      selectedState,
      tenant.id,
      user?.id,
      refreshTenantFromDb,
    ]
  );

  const toggleApprovedOfferCity = (cityKey: string) => {
    setApprovedOfferCityKeys((prev) => {
      const next = new Set(prev);
      if (next.has(cityKey)) next.delete(cityKey);
      else next.add(cityKey);
      return next;
    });
  };

  const displayedTotalCount = isBestOffersMode
    ? bestOffersTop10.length
    : onlyFavorites
    ? sortedFilteredFavorites.length
    : totalCount;
  const displayedTotalPages = isBestOffersMode
    ? 1
    : onlyFavorites
    ? Math.max(1, Math.ceil(sortedFilteredFavorites.length / pageSize))
    : totalPages;
  const displayedProperties = useMemo(() => {
    if (isBestOffersMode) return bestOffersTop10;
    if (!onlyFavorites) return properties;
    const safePage = Math.min(page, displayedTotalPages);
    const start = (safePage - 1) * pageSize;
    return sortedFilteredFavorites.slice(start, start + pageSize);
  }, [isBestOffersMode, bestOffersTop10, onlyFavorites, properties, sortedFilteredFavorites, page, pageSize, displayedTotalPages]);

  const effectiveLoading = isBestOffersMode
    ? loadingBestOffers
    : onlyFavorites
    ? loadingFavorites
    : loading;

  const adaptedPropertiesForMap = useMemo(
    () => displayedProperties.map((item, idx) => adaptCatalogItemToProperty(item, idx)),
    [displayedProperties]
  );

  const activeAdvancedFilterCount = useMemo(() => {
    let count = 0;
    if (propertyType !== 'Todos') count++;
    if (saleModality !== 'Todas') count++;
    if (priceMinInput) count++;
    if (appraisalMinInput || appraisalMaxInput) count++;
    if (financing !== null) count++;
    if (occupancy !== null) count++;
    if (areaMinInput || areaMaxInput) count++;
    if (garageFilter) count++;
    if (garageSizeFilter) count++;
    if (floorRangeFilter || floorExactInput.trim() !== '') count++;
    return count;
  }, [
    propertyType,
    saleModality,
    priceMinInput,
    appraisalMinInput,
    appraisalMaxInput,
    financing,
    occupancy,
    areaMinInput,
    areaMaxInput,
    garageFilter,
    garageSizeFilter,
    floorRangeFilter,
    floorExactInput,
  ]);

  // Executar busca inicial e quando mudar a ordenação ou banco
  useEffect(() => {
    executeSearch(1);
  }, [sortBy, selectedBank, executeSearch]);

  const handleClearFilters = () => {
    setOnlyFavorites(false);
    setSelectedState('SP');
    setSelectedCity('');
    setSelectedNeighborhood('');
    setStreetFilter('');
    setCondominiumFilter('');
    setSelectedBank('ALL');
    setPriceMinInput('');
    setPriceMaxInput('');
    setAppraisalMinInput('');
    setAppraisalMaxInput('');
    setDiscountMin(undefined);
    setFinancing(null);
    setOccupancy(null);
    setAreaType('private_area');
    setAreaMinInput('');
    setAreaMaxInput('');
    setPropertyType('Todos');
    setSaleModality('Todas');
    setGarageFilter('');
    setGarageSizeFilter('');
    setFloorRangeFilter('');
    setFloorExactInput('');
    setPage(1);
  };

  const handleFilterSameLocation = (
    prop: any,
    mode: 'condominium' | 'neighborhood' | 'street'
  ) => {
    const tokens = extractPropertyLocationTokens(prop);
    const targetUf = String(prop?.state || selectedState || 'SP').trim().toUpperCase();
    const targetCity = String(prop?.city || '').trim();

    setOnlyFavorites(false);
    if (targetUf && targetUf !== selectedState) {
      skipNextCityResetRef.current = true;
      setSelectedState(targetUf);
    }
    setSelectedCity(targetCity);
    setSelectedNeighborhood(mode === 'neighborhood' ? tokens.neighborhood || '' : '');
    setStreetFilter(mode === 'street' ? tokens.street || '' : '');
    setCondominiumFilter(mode === 'condominium' ? tokens.condominium || '' : '');
    setSelectedDetailProperty(null);
    setPage(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const getPropSelectionKey = (prop: any): string =>
    String(prop?.id || prop?.source_property_id || '');

  const isSelectedForAiReport = (prop: any): boolean => {
    const key = getPropSelectionKey(prop);
    return Boolean(key && selectedForAiReport.some((item) => getPropSelectionKey(item) === key));
  };

  const toggleAiReportSelection = (prop: any) => {
    const key = getPropSelectionKey(prop);
    if (!key) return;
    setSelectedForAiReport((prev) => {
      if (prev.some((item) => getPropSelectionKey(item) === key)) {
        return prev.filter((item) => getPropSelectionKey(item) !== key);
      }
      if (prev.length >= 6) {
        return prev;
      }
      return [...prev, prop];
    });
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5 font-sans">
      
      {/* BARRA SUPERIOR DO CATÁLOGO */}
      <div
        className="relative overflow-hidden bg-white/95 backdrop-blur-md text-slate-800 p-5 sm:p-6 rounded-3xl border shadow-sm space-y-4 transition-colors"
        style={{
          backgroundImage: `linear-gradient(135deg, ${tenant.primaryColor}12 0%, rgba(255,255,255,0.92) 48%, ${tenant.accentColor}12 100%)`,
          borderColor: `${tenant.primaryColor}26`,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5">
            <span
              className="text-white font-black text-[11px] px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-xs"
              style={{ backgroundColor: tenant.primaryColor }}
            >
              <Sparkles className="w-3.5 h-3.5" /> Oportunidades
            </span>
            <span className="bg-emerald-50 text-emerald-700 border border-emerald-200/90 text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Base Multi-Bancos
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('catalog');
                setOnlyFavorites((prev) => !prev);
                setPage(1);
              }}
              className={`px-3.5 py-2 rounded-2xl text-xs font-black shadow-sm flex items-center gap-1.5 transition-all active:scale-95 border ${
                onlyFavorites
                  ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-600'
                  : 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
              }`}
              title="Exibir imóveis favoritados"
            >
              <Heart className={`w-3.5 h-3.5 ${onlyFavorites ? 'fill-current' : ''}`} />
              <span>Favoritos ({favoritesCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAiReportModalOpen(true)}
              className="px-3.5 py-2 rounded-2xl text-xs font-black bg-slate-900 hover:bg-slate-800 text-white shadow-sm flex items-center gap-1.5 transition-all active:scale-95"
              title="Gerar ou visualizar relatórios comparativos com Inteligência Artificial"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>
                Relatórios IA{selectedForAiReport.length > 0 ? ` (${selectedForAiReport.length})` : ''}
              </span>
            </button>

            {/* SELETOR DE MODO ADMIN: Área única de Sync & Importação CAIXA */}
            {canShowAdminSyncTab && (
              <div className="flex items-center bg-slate-100/90 backdrop-blur-sm p-1 rounded-2xl border border-slate-200/80">
                <button
                  onClick={() => setActiveTab('catalog')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    activeTab === 'catalog'
                      ? 'text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  style={activeTab === 'catalog' ? { backgroundColor: tenant.primaryColor } : undefined}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Catálogo</span>
                </button>
                <button
                  onClick={() => setActiveTab('sync')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    activeTab === 'sync'
                      ? 'text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  style={activeTab === 'sync' ? { backgroundColor: tenant.primaryColor } : undefined}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      activeTab === 'sync' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                  <span>Sync &amp; Importação CAIXA</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Catálogo de Imóveis em Leilão
            </h1>
            <p className="text-xs text-slate-600 font-medium mt-1">
              Oportunidades da Caixa Econômica, Bradesco, Santander, Itaú, Banco do Brasil, Portal Zuk, Mega Leilões e Judiciais.
            </p>

            {/* Pills Únicas de Bancos e Origens */}
            <div className="flex flex-wrap items-center gap-1.5 mt-3">
              {[
                { id: 'ALL', label: 'Todos' },
                { id: 'CAIXA', label: 'Caixa' },
                { id: 'BRADESCO', label: 'Bradesco' },
                { id: 'SANTANDER', label: 'Santander' },
                { id: 'ITAU', label: 'Itaú' },
                { id: 'BB', label: 'Banco do Brasil' },
                { id: 'JUDICIAL', label: 'Judicial' },
                { id: 'ZUK', label: 'Portal Zuk' },
                { id: 'MEGA', label: 'Mega Leilões' },
              ].map((b) => (
                <button
                  key={b.id}
                  onClick={() => setSelectedBank(b.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    selectedBank === b.id
                      ? 'text-white font-black shadow-sm'
                      : 'bg-white/80 hover:bg-white text-slate-700 border border-slate-200/90 hover:border-slate-300'
                  }`}
                  style={selectedBank === b.id ? { backgroundColor: tenant.primaryColor } : undefined}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-4 text-xs bg-white/80 backdrop-blur-sm px-4 py-3 rounded-2xl border border-slate-200/90 shadow-xs shrink-0">
            <div>
              <span className="text-slate-500 block text-[10px] uppercase font-bold tracking-wide">
                {onlyFavorites ? 'Favoritos' : 'Encontrados'}
              </span>
              <span className="text-emerald-600 font-black text-sm">{displayedTotalCount.toLocaleString()} imóveis</span>
            </div>
            {summaryStats.totalActiveCount > 0 && (
              <div className="sm:border-l sm:border-slate-200 sm:pl-4">
                <span className="text-slate-500 block text-[10px] uppercase font-bold tracking-wide">Base Ativa</span>
                <span className="text-slate-900 font-black text-sm">{summaryStats.totalActiveCount.toLocaleString()}</span>
              </div>
            )}
          </div>
        </div>

        {/* SELO VISÍVEL DE ATUALIZAÇÃO REAL POR BANCO */}
        {bankFreshness.length > 0 && (
          <div className="pt-3 border-t border-slate-200/80 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 font-bold uppercase tracking-wider text-[10px] mr-1">
              Última Atualização dos Bancos:
            </span>
            {bankFreshness
              .filter((b) => b.activeCount > 0 || ['CAIXA', 'BRADESCO', 'SANTANDER', 'ITAU'].includes(b.source))
              .map((b) => {
              const syncDate = b.lastSyncedAt ? new Date(b.lastSyncedAt) : null;
              const isRecent =
                syncDate !== null && !isNaN(syncDate.getTime()) && Date.now() - syncDate.getTime() < 48 * 3600 * 1000;
              const genDateFormatted = b.sourceGeneratedAt
                ? b.sourceGeneratedAt.split('-').reverse().join('/')
                : null;
              const syncFormatted =
                syncDate && !isNaN(syncDate.getTime())
                  ? syncDate.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                  : null;

              return (
                <div
                  key={b.source}
                  title={
                    canShowAdminSyncTab
                      ? isRecent
                        ? `Base sincronizada recentemente. Clique em "Sync & Importação CAIXA" acima para atualizar sob demanda.`
                        : `Base há mais de 48h sem atualização. Clique em "Sync & Importação CAIXA" acima para atualizar.`
                      : 'Base oficial monitorada e atualizada periodicamente pela plataforma.'
                  }
                  className="bg-white/75 border border-slate-200/80 px-2.5 py-1 rounded-xl flex items-center gap-1.5"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      b.activeCount === 0
                        ? 'bg-slate-400'
                        : isRecent
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                    }`}
                  />
                  <span className="font-black text-slate-900">{b.source}</span>
                  {b.activeCount > 0 ? (
                    <span className="text-slate-600">
                      · {b.activeCount.toLocaleString()} ativos
                      {genDateFormatted ? ` · Base ${genDateFormatted}` : ''}
                      {syncFormatted ? ` · Sync ${syncFormatted}` : ''}
                    </span>
                  ) : (
                    <span className="text-slate-500">· Sem carga ativa</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {activeTab === 'sync' && canShowAdminSyncTab ? (
        <div className="space-y-6">
          <BancosAdminPage
            onRefreshCatalog={() => {
              refreshCatalogMetadata();
              executeSearch(1);
            }}
            onGoToCatalog={() => {
              setActiveTab('catalog');
              refreshCatalogMetadata();
              executeSearch(1);
            }}
          />
        </div>
      ) : (
        <>
      {onlyFavorites ? (
        <div className="bg-gradient-to-r from-rose-50 via-white to-amber-50/60 border border-rose-200 rounded-3xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 bg-rose-600 text-white text-[11px] font-black px-3 py-1 rounded-full">
                <Heart className="w-3.5 h-3.5 fill-current" />
                <span>Meus Imóveis Favoritos ({favoritesCount})</span>
              </span>
              <span
                className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                  isFavoritesCloudSynced
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {isFavoritesCloudSynced ? '☁️ Sincronizado na sua conta' : '💾 Salvo neste navegador'}
              </span>
            </div>
            <p className="text-xs text-slate-600 font-medium">
              Exibindo seus imóveis salvos de todas as UFs com valores atualizados da base.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {displayedProperties.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedForAiReport(displayedProperties.slice(0, 6));
                  setIsAiReportModalOpen(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Comparar no Relatório IA</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOnlyFavorites(false);
                setPage(1);
              }}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold text-xs"
            >
              Ver Todos os Imóveis
            </button>
          </div>
        </div>
      ) : (
      /* PAINEL DE FILTROS EM 2 NÍVEIS (ENXUTO + AVANÇADO) */
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200 shadow-xs space-y-4">
        {/* Nível 1: Filtros Principais Sempre Visíveis (4 colunas proporcionais) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end text-xs">
          {/* ESTADO (UF) */}
          <div className="space-y-1">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Estado (UF)</label>
            <select
              value={selectedState}
              onChange={(e) => setSelectedState(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800 focus:ring-2 focus:ring-slate-400"
            >
              {availableStates.map((uf) => (
                <option key={uf} value={uf}>
                  {uf} — {uf === 'SP' ? 'São Paulo' : uf === 'RJ' ? 'Rio de Janeiro' : uf === 'MG' ? 'Minas Gerais' : uf === 'DF' ? 'Distrito Federal' : uf}
                </option>
              ))}
            </select>
          </div>

          {/* CIDADE */}
          <div className="space-y-1 relative">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Cidade</label>
            <div className="relative">
              <input
                type="text"
                placeholder={selectedCity ? selectedCity : `Todas (${availableCities.length})`}
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-900 text-xs placeholder:text-slate-400"
                list="cities-datalist"
              />
              {selectedCity && (
                <button
                  onClick={() => setSelectedCity('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                  title="Limpar cidade"
                >
                  ✕
                </button>
              )}
            </div>
            <datalist id="cities-datalist">
              {availableCities.map((city) => (
                <option key={city} value={city} />
              ))}
            </datalist>
          </div>

          {/* PREÇO MÁXIMO */}
          <div className="space-y-1">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Preço Máximo (R$)</label>
            <input
              type="number"
              placeholder="Até R$"
              value={priceMaxInput}
              onChange={(e) => setPriceMaxInput(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold"
            />
          </div>

          {/* DESCONTO MÍNIMO */}
          <div className="space-y-1">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Desconto Mínimo</label>
            <select
              value={discountMin !== undefined ? discountMin : ''}
              onChange={(e) => setDiscountMin(e.target.value ? Number(e.target.value) : undefined)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
            >
              <option value="">Qualquer Desconto</option>
              <option value="10">10%+ de Desconto</option>
              <option value="20">20%+ de Desconto</option>
              <option value="30">30%+ de Desconto</option>
              <option value="40">40%+ de Desconto</option>
              <option value="50">50%+ de Desconto</option>
              <option value="60">60%+ de Desconto</option>
            </select>
          </div>
        </div>

        {/* Nível 2: Localização Fina (Bairro, Rua e Condomínio) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100">
          <div className="space-y-1">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Bairro</label>
            <div className="relative">
              <input
                type="text"
                placeholder={
                  availableNeighborhoods.length > 0
                    ? `Todos os bairros (${availableNeighborhoods.length})`
                    : 'Digite o bairro...'
                }
                value={selectedNeighborhood}
                onChange={(e) => setSelectedNeighborhood(e.target.value)}
                list="neighborhoods-datalist"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 placeholder:text-slate-400"
              />
              {selectedNeighborhood && (
                <button
                  type="button"
                  onClick={() => setSelectedNeighborhood('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 font-bold"
                  title="Limpar bairro"
                >
                  ✕
                </button>
              )}
            </div>
            <datalist id="neighborhoods-datalist">
              {availableNeighborhoods.map((neigh) => (
                <option key={neigh} value={neigh} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Rua / Logradouro</label>
            <div className="relative">
              <input
                type="text"
                placeholder="Ex: Av. Paulista, Rua Treze..."
                value={streetFilter}
                onChange={(e) => setStreetFilter(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 placeholder:text-slate-400"
              />
              {streetFilter && (
                <button
                  type="button"
                  onClick={() => setStreetFilter('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 font-bold"
                  title="Limpar rua"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-bold text-slate-600 uppercase text-[10px]">Condomínio / Edifício</label>
            <div className="relative">
              <input
                type="text"
                placeholder="Ex: Edifício Murat, Cond. Village..."
                value={condominiumFilter}
                onChange={(e) => setCondominiumFilter(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 placeholder:text-slate-400"
              />
              {condominiumFilter && (
                <button
                  type="button"
                  onClick={() => setCondominiumFilter('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 font-bold"
                  title="Limpar condomínio"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Barra de Ações dos Filtros (alinhada perfeitamente dentro do card) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 text-xs">
          <button
            type="button"
            onClick={() => setIsAdvancedFiltersOpen(!isAdvancedFiltersOpen)}
            className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs px-3.5 py-2.5 rounded-xl border border-slate-200 inline-flex items-center gap-1.5 transition-colors"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Mais Filtros</span>
            {activeAdvancedFilterCount > 0 && (
              <span
                className="text-white text-[10px] font-black px-1.5 py-0.2 rounded-full"
                style={{ backgroundColor: tenant.primaryColor }}
              >
                {activeAdvancedFilterCount}
              </span>
            )}
            {isAdvancedFiltersOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!canUseBestOffersIa) {
                  setIsBestOffersUpgradeOpen(true);
                  return;
                }
                handleRunBestOffers();
              }}
              disabled={loadingBestOffers}
              className={`font-black text-xs px-4 py-2.5 rounded-xl shadow-xs inline-flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50 ${
                isBestOffersMode
                  ? 'bg-emerald-600 text-white ring-2 ring-emerald-200'
                  : 'bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300'
              }`}
              title={
                canUseBestOffersIa
                  ? 'IA analisa liquidez das cidades e seleciona os 10 melhores imóveis para você validar'
                  : 'Diferencial exclusivo dos planos Pro e Enterprise'
              }
            >
              {canUseBestOffersIa ? (
                <Sparkles className={`w-3.5 h-3.5 shrink-0 ${loadingBestOffers ? 'animate-spin' : ''}`} />
              ) : (
                <Lock className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              )}
              <span>Melhores Ofertas IA (Top 10)</span>
              {!canUseBestOffersIa && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9px] font-black">
                  PRO
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsBestOffersMode(false);
                executeSearch(1);
              }}
              disabled={loading}
              className="text-white font-black text-xs px-5 py-2.5 rounded-xl shadow-sm inline-flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <Search className="w-3.5 h-3.5" />
              <span>Buscar</span>
            </button>
          </div>
        </div>

        {(selectedNeighborhood || streetFilter || condominiumFilter || garageFilter || garageSizeFilter || floorRangeFilter || floorExactInput.trim() !== '') && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 font-bold uppercase text-[10px] mr-1">Filtros rápidos ativos:</span>
            {condominiumFilter && (
              <button
                type="button"
                onClick={() => setCondominiumFilter('')}
                className="inline-flex items-center gap-1 bg-indigo-50 text-indigo-800 border border-indigo-200 px-2.5 py-1 rounded-full font-bold hover:bg-indigo-100"
              >
                <span>🏢 Condomínio: {condominiumFilter}</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {selectedNeighborhood && (
              <button
                type="button"
                onClick={() => setSelectedNeighborhood('')}
                className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-full font-bold hover:bg-emerald-100"
              >
                <span>📍 Bairro: {selectedNeighborhood}</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {streetFilter && (
              <button
                type="button"
                onClick={() => setStreetFilter('')}
                className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-full font-bold hover:bg-amber-100"
              >
                <span>🛣️ Rua: {streetFilter}</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {garageFilter && (
              <button
                type="button"
                onClick={() => setGarageFilter('')}
                className="inline-flex items-center gap-1 bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-1 rounded-full font-bold hover:bg-sky-100"
              >
                <span>
                  🚗{' '}
                  {garageFilter === 'WITH_GARAGE'
                    ? 'Com garagem (1+)'
                    : garageFilter === 'TWO_PLUS'
                    ? '2+ vagas'
                    : 'Sem garagem'}
                </span>
                <X className="w-3 h-3" />
              </button>
            )}
            {garageSizeFilter && (
              <button
                type="button"
                onClick={() => setGarageSizeFilter('')}
                className="inline-flex items-center gap-1 bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-1 rounded-full font-bold hover:bg-sky-100"
              >
                <span>📐 Garagem: {GARAGE_SIZE_LABELS[garageSizeFilter]}</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {(floorRangeFilter || floorExactInput.trim() !== '') && (
              <button
                type="button"
                onClick={() => {
                  setFloorRangeFilter('');
                  setFloorExactInput('');
                }}
                className="inline-flex items-center gap-1 bg-violet-50 text-violet-800 border border-violet-200 px-2.5 py-1 rounded-full font-bold hover:bg-violet-100"
              >
                <span>
                  🏢 Andar:{' '}
                  {floorExactInput.trim() !== ''
                    ? floorExactInput.trim() === '0'
                      ? 'Térreo (0)'
                      : `${floorExactInput.trim()}º`
                    : floorRangeFilter}
                </span>
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Nível 2: Gaveta de Filtros Avançados */}
        {isAdvancedFiltersOpen && (
          <div className="pt-4 border-t border-slate-100 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 text-xs">
              {/* TIPO DO IMÓVEL */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Tipo do Imóvel</label>
                <select
                  value={propertyType}
                  onChange={(e) => setPropertyType(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  <option value="Todos">Todos os Tipos</option>
                  {availableTypes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              {/* MODALIDADE DE VENDA */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Modalidade de Venda</label>
                <select
                  value={saleModality}
                  onChange={(e) => setSaleModality(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  <option value="Todas">Todas as Modalidades</option>
                  {availableModalities.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              {/* PREÇO MÍNIMO */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Preço Mínimo (R$)</label>
                <input
                  type="number"
                  placeholder="A partir de R$"
                  value={priceMinInput}
                  onChange={(e) => setPriceMinInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold"
                />
              </div>

              {/* VALOR DE AVALIAÇÃO */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Valor de Avaliação (R$)</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="De R$"
                    value={appraisalMinInput}
                    onChange={(e) => setAppraisalMinInput(e.target.value)}
                    className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                  <input
                    type="number"
                    placeholder="Até R$"
                    value={appraisalMaxInput}
                    onChange={(e) => setAppraisalMaxInput(e.target.value)}
                    className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              {/* FINANCIAMENTO */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Financiamento</label>
                <select
                  value={financing === null ? 'todos' : financing ? 'sim' : 'nao'}
                  onChange={(e) => setFinancing(e.target.value === 'todos' ? null : e.target.value === 'sim')}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  <option value="todos">Todos</option>
                  <option value="sim">Financiável</option>
                  <option value="nao">Somente à vista</option>
                </select>
              </div>

              {/* OCUPAÇÃO */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Ocupação</label>
                <select
                  value={occupancy || ''}
                  onChange={(e) => setOccupancy((e.target.value as any) || null)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  <option value="">Todos</option>
                  <option value="OCCUPIED">Ocupado</option>
                  <option value="VACANT">Desocupado</option>
                  <option value="UNKNOWN">Não informado</option>
                </select>
              </div>

              {/* ÁREA */}
              <div className="space-y-1 md:col-span-2">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-600 uppercase text-[10px]">Filtro de Área (m²)</label>
                  <select
                    value={areaType}
                    onChange={(e) => setAreaType(e.target.value as any)}
                    className="text-[10px] font-bold text-slate-700 bg-slate-100 rounded-lg px-2 py-0.5"
                  >
                    <option value="private_area">Área privativa</option>
                    <option value="total_area">Área total</option>
                    <option value="land_area">Área do terreno</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="De m²"
                    value={areaMinInput}
                    onChange={(e) => setAreaMinInput(e.target.value)}
                    className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                  <input
                    type="number"
                    placeholder="Até m²"
                    value={areaMaxInput}
                    onChange={(e) => setAreaMaxInput(e.target.value)}
                    className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              {/* GARAGEM (VAGAS) */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Garagem (Vagas)</label>
                <select
                  value={garageFilter}
                  onChange={(e) => setGarageFilter(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  <option value="">Todas</option>
                  <option value="WITH_GARAGE">Com garagem (1+ vaga)</option>
                  <option value="TWO_PLUS">2+ vagas</option>
                  <option value="WITHOUT_GARAGE">Sem garagem</option>
                </select>
              </div>

              {/* TAMANHO DA GARAGEM */}
              <div className="space-y-1">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Tamanho da Garagem</label>
                <select
                  value={garageSizeFilter}
                  onChange={(e) => setGarageSizeFilter(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                >
                  <option value="">Todos os tamanhos</option>
                  <option value="PEQUENA">Compacta (&lt; 11 m²)</option>
                  <option value="MEDIA">Média (11–14,9 m²)</option>
                  <option value="GRANDE">Grande / SUV (15–22 m²)</option>
                  <option value="DUPLA_OU_MAIS">Dupla / Ampla (&gt; 22 m² ou 2+ vagas)</option>
                </select>
              </div>

              {/* ANDAR / PAVIMENTO */}
              <div className="space-y-1 md:col-span-2">
                <label className="font-bold text-slate-600 uppercase text-[10px]">Andar / Pavimento</label>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={floorRangeFilter}
                    onChange={(e) => {
                      setFloorRangeFilter(e.target.value as any);
                      if (e.target.value) setFloorExactInput('');
                    }}
                    className="col-span-2 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold text-slate-800"
                  >
                    <option value="">Todos os andares</option>
                    <option value="TERREO">Térreo (0)</option>
                    <option value="BAIXO">Andar baixo (1º ao 3º)</option>
                    <option value="MEDIO">Andar médio (4º ao 7º)</option>
                    <option value="ALTO">Andar alto (8º+)</option>
                    <option value="COBERTURA">Cobertura</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    placeholder="Nº exato"
                    value={floorExactInput}
                    onChange={(e) => {
                      setFloorExactInput(e.target.value);
                      if (e.target.value) setFloorRangeFilter('');
                    }}
                    title="Informe 0 para térreo ou número exato do andar (ex: 5)"
                    className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
              <span className="text-[11px] text-slate-500">
                Filtros aplicados em conjunto para refinar oportunidades.
              </span>
              <button
                onClick={handleClearFilters}
                className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpar Filtros</span>
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* BARRA DE RESULTADOS, VIEW MODE (LISTA / MAPA) E ORDENAÇÃO */}
      <div className="flex flex-col md:flex-row items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs text-xs">
        <div className="font-bold text-slate-800">
          Exibindo {displayedProperties.length > 0 ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, displayedTotalCount)} de {displayedTotalCount.toLocaleString()} {onlyFavorites ? 'favoritos' : 'imóveis'}
          {isMemoryFallback && !onlyFavorites && (
            <span className="text-amber-600 font-normal ml-2">(Base local offline)</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-between md:justify-end">
          {(favoritesCount > 0 || selectedForAiReport.length > 0) && (
            <button
              type="button"
              onClick={() => setIsCuratedReportOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-black text-xs flex items-center gap-1.5 transition-colors"
              title="Gerar PDF consolidado e enviar no WhatsApp destacando favoritados e selecionados"
            >
              <ClipboardList className="w-3.5 h-3.5 text-rose-600" />
              <span>Relatório Fav. &amp; Selec.</span>
            </button>
          )}

          {/* Toggle Lista / Mapa+Lista / Mapa */}
          {tenant.features.map && (
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                onClick={() => setViewMode('grid')}
                className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 transition-all ${
                  viewMode === 'grid' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Lista</span>
              </button>
              <button
                onClick={() => setViewMode('split')}
                className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 transition-all ${
                  viewMode === 'split' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Mapa + Lista</span>
              </button>
              <button
                onClick={() => setViewMode('map')}
                className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 transition-all ${
                  viewMode === 'map' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>Mapa</span>
              </button>
            </div>
          )}

          {/* SELETOR DE ORDENAÇÃO */}
          <div className="flex items-center space-x-2">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5 font-bold text-slate-900 text-xs"
            >
              <option value="discount_desc">Maior desconto</option>
              <option value="price_asc">Menor preço</option>
              <option value="appraisal_desc">Maior avaliação</option>
              <option value="area_desc">Maior área</option>
              <option value="recent_desc">Mais recentes</option>
              <option value="neighborhood_asc">Bairro (A-Z)</option>
              <option value="address_asc">Rua / Logradouro (A-Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* BANNER UPGRADE PRO PARA MELHORES OFERTAS IA (PLANO STARTER) */}
      {isBestOffersUpgradeOpen && !canUseBestOffersIa && (
        <div className="bg-gradient-to-r from-slate-900 to-indigo-950 text-white rounded-3xl p-5 border border-indigo-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-md">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black uppercase">
              <Sparkles className="w-3 h-3" /> Diferencial dos Planos Pro &amp; Enterprise
            </span>
            <h3 className="text-sm sm:text-base font-black">
              Melhores Ofertas IA (Top 10 por Liquidez Alta, Média e Baixa)
            </h3>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              Deixe a IA avaliar a liquidez de cada cidade, filtre livremente entre Alta, Média e Baixa Liquidez, valide as cidades de interesse e visualize os 10 melhores imóveis prontos para arremate.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenPlans && (
              <button
                type="button"
                onClick={() => {
                  setIsBestOffersUpgradeOpen(false);
                  onOpenPlans();
                }}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shadow-sm"
              >
                Conhecer Plano Pro
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsBestOffersUpgradeOpen(false)}
              className="px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* PAINEL DE VALIDAÇÃO DE CIDADES — MELHORES OFERTAS IA (TOP 10) */}
      {isBestOffersMode && (
        <div className="bg-gradient-to-br from-emerald-50 via-white to-sky-50 border border-emerald-200 rounded-3xl p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 bg-emerald-600 text-white text-[11px] font-black px-3 py-1 rounded-full">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Top {bestOffersTop10.length} Melhores Ofertas IA</span>
                </span>
                {bestOffersAiMode && (
                  <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-white border border-emerald-200 text-emerald-900">
                    {bestOffersAiMode === 'GEMINI_LIVE'
                      ? 'Análise IA de Liquidez (Gemini)'
                      : 'Motor de Liquidez & Deságio'}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-700 leading-relaxed max-w-3xl">
                {bestOffersSummary ||
                  'A IA analisou a liquidez das cidades e selecionou os 10 melhores imóveis abaixo. Desmarque qualquer cidade que não tenha interesse para atualizar a lista instantaneamente:'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {bestOffersCities.length > 0 &&
                (approvedOfferCityKeys.size < visibleBestOffersCities.length ||
                  selectedLiquidityLevels.size < 3) && (
                  <button
                    type="button"
                    disabled={loadingBestOffers || selectedLiquidityLevels.size === 0}
                    onClick={() => handleRunBestOffers({ excludeUnchecked: true })}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs inline-flex items-center gap-1.5 shadow-xs disabled:opacity-60"
                    title="Consulta novamente o banco aplicando as faixas de liquidez e excluindo cidades desmarcadas"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingBestOffers ? 'animate-spin' : ''}`} />
                    <span>Recalcular na IA</span>
                  </button>
                )}
              <button
                type="button"
                onClick={() => setIsBestOffersMode(false)}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-xs"
              >
                Voltar ao Catálogo Completo
              </button>
            </div>
          </div>

          {/* Múltipla Seleção de Liquidez (Alta / Média / Baixa) */}
          <div className="bg-white/85 border border-emerald-200/80 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-black text-slate-700 uppercase tracking-wider text-[10px]">
                Liquidez (múltipla seleção):
              </span>
              {(
                [
                  {
                    id: 'ALTA' as LiquidityTier,
                    label: 'Alta Liquidez',
                    activeCls: 'bg-emerald-600 text-white border-emerald-600',
                    idleCls: 'bg-emerald-50/70 text-emerald-900 border-emerald-200 hover:bg-emerald-100',
                  },
                  {
                    id: 'MEDIA' as LiquidityTier,
                    label: 'Média Liquidez',
                    activeCls: 'bg-sky-600 text-white border-sky-600',
                    idleCls: 'bg-sky-50/70 text-sky-900 border-sky-200 hover:bg-sky-100',
                  },
                  {
                    id: 'BAIXA' as LiquidityTier,
                    label: 'Baixa Liquidez',
                    activeCls: 'bg-amber-600 text-white border-amber-600',
                    idleCls: 'bg-amber-50/70 text-amber-900 border-amber-200 hover:bg-amber-100',
                  },
                ]
              ).map((tier) => {
                const isSelected = selectedLiquidityLevels.has(tier.id);
                const tierCount = bestOffersCities.filter((c) => c.liquidityRating === tier.id).length;
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => toggleLiquidityLevel(tier.id)}
                    className={`px-3 py-1.5 rounded-xl border font-black text-[11px] inline-flex items-center gap-1.5 transition-all ${
                      isSelected ? `${tier.activeCls} shadow-2xs` : tier.idleCls
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                        isSelected
                          ? 'bg-white/20 border-white/60 text-white'
                          : 'bg-white border-current/30 text-transparent'
                      }`}
                    >
                      <Check className="w-2.5 h-2.5" />
                    </span>
                    <span>{tier.label}</span>
                    {bestOffersCities.length > 0 && (
                      <span className="text-[10px] opacity-85">({tierCount})</span>
                    )}
                  </button>
                );
              })}
            </div>

            {selectedLiquidityLevels.size === 0 ? (
              <span className="text-[11px] font-bold text-amber-800">
                Selecione ao menos 1 nível de liquidez.
              </span>
            ) : (
              <span className="text-[10.5px] font-semibold text-slate-500">
                Você pode marcar 1, 2 ou todas as faixas.
              </span>
            )}
          </div>

          {bestOffersError && (
            <div className="bg-red-50 border border-red-200 text-red-900 rounded-2xl p-3 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{bestOffersError}</span>
            </div>
          )}

          {!loadingBestOffers && bestOffersCities.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-black text-slate-800 uppercase tracking-wider text-[10px]">
                  Valide as cidades nas faixas escolhidas (
                  {
                    visibleBestOffersCities.filter((c) => approvedOfferCityKeys.has(c.cityKey))
                      .length
                  }
                  /{visibleBestOffersCities.length} selecionadas):
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setApprovedOfferCityKeys((prev) => {
                        const next = new Set(prev);
                        for (const c of visibleBestOffersCities) next.add(c.cityKey);
                        return next;
                      })
                    }
                    className="text-emerald-700 hover:text-emerald-900 font-black underline"
                  >
                    Marcar todas
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setApprovedOfferCityKeys((prev) => {
                        const next = new Set(prev);
                        for (const c of visibleBestOffersCities) next.delete(c.cityKey);
                        return next;
                      })
                    }
                    className="text-slate-500 hover:text-slate-800 font-bold underline"
                  >
                    Desmarcar todas
                  </button>
                </div>
              </div>

              {visibleBestOffersCities.length === 0 ? (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3.5 py-2.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Nenhuma cidade do lote atual pertence às faixas marcadas. Clique em{' '}
                    <strong>Recalcular na IA</strong> para buscar novas cidades exclusivas dessa seleção!
                  </span>
                  {selectedLiquidityLevels.size > 0 && (
                    <button
                      type="button"
                      onClick={() => handleRunBestOffers()}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px]"
                    >
                      Buscar cidades nessas faixas
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {visibleBestOffersCities.map((c) => {
                  const checked = approvedOfferCityKeys.has(c.cityKey);
                  const ratingCls =
                    c.liquidityRating === 'ALTA'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : c.liquidityRating === 'MEDIA'
                      ? 'bg-sky-100 text-sky-800 border-sky-200'
                      : 'bg-amber-100 text-amber-800 border-amber-200';
                  return (
                    <button
                      key={c.cityKey}
                      type="button"
                      onClick={() => toggleApprovedOfferCity(c.cityKey)}
                      className={`p-2.5 rounded-2xl border text-left transition-all flex items-start gap-2 ${
                        checked
                          ? 'bg-white border-emerald-400 ring-2 ring-emerald-100 shadow-2xs'
                          : 'bg-slate-100/70 border-slate-200 opacity-60 hover:opacity-90'
                      }`}
                    >
                      <div
                        className={`w-4 h-4 rounded-md mt-0.5 shrink-0 flex items-center justify-center border ${
                          checked
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-black text-slate-900 text-xs truncate">
                            {c.city}/{c.state}
                          </span>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded-full border shrink-0 ${ratingCls}`}
                          >
                            {c.liquidityRating} · {c.liquidityScore}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-600 line-clamp-2 leading-snug">
                          {c.reason}
                        </p>
                        <span className="text-[9.5px] font-bold text-slate-500 block">
                          {c.activeCount} oferta(s) · -{c.avgDiscountPct}% médio
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
              )}

              {visibleBestOffersCities.length > 0 && approvedOfferCityKeys.size === 0 && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2 text-xs font-bold">
                  Marque pelo menos uma cidade acima para exibir os melhores imóveis correspondentes.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MAPA INTEGRADO (QUANDO MODO FOR MAP OU SPLIT) */}
      {tenant.features.map && (viewMode === 'map' || viewMode === 'split') && !effectiveLoading && adaptedPropertiesForMap.length > 0 && (
        <PropertyMap
          properties={adaptedPropertiesForMap}
          selectedProperty={adaptedPropertiesForMap[0]}
          onSelectProperty={(p) => {
            if (onOpenDetail360) onOpenDetail360(p);
          }}
          activeLayer={activeMapLayer}
          setActiveLayer={setActiveMapLayer}
        />
      )}

      {/* LISTA DE CARDS DE IMÓVEIS */}
      {viewMode !== 'map' && (effectiveLoading ? (
        <div className="py-20 flex flex-col items-center justify-center space-y-3 bg-white rounded-3xl border border-slate-200">
          <RefreshCw className="w-8 h-8 animate-spin" style={{ color: tenant.primaryColor }} />
          <span className="text-xs font-black text-slate-700">
            {onlyFavorites ? 'Atualizando seus favoritos...' : 'Consultando oportunidades...'}
          </span>
        </div>
      ) : displayedProperties.length === 0 ? (
        onlyFavorites ? (
          <div className="py-20 flex flex-col items-center justify-center space-y-3 bg-white rounded-3xl border border-rose-200/80 text-center p-6">
            <Heart className="w-12 h-12 text-rose-300 stroke-1" />
            <h3 className="text-base font-black text-slate-800">
              {favoritesCount === 0
                ? 'Você ainda não favoritou nenhum imóvel'
                : 'Nenhum favorito para o banco selecionado'}
            </h3>
            <p className="text-xs text-slate-500 max-w-md">
              {favoritesCount === 0
                ? 'Clique no ícone de coração nos cards do catálogo ou na Ficha 360° para salvar seus imóveis de interesse.'
                : 'Altere o filtro de banco acima para "Todos" ou volte ao catálogo completo.'}
            </p>
            <button
              type="button"
              onClick={() => {
                if (favoritesCount > 0 && selectedBank !== 'ALL') {
                  setSelectedBank('ALL');
                } else {
                  setOnlyFavorites(false);
                }
              }}
              className="mt-2 bg-slate-900 text-white font-bold text-xs px-6 py-3 rounded-2xl"
            >
              {favoritesCount > 0 && selectedBank !== 'ALL' ? 'Mostrar Todos os Bancos' : 'Voltar ao Catálogo'}
            </button>
          </div>
        ) : (
          <div className="py-20 flex flex-col items-center justify-center space-y-3 bg-white rounded-3xl border border-slate-200 text-center p-6">
            <Building2 className="w-12 h-12 text-slate-300 stroke-1" />
            <h3 className="text-base font-black text-slate-800">Nenhum imóvel encontrado</h3>
            <p className="text-xs text-slate-500 max-w-md">
              Nenhum imóvel encontrado com os critérios informados. Tente ajustar o preço, desconto ou cidade selecionada.
            </p>
            <button
              onClick={handleClearFilters}
              className="mt-2 bg-slate-900 text-white font-bold text-xs px-6 py-3 rounded-2xl"
            >
              Limpar Filtros e Ver Todos
            </button>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {displayedProperties.map((prop, index) => {
            const propIsFav = isFavorite(prop);
            const hasPrivArea = prop.private_area !== null && prop.private_area > 0;
            const hasTotalArea = prop.total_area !== null && prop.total_area > 0;
            const areaDisplay = hasPrivArea 
              ? `${(prop.private_area > 10000 && Number.isInteger(prop.private_area) ? prop.private_area / 100 : prop.private_area).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m² privativos` 
              : hasTotalArea 
                ? `${(prop.total_area > 10000 && Number.isInteger(prop.total_area) ? prop.total_area / 100 : prop.total_area).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m² totais` 
                : null;

            const isOccupied = prop.occupancy_status === 'OCCUPIED';
            const isVacant = prop.occupancy_status === 'VACANT';
            const isCaixa = !prop.source || prop.source === 'CAIXA';

            return (
              <div
                key={prop.id || `${prop.source || 'PROP'}_${prop.source_property_id || index}_${index}`}
                className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 flex flex-col justify-between"
              >
                <div>
                  {/* Foto Principal com Fallback Inteligente */}
                  <div className="relative h-48 w-full bg-slate-900 overflow-hidden border-b border-slate-100 flex flex-col items-center justify-center">
                    {(() => {
                      const rawId = prop.source_property_id || prop.hdnimovel || '';
                      const cleanHdn = String(rawId).replace(/\D/g, '') || extractHdnImovelFromUrl(prop.source_url || '');
                      const isCaixa = !prop.source || prop.source === 'CAIXA';
                      const paddedCaixaHdn = cleanHdn ? String(cleanHdn).padStart(13, '0') : '';
                      const officialPhotoUrl = prop.main_photo_url || (isCaixa && paddedCaixaHdn ? `https://venda-imoveis.caixa.gov.br/fotos/F${paddedCaixaHdn}21.jpg` : '');

                      const type = (prop.property_type || '').toLowerCase();
                      const houseFallbacks = [
                        'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?auto=format&fit=crop&w=800&q=80',
                        'https://images.unsplash.com/photo-1518780664697-55e3ad937233?auto=format&fit=crop&w=800&q=80',
                        'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fit=crop&w=800&q=80',
                      ];
                      const hashIdx = Math.abs(String(rawId || index).split('').reduce((acc, char) => acc + char.charCodeAt(0), 0));
                      const defaultPlaceholder = type.includes('casa') || type.includes('sobrado')
                        ? houseFallbacks[hashIdx % houseFallbacks.length]
                        : type.includes('terreno') || type.includes('lote') || type.includes('gleba')
                        ? 'https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=800&q=80'
                        : type.includes('comercial') || type.includes('sala') || type.includes('loja') || type.includes('prédio') || type.includes('predio') || type.includes('galpão') || type.includes('galpao')
                        ? 'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80'
                        : 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80';

                      return (
                        <img
                          src={officialPhotoUrl || defaultPlaceholder}
                          alt={prop.title || 'Imóvel CAIXA'}
                          className="w-full h-full object-cover transition-transform duration-500 hover:scale-105"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src = defaultPlaceholder;
                          }}
                        />
                      );
                    })()}

                    {/* Destaque do Desconto (Seção 35) - Não exibir se imóvel estiver Sob Consulta ou >= 100% */}
                    {(() => {
                      const minPrice = prop.current_minimum_value || prop.sale_value || 0;
                      const isSobConsulta = !minPrice || minPrice <= 0;
                      const rawDiscount = prop.discount_percentage;
                      
                      if (isSobConsulta || rawDiscount === null || rawDiscount === undefined) return null;
                      const discount = rawDiscount > 100 ? rawDiscount / 100 : rawDiscount;
                      if (discount <= 0 || discount >= 100) return null;

                      return (
                        <div className="absolute top-3 left-3 bg-red-600 text-white font-black text-xs px-3 py-1 rounded-full shadow-md flex items-center gap-1">
                          <BadgePercent className="w-3.5 h-3.5" />
                          <span>{discount.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}% abaixo da avaliação</span>
                        </div>
                      );
                    })()}

                    {/* Badge 1º e 2º Leilão ou Data do Leilão */}
                    {(() => {
                      const aInfo = getAuctionValues(prop);
                      if (aInfo.hasBothAuctions) {
                        return (
                          <div className="absolute top-11 left-3 bg-amber-500 text-slate-950 font-black text-[10px] px-2.5 py-0.5 rounded-full shadow-md flex items-center gap-1 border border-amber-300">
                            {aInfo.firstAuctionExpired
                              ? `⚡ 2º Leilão: ${aInfo.formattedSecondAuctionDate || aInfo.formattedMainAuctionDate || 'Ativo'}`
                              : aInfo.formattedFirstAuctionDate
                              ? `⚡ 1º Leilão: ${aInfo.formattedFirstAuctionDate}`
                              : '⚡ 1º e 2º Leilão'}
                          </div>
                        );
                      }
                      if (aInfo.formattedMainAuctionDate) {
                        return (
                          <div className="absolute top-11 left-3 bg-orange-600 text-white font-black text-[10px] px-2.5 py-0.5 rounded-full shadow-md flex items-center gap-1">
                            📅 {aInfo.formattedMainAuctionDate}
                          </div>
                        );
                      }
                      return null;
                    })()}

                    {/* ID do Imóvel Padrão de Auditoria */}
                    <div className="absolute bottom-2 right-2 bg-slate-900/85 text-orange-400 text-[10px] font-mono font-bold px-2 py-0.5 rounded-lg backdrop-blur-xs border border-slate-700/50">
                      ID: {formatStandardPropertyId(prop.source, prop.source_property_id || prop.id, prop)}
                    </div>

                    {/* Botão Compartilhar (WhatsApp + Link direto do imóvel) */}
                    {(() => {
                      const shareKey = getPropSelectionKey(prop);
                      const isShareOpen = openShareKey === shareKey;
                      const isCopied = copiedShareKey === shareKey;
                      return (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenShareKey((prev) => (prev === shareKey ? null : shareKey));
                            }}
                            title="Compartilhar imóvel (WhatsApp ou Link)"
                            aria-label="Compartilhar imóvel"
                            className={`absolute top-3 right-14 z-10 w-9 h-9 rounded-full flex items-center justify-center transition-all active:scale-90 ${
                              isShareOpen
                                ? 'bg-emerald-600 text-white shadow-lg ring-2 ring-white/80'
                                : 'bg-slate-900/65 hover:bg-slate-900/85 text-white border border-white/25 backdrop-blur-xs'
                            }`}
                          >
                            <Share2 className="w-4 h-4" />
                          </button>

                          {isShareOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute top-14 right-3 z-20 w-60 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2.5 space-y-2 text-xs animate-in fade-in"
                            >
                              <div className="space-y-1">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1 px-1">
                                  <Clock className="w-3 h-3" /> Validade do Link
                                </span>
                                <div className="grid grid-cols-3 gap-1">
                                  {(
                                    [
                                      { val: 24 as ShareLinkExpiryHours, label: '24h' },
                                      { val: 72 as ShareLinkExpiryHours, label: '72h' },
                                      { val: 168 as ShareLinkExpiryHours, label: '7 dias' },
                                    ]
                                  ).map((opt) => (
                                    <button
                                      key={String(opt.val)}
                                      type="button"
                                      onClick={() => setShareExpiryHours(opt.val)}
                                      className={`py-1 rounded-lg text-[10px] font-black border transition-colors ${
                                        shareExpiryHours === opt.val
                                          ? 'bg-slate-900 text-white border-slate-900'
                                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                                {user?.isManager && (
                                  <button
                                    type="button"
                                    onClick={() => setShareExpiryHours(null)}
                                    className={`w-full py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                                      shareExpiryHours === null
                                        ? 'bg-amber-600 text-white border-amber-600'
                                        : 'bg-amber-50/70 text-amber-800 border-amber-200 hover:bg-amber-100'
                                    }`}
                                  >
                                    Sem prazo (somente Admin)
                                  </button>
                                )}
                              </div>
                              <a
                                href={buildPropertyWhatsAppUrl(prop, tenant, {
                                  expiresInHours: shareExpiryHours,
                                })}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => setOpenShareKey(null)}
                                className="w-full px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-bold flex items-center gap-2 transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>Enviar no WhatsApp</span>
                              </a>
                              <button
                                type="button"
                                onClick={async () => {
                                  await copyPropertyShareLink(prop, tenant, {
                                    expiresInHours: shareExpiryHours,
                                  });
                                  setCopiedShareKey(shareKey);
                                  window.setTimeout(() => setCopiedShareKey(null), 2200);
                                }}
                                className="w-full px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold flex items-center gap-2 transition-colors text-left"
                              >
                                {isCopied ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                )}
                                <span>{isCopied ? 'Link copiado!' : 'Copiar link do imóvel'}</span>
                              </button>
                              {user?.isManager && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const propId = getCanonicalShareId(prop);
                                    const res = await createShareToken({
                                      tenantId: tenant.id,
                                      tenantSlug: tenant.slug,
                                      scope: 'PROPERTY',
                                      propertyId: propId,
                                      label: `Imóvel ${prop.city || ''} (${propId})`.trim(),
                                      expiresInHours: shareExpiryHours,
                                    });
                                    if (res.ok && res.item) {
                                      const ctrlUrl = buildControlledShareUrl(
                                        buildPlatformHomeUrl(tenant),
                                        res.item.token,
                                        propId
                                      );
                                      await navigator.clipboard.writeText(ctrlUrl);
                                      setCopiedShareKey(`${shareKey}-db`);
                                      window.setTimeout(() => setCopiedShareKey(null), 2500);
                                    }
                                  }}
                                  className="w-full px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold flex items-center gap-2 transition-colors text-left"
                                  title="Cria um token no banco (share_tokens) revogável no White-Label Studio"
                                >
                                  <Lock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  <span>
                                    {copiedShareKey === `${shareKey}-db`
                                      ? 'Token banco copiado!'
                                      : 'Gerar link rastreável (DB)'}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}

                    {/* Botão Favoritar */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavorite(prop);
                      }}
                      title={propIsFav ? 'Remover dos favoritos' : 'Salvar nos favoritos'}
                      aria-label={propIsFav ? 'Remover dos favoritos' : 'Favoritar imóvel'}
                      className={`absolute top-3 right-3 z-10 w-9 h-9 rounded-full flex items-center justify-center transition-all active:scale-90 ${
                        propIsFav
                          ? 'bg-rose-500 hover:bg-rose-600 text-white shadow-lg ring-2 ring-white/80'
                          : 'bg-slate-900/65 hover:bg-slate-900/85 text-white border border-white/25 backdrop-blur-xs'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${propIsFav ? 'fill-current' : ''}`} />
                    </button>

                    {prop._isInactiveFavorite && (
                      <div className="absolute bottom-2 left-2 bg-amber-500/95 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-lg shadow-sm">
                        Possivelmente encerrado
                      </div>
                    )}
                  </div>

                  {(() => {
                    const auctionInfo = getAuctionValues(prop);
                    const paymentInfo = getPaymentConditions(prop);
                    const gfInfo = extractPropertyGarageAndFloor(prop);

                    return (
                      <div className="p-5 space-y-4">
                        {isBestOffersMode && prop._aiOfferRank && (
                          <div className="bg-gradient-to-r from-emerald-50 to-amber-50 border border-emerald-200 rounded-xl px-3 py-2 flex flex-col gap-0.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-black text-emerald-900">
                                🏆 #{prop._aiOfferRank} Melhor Oferta IA · Score {prop._aiOfferScore}/100
                              </span>
                              <span className="text-[9.5px] font-black px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                Liquidez {prop._cityLiquidityRating}
                              </span>
                            </div>
                            {prop._aiOfferReason && (
                              <span className="text-[10px] text-slate-700 font-semibold">
                                {prop._aiOfferReason}
                              </span>
                            )}
                          </div>
                        )}
                        {/* Cabeçalho do Card - Padronizado igual ao 1º Card */}
                        <div>
                          <div className="flex items-center space-x-2 text-[11px] font-black uppercase tracking-wider mb-1">
                            {prop.source === 'SANTANDER' && (
                              <span className="bg-red-600 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Santander
                              </span>
                            )}
                            {prop.source === 'BRADESCO' && (
                              <span className="bg-red-800 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Bradesco
                              </span>
                            )}
                            {(prop.source === 'BB' || prop.source === 'BRASIL') && (
                              <span className="bg-yellow-400 text-blue-950 font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider border border-yellow-500">
                                Banco do Brasil
                              </span>
                            )}
                            {prop.source === 'ITAU' && (
                              <span className="bg-orange-600 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Itaú
                              </span>
                            )}
                            {prop.source === 'JUDICIAL' && (
                              <span className="bg-purple-700 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Judicial
                              </span>
                            )}
                            {prop.source === 'ZUK' && (
                              <span className="bg-indigo-600 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Portal Zuk
                              </span>
                            )}
                            {prop.source === 'MEGA' && (
                              <span className="bg-sky-700 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Mega Leilões
                              </span>
                            )}
                            {(!prop.source || prop.source === 'CAIXA') && (
                              <span className="bg-blue-600 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider">
                                Caixa
                              </span>
                            )}

                            <span className="text-orange-600">{prop.property_type || 'Imóvel'}</span>
                            <span className="text-slate-400">•</span>
                            <span className="flex items-center gap-0.5 text-slate-500 font-bold">
                              <MapPin className="w-3 h-3 text-orange-500" /> {prop.city} / {prop.state}
                            </span>
                          </div>

                          <h3 className="text-sm font-black text-slate-900 line-clamp-2 leading-snug">
                            {extractCleanPropertyAddress(prop)}
                          </h3>

                          {prop.neighborhood && (
                            <p className="text-[11px] font-bold text-slate-500 mt-1 truncate">
                              Bairro: {prop.neighborhood}
                            </p>
                          )}

                          {(() => {
                            const locTokens = extractPropertyLocationTokens(prop);
                            if (!locTokens.condominium && !locTokens.neighborhood && !locTokens.street) {
                              return null;
                            }
                            return (
                              <div className="flex flex-wrap items-center gap-1 mt-2">
                                {locTokens.condominium && (
                                  <button
                                    type="button"
                                    onClick={() => handleFilterSameLocation(prop, 'condominium')}
                                    title={`Filtrar imóveis no mesmo condomínio/edifício: ${locTokens.condominiumLabel || locTokens.condominium}`}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 transition-colors"
                                  >
                                    🏢 Mesmo Condomínio
                                  </button>
                                )}
                                {locTokens.neighborhood && (
                                  <button
                                    type="button"
                                    onClick={() => handleFilterSameLocation(prop, 'neighborhood')}
                                    title={`Filtrar imóveis no bairro ${locTokens.neighborhood}`}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 transition-colors"
                                  >
                                    📍 Mesmo Bairro
                                  </button>
                                )}
                                {locTokens.street && (
                                  <button
                                    type="button"
                                    onClick={() => handleFilterSameLocation(prop, 'street')}
                                    title={`Filtrar imóveis em ${locTokens.street}`}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 transition-colors"
                                  >
                                    🛣️ Mesma Rua
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Valoração Financeira (Se houver 1º e 2º leilão, destaca a praça ativa) */}
                        {auctionInfo.hasBothAuctions ? (
                          <div
                            className={`p-3.5 rounded-2xl border space-y-2 text-xs ${
                              auctionInfo.activePhase === 'FIRST'
                                ? 'bg-sky-50/75 border-sky-200'
                                : 'bg-amber-50/70 border-amber-200'
                            }`}
                          >
                            <div
                              className={`flex items-center justify-between pb-1.5 border-b ${
                                auctionInfo.activePhase === 'FIRST'
                                  ? 'border-sky-200/80'
                                  : 'border-amber-200/80'
                              }`}
                            >
                              <span
                                className={`text-[10px] font-black px-2 py-0.5 rounded-md flex items-center gap-1 ${
                                  auctionInfo.activePhase === 'FIRST'
                                    ? 'text-sky-950 bg-sky-100'
                                    : 'text-amber-900 bg-amber-100/90'
                                }`}
                              >
                                ⚡{' '}
                                {auctionInfo.activePhase === 'FIRST'
                                  ? '1º LEILÃO ATIVO (1ª FASE)'
                                  : auctionInfo.firstAuctionExpired
                                  ? '2º LEILÃO ATIVO (1ª PRAÇA ENCERRADA)'
                                  : '2º LEILÃO (2ª FASE)'}
                              </span>
                              <span className="text-[9px] font-bold text-slate-600" title="Para filtros de preço, o sistema considera o maior valor">
                                Filtro: {formatCurrencyBRL(auctionInfo.higherPriceForFilter)}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <span className="text-slate-500 font-bold block text-[9px] uppercase">
                                  1º LEILÃO (1ª FASE):
                                </span>
                                <span
                                  className={
                                    auctionInfo.activePhase === 'FIRST'
                                      ? 'text-sm font-black text-sky-700'
                                      : 'text-xs font-black text-slate-700'
                                  }
                                >
                                  {formatCurrencyBRL(auctionInfo.firstAuctionValue)}
                                </span>
                                {auctionInfo.formattedFirstAuctionDate ? (
                                  <span className="text-[10px] font-bold text-sky-900 bg-sky-100/90 px-1.5 py-0.5 rounded block truncate mt-0.5" title={auctionInfo.formattedFirstAuctionDate}>
                                    📅 {auctionInfo.formattedFirstAuctionDate}
                                  </span>
                                ) : auctionInfo.firstAuctionExpired ? (
                                  <span className="text-[9px] font-bold text-slate-400 block truncate mt-0.5">
                                    ⚠️ 1ª Praça encerrada
                                  </span>
                                ) : null}
                                {auctionInfo.activePhase === 'FIRST' && (
                                  <span className="text-[9px] font-black text-sky-800 bg-sky-100 px-1.5 py-0.5 rounded uppercase block mt-1">
                                    🎯 1ª Fase Ativa
                                  </span>
                                )}
                              </div>
                              <div>
                                <span className="text-slate-500 font-bold block text-[9px] uppercase">
                                  2º LEILÃO (2ª FASE):
                                </span>
                                <span
                                  className={
                                    auctionInfo.activePhase === 'SECOND'
                                      ? 'text-sm font-black text-emerald-600'
                                      : 'text-xs font-extrabold text-emerald-700'
                                  }
                                >
                                  {formatCurrencyBRL(auctionInfo.secondAuctionValue)}
                                </span>
                                {auctionInfo.formattedSecondAuctionDate ? (
                                  <span className="text-[10px] font-bold text-emerald-900 bg-emerald-100/90 px-1.5 py-0.5 rounded block truncate mt-0.5" title={auctionInfo.formattedSecondAuctionDate}>
                                    📅 {auctionInfo.formattedSecondAuctionDate}
                                  </span>
                                ) : null}
                                {auctionInfo.activePhase === 'SECOND' && (
                                  <span className="text-[9px] font-black text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded uppercase block mt-1">
                                    🎯 2ª Fase Ativa
                                  </span>
                                )}
                              </div>
                            </div>
                            {auctionInfo.formattedMainAuctionDate && (
                              <div className="flex items-center justify-between text-[10px] text-orange-900 font-extrabold pt-1.5 border-t border-amber-200/60">
                                <span className="flex items-center gap-1">📅 Prazo do Leilão Ativo:</span>
                                <span className="bg-white px-2 py-0.5 rounded border border-amber-300 font-black">
                                  {auctionInfo.formattedMainAuctionDate}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {auctionInfo.formattedMainAuctionDate && (
                              <div className="bg-orange-50 border border-orange-200 px-3 py-1.5 rounded-xl flex items-center justify-between text-[11px]">
                                <span className="text-orange-900 font-bold text-[10px] uppercase flex items-center gap-1">
                                  📅 Data do Leilão / Prazo:
                                </span>
                                <span className="text-orange-950 font-black text-xs bg-white px-2 py-0.5 rounded-lg border border-orange-200 shadow-2xs">
                                  {auctionInfo.formattedMainAuctionDate}
                                </span>
                              </div>
                            )}
                            <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-100 grid grid-cols-2 gap-2 text-xs">
                              <div>
                                <span className="text-slate-500 font-bold block text-[9px] uppercase">
                                  {auctionInfo.isAuction
                                    ? `LANCE MÍN. · ${auctionInfo.activePhaseShortLabel}`
                                    : `PREÇO MÍNIMO ${prop.source || 'CAIXA'}`}
                                  :
                                </span>
                                <span
                                  className={`text-base font-black ${
                                    auctionInfo.activePhase === 'FIRST'
                                      ? 'text-sky-700'
                                      : 'text-emerald-600'
                                  }`}
                                >
                                  {auctionInfo.activeMinimumPrice > 0
                                    ? formatCurrencyBRL(auctionInfo.activeMinimumPrice)
                                    : 'Sob Consulta'}
                                </span>
                              </div>

                              <div>
                                <span className="text-slate-400 font-bold block text-[9px] uppercase">AVALIAÇÃO:</span>
                                <span className="text-xs font-extrabold text-slate-700 line-through">
                                  {prop.appraisal_value ? formatCurrencyBRL(prop.appraisal_value) : 'N/I'}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Atributos Básicos com Financiamento e Parcelamento */}
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          {/* Área no Card */}
                          {areaDisplay && (
                            <div className="bg-slate-100 p-2 rounded-xl border border-slate-200/60 font-bold text-slate-800 truncate">
                              📐 {areaDisplay}
                            </div>
                          )}

                          {/* Financiamento */}
                          <div 
                            className={`p-2 rounded-xl border font-bold truncate ${paymentInfo.canFinance ? 'bg-slate-100 border-slate-200/60 text-slate-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}
                            title={paymentInfo.paymentConditionsText}
                          >
                            💰 {paymentInfo.canFinance ? 'Financiável' : 'Somente à vista'}
                          </div>

                          {/* Quantidade máxima de parcelas disponíveis */}
                          {paymentInfo.canFinance && paymentInfo.maxInstallments > 1 && (
                            <div 
                              className="bg-emerald-50 text-emerald-900 border border-emerald-200 p-2 rounded-xl font-bold truncate text-[10px]"
                              title={`Até ${paymentInfo.maxInstallments} meses | Entrada mínima: ${formatCurrencyBRL(paymentInfo.minDownPayment)} | Parcelas a partir de: ${formatCurrencyBRL(paymentInfo.minInstallmentValue)}/mês`}
                            >
                              💳 Até {paymentInfo.maxInstallments}x parcelas
                            </div>
                          )}

                          {!paymentInfo.canFinance && prop.source === 'SANTANDER' && (
                            <div 
                              className="bg-amber-100/70 text-amber-900 border border-amber-300 p-2 rounded-xl font-black text-[9px] truncate"
                              title="O Santander somente financia imóveis com valor de venda a partir de R$ 90 mil"
                            >
                              ⚠️ Santander: Mín. R$ 90 mil
                            </div>
                          )}

                          {/* Ocupação */}
                          <div className={`bg-slate-100 p-2 rounded-xl border border-slate-200/60 font-bold text-slate-800 truncate ${paymentInfo.canFinance && paymentInfo.maxInstallments > 1 ? '' : 'col-span-2'}`}>
                            🏠 {isOccupied ? 'Ocupado' : isVacant ? 'Desocupado' : 'Ocupação: N/I'}
                          </div>

                          {/* Garagem & Tamanho */}
                          <div
                            className={`p-2 rounded-xl border font-bold truncate flex items-center gap-1 ${
                              gfInfo.hasGarage === true
                                ? gfInfo.isFromMatriculaAi
                                  ? 'bg-sky-100/80 border-sky-300 text-sky-950'
                                  : 'bg-sky-50 border-sky-200 text-sky-900'
                                : gfInfo.hasGarage === false
                                ? 'bg-slate-100 border-slate-200/60 text-slate-600'
                                : 'bg-slate-50 border-slate-200/60 text-slate-500'
                            } ${gfInfo.floorLabel ? '' : 'col-span-2'}`}
                            title={gfInfo.garageDetails || gfInfo.garageBadgeText}
                          >
                            <Car className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{gfInfo.garageBadgeText}</span>
                          </div>

                          {/* Andar / Pavimento */}
                          {gfInfo.floorLabel && (
                            <div
                              className={`p-2 rounded-xl border font-bold truncate flex items-center gap-1 ${
                                gfInfo.isFromMatriculaAi
                                  ? 'bg-violet-100/80 border-violet-300 text-violet-950'
                                  : 'bg-violet-50 border-violet-200 text-violet-900'
                              }`}
                              title={gfInfo.isFloorEstimated ? 'Andar estimado pelo número da unidade' : 'Andar identificado'}
                            >
                              <Layers className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{gfInfo.floorLabel}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* BOTÕES DO CARD (Enxutos e Escaneáveis) */}
                <div className="p-4 pt-0 space-y-2">
                  <button
                    type="button"
                    onClick={() => toggleAiReportSelection(prop)}
                    disabled={!isSelectedForAiReport(prop) && selectedForAiReport.length >= 6}
                    title={
                      isSelectedForAiReport(prop)
                        ? 'Remover da comparação do Relatório IA'
                        : selectedForAiReport.length >= 6
                        ? 'Limite de 6 imóveis por relatório atingido'
                        : 'Adicionar imóvel para análise comparativa IA'
                    }
                    className={`w-full py-2 px-3 rounded-xl text-[11px] font-black border transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                      isSelectedForAiReport(prop)
                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-xs'
                        : 'bg-indigo-50/70 hover:bg-indigo-100 text-indigo-800 border-indigo-200'
                    }`}
                  >
                    {isSelectedForAiReport(prop) ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>No Relatório IA ({selectedForAiReport.length}/6)</span>
                      </>
                    ) : (
                      <>
                        <FileText className="w-3.5 h-3.5" />
                        <span>+ Comparar no Relatório IA</span>
                      </>
                    )}
                  </button>

                  <div className={`grid gap-2 ${onOpenJourney ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    <button
                      onClick={() => setSelectedDetailProperty(prop)}
                      className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-2.5 rounded-xl transition-colors flex items-center justify-center"
                    >
                      <span>Ver Detalhes</span>
                    </button>

                    {onOpenJourney && (
                      <button
                        onClick={() => onOpenJourney(prop)}
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2.5 rounded-xl transition-colors flex items-center justify-center gap-1"
                      >
                        <Route className="w-3.5 h-3.5" />
                        <span>Minha Jornada</span>
                      </button>
                    )}
                  </div>

                  {/* Barra compacta de ações secundárias + Ofertas Online */}
                  {(() => {
                    const mapsInfo = cleanCaixaAddressForMaps(prop.address, prop.city, prop.state);
                    const portalLinks = buildPropertyPortalLinks(prop);
                    const bankUrl =
                      prop.source_url ||
                      (isCaixa
                        ? getCaixaPropertyPageUrl(prop)
                        : prop.source === 'BB'
                        ? 'https://www.seuimovelbb.com.br'
                        : prop.source === 'BRADESCO'
                        ? 'https://vitrinebradesco.com.br'
                        : 'https://www.santanderimoveis.com.br');

                    return (
                      <div className="space-y-2">
                        <div className="grid grid-cols-4 gap-1.5 text-[10px] font-bold">
                          <a
                            href={bankUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Abrir no portal ${prop.source || 'CAIXA'}`}
                            className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 px-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5 text-slate-600" />
                            <span>Banco</span>
                          </a>

                          <a
                            href={mapsInfo.googleMapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir Google Maps & Street View"
                            className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 px-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors"
                          >
                            <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Mapa 360°</span>
                          </a>

                          <button
                            onClick={() => setSelectedFinancingProperty(prop)}
                            title="Simular Financiamento"
                            className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 px-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors"
                          >
                            <Calculator className="w-3.5 h-3.5 text-blue-600" />
                            <span>Financiar</span>
                          </button>

                          <button
                            onClick={() => setSelectedEditalProperty(prop)}
                            title="Abrir e analisar Matrícula PDF / Edital com IA (Garagem e Andar)"
                            className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 px-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors"
                          >
                            <Sparkles className="w-3.5 h-3.5" style={{ color: tenant.primaryColor }} />
                            <span>Matrícula/IA</span>
                          </button>
                        </div>

                        {/* Ofertas Online na Região */}
                        <div className="pt-1.5 border-t border-slate-100 flex flex-wrap items-center gap-1">
                          <span className="text-[9px] font-black uppercase text-slate-400 mr-0.5">
                            Ofertas:
                          </span>
                          <a
                            href={portalLinks.zapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Ver ofertas equivalentes no ZAP Imóveis (${prop.city}/${prop.state})`}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 inline-flex items-center gap-0.5"
                          >
                            <span>ZAP</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                          <a
                            href={portalLinks.vivaRealUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Ver ofertas equivalentes no VivaReal (${prop.city}/${prop.state})`}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-200 inline-flex items-center gap-0.5"
                          >
                            <span>VivaReal</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                          <a
                            href={portalLinks.quintoAndarUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Ver ofertas no QuintoAndar (${prop.city}/${prop.state})`}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 inline-flex items-center gap-0.5"
                          >
                            <span>5ºAndar</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                          <a
                            href={portalLinks.olxUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Ver anúncios na OLX Imóveis (${prop.neighborhood || prop.city})`}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 inline-flex items-center gap-0.5"
                          >
                            <span>OLX</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                          <a
                            href={portalLinks.neighborhoodSearchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Buscar anúncios do ZAP Imóveis e VivaReal exatamente neste bairro/condomínio"
                            className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 inline-flex items-center gap-0.5"
                          >
                            <span>No Bairro</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedLocationProperty(prop)}
                          title="Pesquisar com IA liquidez, prazo médio de venda, avaliações do local, histórico de enchentes, falta de energia, segurança, comércio, transporte e escolas"
                          className="w-full py-1.5 px-2.5 rounded-xl bg-emerald-50/80 hover:bg-emerald-100 text-emerald-900 border border-emerald-200/90 font-bold text-[10px] flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <Globe className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>Raio-X Local IA · Liquidez, Enchentes, Energia &amp; Segurança</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {/* CONTROLES DE PAGINAÇÃO */}
      {viewMode !== 'map' && displayedTotalPages > 1 && (
        <div className="flex items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 shadow-sm text-xs font-bold">
          <button
            onClick={() => (onlyFavorites ? setPage(Math.max(1, page - 1)) : executeSearch(page - 1))}
            disabled={page === 1 || effectiveLoading}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl disabled:opacity-40 flex items-center space-x-1"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Anterior</span>
          </button>

          <div className="flex items-center space-x-1">
            <span>Página</span>
            <span className="font-black text-orange-600">{page}</span>
            <span>de</span>
            <span className="font-black text-slate-900">{displayedTotalPages}</span>
          </div>

          <button
            onClick={() => (onlyFavorites ? setPage(Math.min(displayedTotalPages, page + 1)) : executeSearch(page + 1))}
            disabled={page >= displayedTotalPages || effectiveLoading}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl disabled:opacity-40 flex items-center space-x-1"
          >
            <span>Próxima</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
        </>
      )}

      {/* MODAL DE DETALHES DO IMÓVEL (/imoveis/:id - Seção 38) */}
      {selectedDetailProperty && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm p-4 flex items-center justify-center overflow-y-auto">
          <div className="bg-white w-full max-w-3xl rounded-3xl border border-slate-200 overflow-hidden shadow-2xl space-y-6 max-h-[90vh] flex flex-col justify-between">
            
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <span className="text-[10px] font-black uppercase text-orange-400 font-mono">
                  ID: {formatStandardPropertyId(selectedDetailProperty.source, selectedDetailProperty.source_property_id || selectedDetailProperty.id, selectedDetailProperty)}
                </span>
                <h2 className="text-lg font-black text-white leading-snug">
                  {selectedDetailProperty.property_type || 'Imóvel'} — {selectedDetailProperty.city} / {selectedDetailProperty.state}
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleFavorite(selectedDetailProperty)}
                  title={isFavorite(selectedDetailProperty) ? 'Remover dos favoritos' : 'Favoritar imóvel'}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 border transition-all ${
                    isFavorite(selectedDetailProperty)
                      ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400 shadow-sm'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${isFavorite(selectedDetailProperty) ? 'fill-current' : ''}`} />
                  <span>{isFavorite(selectedDetailProperty) ? 'Favoritado' : 'Favoritar'}</span>
                </button>
                <button
                  onClick={() => setSelectedDetailProperty(null)}
                  className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-6 text-xs font-sans">
              
              {/* Valoração Financeira com Suporte a 1º e 2º Leilão */}
              {(() => {
                const aInfo = getAuctionValues(selectedDetailProperty);
                if (aInfo.hasBothAuctions) {
                  return (
                    <div
                      className={`p-4 rounded-2xl border space-y-3 ${
                        aInfo.activePhase === 'FIRST'
                          ? 'bg-sky-50/75 border-sky-200'
                          : 'bg-amber-50/70 border-amber-200'
                      }`}
                    >
                      <div
                        className={`flex items-center justify-between flex-wrap gap-2 pb-2 border-b ${
                          aInfo.activePhase === 'FIRST' ? 'border-sky-200' : 'border-amber-200'
                        }`}
                      >
                        <span
                          className={`text-xs font-black px-2.5 py-0.5 rounded-md flex items-center gap-1 ${
                            aInfo.activePhase === 'FIRST'
                              ? 'text-sky-950 bg-sky-100'
                              : 'text-amber-900 bg-amber-100'
                          }`}
                        >
                          ⚡{' '}
                          {aInfo.activePhase === 'FIRST'
                            ? '1º LEILÃO ATIVO (PRÓXIMA PRAÇA · 1ª FASE)'
                            : aInfo.firstAuctionExpired
                            ? '2º LEILÃO ATIVO (1ª PRAÇA JÁ ENCERRADA)'
                            : '2º LEILÃO ATIVO (2ª FASE)'}
                        </span>
                        <span className="text-[11px] font-bold text-slate-600" title="Para filtros de preço, o sistema utiliza o maior valor">
                          Filtro de busca utiliza o maior valor: {formatCurrencyBRL(aInfo.higherPriceForFilter)}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div
                          className={`bg-white p-3 rounded-xl border ${
                            aInfo.activePhase === 'FIRST'
                              ? 'border-sky-400 ring-2 ring-sky-100'
                              : 'border-amber-200/80'
                          }`}
                        >
                          <span className="text-slate-500 font-bold block text-[10px]">
                            1º LEILÃO (1ª FASE{aInfo.activePhase === 'FIRST' ? ' · LANCE ATUAL' : ''}):
                          </span>
                          <span
                            className={`text-base font-black ${
                              aInfo.activePhase === 'FIRST' ? 'text-sky-700 text-lg' : 'text-slate-700'
                            }`}
                          >
                            {formatCurrencyBRL(aInfo.firstAuctionValue)}
                          </span>
                          {aInfo.formattedFirstAuctionDate ? (
                            <span className="text-[11px] font-bold text-slate-600 block mt-0.5">
                              📅 {aInfo.formattedFirstAuctionDate}
                            </span>
                          ) : aInfo.firstAuctionExpired ? (
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded inline-block mt-1">
                              ⚠️ 1ª Praça já encerrada
                            </span>
                          ) : null}
                          {aInfo.activePhase === 'FIRST' && (
                            <span className="text-[10px] font-black text-sky-800 bg-sky-100 px-1.5 py-0.5 rounded uppercase inline-block mt-1">
                              🎯 1ª Fase Ativa
                            </span>
                          )}
                        </div>
                        <div
                          className={`bg-white p-3 rounded-xl border ${
                            aInfo.activePhase === 'SECOND'
                              ? 'border-emerald-400 ring-2 ring-emerald-100'
                              : 'border-emerald-200'
                          }`}
                        >
                          <span className="text-slate-500 font-bold block text-[10px]">
                            2º LEILÃO (2ª FASE{aInfo.activePhase === 'SECOND' ? ' · LANCE MÍNIMO' : ''}):
                          </span>
                          <span className="text-lg font-black text-emerald-600">
                            {formatCurrencyBRL(aInfo.secondAuctionValue)}
                          </span>
                          {aInfo.formattedSecondAuctionDate && (
                            <span className="text-[11px] font-bold text-emerald-700 block mt-0.5">
                              📅 {aInfo.formattedSecondAuctionDate}
                            </span>
                          )}
                          {aInfo.activePhase === 'SECOND' && (
                            <span className="text-[10px] font-black text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded uppercase inline-block mt-1">
                              🎯 2ª Fase Ativa
                            </span>
                          )}
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200">
                          <span className="text-slate-400 font-bold block text-[10px]">DESCONTO MÁXIMO:</span>
                          <span className="text-base font-extrabold text-orange-600">
                            {selectedDetailProperty.discount_percentage ? `${selectedDetailProperty.discount_percentage}%` : 'N/I'}
                          </span>
                          <span className="text-[10px] text-slate-500 block mt-0.5">no 2º Leilão</span>
                        </div>
                      </div>
                      {aInfo.formattedMainAuctionDate && (
                        <div className="bg-white border border-amber-300 p-2.5 rounded-xl flex items-center justify-between mt-2">
                          <span className="text-amber-950 font-black text-xs uppercase flex items-center gap-1.5">
                            📅 Data do Leilão Ativo ({aInfo.activePhaseShortLabel}):
                          </span>
                          <span className="text-amber-950 font-black text-xs bg-amber-100 px-2.5 py-0.5 rounded-lg border border-amber-300 shadow-2xs">
                            {aInfo.formattedMainAuctionDate}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div className="space-y-3">
                    {aInfo.formattedMainAuctionDate && (
                      <div className="bg-orange-50 border border-orange-200 p-3 rounded-xl flex items-center justify-between">
                        <span className="text-orange-900 font-bold text-xs uppercase flex items-center gap-1.5">
                          📅 Data do Leilão / Prazo ({aInfo.activePhaseLabel}):
                        </span>
                        <span className="text-orange-950 font-black text-xs bg-white px-2.5 py-1 rounded-lg border border-orange-200 shadow-2xs">
                          {aInfo.formattedMainAuctionDate}
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-3 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                      <div>
                        <span className="text-slate-500 font-bold block text-[10px] uppercase">
                          {aInfo.isAuction
                            ? `LANCE MÍNIMO · ${aInfo.activePhaseLabel}`
                            : `PREÇO MÍNIMO ${selectedDetailProperty.source || 'CAIXA'}`}
                          :
                        </span>
                        <span
                          className={`text-lg font-black ${
                            aInfo.activePhase === 'FIRST' ? 'text-sky-700' : 'text-emerald-600'
                          }`}
                        >
                          {aInfo.activeMinimumPrice > 0
                            ? formatCurrencyBRL(aInfo.activeMinimumPrice)
                            : 'Sob Consulta'}
                        </span>
                      </div>

                      <div>
                        <span className="text-slate-400 font-bold block text-[10px]">AVALIAÇÃO:</span>
                        <span className="text-sm font-extrabold text-slate-700 line-through">
                          {selectedDetailProperty.appraisal_value ? formatCurrencyBRL(selectedDetailProperty.appraisal_value) : 'N/I'}
                        </span>
                      </div>

                      <div>
                        <span className="text-slate-400 font-bold block text-[10px]">DESCONTO:</span>
                        <span className="text-sm font-extrabold text-orange-600">
                          {(() => {
                            const minPrice = selectedDetailProperty.current_minimum_value || selectedDetailProperty.sale_value || 0;
                            const isSobConsulta = !minPrice || minPrice <= 0;
                            const rawDiscount = selectedDetailProperty.discount_percentage;
                            if (isSobConsulta || rawDiscount === null || rawDiscount === undefined) return 'Sob Consulta';
                            const discount = rawDiscount > 100 ? rawDiscount / 100 : rawDiscount;
                            if (discount <= 0 || discount >= 100) return 'Sob Consulta';
                            return `${discount.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`;
                          })()}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Endereço Completo */}
              <div className="space-y-1.5">
                <span className="text-slate-400 font-bold text-[10px] uppercase">Endereço Completo:</span>
                <p className="text-slate-900 font-bold text-sm">{extractCleanPropertyAddress(selectedDetailProperty)}</p>
                {selectedDetailProperty.neighborhood && (
                  <p className="text-slate-500 font-medium">Bairro: {selectedDetailProperty.neighborhood}</p>
                )}
                {(() => {
                  const locTokens = extractPropertyLocationTokens(selectedDetailProperty);
                  if (!locTokens.condominium && !locTokens.neighborhood && !locTokens.street) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {locTokens.condominium && (
                        <button
                          type="button"
                          onClick={() => handleFilterSameLocation(selectedDetailProperty, 'condominium')}
                          className="text-[11px] font-bold px-2.5 py-1 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 transition-colors"
                        >
                          🏢 Ver no Mesmo Condomínio ({locTokens.condominiumLabel || locTokens.condominium})
                        </button>
                      )}
                      {locTokens.neighborhood && (
                        <button
                          type="button"
                          onClick={() => handleFilterSameLocation(selectedDetailProperty, 'neighborhood')}
                          className="text-[11px] font-bold px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors"
                        >
                          📍 Mesmo Bairro ({locTokens.neighborhood})
                        </button>
                      )}
                      {locTokens.street && (
                        <button
                          type="button"
                          onClick={() => handleFilterSameLocation(selectedDetailProperty, 'street')}
                          className="text-[11px] font-bold px-2.5 py-1 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition-colors"
                        >
                          🛣️ Mesma Rua ({locTokens.street})
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Atributos Extraídos da Descrição */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-100 p-3 rounded-xl border border-slate-200">
                  <span className="text-slate-500 font-bold block text-[10px]">ÁREA PRIVATIVA:</span>
                  <span className="font-extrabold text-slate-900">
                    {selectedDetailProperty.private_area !== null 
                      ? `${(selectedDetailProperty.private_area > 10000 && Number.isInteger(selectedDetailProperty.private_area) ? selectedDetailProperty.private_area / 100 : selectedDetailProperty.private_area).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m²` 
                      : 'N/I'}
                  </span>
                </div>

                <div className="bg-slate-100 p-3 rounded-xl border border-slate-200">
                  <span className="text-slate-500 font-bold block text-[10px]">ÁREA TOTAL:</span>
                  <span className="font-extrabold text-slate-900">
                    {selectedDetailProperty.total_area !== null 
                      ? `${(selectedDetailProperty.total_area > 10000 && Number.isInteger(selectedDetailProperty.total_area) ? selectedDetailProperty.total_area / 100 : selectedDetailProperty.total_area).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m²` 
                      : 'N/I'}
                  </span>
                </div>

                <div className="bg-slate-100 p-3 rounded-xl border border-slate-200">
                  <span className="text-slate-500 font-bold block text-[10px]">QUARTOS:</span>
                  <span className="font-extrabold text-slate-900">
                    {selectedDetailProperty.bedrooms !== null ? selectedDetailProperty.bedrooms : 'N/I'}
                  </span>
                </div>

                <div className="bg-slate-100 p-3 rounded-xl border border-slate-200">
                  <span className="text-slate-500 font-bold block text-[10px]">FINANCIAMENTO:</span>
                  <span className="font-extrabold text-slate-900">
                    {selectedDetailProperty.source === 'SANTANDER' && (selectedDetailProperty.sale_value || 0) < 90000
                      ? 'Não (mín. R$ 90 mil)'
                      : selectedDetailProperty.accepts_financing ? 'Sim' : selectedDetailProperty.accepts_financing === false ? 'Não' : 'N/I'}
                  </span>
                </div>
              </div>

              {/* Garagem (com tamanho) e Andar */}
              {(() => {
                const detailGf = extractPropertyGarageAndFloor(selectedDetailProperty);
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-sky-50/70 p-3.5 rounded-2xl border border-sky-200 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sky-900 font-black text-[10px] uppercase flex items-center gap-1">
                          <Car className="w-3.5 h-3.5 text-sky-600" /> GARAGEM & TAMANHO:
                        </span>
                        {detailGf.isFromMatriculaAi && (
                          <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            ✓ Matrícula IA
                          </span>
                        )}
                      </div>
                      <div className="font-black text-slate-900 text-sm">{detailGf.garageBadgeText}</div>
                      {detailGf.garageSizeLabel && (
                        <div className="text-[11px] font-bold text-sky-800">Porte: {detailGf.garageSizeLabel}</div>
                      )}
                      {detailGf.garageDetails && (
                        <p className="text-[11px] text-slate-700 leading-snug">{detailGf.garageDetails}</p>
                      )}
                    </div>

                    <div className="bg-violet-50/70 p-3.5 rounded-2xl border border-violet-200 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-violet-900 font-black text-[10px] uppercase flex items-center gap-1">
                          <Layers className="w-3.5 h-3.5 text-violet-600" /> ANDAR / PAVIMENTO:
                        </span>
                        {detailGf.isFromMatriculaAi && (
                          <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            ✓ Matrícula IA
                          </span>
                        )}
                      </div>
                      <div className="font-black text-slate-900 text-sm">
                        {detailGf.floorLabel || 'Não informado (analise a matrícula para confirmar)'}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Condições de Pagamento e Financiamento Bancário */}
              {(() => {
                const pInfo = getPaymentConditions(selectedDetailProperty);
                const isSantander = selectedDetailProperty.source === 'SANTANDER';
                const isBradesco = selectedDetailProperty.source === 'BRADESCO';
                return (
                  <div className="bg-slate-50 p-5 rounded-3xl border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center space-x-2 text-slate-900 font-black text-xs uppercase tracking-wider">
                        <CreditCard className="w-4 h-4 text-emerald-600" />
                        <span>CONDIÇÕES DE PAGAMENTO & FINANCIAMENTO BANCÁRIO</span>
                      </div>
                      {pInfo.canFinance && pInfo.maxInstallments > 1 && (
                        <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 font-extrabold text-[10px] px-2.5 py-0.5 rounded-full">
                          Até {pInfo.maxInstallments}x parcelas disponíveis
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-700 font-medium leading-relaxed bg-white p-3.5 rounded-2xl border border-slate-200/80">
                      {pInfo.paymentConditionsText}
                    </p>

                    {pInfo.canFinance ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                        <div className="bg-white p-3 rounded-2xl border border-slate-200">
                          <span className="text-[10px] font-bold text-slate-400 block uppercase">ENTRADA MÍNIMA *:</span>
                          <span className="text-sm font-black text-slate-900">
                            {formatCurrencyBRL(pInfo.minDownPayment)}
                          </span>
                          <span className="text-[9px] text-slate-500 block">
                            ({isSantander || isBradesco ? '20%' : '5% a 20%'} do valor de venda)
                          </span>
                        </div>

                        <div className="bg-white p-3 rounded-2xl border border-slate-200">
                          <span className="text-[10px] font-bold text-slate-400 block uppercase">PARCELAS A PARTIR DE *:</span>
                          <span className="text-sm font-black text-emerald-600">
                            {formatCurrencyBRL(pInfo.minInstallmentValue)}/mês
                          </span>
                          <span className="text-[9px] text-slate-500 block">
                            em até {pInfo.maxInstallments} meses ({pInfo.maxInstallments / 12} anos)
                          </span>
                        </div>

                        <div className="bg-white p-3 rounded-2xl border border-slate-200">
                          <span className="text-[10px] font-bold text-slate-400 block uppercase">REGRA DE FINANCIAMENTO:</span>
                          <span className="text-xs font-bold text-slate-800 block mt-0.5">
                            {isSantander ? 'Financia a partir de R$ 90 mil' : isBradesco ? 'Financia a partir de R$ 100 mil' : 'Financia até 95% do imóvel'}
                          </span>
                          <span className="text-[9px] text-slate-500 block">Sujeito a aprovação de crédito</span>
                        </div>
                      </div>
                    ) : isSantander ? (
                      <div className="bg-amber-50 border border-amber-200 p-3 rounded-2xl text-xs text-amber-900 font-medium flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Atenção: O Santander somente financia ofertas com valor a partir de R$ 90.000,00. Esta oferta deve ser liquidada à vista com recursos próprios.</span>
                      </div>
                    ) : null}
                  </div>
                );
              })()}

              {/* Descrição Original */}
              {selectedDetailProperty.description && (
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1">
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Descrição Original do Imóvel:</span>
                  <p className="text-slate-700 font-medium leading-relaxed">{selectedDetailProperty.description}</p>
                </div>
              )}

              {/* Botões de Localização no Google Maps & Waze + Ofertas Online */}
              {(() => {
                const mapsInfo = cleanCaixaAddressForMaps(
                  selectedDetailProperty.address,
                  selectedDetailProperty.city,
                  selectedDetailProperty.state
                );
                const detailPortalLinks = buildPropertyPortalLinks(selectedDetailProperty);
                return (
                  <div className="space-y-3">
                    <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl space-y-3">
                      <div className="flex items-center space-x-2 text-emerald-900 font-bold text-xs">
                        <MapPin className="w-4 h-4 text-emerald-600" />
                        <span>LOCALIZAÇÃO E NAVEGAÇÃO 360° (GOOGLE MAPS & WAZE)</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <a
                          href={mapsInfo.googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-3 rounded-xl transition-colors flex items-center justify-center space-x-2 text-center shadow-xs"
                        >
                          <MapPin className="w-4 h-4" />
                          <span>Ver no Google Maps</span>
                        </a>

                        <a
                          href={mapsInfo.wazeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs px-4 py-3 rounded-xl transition-colors flex items-center justify-center space-x-2 text-center shadow-xs"
                        >
                          <ExternalLink className="w-4 h-4 text-white" />
                          <span>Navegar via Waze</span>
                        </a>
                      </div>
                    </div>

                    <div className="bg-sky-50/70 border border-sky-200 p-4 rounded-2xl space-y-2.5">
                      <span className="text-sky-900 font-black text-[10px] uppercase block">
                        OFERTAS ONLINE NA REGIÃO (ZAP · VIVAREAL · QUINTOANDAR · OLX):
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={detailPortalLinks.zapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-sky-100 text-sky-800 border border-sky-200 font-bold text-xs inline-flex items-center gap-1"
                        >
                          <span>ZAP Imóveis</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={detailPortalLinks.vivaRealUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-cyan-100 text-cyan-800 border border-cyan-200 font-bold text-xs inline-flex items-center gap-1"
                        >
                          <span>VivaReal</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={detailPortalLinks.neighborhoodSearchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold text-xs inline-flex items-center gap-1"
                        >
                          <span>ZAP/VivaReal no Bairro</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={detailPortalLinks.quintoAndarUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs inline-flex items-center gap-1"
                        >
                          <span>QuintoAndar</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={detailPortalLinks.olxUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-purple-100 text-purple-800 border border-purple-200 font-bold text-xs inline-flex items-center gap-1"
                        >
                          <span>OLX Imóveis</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Informações da Fonte */}
              <div className="p-3 bg-slate-100 rounded-xl text-[11px] font-mono text-slate-600 space-y-1">
                <div>Fonte Oficial: <strong>{selectedDetailProperty.source || 'CAIXA'}</strong></div>
                <div>Modalidade: <strong>{selectedDetailProperty.sale_modality || 'Venda Direta'}</strong></div>
                <div>Status da Ocupação: <strong>{selectedDetailProperty.occupancy_status || 'UNKNOWN'}</strong></div>
              </div>

            </div>

            {/* Rodapé do Modal */}
            <div className="p-6 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setSelectedDetailProperty(null)}
                  className="bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs px-5 py-3 rounded-2xl"
                >
                  Fechar
                </button>

                <a
                  href={buildPropertyWhatsAppUrl(selectedDetailProperty, tenant, {
                    expiresInHours: shareExpiryHours,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs px-4 py-3 rounded-2xl inline-flex items-center gap-1.5 shadow-xs"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Compartilhar WhatsApp</span>
                </a>

                <button
                  type="button"
                  onClick={async () => {
                    const key = getPropSelectionKey(selectedDetailProperty);
                    await copyPropertyShareLink(selectedDetailProperty, tenant, {
                      expiresInHours: shareExpiryHours,
                    });
                    setCopiedShareKey(key);
                    window.setTimeout(() => setCopiedShareKey(null), 2200);
                  }}
                  className="bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-xs px-4 py-3 rounded-2xl inline-flex items-center gap-1.5"
                >
                  {copiedShareKey === getPropSelectionKey(selectedDetailProperty) ? (
                    <Check className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Copy className="w-4 h-4 text-slate-500" />
                  )}
                  <span>
                    {copiedShareKey === getPropSelectionKey(selectedDetailProperty)
                      ? 'Link Copiado!'
                      : 'Copiar Link'}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onOpenJourney && (
                  <button
                    onClick={() => {
                      onOpenJourney(selectedDetailProperty);
                      setSelectedDetailProperty(null);
                    }}
                    className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-xs px-5 py-3 rounded-2xl transition-all flex items-center space-x-1.5 shadow-md"
                  >
                    <Route className="w-4 h-4 text-emerald-100" />
                    <span>Iniciar Minha Jornada</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedLocationProperty(selectedDetailProperty)}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs px-5 py-3 rounded-2xl transition-colors flex items-center space-x-1.5 shadow-md"
                >
                  <Globe className="w-4 h-4 text-emerald-100" />
                  <span>Raio-X Local &amp; Riscos (IA)</span>
                </button>

                <button
                  onClick={() => setSelectedEditalProperty(selectedDetailProperty)}
                  className="text-white font-bold text-xs px-5 py-3 rounded-2xl transition-opacity hover:opacity-95 flex items-center space-x-1.5 shadow-md"
                  style={{ backgroundColor: tenant.primaryColor }}
                >
                  <Sparkles className="w-4 h-4 text-white/90" />
                  <span>Abrir &amp; Analisar Matrícula (IA)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!isSelectedForAiReport(selectedDetailProperty)) {
                      toggleAiReportSelection(selectedDetailProperty);
                    }
                    setSelectedDetailProperty(null);
                    setIsAiReportModalOpen(true);
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-5 py-3 rounded-2xl transition-colors flex items-center space-x-1.5 shadow-md"
                >
                  <FileText className="w-4 h-4 text-indigo-100" />
                  <span>Analisar no Relatório IA</span>
                </button>

                <button
                  onClick={() => setSelectedFinancingProperty(selectedDetailProperty)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-5 py-3 rounded-2xl transition-colors flex items-center space-x-1.5 shadow-md"
                >
                  <Calculator className="w-4 h-4 text-blue-100" />
                  <span>Simular Financiamento</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Barra Flutuante de Seleção Multi-Imóveis para Relatório IA */}
      {selectedForAiReport.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[95%] max-w-4xl bg-slate-900/95 backdrop-blur-md text-white rounded-2xl border border-slate-700 shadow-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] font-black uppercase text-amber-300 flex items-center gap-1 shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Comitê IA ({selectedForAiReport.length}/6):</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedForAiReport.map((item) => {
                const key = getPropSelectionKey(item);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleAiReportSelection(item)}
                    className="text-[10px] font-bold bg-slate-800 hover:bg-slate-700 border border-slate-600 px-2 py-1 rounded-lg flex items-center gap-1 max-w-[170px]"
                    title="Clique para remover"
                  >
                    <span className="truncate">{item.city || item.source_property_id}</span>
                    <X className="w-3 h-3 text-slate-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsCuratedReportOpen(true)}
              className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5"
              title="Consolidar favoritos + selecionados em PDF ou WhatsApp"
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Fav. &amp; Selec. (PDF)</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedForAiReport([])}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={() => setIsAiReportModalOpen(true)}
              className="px-4 py-2 rounded-xl text-white font-black text-xs shadow-lg flex items-center gap-1.5 transition-all active:scale-95"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Gerar Relatório IA ({selectedForAiReport.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Modal de Análise de Edital & Matrícula via G2 AI */}
      {selectedEditalProperty && (
        <EditalAnalysisModal
          property={selectedEditalProperty}
          onClose={() => setSelectedEditalProperty(null)}
          onPropertyUpdated={(updatedFields) => {
            const targetKey = getPropSelectionKey(selectedEditalProperty);
            const mergeProp = (item: any) =>
              getPropSelectionKey(item) === targetKey ? { ...item, ...updatedFields } : item;
            setProperties((prev) => prev.map(mergeProp));
            setFavoritePropertiesData((prev) => prev.map(mergeProp));
            setSelectedEditalProperty((prev: any) => (prev ? { ...prev, ...updatedFields } : prev));
            setSelectedDetailProperty((prev: any) =>
              prev && getPropSelectionKey(prev) === targetKey ? { ...prev, ...updatedFields } : prev
            );
            clearCatalogCaches();
          }}
        />
      )}

      {/* Modal do Simulador de Financiamento CAIXA */}
      {selectedFinancingProperty && (
        <FinanciamentoCaixaModal
          property={selectedFinancingProperty}
          onClose={() => setSelectedFinancingProperty(null)}
        />
      )}

      {/* Modal de Relatórios Comparativos IA Multi-Imóveis */}
      <AiInvestmentReportModal
        isOpen={isAiReportModalOpen}
        onClose={() => setIsAiReportModalOpen(false)}
        selectedProperties={selectedForAiReport}
        onRemoveProperty={(id) =>
          setSelectedForAiReport((prev) =>
            prev.filter((item) => getPropSelectionKey(item) !== id)
          )
        }
        onClearSelection={() => setSelectedForAiReport([])}
      />

      {/* Modal Consolidado: Favoritos & Selecionados (PDF + WhatsApp) */}
      <CuratedSelectionReportModal
        isOpen={isCuratedReportOpen}
        onClose={() => setIsCuratedReportOpen(false)}
        selectedProperties={selectedForAiReport}
        onOpenAiCommittee={(propsForAi) => {
          setSelectedForAiReport(propsForAi);
          setIsAiReportModalOpen(true);
        }}
        onSelectDetail={(p) => setSelectedDetailProperty(p)}
      />

      {/* Modal de Raio-X Local IA (Liquidez, Enchentes, Energia, Segurança e Infraestrutura) */}
      <LocationIntelligenceModal
        property={selectedLocationProperty}
        onClose={() => setSelectedLocationProperty(null)}
      />

      {/* Gate Comercial para Links Compartilhados Expirados / Limite Anônimo */}
      {shareGateState && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="bg-white w-full max-w-md rounded-3xl border border-slate-200 shadow-2xl overflow-hidden">
            <div
              className="p-6 text-white flex items-start justify-between gap-3"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-white/80 block">
                    {tenant.brandName} · Proteção de Acesso
                  </span>
                  <h3 className="text-lg font-black leading-snug mt-0.5">
                    {shareGateState.reason === 'EXPIRED'
                      ? 'Link de divulgação expirado'
                      : shareGateState.reason === 'INVALID'
                      ? 'Link de compartilhamento inválido'
                      : 'Limite de 3 prévias gratuitas atingido'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareGateState(null)}
                className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white"
                title="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-700 leading-relaxed">
              <p>
                {shareGateState.reason === 'EXPIRED'
                  ? `Este link temporário encerrou o prazo de visualização pública${
                      shareGateState.expiresAt
                        ? ` (${shareGateState.expiresAt.toLocaleString('pt-BR')})`
                        : ''
                    } para evitar acesso irrestrito sem assinatura.`
                  : shareGateState.reason === 'INVALID'
                  ? 'A assinatura de validade deste link foi alterada ou está incompleta. Solicite um novo link ou ative sua conta.'
                  : 'Você já visualizou 3 imóveis compartilhados gratuitamente nesta sessão. Faça login ou conheça os planos para acesso ilimitado ao catálogo, Raio-X IA e relatórios em PDF.'}
              </p>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                {onOpenPlans && (
                  <button
                    type="button"
                    onClick={() => {
                      setShareGateState(null);
                      onOpenPlans();
                    }}
                    className="flex-1 py-3 px-4 rounded-2xl text-white font-black shadow-md flex items-center justify-center gap-1.5"
                    style={{
                      background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
                    }}
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Conhecer os Planos</span>
                  </button>
                )}
                {onOpenAuth && (
                  <button
                    type="button"
                    onClick={() => {
                      setShareGateState(null);
                      onOpenAuth();
                    }}
                    className="flex-1 py-3 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black flex items-center justify-center gap-1.5"
                  >
                    <span>Já tenho conta — Entrar</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
