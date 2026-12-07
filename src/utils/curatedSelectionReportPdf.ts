import type { TenantConfig } from '../config/tenant';
import { getTenantIconUrl } from './brandingIcons';
import { formatCurrencyBRL } from './financial';
import {
  getAuctionValues,
  extractCleanPropertyAddress,
  extractPropertyGarageAndFloor,
  formatAuctionPhaseForPdf,
} from './propertyAuctionHelper';
import { resolvePropertyPhotoUrl } from './propertyAdapter';
import { getCaixaPropertyPageUrl } from './caixaEditalHelper';
import { cleanCaixaAddressForMaps } from './addressSanitizer';
import {
  buildPdfOriginBannerHtml,
  buildPlatformHomeUrl,
  buildPropertyShareUrl,
} from './propertyShare';
import {
  downloadAndOpenPdfFromHtml,
  openCleanHtmlPreview,
  sharePdfViaWhatsApp,
} from './pdfDelivery';

export type CuratedOriginStatus = 'FAVORITE_AND_SELECTED' | 'FAVORITE_ONLY' | 'SELECTED_ONLY';

export interface CuratedReportItem {
  key: string;
  property: any;
  origin: CuratedOriginStatus;
}

export function mergeFavoritesAndSelected(
  favorites: any[],
  selected: any[],
  getKey: (p: any) => string
): CuratedReportItem[] {
  const byKey = new Map<string, CuratedReportItem>();

  for (const fav of favorites || []) {
    if (!fav) continue;
    const key = getKey(fav);
    if (!key) continue;
    byKey.set(key, { key, property: fav, origin: 'FAVORITE_ONLY' });
  }

  for (const sel of selected || []) {
    if (!sel) continue;
    const key = getKey(sel);
    if (!key) continue;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        key,
        property: { ...existing.property, ...sel },
        origin: 'FAVORITE_AND_SELECTED',
      });
    } else {
      byKey.set(key, { key, property: sel, origin: 'SELECTED_ONLY' });
    }
  }

  const orderWeight: Record<CuratedOriginStatus, number> = {
    FAVORITE_AND_SELECTED: 0,
    FAVORITE_ONLY: 1,
    SELECTED_ONLY: 2,
  };

  return Array.from(byKey.values()).sort(
    (a, b) => orderWeight[a.origin] - orderWeight[b.origin]
  );
}

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function originStatusLabel(origin: CuratedOriginStatus): string {
  switch (origin) {
    case 'FAVORITE_AND_SELECTED':
      return 'Favoritado + Selecionado';
    case 'FAVORITE_ONLY':
      return 'Favoritado';
    case 'SELECTED_ONLY':
    default:
      return 'Selecionado (não favoritado)';
  }
}

function originPillHtml(origin: CuratedOriginStatus): string {
  if (origin === 'FAVORITE_AND_SELECTED') {
    return '<span style="background:#ffe4e6;color:#9f1239;border:1px solid #fda4af;padding:2px 8px;border-radius:999px;font-weight:800;font-size:8.5px;display:inline-block;">❤️ Favoritado + Selecionado</span>';
  }
  if (origin === 'FAVORITE_ONLY') {
    return '<span style="background:#fce7f3;color:#9d174d;border:1px solid #f9a8d4;padding:2px 8px;border-radius:999px;font-weight:800;font-size:8.5px;display:inline-block;">❤️ Favoritado</span>';
  }
  return '<span style="background:#fef3c7;color:#92400e;border:1px solid #fbbf24;padding:2px 8px;border-radius:999px;font-weight:800;font-size:8.5px;display:inline-block;">☑️ Selecionado (não favoritado)</span>';
}

