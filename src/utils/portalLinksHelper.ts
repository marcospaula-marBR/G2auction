import { extractPropertyLocationTokens } from './propertyAuctionHelper';

export interface PropertyPortalLinks {
  zapUrl: string;
  vivaRealUrl: string;
  quintoAndarUrl: string;
  olxUrl: string;
  neighborhoodSearchUrl: string;
  mapsUrl: string;
}

function stripAccentsLower(str: string): string {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function slugifyPortal(str: string): string {
  return stripAccentsLower(str)
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Higieniza e expande abreviações comuns de bairros vindas da CAIXA/bancos
 * (ex: "LOTEAMENTO CITY JARAGUA", "FREGUESIA (JACAREPAGUA)", "VL MARIANA", "JD PAULISTA").
 */
export function sanitizePortalNeighborhood(raw?: string | null): string {
  let clean = String(raw || '').trim();
  if (!clean || clean.toLowerCase() === 'n/i') return '';

  // Remove texto entre parênteses e pontos finais
  clean = clean.replace(/\([^)]*\)/g, ' ').replace(/\.+/g, ' ');

  // Remove prefixos administrativos que quebram busca nos portais
  clean = clean.replace(
    /^\s*(?:loteamento|lot\.?|conjunto\s+habitacional|conj\.?\s+hab\.?|n[uú]cleo\s+habitacional|nuc\.?\s+hab\.?)\s+/i,
    ''
  );

  // Expande abreviações clássicas
  clean = clean
    .replace(/\b(?:jdm?|jd)\b/gi, 'Jardim')
    .replace(/\bvl\b/gi, 'Vila')
    .replace(/\bpq\b/gi, 'Parque')
    .replace(/\bres\b/gi, 'Residencial')
    .replace(/\bsto\b/gi, 'Santo')
    .replace(/\bsta\b/gi, 'Santa')
    .replace(/\bch\b/gi, 'Chácara');

  return clean.replace(/\s+/g, ' ').trim();
}

/**
 * Constrói links canônicos de pesquisa de ofertas online (ZAP Imóveis, VivaReal,
 * QuintoAndar, OLX, busca direcionada por bairro/condomínio e Google Maps).
 */
export function buildPropertyPortalLinks(prop: any): PropertyPortalLinks {
  const uf = String(prop?.state || prop?.address?.state || 'sp').trim().toLowerCase().slice(0, 2) || 'sp';
  const city = String(prop?.city || prop?.address?.city || 'São Paulo').trim();
  const citySlug = slugifyPortal(city || 'sao-paulo') || 'sao-paulo';

  const rawNeigh = prop?.neighborhood || prop?.address?.neighborhood || '';
  const cleanNeighborhood = sanitizePortalNeighborhood(rawNeigh);

  const rawType = stripAccentsLower(prop?.property_type || prop?.propertyType || prop?.category || '');

  const zapType = rawType.includes('casa') || rawType.includes('sobrado')
    ? 'casas'
    : rawType.includes('terreno') || rawType.includes('lote')
    ? 'imoveis'
    : rawType.includes('comercial') || rawType.includes('sala') || rawType.includes('loja') || rawType.includes('galpao')
    ? 'imoveis-comerciais'
    : rawType.includes('apart') || rawType.includes('apto') || rawType.includes('flat') || rawType.includes('studio') || rawType.includes('kitnet')
    ? 'apartamentos'
    : 'imoveis';

  const vivaType = rawType.includes('casa') || rawType.includes('sobrado')
    ? 'casa_residencial'
    : rawType.includes('terreno') || rawType.includes('lote')
    ? 'lote-terreno_residencial'
    : rawType.includes('apart') || rawType.includes('apto') || rawType.includes('flat') || rawType.includes('studio') || rawType.includes('kitnet')
    ? 'apartamento_residencial'
    : '';

  // Rotas canônicas por UF+Cidade(+Tipo) que sempre carregam listagens válidas no ZAP e VivaReal
  const zapUrl = `https://www.zapimoveis.com.br/venda/${zapType}/${uf}+${citySlug}/`;
  const vivaRealUrl = vivaType
    ? `https://www.vivareal.com.br/venda/${uf}/${citySlug}/${vivaType}/`
    : `https://www.vivareal.com.br/venda/${uf}/${citySlug}/`;
  const quintoAndarUrl = `https://www.quintoandar.com.br/comprar/imovel/${citySlug}-${uf}`;

  const olxQuery = [cleanNeighborhood, city].filter(Boolean).join(' ');
  const olxUrl = `https://www.olx.com.br/imoveis/venda/estado-${uf}?q=${encodeURIComponent(olxQuery)}`;

  const locTokens = extractPropertyLocationTokens(prop);
  const condoOrNeigh = locTokens.condominium || cleanNeighborhood || locTokens.street || '';
  const typeWord = rawType.includes('casa')
    ? 'casa'
    : rawType.includes('terreno') || rawType.includes('lote')
    ? 'terreno'
    : rawType.includes('comercial') || rawType.includes('sala') || rawType.includes('loja')
    ? 'comercial'
    : 'apartamento';
  const googleSiteQuery = [
    '(site:zapimoveis.com.br OR site:vivareal.com.br)',
    'venda',
    typeWord,
    condoOrNeigh,
    city,
    uf.toUpperCase(),
  ]
    .filter(Boolean)
    .join(' ');
  const neighborhoodSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(googleSiteQuery)}`;

  const addrStr = typeof prop?.address === 'object' ? prop?.address?.street || '' : String(prop?.address || '');
  const mapsQuery = [addrStr, cleanNeighborhood || rawNeigh, city, uf.toUpperCase(), 'Brasil']
    .filter(Boolean)
    .join(', ');
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery)}`;

  return {
    zapUrl,
    vivaRealUrl,
    quintoAndarUrl,
    olxUrl,
    neighborhoodSearchUrl,
    mapsUrl,
  };
}
