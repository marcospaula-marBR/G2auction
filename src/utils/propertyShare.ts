import type { TenantConfig } from '../config/tenant';
import { buildTenantAccessUrl } from './tenantBilling';
import { formatCurrencyBRL } from './financial';
import { getAuctionValues } from './propertyAuctionHelper';

export type ShareLinkExpiryHours = 24 | 72 | 168 | null;

const SHARE_SIGN_SALT = 'g2a-share-v1';

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fnv1a32(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function computeShareSignature(
  imovelId: string,
  expEpochSec: number,
  tenantSlug: string
): string {
  const payload = `${String(imovelId || '').trim()}|${Math.floor(expEpochSec)}|${String(
    tenantSlug || 'default'
  ).trim()}|${SHARE_SIGN_SALT}`;
  const partA = fnv1a32(payload, 0x811c9dc5).toString(36).padStart(6, '0');
  const partB = fnv1a32(`${payload}:rev`, 0x9e3779b1).toString(36).padStart(6, '0');
  return `${partA}${partB}`.slice(0, 10);
}

export function getCanonicalShareId(prop: any): string {
  const spid = String(prop?.source_property_id || prop?.sourcePropertyId || '').trim();
  if (spid) return spid;
  const id = String(prop?.id || '').trim();
  return id;
}

export function buildPlatformHomeUrl(tenant: TenantConfig): string {
  return buildTenantAccessUrl(tenant.slug, tenant.customDomain);
}

export function buildPlansLandingUrl(tenant: TenantConfig): string {
  const base = buildPlatformHomeUrl(tenant);
  try {
    const url = new URL(base);
    url.searchParams.set('planos', '1');
    return url.toString();
  } catch {
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}planos=1`;
  }
}

export function buildPropertyShareUrl(
  prop: any,
  tenant: TenantConfig,
  options?: { expiresInHours?: ShareLinkExpiryHours }
): string {
  const base = buildPlatformHomeUrl(tenant);
  const imovelId = getCanonicalShareId(prop);
  if (!imovelId) return base;

  const expiresInHours =
    options && options.expiresInHours !== undefined ? options.expiresInHours : 72;

  try {
    const url = new URL(base);
    url.searchParams.set('imovel', imovelId);
    if (typeof expiresInHours === 'number' && expiresInHours > 0) {
      const expEpochSec = Math.floor(Date.now() / 1000 + expiresInHours * 3600);
      url.searchParams.set('exp', String(expEpochSec));
      url.searchParams.set('sig', computeShareSignature(imovelId, expEpochSec, tenant.slug));
    }
    return url.toString();
  } catch {
    const sep = base.includes('?') ? '&' : '?';
    if (typeof expiresInHours === 'number' && expiresInHours > 0) {
      const expEpochSec = Math.floor(Date.now() / 1000 + expiresInHours * 3600);
      const sig = computeShareSignature(imovelId, expEpochSec, tenant.slug);
      return `${base}${sep}imovel=${encodeURIComponent(imovelId)}&exp=${expEpochSec}&sig=${sig}`;
    }
    return `${base}${sep}imovel=${encodeURIComponent(imovelId)}`;
  }
}

export interface ShareLinkValidationResult {
  isSharedLink: boolean;
  imovelId: string | null;
  hasExpiry: boolean;
  isExpired: boolean;
  isTampered: boolean;
  expiresAt: Date | null;
}

export function validateShareLinkParams(
  search: string | URLSearchParams,
  tenantSlug: string,
  nowMs: number = Date.now()
): ShareLinkValidationResult {
  const params =
    typeof search === 'string'
      ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
      : search;

  const imovelId = params.get('imovel')?.trim() || null;
  if (!imovelId) {
    return {
      isSharedLink: false,
      imovelId: null,
      hasExpiry: false,
      isExpired: false,
      isTampered: false,
      expiresAt: null,
    };
  }

  const rawExp = params.get('exp')?.trim() || '';
  const rawSig = params.get('sig')?.trim() || '';

  if (!rawExp) {
    return {
      isSharedLink: true,
      imovelId,
      hasExpiry: false,
      isExpired: false,
      isTampered: false,
      expiresAt: null,
    };
  }

  const expNum = Number(rawExp);
  if (!Number.isFinite(expNum) || expNum <= 0) {
    return {
      isSharedLink: true,
      imovelId,
      hasExpiry: true,
      isExpired: true,
      isTampered: true,
      expiresAt: null,
    };
  }

  const expectedSig = computeShareSignature(imovelId, expNum, tenantSlug);
  const isTampered = !rawSig || rawSig !== expectedSig;
  const expiresAt = new Date(expNum * 1000);
  const isExpired = nowMs > expNum * 1000;

  return {
    isSharedLink: true,
    imovelId,
    hasExpiry: true,
    isExpired,
    isTampered,
    expiresAt,
  };
}

export function buildPdfOriginBannerHtml(
  tenant: TenantConfig,
  options?: { propertyShareUrl?: string | null; includePlansLink?: boolean }
): string {
  const homeUrl = buildPlatformHomeUrl(tenant);
  const plansUrl = buildPlansLandingUrl(tenant);
  const propUrl = options?.propertyShareUrl ? String(options.propertyShareUrl).trim() : '';
  const includePlans = options?.includePlansLink !== false;

  return `
  <div style="margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;page-break-inside:avoid;">
    <div style="min-width:220px;flex:1;">
      <div style="font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:${escapeHtml(
        tenant.primaryColor
      )};">
        Gerado na plataforma ${escapeHtml(tenant.brandName)}
      </div>
      ${
        propUrl
          ? `<div style="font-size:9.5px;color:#0f172a;margin-top:2px;word-break:break-all;">
              <strong>Ficha / Link do imóvel:</strong>
              <a href="${escapeHtml(propUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:underline;">${escapeHtml(
              propUrl
            )}</a>
            </div>`
          : ''
      }
      <div style="font-size:9.5px;color:#0f172a;margin-top:2px;word-break:break-all;">
        <strong>Plataforma oficial:</strong>
        <a href="${escapeHtml(homeUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:underline;">${escapeHtml(
    homeUrl
  )}</a>
      </div>
      ${
        includePlans
          ? `<div style="font-size:9px;color:#475569;margin-top:2px;word-break:break-all;">
              <strong>Conheça os planos e ferramentas IA:</strong>
              <a href="${escapeHtml(plansUrl)}" target="_blank" rel="noopener noreferrer" style="color:#059669;text-decoration:underline;">${escapeHtml(
              plansUrl
            )}</a>
            </div>`
          : ''
      }
    </div>
  </div>`;
}

function formatExpiryNotice(expiresInHours: ShareLinkExpiryHours): string | null {
  if (expiresInHours === 24) return '⏳ Link de divulgação válido por 24 horas.';
  if (expiresInHours === 72) return '⏳ Link de divulgação válido por 72 horas.';
  if (expiresInHours === 168) return '⏳ Link de divulgação válido por 7 dias.';
  return null;
}

export function buildPropertyWhatsAppMessage(
  prop: any,
  tenant: TenantConfig,
  options?: { expiresInHours?: ShareLinkExpiryHours }
): string {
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
      auctionVals.activeMinimumPrice ||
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

  const expiresInHours =
    options && options.expiresInHours !== undefined ? options.expiresInHours : 72;
  const shareUrl = buildPropertyShareUrl(prop, tenant, { expiresInHours });
  const expiryNotice = formatExpiryNotice(expiresInHours);
  const finFlag = prop?.accepts_financing ?? prop?.isFinancable;
  const finLabel =
    finFlag === true ? 'Aceita financiamento' : finFlag === false ? 'À vista' : 'Consultar edital';

  const priceLine =
    minVal > 0
      ? `💰 Valor mínimo (${auctionVals.activePhaseLabel}): *${formatCurrencyBRL(minVal)}*${
          discountPct > 0 && discountPct < 100 && auctionVals.activePhase !== 'FIRST'
            ? ` (-${discountPct}% de desconto)`
            : ''
        }`
      : '💰 Valor: Sob consulta';
  const secondPhaseNote =
    auctionVals.activePhase === 'FIRST' &&
    auctionVals.secondAuctionValue &&
    auctionVals.secondAuctionValue !== minVal
      ? `📌 2ª Fase (se não arrematado): ${formatCurrencyBRL(auctionVals.secondAuctionValue)}`
      : null;

  const lines = [
    `*${tenant.brandName} — Oportunidade de Leilão*`,
    `🏠 *${pType}* em *${city}/${state}*${neighborhood ? ` (${neighborhood})` : ''}`,
    street && !/^bairro\s+/i.test(street) ? `📍 ${street}` : null,
    priceLine,
    secondPhaseNote,
    appraisalVal > 0 ? `📊 Avaliação: ${formatCurrencyBRL(appraisalVal)}` : null,
    areaVal > 0 ? `📐 Área: ${areaVal} m² · 💳 ${finLabel}` : `💳 ${finLabel}`,
    `🔗 Acesse a ficha completa aqui: ${shareUrl}`,
    expiryNotice,
  ].filter(Boolean);

  return lines.join('\n');
}

export function buildPropertyWhatsAppUrl(
  prop: any,
  tenant: TenantConfig,
  options?: { expiresInHours?: ShareLinkExpiryHours }
): string {
  return `https://wa.me/?text=${encodeURIComponent(
    buildPropertyWhatsAppMessage(prop, tenant, options)
  )}`;
}

export async function copyPropertyShareLink(
  prop: any,
  tenant: TenantConfig,
  options?: { expiresInHours?: ShareLinkExpiryHours }
): Promise<string> {
  const url = buildPropertyShareUrl(prop, tenant, options);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url);
  }
  return url;
}