export function buildCuratedSelectionReportHtml(
  items: CuratedReportItem[],
  tenant: TenantConfig
): string {
  const originPrefix =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const logoSrc =
    tenant.showLogo && tenant.logoUrl
      ? tenant.logoUrl.startsWith('/')
        ? `${originPrefix}${tenant.logoUrl}`
        : tenant.logoUrl
      : getTenantIconUrl(tenant);

  const favAndSelCount = items.filter((i) => i.origin === 'FAVORITE_AND_SELECTED').length;
  const favOnlyCount = items.filter((i) => i.origin === 'FAVORITE_ONLY').length;
  const selectedOnlyCount = items.filter((i) => i.origin === 'SELECTED_ONLY').length;
  const totalFavorites = favAndSelCount + favOnlyCount;

  const discounts: number[] = [];
  let financableCount = 0;

  const tableRows = items
    .map((item, idx) => {
      const p = item.property;
      const auction = getAuctionValues(p);
      const minVal =
        Number(auction.lowestPrice || p.current_minimum_value || p.sale_value || 0) || 0;
      const appVal =
        Number(auction.firstAuctionValue || p.appraisal_value || 0) || 0;
      let disc = Number(p.discount_percentage ?? 0);
      if ((!disc || disc <= 0) && appVal > minVal && minVal > 0) {
        disc = Math.round(((appVal - minVal) / appVal) * 100);
      } else {
        disc = Math.round(disc);
      }
      if (disc > 0 && disc < 100) discounts.push(disc);
      if (p.accepts_financing) financableCount++;

      const area = Number(p.private_area || p.total_area || p.land_area || 0) || 0;
      const addr = extractCleanPropertyAddress(p);
      const gf = extractPropertyGarageAndFloor(p);
      const phase = formatAuctionPhaseForPdf(p);
      const minSubNote =
        auction.activePhase === 'FIRST' &&
        auction.secondAuctionValue &&
        auction.secondAuctionValue !== minVal
          ? `2ª Fase: ${formatCurrencyBRL(auction.secondAuctionValue)}`
          : `Aval: ${appVal > 0 ? formatCurrencyBRL(appVal) : 'N/I'}`;

      return `
        <tr>
          <td><strong>#${idx + 1}</strong></td>
          <td>
            <strong>${escapeHtml(p.property_type || 'Imóvel')} — ${escapeHtml(p.city || '')}/${escapeHtml(p.state || '')}</strong><br/>
            <span style="color:#475569;font-size:9.5px;">${escapeHtml(addr)}${p.neighborhood ? ` · ${escapeHtml(p.neighborhood)}` : ''}</span><br/>
            <small style="color:#64748b;">${escapeHtml(p.source || 'CAIXA')} · ID ${escapeHtml(p.source_property_id || p.id || '')}${
        phase.isApplicable ? ` · <strong style="color:#0369a1;">${escapeHtml(phase.phaseLabel)}</strong>` : ''
      }</small>
          </td>
          <td>${originPillHtml(item.origin)}</td>
          <td style="text-align:right">
            <strong>${minVal > 0 ? escapeHtml(formatCurrencyBRL(minVal)) : 'Sob Cons.'}</strong><br/>
            <small style="color:#0369a1;font-weight:800;">${escapeHtml(auction.activePhaseLabel)}</small><br/>
            <small style="color:#64748b;">${escapeHtml(minSubNote)}</small>
          </td>
          <td style="text-align:right;color:${disc >= 40 ? '#059669' : '#0f172a'};"><strong>${disc > 0 && disc < 100 ? `-${disc}%` : 'N/I'}</strong></td>
          <td style="text-align:right;">${area > 0 ? `${area} m²` : 'N/I'}<br/><small style="color:#64748b;">${escapeHtml(gf.garageBadgeText)}</small></td>
          <td>${p.accepts_financing ? '<span style="color:#059669;font-weight:800;">Aceita Financ.</span>' : 'À vista'}</td>
        </tr>
      `;
    })
    .join('');

  const avgDiscount =
    discounts.length > 0
      ? `${Math.round(discounts.reduce((a, b) => a + b, 0) / discounts.length)}%`
      : 'N/I';

  const detailCards = items
    .map((item, idx) => {
      const p = item.property;
      const auction = getAuctionValues(p);
      const minVal =
        Number(
          auction.activeMinimumPrice ||
            auction.lowestPrice ||
            p.current_minimum_value ||
            p.sale_value ||
            0
        ) || 0;
      const appVal =
        Number(auction.firstAuctionValue || p.appraisal_value || 0) || 0;
      const area = Number(p.private_area || p.total_area || p.land_area || 0) || 0;
      const addr = extractCleanPropertyAddress(p);
      const shareUrl = buildPropertyShareUrl(p, tenant);
      const mapsUrl = cleanCaixaAddressForMaps(p.address, p.city, p.state).googleMapsUrl;
      const bankUrl = p.source_url || getCaixaPropertyPageUrl(p);
      const photoUrl = resolvePropertyPhotoUrl(p);
      const phase = formatAuctionPhaseForPdf(p);

      return `
        <div class="card" style="page-break-inside:avoid;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:6px;">
            <div style="display:flex;align-items:flex-start;gap:10px;min-width:0;flex:1;">
              ${
                photoUrl
                  ? `<img src="${escapeHtml(photoUrl)}" alt="Foto do imóvel" style="width:94px;height:70px;object-fit:cover;border-radius:8px;border:1px solid #cbd5e1;flex-shrink:0;" />`
                  : ''
              }
              <div style="min-width:0;">
                <div style="font-size:9.5px;color:#64748b;font-weight:700;">#${idx + 1} · ${escapeHtml(p.source || 'CAIXA')} · ID ${escapeHtml(p.source_property_id || p.id || '')}</div>
                <strong style="font-size:12px;">${escapeHtml(p.property_type || 'Imóvel')} — ${escapeHtml(addr)}</strong>
                <div style="font-size:10px;color:#475569;">${escapeHtml(p.neighborhood || 'Bairro N/I')} · ${escapeHtml(p.city || '')}/${escapeHtml(p.state || '')}</div>
                ${
                  phase.isApplicable
                    ? `<div style="margin-top:3px;font-size:9px;color:#075985;background:#e0f2fe;border:1px solid #bae6fd;border-radius:6px;padding:2px 7px;display:inline-block;font-weight:700;">Fase: ${escapeHtml(
                        phase.phaseLabel
                      )}${phase.scheduleDetail ? ` · ${escapeHtml(phase.scheduleDetail)}` : ''}</div>`
                    : ''
                }
              </div>
            </div>
            <div>${originPillHtml(item.origin)}</div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:7px;font-size:10px;">
            <div>
              <span style="color:#64748b;display:block;font-size:8.5px;text-transform:uppercase;">Mínimo (${escapeHtml(
                auction.activePhaseShortLabel
              )})</span>
              <strong>${minVal > 0 ? escapeHtml(formatCurrencyBRL(minVal)) : 'Sob Consulta'}</strong>
              ${
                auction.activePhase === 'FIRST' &&
                auction.secondAuctionValue &&
                auction.secondAuctionValue !== minVal
                  ? `<div style="font-size:8.5px;color:#059669;">2ª Fase: ${escapeHtml(
                      formatCurrencyBRL(auction.secondAuctionValue)
                    )}</div>`
                  : ''
              }
            </div>
            <div><span style="color:#64748b;display:block;font-size:8.5px;text-transform:uppercase;">Avaliação</span><strong>${appVal > 0 ? escapeHtml(formatCurrencyBRL(appVal)) : 'N/I'}</strong></div>
            <div><span style="color:#64748b;display:block;font-size:8.5px;text-transform:uppercase;">Área / Garagem</span><strong>${area > 0 ? `${area} m²` : 'N/I'}</strong></div>
            <div><span style="color:#64748b;display:block;font-size:8.5px;text-transform:uppercase;">Financiamento</span><strong>${p.accepts_financing ? 'Sim' : 'À vista / Edital'}</strong></div>
          </div>
          <div style="margin-top:6px;font-size:9px;color:#334155;">
            <strong>Links:</strong>
            <span style="color:#0284c7;"> Plataforma: ${escapeHtml(shareUrl)}</span> ·
            <span style="color:#059669;"> Maps: ${escapeHtml(mapsUrl)}</span> ·
            <span style="color:#475569;"> Edital/Banco: ${escapeHtml(bankUrl)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Relatório de Favoritos e Selecionados — ${escapeHtml(tenant.brandName)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 10.5px; line-height: 1.45; }
    .topbar { height: 6px; background: ${escapeHtml(tenant.primaryColor)}; border-radius: 4px; margin-bottom: 12px; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #cbd5e1; padding-bottom: 10px; margin-bottom: 12px; gap: 14px; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand img { height: 42px; width: 42px; object-fit: contain; border-radius: 8px; border: 1px solid #e2e8f0; padding: 2px; }
    h1 { font-size: 15px; margin: 0; font-weight: 900; }
    h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #334155; margin: 14px 0 7px; border-left: 3px solid ${escapeHtml(tenant.primaryColor)}; padding-left: 8px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px; background: #f8fafc; }
    .kpi span { font-size: 8.5px; text-transform: uppercase; color: #64748b; font-weight: 800; display: block; }
    .kpi strong { font-size: 13px; color: #0f172a; display: block; margin-top: 2px; }
    .legend { background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 9px 11px; margin-bottom: 12px; font-size: 9.5px; color: #78350f; }
    .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; margin-bottom: 9px; background: #fff; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 6px 5px; text-align: left; vertical-align: top; }
    th { background: #f8fafc; font-size: 8.5px; text-transform: uppercase; color: #475569; font-weight: 800; }
    .footer { margin-top: 14px; padding-top: 8px; border-top: 1px solid #cbd5e1; font-size: 9px; color: #64748b; }
    .print-toolbar { position: sticky; top: 0; z-index: 50; background: #0f172a; color: #fff; padding: 10px 14px; border-radius: 10px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .print-toolbar-title { font-size: 11px; font-weight: 800; color: #e2e8f0; }
    .print-toolbar-actions { display: flex; align-items: center; gap: 8px; }
    .btn-print { background: #059669; color: #fff; border: 0; border-radius: 8px; padding: 7px 14px; font-size: 11px; font-weight: 800; cursor: pointer; }
    .btn-close { background: #334155; color: #f1f5f9; border: 0; border-radius: 8px; padding: 7px 12px; font-size: 11px; font-weight: 700; cursor: pointer; }
    @media print { .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="print-toolbar no-print">
    <span class="print-toolbar-title">Relatório de Favoritos &amp; Selecionados — ${escapeHtml(tenant.brandName)}</span>
    <div class="print-toolbar-actions">
      <button type="button" class="btn-print" onclick="window.print()">Imprimir / Salvar PDF</button>
      <button type="button" class="btn-close" onclick="window.close()">Fechar</button>
    </div>
  </div>
  <div class="topbar"></div>
  <div class="header">
    <div class="brand">
      <img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(tenant.brandName)}" />
      <div>
        <h1>${escapeHtml(tenant.brandName)} — Relatório de Favoritos &amp; Selecionados</h1>
        <div style="color:#64748b;font-size:10px;">Consolidado de curadoria com identificação clara entre imóveis favoritados e selecionados</div>
      </div>
    </div>
    <div style="text-align:right;font-size:9.5px;color:#475569;">
      <div><strong>Total no Relatório:</strong> ${items.length} imóvel(is)</div>
      <div>Emissão: ${new Date().toLocaleString('pt-BR')}</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>Total Consolidado</span><strong>${items.length} imóvel(is)</strong></div>
    <div class="kpi"><span>Favoritados</span><strong>${totalFavorites} (${favAndSelCount} tbm selecionados)</strong></div>
    <div class="kpi"><span>Selecionados (não fav.)</span><strong style="color:#b45309;">${selectedOnlyCount} imóvel(is)</strong></div>
    <div class="kpi"><span>Desconto Médio / Financ.</span><strong>${avgDiscount} · ${financableCount} fin.</strong></div>
  </div>

  <div class="legend">
    <strong>Legenda de Curadoria:</strong>
    <strong>Favoritado</strong> = salvo nos seus favoritos ·
    <strong>Selecionado (não favoritado)</strong> = marcado apenas na sessão atual para comparação (ainda não salvo nos favoritos) ·
    <strong>Favoritado + Selecionado</strong> = salvo nos favoritos e marcado para análise.
  </div>

  <h2>Quadro Comparativo Consolidado</h2>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Imóvel / Endereço</th>
        <th>Origem na Lista</th>
        <th style="text-align:right">Mínimo / Avaliação</th>
        <th style="text-align:right">Desconto</th>
        <th style="text-align:right">Área / Vagas</th>
        <th>Pagamento</th>
      </tr>
    </thead>
    <tbody>${tableRows}</tbody>
  </table>

  <h2>Fichas Rápidas &amp; Links Diretos</h2>
  ${detailCards}

  ${buildPdfOriginBannerHtml(tenant, { includePlansLink: true })}

  <div class="footer">
    <strong>${escapeHtml(tenant.brandName)}</strong> — Documento de curadoria de oportunidades em leilão. Valide matrícula e edital antes do lance.
  </div>
</body>
</html>`;
}

export function buildCuratedWhatsAppSummary(
  items: CuratedReportItem[],
  tenant: TenantConfig
): string {
  const lines = items.slice(0, 8).map((item, i) => {
    const p = item.property;
    const auction = getAuctionValues(p);
    const minVal =
      Number(
        auction.activeMinimumPrice ||
          auction.lowestPrice ||
          p.current_minimum_value ||
          p.sale_value ||
          0
      ) || 0;
    const flag =
      item.origin === 'SELECTED_ONLY'
        ? 'Selecionado (não favoritado)'
        : item.origin === 'FAVORITE_AND_SELECTED'
        ? 'Favoritado + Selecionado'
        : 'Favoritado';
    return `${i + 1}. *${p.property_type || 'Imóvel'}* em *${p.city}/${p.state}* [${flag}] (${
      auction.activePhaseLabel
    }) — ${minVal > 0 ? formatCurrencyBRL(minVal) : 'Sob consulta'}\n   🔗 ${buildPropertyShareUrl(
      p,
      tenant
    )}`;
  });

  const extra = items.length > 8 ? `\n... e mais ${items.length - 8} imóvel(is) no PDF em anexo.` : '';
  return [
    `*${tenant.brandName} — Relatório de Favoritos & Selecionados (${items.length})*`,
    ...lines,
    extra,
  ]
    .filter(Boolean)
    .join('\n');
}

export function openCuratedReportPreview(
  items: CuratedReportItem[],
  tenant: TenantConfig
): void {
  const html = buildCuratedSelectionReportHtml(items, tenant);
  openCleanHtmlPreview(html, buildCuratedWhatsAppSummary(items, tenant));
}

export async function downloadAndOpenCuratedReportPdf(
  items: CuratedReportItem[],
  tenant: TenantConfig
) {
  const html = buildCuratedSelectionReportHtml(items, tenant);
  return downloadAndOpenPdfFromHtml(html, `favoritos-e-selecionados-${tenant.slug}`, {
    originLinkUrl: buildPlatformHomeUrl(tenant),
  });
}

export async function shareCuratedReportPdfOnWhatsApp(
  items: CuratedReportItem[],
  tenant: TenantConfig
) {
  const html = buildCuratedSelectionReportHtml(items, tenant);
  return sharePdfViaWhatsApp({
    html,
    filename: `favoritos-e-selecionados-${tenant.slug}`,
    shareText: buildCuratedWhatsAppSummary(items, tenant),
    originLinkUrl: buildPlatformHomeUrl(tenant),
  });
}
