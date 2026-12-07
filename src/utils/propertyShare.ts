import type { TenantConfig } from '../config/tenant';
import { buildTenantAccessUrl } from './tenantBilling';
import { formatCurrencyBRL } from './financial';
import { getAuctionValues } from './propertyAuctionHelper';

export function getCanonicalShareId(prop: any): string {
  const spid = String(prop?.source_property_id || prop?.sourcePropertyId || '').trim();
  if (spid) return spid;
  const id = String(prop?.id || '').trim();
  return id;
}

export function buildPropertyShareUrl(prop: any, tenant: TenantConfig): string {
  const base = buildTenantAccessUrl(tenant.slug, tenant.customDomain);
  const imovelId = getCanonicalShareId(prop);
  if (!imovelId) return base;
  try {
    const url = new URL(base);
    url.searchParams.set('imovel', imovelId);
    return url.toString();
  } catch {
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}imovel=${encodeURIComponent(imovelId)}`;
  }
}

export function buildPropertyWhatsAppMessage(prop: any, tenant: TenantConfig): string {
  const isAdapted = typeof prop?.address === 'object' && prop?.address !== null;
  const city = isAdapted ? prop.address.city : prop?.city || '';
  const state = isAdapted ? prop.address.state : prop?.state || '';
  const neighborhood = isAdapted ? prop.address.neighborhood : prop?.neighborhood || '';
  const street = isAdapted
    ? [prop.address.street, prop.address.number].filter(Boolean).join(', ')
    : prop?.address || '';

  const pType = prop?.property_type || prop?.category || 'Imóvel';
  const auctionVals = getAuctionValues(prop || {});
  const minVal =
    Number(
      prop?.secondAuctionPrice ||
        prop?.current_minimum_value ||
        prop?.sale_value ||
        auctionVals.lowestPrice ||
        0
    ) || 0;
  const appraisalVal =
    Number(prop?.appraisalValue || prop?.appraisal_value || auctionVals.firstAuctionValue || 0) || 0;
  const areaVal = Number(prop?.private_area || prop?.total_area || prop?.area || 0) || 0;

  let discountPct = Number(prop?.discount_percentage ?? prop?.apparentDiscountPercentage ?? 0);
  if ((!discountPct || discountPct <= 0) && appraisalVal > minVal && minVal > 0) {
    discountPct = Math.round(((appraisalVal - minVal) / appraisalVal) * 100);
  } else {
    discountPct = Math.round(discountPct);
  }

  const shareUrl = buildPropertyShareUrl(prop, tenant);
  const finFlag = prop?.accepts_financing ?? prop?.isFinancable;
  const finLabel = finFlag === true ? 'Aceita financiamento' : finFlag === false ? 'À vista' : 'Consultar edital';

  const lines = [
    `*${tenant.brandName} — Oportunidade de Leilão*`,
    `🏠 *${pType}* em *${city}/${state}*${neighborhood ? ` (${neighborhood})` : ''}`,
    street && !/^bairro\s+/i.test(street) ? `📍 ${street}` : null,
    minVal > 0
      ? `💰 Valor mínimo: *${formatCurrencyBRL(minVal)}*${
          discountPct > 0 && discountPct < 100 ? ` (-${discountPct}% de desconto)` : ''
        }`
      : '💰 Valor: Sob consulta',
    appraisalVal > 0 ? `📊 Avaliação: ${formatCurrencyBRL(appraisalVal)}` : null,
    areaVal > 0 ? `📐 Área: ${areaVal} m² · 💳 ${finLabel}` : `💳 ${finLabel}`,
    `🔗 Acesse a ficha completa aqui: ${shareUrl}`,
  ].filter(Boolean);

  return lines.join('\n');
}

export function buildPropertyWhatsAppUrl(prop: any, tenant: TenantConfig): string {
  return `https://wa.me/?text=${encodeURIComponent(buildPropertyWhatsAppMessage(prop, tenant))}`;
}

export async function copyPropertyShareLink(prop: any, tenant: TenantConfig): Promise<string> {
  const url = buildPropertyShareUrl(prop, tenant);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url);
  }
  return url;
}
