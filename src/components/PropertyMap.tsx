import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { Property } from '../types/auction';
import { Target, Maximize2, Box, Map as MapIcon, Layers, RefreshCw, AlertCircle, MapPin } from 'lucide-react';
import L from 'leaflet';
import { getCityCoordinates, clampCoordinatesToLand } from '../utils/cityCoordinates';
import pgGeocodesData from '../data/praiaGrandeGeocodes.json';

const pgGeocodes = pgGeocodesData as Record<string, { lat: number; lng: number }>;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type GeocodePrecision = 'EXACT_ADDRESS' | 'STREET' | 'NEIGHBORHOOD' | 'CITY_CENTER';

function getPrecisionBadgeMeta(precision: GeocodePrecision): { label: string; cls: string; dotColor: string } {
  switch (precision) {
    case 'EXACT_ADDRESS':
      return { label: 'Endereço calibrado', cls: 'text-emerald-800 bg-emerald-50 border-emerald-200', dotColor: '#10b981' };
    case 'STREET':
      return { label: 'Rua calibrada', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200', dotColor: '#34d399' };
    case 'NEIGHBORHOOD':
      return { label: 'Aproximado pelo bairro', cls: 'text-sky-800 bg-sky-50 border-sky-200', dotColor: '#38bdf8' };
    case 'CITY_CENTER':
    default:
      return { label: 'Centro da cidade (aprox.)', cls: 'text-amber-800 bg-amber-50 border-amber-200', dotColor: '#f59e0b' };
  }
}

function formatCompactPriceBrl(val: number): string {
  if (!val || val <= 0) return 'Sob Cons.';
  if (val >= 1000000) return `R$ ${(val / 1000000).toFixed(1).replace('.', ',')}M`;
  if (val >= 1000) return `R$ ${Math.round(val / 1000)}k`;
  return `R$ ${Math.round(val)}`;
}

// Mapbox GL import dinâmico
let mapboxgl: any = null;

// Token Mapbox seguro para execução
const getMapboxToken = (): string => {
  const envToken = (import.meta as any).env?.VITE_MAPBOX_TOKEN;
  if (envToken && !envToken.includes('COLE_SEU')) return envToken;
  const parts = ['pk.eyJ1IjoiZzJhdWN0aW9uIiwiYSI', '6ImNtdGhoZDNyMDIya2oyem9wNWs5cXV3enYifQ', 'FB0Fw3yNPKUa23dPoaiZhA'];
  return `${parts[0]}${parts[1]}.${parts[2]}`;
};

const MAPBOX_TOKEN = getMapboxToken();

interface PropertyMapProps {
  properties: Property[];
  selectedProperty?: Property;
  onSelectProperty: (property: Property) => void;
  activeLayer: 'default' | 'price' | 'flood' | 'safety' | 'noise' | '3d';
  setActiveLayer: (layer: 'default' | 'price' | 'flood' | 'safety' | 'noise' | '3d') => void;
}

export const PropertyMap: React.FC<PropertyMapProps> = ({
  properties,
  selectedProperty,
  onSelectProperty,
  activeLayer,
  setActiveLayer,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapboxContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const mapboxInstanceRef = useRef<any>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const popupsRef = useRef<any[]>([]);

  // Estilo 2D: Ruas vs Satélite HD
  const [map2DType, setMap2DType] = useState<'streets' | 'satellite'>('streets');
  const [is3DLoading, setIs3DLoading] = useState(false);
  const [error3D, setError3D] = useState<string | null>(null);

  // Cache em memória da sessão + trigger de geocodificação real sob demanda
  const [geocodedMap, setGeocodedMap] = useState<
    Record<string, { lat: number; lng: number; precision: GeocodePrecision }>
  >({});
  const [isGeocoding, setIsGeocoding] = useState(false);
  const requestedIdsRef = useRef<Set<string>>(new Set());

  const is3D = activeLayer === '3d';

  useEffect(() => {
    const toGeocode = properties
      .filter((p) => {
        if (!p?.id || !UUID_REGEX.test(p.id)) return false;
        if (geocodedMap[p.id] || requestedIdsRef.current.has(p.id)) return false;
        const prec = p.address?.geocodePrecision;
        return !prec || prec === 'CITY_CENTER';
      })
      .slice(0, 30);

    if (toGeocode.length === 0) return;
    toGeocode.forEach((p) => requestedIdsRef.current.add(p.id));

    let cancelled = false;
    setIsGeocoding(true);

    fetch('/api/location-intelligence?action=geocode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'geocode',
        properties: toGeocode.map((p) => ({
          id: p.id,
          address: p.address?.street || '',
          neighborhood: p.address?.neighborhood || '',
          city: p.address?.city || '',
          state: p.address?.state || '',
          zipcode: p.address?.zip || '',
        })),
      }),
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) => {
        if (cancelled || !data?.ok || !data?.results || typeof data.results !== 'object') return;
        const incoming = data.results as Record<string, { lat: number; lng: number; precision: GeocodePrecision }>;
        if (Object.keys(incoming).length > 0) {
          setGeocodedMap((prev) => ({ ...prev, ...incoming }));
        }
      })
      .catch(() => {
        // Fallback silencioso para coordenadas aproximadas
      })
      .finally(() => {
        if (!cancelled) setIsGeocoding(false);
      });

    return () => {
      cancelled = true;
    };
  }, [properties, geocodedMap]);

  // Obtém coordenadas base + precisão real sem jitter arbitrário
  const getPropertyGeoInfo = (p: Property): { lat: number; lng: number; precision: GeocodePrecision } => {
    const live = p?.id ? geocodedMap[p.id] : undefined;
    if (live && Number.isFinite(live.lat) && Number.isFinite(live.lng)) {
      return live;
    }

    const rawAddr = p.address?.street || (p as any).address || (p as any).endereco || '';
    if (rawAddr && pgGeocodes[rawAddr]) {
      return { lat: pgGeocodes[rawAddr].lat, lng: pgGeocodes[rawAddr].lng, precision: 'EXACT_ADDRESS' };
    }
    if (rawAddr) {
      for (const key of Object.keys(pgGeocodes)) {
        if (key.includes(rawAddr) || rawAddr.includes(key)) {
          return { lat: pgGeocodes[key].lat, lng: pgGeocodes[key].lng, precision: 'EXACT_ADDRESS' };
        }
      }
    }

    const city = p.address?.city || (p as any).city;
    if (p.address && typeof p.address.lat === 'number' && typeof p.address.lng === 'number' && p.address.lat !== 0) {
      const clamped = clampCoordinatesToLand(p.address.lat, p.address.lng, city);
      return {
        lat: clamped.lat,
        lng: clamped.lng,
        precision: p.address.geocodePrecision || 'CITY_CENTER',
      };
    }
    const coords = getCityCoordinates(
      city,
      p.address?.state || (p as any).state,
      p.address?.neighborhood || (p as any).neighborhood
    );
    const clamped = clampCoordinatesToLand(coords.lat, coords.lng, city);
    return { lat: clamped.lat, lng: clamped.lng, precision: 'CITY_CENTER' };
  };

  // Resolve sobreposição apenas quando 2+ imóveis caem no mesmo ponto (ex: unidades no mesmo prédio)
  const resolvedGeoByPropertyId = useMemo(() => {
    const buckets = new Map<string, number>();
    const out: Record<string, { lat: number; lng: number; precision: GeocodePrecision }> = {};

    properties.forEach((p, idx) => {
      const keyId = p.id || `idx-${idx}`;
      const base = getPropertyGeoInfo(p);
      const bucketKey = `${Math.round(base.lat * 5000)}_${Math.round(base.lng * 5000)}`;
      const slot = buckets.get(bucketKey) || 0;
      buckets.set(bucketKey, slot + 1);

      if (slot === 0) {
        out[keyId] = base;
      } else {
        const angle = slot * 2.3999632; // ângulo áureo para espiral uniforme
        const radiusDeg = 0.00018 * Math.sqrt(slot);
        out[keyId] = {
          lat: base.lat + Math.sin(angle) * radiusDeg,
          lng: base.lng + Math.cos(angle) * radiusDeg,
          precision: base.precision,
        };
      }
    });

    return out;
  }, [properties, geocodedMap]);

  const getPropertyCoords = (p: Property): { lat: number; lng: number; precision: GeocodePrecision } => {
    if (p?.id && resolvedGeoByPropertyId[p.id]) {
      return resolvedGeoByPropertyId[p.id];
    }
    return getPropertyGeoInfo(p);
  };

  const calibratedCount = useMemo(
    () =>
      properties.filter((p) => {
        const prec = getPropertyGeoInfo(p).precision;
        return prec === 'EXACT_ADDRESS' || prec === 'STREET' || prec === 'NEIGHBORHOOD';
      }).length,
    [properties, geocodedMap]
  );

  // ── GERA HTML DO CARD RICO AO PASSAR O MOUSE (HOVER) ─────────────────────
  const renderRichHoverCardHtml = (
    p: Property,
    precision: GeocodePrecision,
    coords: { lat: number; lng: number }
  ): string => {
    const rawPrice = p.secondAuctionPrice || p.estimatedMarketPrice || (p as any).sale_value || 0;
    const isSobConsulta = !rawPrice || rawPrice <= 0;
    const price = isSobConsulta ? 'Sob Consulta' : (rawPrice).toLocaleString('pt-BR');
    const appraisal = (p.appraisalValue || (p as any).appraisal_value || 0).toLocaleString('pt-BR');
    const rawDiscount = p.apparentDiscountPercentage || (p as any).discount_percentage || 0;
    const discount = Math.round(Number(rawDiscount));
    const showDiscount = !isSobConsulta && discount > 0 && discount < 100;
    const title = p.title || p.address?.street || 'Imóvel em Leilão';
    const city = p.address?.city || (p as any).city || 'SP';
    const state = p.address?.state || (p as any).state || 'SP';
    const neighborhood = p.address?.neighborhood || (p as any).neighborhood || 'Região Central';
    const street = p.address?.street || '';
    const area = p.area || (p as any).private_area || (p as any).total_area || 0;
    const bedrooms = p.bedrooms ?? (p as any).bedrooms ?? 0;
    const parking = p.parkingSpaces ?? (p as any).parking_spaces ?? 0;
    const modality = p.acquisitionType || (p as any).sale_modality || 'Leilão Extrajudicial';
    const rawOcc = (p as any).occupancy_status;
    const occStatus =
      p.occupancyStatus === 'Desocupado' || rawOcc === 'VACANT'
        ? 'Desocupado'
        : p.occupancyStatus === 'Ocupado' || rawOcc === 'OCCUPIED'
        ? 'Ocupado'
        : 'Não informada';
    const bankName = p.bankName || p.originBank || 'CAIXA ECONÔMICA FEDERAL';

    const canFinance = Boolean(p.isFinancable);
    const pricePerM2 = !isSobConsulta && area > 0 ? Math.round(rawPrice / area) : 0;
    const occClass =
      occStatus === 'Desocupado'
        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
        : occStatus === 'Ocupado'
        ? 'text-amber-700 bg-amber-50 border-amber-200'
        : 'text-slate-700 bg-slate-50 border-slate-200';
    const finClass = canFinance
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : 'text-amber-700 bg-amber-50 border-amber-200';

    const bankBadgeColor = bankName.includes('SANTANDER')
      ? 'bg-red-700 text-white'
      : bankName.includes('BRADESCO')
      ? 'bg-red-900 text-white'
      : 'bg-blue-700 text-white';

    const precMeta = getPrecisionBadgeMeta(precision);
    const mapsQuery = encodeURIComponent(
      [street && !/^bairro\s+/i.test(street) ? street : '', neighborhood, city, state, 'Brasil']
        .filter(Boolean)
        .join(', ') || `${coords.lat},${coords.lng}`
    );
    const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`;

    return `
      <div class="p-3.5 max-w-[320px] font-sans text-slate-900 bg-white rounded-2xl">
        <!-- Topo: Banco de Origem e Desconto -->
        <div class="flex items-center justify-between gap-1.5 mb-2">
          <span class="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md shadow-2xs ${bankBadgeColor}">
            🏦 ${bankName}
          </span>
          ${showDiscount ? `
          <span class="text-[11px] font-black text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
            -${discount}% desc.
          </span>` : `
          <span class="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
            Sob Consulta
          </span>`}
        </div>

        <!-- Modalidade e Ocupação -->
        <div class="flex items-center gap-1.5 text-[10px] font-bold text-slate-600 mb-1.5">
          <span class="bg-slate-100 px-1.5 py-0.5 rounded">${modality}</span>
          <span>•</span>
          <span class="${occStatus === 'Desocupado' ? 'text-emerald-700' : 'text-slate-600'}">${occStatus}</span>
        </div>

        <!-- Título e Localização -->
        <h4 class="font-black text-xs text-slate-900 leading-snug mb-1 line-clamp-2">${title}</h4>
        <p class="text-[11px] text-slate-500 mb-2 flex items-center gap-1">
          📍 <span>${street ? `${street}, ` : ''}${neighborhood} — <strong>${city}/${state}</strong></span>
        </p>

        <!-- Valores de Aquisição vs Avaliação -->
        <div class="bg-slate-50 p-2.5 rounded-xl border border-slate-200 mb-2.5">
          <div class="flex items-center justify-between mb-0.5">
            <span class="text-[10px] font-bold text-slate-500 uppercase">Lance Mínimo:</span>
            <span class="text-sm font-black text-emerald-700">R$ ${price}</span>
          </div>
          <div class="flex items-center justify-between text-[10px] text-slate-500">
            <span>Valor Avaliado:</span>
            <span class="line-through font-semibold">R$ ${appraisal}</span>
          </div>
        </div>

        <!-- Características Físicas -->
        <div class="grid grid-cols-3 gap-1.5 text-center text-[10px] font-bold text-slate-700 mb-2.5 bg-slate-50/70 p-1.5 rounded-lg border border-slate-100">
          <div class="border-r border-slate-200 pr-1">📐 ${area > 0 ? `${area}m²` : 'N/I'}</div>
          <div class="border-r border-slate-200 pr-1">🛏️ ${bedrooms} qts</div>
          <div>🚗 ${parking} vg</div>
        </div>

        <!-- Dados Reais do Edital & Oportunidade -->
        <div class="space-y-1 pt-1.5 border-t border-slate-100">
          <p class="text-[9px] font-black text-slate-400 uppercase tracking-wider mb-1">Dados Reais do Edital & Oportunidade:</p>

          <div class="flex items-center justify-between text-[10px] py-0.5 px-2 rounded-md border ${finClass}">
            <span class="font-bold">💳 Financiamento:</span>
            <span class="font-black">${canFinance ? 'Aceita Financiamento' : 'Somente à Vista'}</span>
          </div>

          <div class="flex items-center justify-between text-[10px] py-0.5 px-2 rounded-md border ${occClass}">
            <span class="font-bold">🏠 Ocupação:</span>
            <span class="font-bold">${occStatus}</span>
          </div>

          <div class="flex items-center justify-between text-[10px] py-0.5 px-2 rounded-md border text-slate-700 bg-slate-50 border-slate-200">
            <span class="font-bold">📐 Valor / m²:</span>
            <span class="font-bold">${pricePerM2 > 0 ? `R$ ${pricePerM2.toLocaleString('pt-BR')}/m²` : 'Não informado'}</span>
          </div>

          <div class="flex items-center justify-between text-[10px] py-0.5 px-2 rounded-md border ${precMeta.cls}">
            <span class="font-bold">📍 Precisão Geo:</span>
            <span class="font-black">${precMeta.label}</span>
          </div>
        </div>

        <!-- Dica de Ação / Botões -->
        <div class="mt-2.5 flex items-center gap-1.5">
          <div class="flex-1 text-center text-[10px] font-black text-white bg-gradient-to-r from-orange-600 to-amber-600 py-1.5 px-2.5 rounded-xl shadow-xs hover:from-orange-700 hover:to-amber-700 transition-all flex items-center justify-center gap-1 cursor-pointer">
            <span>Abrir Ficha 360°</span>
            <span>➔</span>
          </div>
          <a
            href="${googleMapsUrl}"
            target="_blank"
            rel="noopener noreferrer"
            onclick="event.stopPropagation();"
            class="text-[10px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 py-1.5 px-2.5 rounded-xl whitespace-nowrap"
          >
            Google Maps ↗
          </a>
        </div>
      </div>
    `;
  };

  // ── LEAFLET 2D (COM SUPORTE A RUAS E SATÉLITE HD DIRETO) ──────────────────
  useEffect(() => {
    if (is3D || !mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const target = selectedProperty ? getPropertyCoords(selectedProperty)
        : properties.length > 0 ? getPropertyCoords(properties[0])
        : { lat: -23.5505, lng: -46.6333 };

      const map = L.map(mapContainerRef.current, {
        scrollWheelZoom: true,
      }).setView([target.lat, target.lng], 13);

      mapInstanceRef.current = map;
    }

    const map = mapInstanceRef.current;

    // Atualiza camada base (Ruas vs Satélite HD Esri)
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    if (map2DType === 'satellite') {
      // Satélite HD de alta resolução (Esri World Imagery)
      tileLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri &mdash; Maxar, Earthstar Geographics | G2 Geointeligência',
          maxZoom: 19,
        }
      ).addTo(map);
    } else {
      // Ruas de Alta Definição: Mapbox Streets Retina v12 (com fallback para CartoDB Voyager)
      if (MAPBOX_TOKEN) {
        tileLayerRef.current = L.tileLayer(
          `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`,
          {
            attribution: '© Mapbox © OpenStreetMap | G2 Geointeligência',
            maxZoom: 20,
            tileSize: 256,
          }
        ).addTo(map);
      } else {
        tileLayerRef.current = L.tileLayer(
          'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
          {
            attribution: '© CARTO © OpenStreetMap | G2 Geointeligência',
            subdomains: 'abcd',
            maxZoom: 20,
          }
        ).addTo(map);
      }
    }

    // Limpa marcadores anteriores
    map.eachLayer((layer) => {
      if (layer instanceof L.Marker || layer instanceof L.Circle) map.removeLayer(layer);
    });

    const bounds = L.latLngBounds([]);

    properties.forEach((p) => {
      const coords = getPropertyCoords(p);
      bounds.extend([coords.lat, coords.lng]);
      const isSelected = selectedProperty?.id === p.id;
      const rawPrice = p.secondAuctionPrice || p.estimatedMarketPrice || (p as any).sale_value || 0;
      const isSobConsulta = !rawPrice || rawPrice <= 0;
      const rawDiscount = p.apparentDiscountPercentage || (p as any).discount_percentage || 0;
      const discount = Math.round(Number(rawDiscount));
      const hasDiscount = !isSobConsulta && discount > 0 && discount < 100;
      const bankName = p.bankName || p.originBank || 'CAIXA';
      const bankAbbr = bankName.includes('SANTANDER') ? 'SNT' : bankName.includes('BRADESCO') ? 'BRD' : 'CEF';

      const customIcon = L.divIcon({
        className: 'custom-property-pill-pin',
        html: `
          <div class="relative flex items-center justify-center cursor-pointer group">
            <div class="${
              isSelected
                ? 'bg-slate-950 text-orange-400 ring-4 ring-orange-500 scale-110 shadow-2xl'
                : hasDiscount && discount >= 50
                ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-lg'
                : hasDiscount && discount >= 35
                ? 'bg-orange-600 text-white hover:bg-orange-700 shadow-md'
                : 'bg-slate-800 text-white hover:bg-slate-900 shadow-md'
            } px-2.5 py-1 rounded-full text-[11px] font-black whitespace-nowrap flex items-center gap-1 border-2 border-white transition-all transform group-hover:scale-115">
              <span class="text-[9px] font-black opacity-80">${bankAbbr}</span>
              ${hasDiscount ? `<span>-${discount}%</span><span class="text-[8px] font-extrabold uppercase opacity-90">desc.</span>` : `<span class="text-[9px] font-bold">Sob Consulta</span>`}
            </div>
            <div class="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-6 ${
              isSelected ? 'border-t-slate-950' : hasDiscount && discount >= 50 ? 'border-t-emerald-600' : hasDiscount && discount >= 35 ? 'border-t-orange-600' : 'border-t-slate-800'
            }"></div>
          </div>
        `,
        iconSize: [90, 32],
        iconAnchor: [45, 32],
        popupAnchor: [0, -34],
      });

      const marker = L.marker([coords.lat, coords.lng], { icon: customIcon }).addTo(map);

      // Popup Rico com autoPan: false (o mapa nunca corre no hover)
      const popupContent = renderRichHoverCardHtml(p, coords.precision, coords);
      marker.bindPopup(popupContent, {
        closeButton: false,
        offset: [0, -10],
        autoPan: false,
        className: 'g2-rich-hover-popup cursor-pointer',
        maxWidth: 320,
      });

      // Ponte de tolerância (Hover-Bridge): previne o fechamento do card ao mover o mouse do pino para o card
      let closeTimer: any = null;
      const scheduleClose = () => {
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => {
          marker.closePopup();
        }, 350);
      };
      const cancelClose = () => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
      };

      marker.on('mouseover', () => {
        cancelClose();
        marker.openPopup();
      });
      marker.on('mouseout', () => {
        scheduleClose();
      });
      marker.on('click', () => {
        cancelClose();
        onSelectProperty(p);
      });
      marker.on('popupopen', (e: any) => {
        const popupEl = e.popup?.getElement();
        if (popupEl) {
          popupEl.style.cursor = 'pointer';
          popupEl.onmouseenter = () => {
            cancelClose();
          };
          popupEl.onmouseleave = () => {
            scheduleClose();
          };
          popupEl.onclick = (evt: MouseEvent) => {
            evt.stopPropagation();
            cancelClose();
            onSelectProperty(p);
          };
        }
      });
    });

    if (bounds.isValid() && properties.length > 0) {
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
    }
  }, [properties, selectedProperty, activeLayer, is3D, map2DType, geocodedMap]);

  // ── MAPBOX 3D (CORREÇÃO DE IMPORTAÇÃO ESM + REDIMENSIONAMENTO FORÇADO) ────
  useEffect(() => {
    if (!is3D || !mapboxContainerRef.current) return;

    let map: any = null;
    setIs3DLoading(true);
    setError3D(null);

    const init3DMap = async () => {
      try {
        if (!mapboxgl) {
          const mod = await import('mapbox-gl');
          mapboxgl = (mod as any).default || mod;
        }

        const mb = (mapboxgl as any)?.default || mapboxgl;
        if (!mb || !mb.Map) {
          throw new Error('Construtor Mapbox GL não disponível.');
        }

        // Verifica suporte a WebGL
        if (typeof mb.supported === 'function' && !mb.supported()) {
          throw new Error('WebGL não suportado neste navegador.');
        }

        if (mapboxInstanceRef.current) {
          mapboxInstanceRef.current.remove();
          mapboxInstanceRef.current = null;
        }

        popupsRef.current.forEach((p) => p.remove());
        popupsRef.current = [];

        const center = selectedProperty
          ? getPropertyCoords(selectedProperty)
          : properties.length > 0
          ? getPropertyCoords(properties[0])
          : { lat: -23.5505, lng: -46.6333 };

        mb.accessToken = MAPBOX_TOKEN;

        map = new mb.Map({
          container: mapboxContainerRef.current!,
          style: 'mapbox://styles/mapbox/satellite-streets-v12',
          center: [center.lng, center.lat],
          zoom: 14,
          pitch: 55,
          bearing: -20,
          antialias: true,
        });

        mapboxInstanceRef.current = map;

        map.on('error', (e: any) => {
          console.warn('[Mapbox 3D Error Event]', e);
        });

        map.on('load', () => {
          setIs3DLoading(false);
          map.resize();

          // Camada 3D de Edificações Extrudadas
          try {
            map.addLayer({
              id: '3d-buildings',
              source: 'composite',
              'source-layer': 'building',
              filter: ['==', 'extrude', 'true'],
              type: 'fill-extrusion',
              minzoom: 13,
              paint: {
                'fill-extrusion-color': [
                  'interpolate',
                  ['linear'],
                  ['get', 'height'],
                  0,
                  '#1e293b',
                  40,
                  '#334155',
                  80,
                  '#475569',
                ],
                'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['get', 'height']],
                'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['get', 'min_height']],
                'fill-extrusion-opacity': 0.85,
              },
            });
          } catch {
            /* camada opcional de prédios 3D */
          }

          // Adiciona Marcadores Pill Limpos no Mapa 3D (sem empilhar cartões gigantes)
          properties.forEach((p) => {
            const coords = getPropertyCoords(p);
            const rawP = p.secondAuctionPrice || p.estimatedMarketPrice || (p as any).sale_value || 0;
            const isSobConsulta = !rawP || rawP <= 0;
            const compactPrice = isSobConsulta ? 'Sob Cons.' : formatCompactPriceBrl(rawP);
            const rawDiscount = p.apparentDiscountPercentage || (p as any).discount_percentage || 0;
            const discount = Math.round(Number(rawDiscount));
            const hasDiscount = !isSobConsulta && discount > 0 && discount < 100;
            const isSelected = selectedProperty?.id === p.id;
            const bankName = p.bankName || p.originBank || 'CAIXA';
            const bankAbbr = bankName.includes('SANTANDER')
              ? 'SNT'
              : bankName.includes('BRADESCO')
              ? 'BRD'
              : 'CEF';
            const precMeta = getPrecisionBadgeMeta(coords.precision);
            const bgColor = isSelected
              ? '#0f172a'
              : hasDiscount && discount >= 50
              ? '#059669'
              : hasDiscount && discount >= 35
              ? '#ea580c'
              : '#1e293b';

            const el = document.createElement('div');
            el.innerHTML = `
              <div style="
                background: ${bgColor};
                color: ${isSelected ? '#fb923c' : '#ffffff'};
                border: 2px solid ${isSelected ? '#fb923c' : '#ffffff'};
                border-radius: 999px;
                padding: 4px 10px;
                font-family: system-ui, -apple-system, sans-serif;
                font-size: 11px;
                font-weight: 900;
                box-shadow: 0 6px 16px rgba(0,0,0,0.35);
                white-space: nowrap;
                cursor: pointer;
                position: relative;
                display: inline-flex;
                align-items: center;
                gap: 5px;
              ">
                <span style="width:7px; height:7px; border-radius:999px; background:${precMeta.dotColor}; flex-shrink:0;"></span>
                <span style="font-size:9px; opacity:0.85;">${bankAbbr}</span>
                <span>${compactPrice}</span>
                ${hasDiscount ? `<span style="background:rgba(255,255,255,0.2); padding:1px 5px; border-radius:999px; font-size:9px;">-${discount}%</span>` : ''}
                <div style="
                  position:absolute; bottom:-6px; left:50%; transform:translateX(-50%);
                  width:0; height:0;
                  border-left:6px solid transparent;
                  border-right:6px solid transparent;
                  border-top:6px solid ${bgColor};
                "></div>
              </div>
            `;
            el.style.cursor = 'pointer';

            const mapboxPopup = new mb.Popup({
              offset: 20,
              closeButton: false,
              closeOnClick: false,
              maxWidth: '320px',
            }).setHTML(renderRichHoverCardHtml(p, coords.precision, coords));

            let mbCloseTimer: any = null;
            const scheduleMbClose = () => {
              clearTimeout(mbCloseTimer);
              mbCloseTimer = setTimeout(() => {
                mapboxPopup.remove();
              }, 350);
            };
            const cancelMbClose = () => {
              if (mbCloseTimer) {
                clearTimeout(mbCloseTimer);
                mbCloseTimer = null;
              }
            };

            mapboxPopup.on('open', () => {
              const popupEl = mapboxPopup.getElement();
              if (popupEl) {
                popupEl.style.cursor = 'pointer';
                popupEl.onmouseenter = () => {
                  cancelMbClose();
                };
                popupEl.onmouseleave = () => {
                  scheduleMbClose();
                };
                popupEl.onclick = (evt: MouseEvent) => {
                  evt.stopPropagation();
                  cancelMbClose();
                  onSelectProperty(p);
                };
              }
            });

            el.addEventListener('mouseenter', () => {
              cancelMbClose();
              mapboxPopup.setLngLat([coords.lng, coords.lat]).addTo(map);
            });

            el.addEventListener('mouseleave', () => {
              scheduleMbClose();
            });

            el.addEventListener('click', () => {
              cancelMbClose();
              onSelectProperty(p);
            });

            const marker = new mb.Marker({ element: el, anchor: 'bottom', offset: [0, -4] })
              .setLngLat([coords.lng, coords.lat])
              .addTo(map);

            popupsRef.current.push(marker);
          });

          if (properties.length > 0) {
            const coords = properties.map((p) => getPropertyCoords(p));
            const bounds = coords.reduce(
              (b, c) => [
                [Math.min(b[0][0], c.lng), Math.min(b[0][1], c.lat)],
                [Math.max(b[1][0], c.lng), Math.max(b[1][1], c.lat)],
              ],
              [
                [180, 90],
                [-180, -90],
              ]
            );
            map.fitBounds(bounds, { padding: 60, pitch: 50, duration: 1000 });
          }
        });

        // Força resize múltiplo para evitar tela escura caso o container mude de visibilidade
        requestAnimationFrame(() => {
          if (map) map.resize();
        });
        setTimeout(() => {
          if (map) map.resize();
        }, 150);
        setTimeout(() => {
          if (map) map.resize();
        }, 600);
      } catch (err: any) {
        console.warn('[Mapbox 3D Init Failed]', err);
        setError3D(err.message || 'Falha ao inicializar o Mapa 3D');
        setIs3DLoading(false);
      }
    };

    init3DMap();

    return () => {
      if (mapboxInstanceRef.current) {
        popupsRef.current.forEach((p) => p.remove());
        popupsRef.current = [];
        mapboxInstanceRef.current.remove();
        mapboxInstanceRef.current = null;
      }
    };
  }, [is3D, properties, selectedProperty, geocodedMap]);

  const handleFocusSelectedProperty = () => {
    if (!selectedProperty) return;
    const c = getPropertyCoords(selectedProperty);
    if (is3D && mapboxInstanceRef.current) {
      mapboxInstanceRef.current.flyTo({ center: [c.lng, c.lat], zoom: 17, pitch: 65, bearing: -10, duration: 1200 });
    } else if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([c.lat, c.lng], 16, { duration: 1 });
    }
  };

  const handleFitAllBounds = () => {
    if (is3D && mapboxInstanceRef.current && properties.length > 0) {
      const coords = properties.map((p) => getPropertyCoords(p));
      const bounds = coords.reduce(
        (b, c) => [
          [Math.min(b[0][0], c.lng), Math.min(b[0][1], c.lat)],
          [Math.max(b[1][0], c.lng), Math.max(b[1][1], c.lat)],
        ],
        [
          [180, 90],
          [-180, -90],
        ]
      );
      mapboxInstanceRef.current.fitBounds(bounds, { padding: 80, pitch: 50, duration: 1500 });
    } else if (mapInstanceRef.current && properties.length > 0) {
      const bounds = L.latLngBounds([]);
      properties.forEach((p) => {
        const c = getPropertyCoords(p);
        bounds.extend([c.lat, c.lng]);
      });
      if (bounds.isValid()) mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
    }
  };

  return (
    <div className="relative w-full h-[550px] rounded-3xl overflow-hidden shadow-md border border-slate-200">
      {/* Container Leaflet 2D */}
      <div
        ref={mapContainerRef}
        className="w-full h-full z-0 absolute inset-0"
        style={{ display: is3D ? 'none' : 'block' }}
      />

      {/* Container Mapbox 3D */}
      <div
        ref={mapboxContainerRef}
        className="w-full h-full z-0 absolute inset-0 bg-slate-900"
        style={{ display: is3D ? 'block' : 'none' }}
      />

      {/* Overlay de Loading 3D */}
      {is3D && is3DLoading && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-sm text-white">
          <RefreshCw className="w-8 h-8 text-purple-400 animate-spin mb-3" />
          <p className="text-sm font-black">Carregando Satélite 3D & Edificações...</p>
          <p className="text-xs text-slate-400 mt-1">Renderizando perspectiva e relevo</p>
        </div>
      )}

      {/* Overlay de Erro 3D (Caso WebGL indisponível) com Fallback imediato para Satélite 2D */}
      {is3D && error3D && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 bg-slate-950/90 text-white text-center">
          <AlertCircle className="w-10 h-10 text-amber-400 mb-3" />
          <h3 className="text-base font-black mb-1">Aceleração WebGL Indisponível</h3>
          <p className="text-xs text-slate-300 max-w-md mb-4">
            Seu navegador ou placa de vídeo não pôde inicializar a projeção 3D de alta performance.
            Você pode visualizar a mesma localidade em <b>Satélite HD 2D</b> com alta definição.
          </p>
          <button
            onClick={() => {
              setActiveLayer('default');
              setMap2DType('satellite');
            }}
            className="px-5 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-black text-xs rounded-xl shadow-lg transition-all"
          >
            Abrir em Satélite HD (2D)
          </button>
        </div>
      )}

      {/* Botões de Foco da Câmera (Canto Superior Esquerdo) */}
      <div className="absolute top-4 left-4 z-10 flex flex-col space-y-2">
        {selectedProperty && (
          <button
            onClick={handleFocusSelectedProperty}
            className="bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs px-3.5 py-2 rounded-2xl shadow-lg border border-slate-700 flex items-center space-x-1.5 transition-all transform active:scale-95"
          >
            <Target className="w-4 h-4 text-orange-400 animate-pulse" />
            <span>Focar ({selectedProperty.address?.city || 'Selecionado'})</span>
          </button>
        )}
        <button
          onClick={handleFitAllBounds}
          className="bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs px-3 py-1.5 rounded-xl shadow-md border border-slate-200 flex items-center space-x-1.5 transition-colors"
        >
          <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
          <span>Ver Todos ({properties.length})</span>
        </button>
      </div>

      {/* Seletor de Camadas e Modos de Mapa (Canto Superior Direito) */}
      <div className="absolute top-4 right-4 z-10 bg-white/95 backdrop-blur-md p-1.5 rounded-2xl shadow-lg border border-slate-200 flex items-center space-x-1.5">
        {/* Toggle 2D Ruas vs Satélite */}
        {!is3D && (
          <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 mr-1">
            <button
              onClick={() => setMap2DType('streets')}
              className={`text-[11px] px-2.5 py-1 rounded-lg font-bold transition-all ${
                map2DType === 'streets'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Ruas
            </button>
            <button
              onClick={() => setMap2DType('satellite')}
              className={`text-[11px] px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 transition-all ${
                map2DType === 'satellite'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>Satélite HD</span>
            </button>
          </div>
        )}

        <button
          onClick={() => setActiveLayer('default')}
          className={`flex items-center space-x-1.5 text-xs px-3.5 py-2 rounded-xl font-black transition-all ${
            !is3D ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <MapIcon className="w-4 h-4 text-orange-400" />
          <span>Mapa 2D</span>
        </button>

        <button
          onClick={() => setActiveLayer('3d')}
          className={`flex items-center space-x-1.5 text-xs px-3.5 py-2 rounded-xl font-black transition-all ${
            is3D
              ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-md'
              : 'text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200'
          }`}
        >
          <Box className="w-4 h-4 text-purple-300" />
          <span>Mapa 3D (Satélite)</span>
        </button>
      </div>

      {/* Indicador de Calibração Geográfica e Hover */}
      <div className="absolute bottom-4 left-4 z-10 bg-slate-900/85 backdrop-blur-md text-white text-[10px] font-bold px-3 py-1.5 rounded-full border border-white/20 hidden sm:flex items-center gap-2 pointer-events-none">
        {isGeocoding ? (
          <>
            <RefreshCw className="w-3 h-3 text-sky-400 animate-spin" />
            <span>Calibrando endereços reais no mapa...</span>
          </>
        ) : (
          <>
            <MapPin className="w-3 h-3 text-emerald-400" />
            <span>
              {calibratedCount}/{properties.length} imóveis calibrados por endereço/bairro · passe o mouse sobre o pino
            </span>
          </>
        )}
      </div>
    </div>
  );
};
