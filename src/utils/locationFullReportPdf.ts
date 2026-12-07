import type { TenantConfig } from '../config/tenant';
import type { LocationAiDossier } from '../components/LocationIntelligenceModal';
import { getTenantIconUrl } from './brandingIcons';
import { adaptCatalogItemToProperty, resolvePropertyPhotoUrl } from './propertyAdapter';
import {
  extractPropertyGarageAndFloor,
  formatAuctionPhaseForPdf,
  getAuctionValues,
} from './propertyAuctionHelper';
import {
  calculateBenchmarkReturns,
  calculateMaxBid,
  formatCurrencyBRL,
  generateScenarios,
} from './financial';
import {
  downloadAndOpenPdfFromHtml,
  openCleanHtmlPreview,
  sharePdfViaWhatsApp,
} from './pdfDelivery';
import {
  buildPdfOriginBannerHtml,
  buildPlatformHomeUrl,
  buildPropertyShareUrl,
} from './propertyShare';

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatGdpBrl(gdpThousandsBrl?: number | null): string {
  if (!gdpThousandsBrl || gdpThousandsBrl <= 0) return 'N/I';
  const totalBrl = gdpThousandsBrl * 1000;
  if (totalBrl >= 1e9) {
    return `R$ ${(totalBrl / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bi`;
  }
  return `R$ ${(totalBrl / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
}

function badgeColor(level?: string): { bg: string; fg: string; border: string } {
  const up = String(level || '').toUpperCase();
  if (
    up === 'BAIXO' ||
    up === 'ALTA' ||
    up === 'EXCELENTE' ||
    up === 'POSITIVA' ||
    up === 'COMPRAR' ||
    up === 'SUBAVALIADO'
  ) {
    return { bg: '#ecfdf5', fg: '#065f46', border: '#a7f3d0' };
  }
  if (up === 'BOM' || up === 'COMPATIVEL') {
    return { bg: '#e0f2fe', fg: '#075985', border: '#7dd3fc' };
  }
  if (
    up === 'ALTO' ||
    up === 'CRITICO' ||
    up === 'BAIXA' ||
    up === 'ALTO_RISCO' ||
    up === 'NEGATIVA' ||
    up === 'EVITAR' ||
    up === 'SOBREAVALIADO'
  ) {
    return { bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' };
  }
  if (up === 'SEM_REGISTRO' || up === 'SEM_DADOS') {
    return { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1' };
  }
  return { bg: '#fef3c7', fg: '#92400e', border: '#fcd34d' };
}

function pillHtml(label: string, toneLevel?: string): string {
  const { bg, fg, border } = badgeColor(toneLevel || label);
  return `<span style="display:inline-block;background:${bg};color:${fg};border:1px solid ${border};border-radius:999px;padding:2px 8px;font-size:9px;font-weight:800;">${escapeHtml(
    label.replace(/_/g, ' ')
  )}</span>`;
}

export function computePropertyViabilityForReport(
  rawProperty: any,
  dossier?: LocationAiDossier | null
) {
  const isAdapted =
    typeof rawProperty?.address === 'object' && rawProperty?.address !== null;
  const adapted = isAdapted
    ? rawProperty
    : adaptCatalogItemToProperty(rawProperty || {}, 0);

  const auctionVals = getAuctionValues(rawProperty || adapted);
  const gfInfo = extractPropertyGarageAndFloor(rawProperty || adapted);
  const mv = dossier?.marketValuation || null;

  const rawOffer =
    auctionVals.activePhase === 'FIRST' && auctionVals.activeMinimumPrice > 0
      ? auctionVals.activeMinimumPrice
      : Number(
          auctionVals.activeMinimumPrice ||
            rawProperty?.secondAuctionPrice ||
            rawProperty?.current_minimum_value ||
            rawProperty?.sale_value ||
            auctionVals.lowestPrice ||
            adapted.secondAuctionPrice ||
            0
        ) || 0;

  const rawAppraisal =
    Number(
      rawProperty?.appraisalValue ||
        rawProperty?.appraisal_value ||
        rawProperty?.estimatedMarketPrice ||
        auctionVals.firstAuctionValue ||
        adapted.appraisalValue ||
        0
    ) || 0;

  const appraisalValue = rawAppraisal > 0 ? rawAppraisal : Math.round(rawOffer * 1.35);
  const offerPrice = rawOffer > 0 ? rawOffer : Math.round(appraisalValue * 0.65);

  const areaM2 = Number(
    rawProperty?.area ||
      rawProperty?.private_area ||
      rawProperty?.total_area ||
      mv?.areaM2 ||
      adapted.area ||
      0
  );

  const regionalEstimatedValue =
    mv?.estimatedMarketValue && mv.estimatedMarketValue > 0
      ? Number(mv.estimatedMarketValue)
      : mv?.pricePerM2Avg && mv.pricePerM2Avg > 0 && areaM2 > 0
      ? Math.round(mv.pricePerM2Avg * areaM2)
      : null;

  const useRegionalMarketAsBase = Boolean(
    regionalEstimatedValue &&
      regionalEstimatedValue > 0 &&
      (mv?.valuationSource === 'PESQUISA_WEB_IA' ||
        rawAppraisal <= 0 ||
        rawAppraisal === rawOffer ||
        mv?.bankEvaluationVerdict === 'SUBAVALIADO' ||
        mv?.bankEvaluationVerdict === 'SOBREAVALIADO')
  );

  const referenceMarketValue = useRegionalMarketAsBase
    ? regionalEstimatedValue!
    : appraisalValue > 0
    ? appraisalValue
    : Math.max(1, offerPrice);

  const referenceMarketBasis = useRegionalMarketAsBase
    ? mv?.valuationSource === 'PESQUISA_WEB_IA'
      ? `Mercado Regional Est. (R$ ${Number(mv?.pricePerM2Avg || 0).toLocaleString('pt-BR')}/m²)`
      : `Mediana Base G2 (R$ ${Number(mv?.pricePerM2Avg || 0).toLocaleString('pt-BR')}/m²)`
    : 'Avaliação Oficial';

  const discountPct =
    appraisalValue > 0 && offerPrice > 0 && appraisalValue >= offerPrice
      ? Math.round(((appraisalValue - offerPrice) / appraisalValue) * 100)
      : Number(
          rawProperty?.discount_percentage ||
            rawProperty?.apparentDiscountPercentage ||
            adapted.apparentDiscountPercentage ||
            0
        );

  const realDiscountVsMarketPct =
    regionalEstimatedValue && regionalEstimatedValue > 0 && offerPrice > 0
      ? Math.round(((regionalEstimatedValue - offerPrice) / regionalEstimatedValue) * 100)
      : null;

  const safeAdapted = {
    ...adapted,
    secondAuctionPrice: offerPrice > 0 ? offerPrice : 1,
    estimatedMarketPrice: referenceMarketValue > 0 ? referenceMarketValue : Math.max(1, offerPrice),
    renovationEstimate:
      Number(adapted.renovationEstimate) >= 0
        ? Number(adapted.renovationEstimate)
        : Math.round(offerPrice * 0.08),
    debts: adapted.debts || {
      iptu: Math.round(offerPrice * 0.012),
      condominium: Math.round(offerPrice * 0.008),
      legalDebts: 0,
      utilityDebts: 0,
      isBuyerResponsible: false,
    },
  };

  const debtsToPay =
    (safeAdapted.debts.iptu || 0) +
    (safeAdapted.debts.condominium || 0) +
    (safeAdapted.debts.legalDebts || 0);

  const rawScenarios = generateScenarios(safeAdapted, safeAdapted.secondAuctionPrice);
  const scenarios = rawScenarios.map((sc) => ({
    ...sc,
    roi: Number.isFinite(sc.roi) ? sc.roi : 0,
    irrAnnual: Number.isFinite(sc.irrAnnual) ? sc.irrAnnual : 0,
  }));
  const baseScenario = scenarios.find((s) => s.name === 'Base') || scenarios[1] || scenarios[0];

  const maxBid = calculateMaxBid({
    expectedMarketValue: safeAdapted.estimatedMarketPrice,
    renovationEstimate: safeAdapted.renovationEstimate,
    debtsToPay,
    auctioneerFeePercent: 5,
    itbiAndRegistryPercent: 4,
    lawyerAndLegalCosts: 5000,
    expectedSaleCommissionPercent: 5,
    targetRoiPercent: 30,
    holdingMonths: 10,
    monthlyHoldingCost: 800,
  });

  const auctioneerFee = Math.round(offerPrice * 0.05);
  const itbiRegistry = Math.round(offerPrice * 0.04);
  const legalCosts = 5000;
  const holdingCosts = 4800;
  const renovation = Math.round(safeAdapted.renovationEstimate);
  const totalInvestedBase =
    offerPrice + auctioneerFee + itbiRegistry + debtsToPay + renovation + legalCosts + holdingCosts;
  const saleCommissionBase = Math.round(safeAdapted.estimatedMarketPrice * 0.05);

  const estimatedMonthlyRent =
    mv?.rentPerM2Avg && areaM2 > 0
      ? Math.round(mv.rentPerM2Avg * areaM2)
      : Math.round(safeAdapted.estimatedMarketPrice * 0.005);
  const grossAnnualYieldPct =
    offerPrice > 0
      ? Number((((estimatedMonthlyRent * 12) / offerPrice) * 100).toFixed(1))
      : 0;

  const benchmarks = calculateBenchmarkReturns(Math.max(1, totalInvestedBase), 10);

  const pricePerM2Offer = areaM2 > 0 && offerPrice > 0 ? Math.round(offerPrice / areaM2) : null;
  const pricePerM2Appraisal =
    areaM2 > 0 && appraisalValue > 0 ? Math.round(appraisalValue / areaM2) : null;

  const street = isAdapted ? adapted.address?.street : rawProperty?.address;
  const number = isAdapted ? adapted.address?.number : '';
  const neighborhood = isAdapted
    ? adapted.address?.neighborhood
    : rawProperty?.neighborhood;
  const city = isAdapted ? adapted.address?.city : rawProperty?.city || 'São Paulo';
  const state = (isAdapted ? adapted.address?.state : rawProperty?.state || 'SP')
    .toString()
    .toUpperCase()
    .slice(0, 2);
  const zip = isAdapted ? adapted.address?.zip : rawProperty?.zip;

  const addressParts = [
    [street, number ? `Nº ${number}` : ''].filter(Boolean).join(', '),
    neighborhood,
    `${city}/${state}`,
    zip && zip !== '00000-000' ? `CEP ${zip}` : '',
  ].filter(Boolean);

  const auctionPhase = formatAuctionPhaseForPdf(rawProperty || adapted);
  const resolvedPhoto =
    resolvePropertyPhotoUrl(rawProperty) || resolvePropertyPhotoUrl(adapted);
  const rawPhoto =
    resolvedPhoto ||
    rawProperty?.main_photo_url ||
    (Array.isArray(adapted.images) ? adapted.images[0] : '') ||
    '';
  const mainPhotoUrl = /^https?:\/\//i.test(String(rawPhoto)) ? String(rawPhoto) : '';

  const rawSourceUrl = rawProperty?.source_url || adapted.editalUrl || adapted.auctioneerSite || '';
  const sourceUrl = /^https?:\/\//i.test(String(rawSourceUrl)) ? String(rawSourceUrl) : '';

  const rawMatUrl = rawProperty?.matricula_url || adapted.matriculaUrl || '';
  const matriculaUrl = /^https?:\/\//i.test(String(rawMatUrl)) ? String(rawMatUrl) : '';

  const acceptsFin = rawProperty?.accepts_financing ?? adapted.isFinancable;
  const financingLabel =
    acceptsFin === true
      ? 'Aceita Financiamento'
      : acceptsFin === false
      ? 'Somente à Vista'
      : 'Verificar no Edital';

  const garageParts: string[] = [gfInfo.garageBadgeText];
  if (gfInfo.garageAreaM2) garageParts.push(`${gfInfo.garageAreaM2} m²`);
  if (gfInfo.garageSizeLabel) garageParts.push(gfInfo.garageSizeLabel);
  if (gfInfo.garageType) garageParts.push(gfInfo.garageType);

  const cleanDesc = String(rawProperty?.description || adapted.description || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 480);

  const rawFloor = dossier?.floorInfo || null;
  const ptTypeLower = String(rawProperty?.property_type || adapted.category || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const isNonBuildingType = /(casa|sobrado|terreno|lote|gleba|chacara|sitio|fazenda|galpao|predio)/i.test(
    ptTypeLower
  );
  const isFloorApplicable =
    rawFloor && typeof rawFloor.isApplicable === 'boolean'
      ? rawFloor.isApplicable
      : !isNonBuildingType || gfInfo.floorNumber !== null;

  const resolvedFloorLabel = !isFloorApplicable
    ? 'Não aplicável'
    : gfInfo.floorLabel || rawFloor?.floorLabel || 'Não especificado';

  const resolvedFloorConfidence = !isFloorApplicable
    ? 'NAO_APLICAVEL'
    : gfInfo.isFromMatriculaAi
    ? 'MATRICULA_IA'
    : gfInfo.floorNumber !== null && !gfInfo.isFloorEstimated
    ? 'CONFIRMADO'
    : rawFloor?.confidence || (gfInfo.isFloorEstimated ? 'ESTIMADO_UNIDADE' : 'A_CONFIRMAR');

  return {
    propertyInfo: {
      title: String(rawProperty?.title || adapted.title || `${adapted.category} — ${city}/${state}`),
      code: String(
        adapted.code ||
          (rawProperty?.source_property_id ? `G2-${rawProperty.source_property_id}` : rawProperty?.id || 'N/I')
      ),
      bankName: String(adapted.bankName || rawProperty?.source || 'CAIXA'),
      modality: String(rawProperty?.sale_modality || adapted.acquisitionType || 'Leilão'),
      category: String(rawProperty?.property_type || adapted.category || 'Imóvel'),
      occupancyLabel: (() => {
        const rawOcc = String(adapted.occupancyStatus || '').trim();
        const upOcc = rawOcc.toUpperCase();
        if (upOcc === 'DESOCUPADO' || upOcc === 'VACANT') return 'Ocupação: Desocupado';
        if (upOcc === 'OCUPADO' || upOcc === 'OCCUPIED') return 'Ocupação: Ocupado';
        if (!rawOcc || upOcc === 'DESCONHECIDO' || upOcc === 'UNKNOWN') return 'Ocupação: Não informada';
        return `Ocupação: ${rawOcc}`;
      })(),
      financingLabel,
      addressFull: addressParts.join(' · '),
      city,
      uf: state,
      neighborhood: neighborhood || null,
      areaM2: areaM2 > 0 ? Math.round(areaM2 * 100) / 100 : null,
      bedrooms: Number(rawProperty?.bedrooms ?? adapted.bedrooms ?? 0),
      garageLabel: Array.from(new Set(garageParts.filter(Boolean))).join(' · '),
      garageDetails: gfInfo.garageDetails || null,
      isFloorApplicable,
      floorLabel: resolvedFloorLabel,
      floorConfidence: resolvedFloorConfidence,
      floorHasElevator: rawFloor?.hasElevator || 'NAO_CONFIRMADO',
      floorSummary: rawFloor?.summary || null,
      registrationNumber: rawProperty?.registration_number || null,
      registryOffice: rawProperty?.registry_office || null,
      matriculaUrl,
      sourceUrl,
      mainPhotoUrl,
      descriptionClean: cleanDesc,
    },
    offerInfo: {
      appraisalValue,
      offerPrice,
      discountPct: Math.max(0, discountPct),
      regionalEstimatedValue,
      regionalPricePerM2Avg: mv?.pricePerM2Avg || null,
      regionalPricePerM2Min: mv?.pricePerM2Min || null,
      regionalPricePerM2Max: mv?.pricePerM2Max || null,
      realDiscountVsMarketPct,
      bankEvaluationVerdict: mv?.bankEvaluationVerdict || null,
      bankEvaluationNote: mv?.bankEvaluationNote || null,
      firstAuctionValue: auctionVals.firstAuctionValue,
      secondAuctionValue: auctionVals.secondAuctionValue,
      formattedFirstDate: auctionVals.formattedFirstAuctionDate || null,
      formattedSecondDate: auctionVals.formattedSecondAuctionDate || null,
      auctionPhase,
      pricePerM2Offer,
      pricePerM2Appraisal,
    },
    viability: {
      maxBid,
      scenarios,
      baseScenario,
      referenceMarketValue,
      referenceMarketBasis,
      useRegionalMarketAsBase,
      costBreakdown: {
        offerPrice,
        auctioneerFee,
        itbiRegistry,
        renovation,
        debtsToPay,
        legalCosts,
        holdingCosts,
        totalInvestedBase,
        expectedResaleBase: safeAdapted.estimatedMarketPrice,
        saleCommissionBase,
      },
      estimatedMonthlyRent,
      grossAnnualYieldPct,
      bidMarginDeltaBrl: maxBid.maxBidPrice - offerPrice,
      isWithinSafeBid: offerPrice <= maxBid.maxBidPrice,
      benchmarks,
    },
  };
}

export function buildLocationFullReportHtml(
  property: any,
  dossier: LocationAiDossier,
  tenant: TenantConfig
): string {
  const { propertyInfo, offerInfo, viability } = computePropertyViabilityForReport(property, dossier);

  const originPrefix = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const logoSrc =
    tenant.showLogo && tenant.logoUrl
      ? tenant.logoUrl.startsWith('/')
        ? `${originPrefix}${tenant.logoUrl}`
        : tenant.logoUrl
      : getTenantIconUrl(tenant);

  const propertyShareUrl = buildPropertyShareUrl(property, tenant);
  const phase = offerInfo.auctionPhase;

  const offerKpiTitle =
    phase?.activePhase === 'FIRST'
      ? 'Lance Mínimo · 1ª Fase (1º Leilão)'
      : phase?.activePhase === 'SECOND'
      ? 'Lance Mínimo · 2ª Fase (2º Leilão)'
      : phase?.activePhase === 'SINGLE'
      ? 'Lance Mínimo · Leilão'
      : 'Valor da Oferta / Venda Direta';
  const offerKpiSub =
    phase?.activePhase === 'FIRST' && phase?.secondPriceValue && phase.secondPriceValue !== offerInfo.offerPrice
      ? `2ª Fase (se não arrematado): ${formatCurrencyBRL(phase.secondPriceValue)}`
      : offerInfo.pricePerM2Offer
      ? `R$ ${offerInfo.pricePerM2Offer.toLocaleString('pt-BR')}/m² · ${phase?.activePhaseShortLabel || 'Oferta'}`
      : phase?.isAuction
      ? `Lance mínimo ativo (${phase.activePhaseShortLabel})`
      : 'Lance mínimo atual';
  const phaseColors =
    phase?.tone === 'amber'
      ? { bg: '#fef3c7', fg: '#92400e', border: '#fcd34d' }
      : phase?.tone === 'emerald'
      ? { bg: '#ecfdf5', fg: '#065f46', border: '#a7f3d0' }
      : phase?.tone === 'sky'
      ? { bg: '#e0f2fe', fg: '#075985', border: '#7dd3fc' }
      : { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1' };

  const isAiLive = dossier.aiMode === 'GEMINI_LIVE';

  const scenariosRows = viability.scenarios
    .map(
      (sc) => `
      <tr class="${sc.name === 'Base' ? 'highlight-row' : ''}">
        <td><strong>${escapeHtml(sc.name)}</strong></td>
        <td style="text-align:right">${escapeHtml(formatCurrencyBRL(sc.salePrice))}</td>
        <td style="text-align:right">${escapeHtml(formatCurrencyBRL(sc.renovationCost))}</td>
        <td style="text-align:right">${sc.holdingTimeMonths} meses</td>
        <td style="text-align:right;color:${sc.netProfit >= 0 ? '#065f46' : '#991b1b'};font-weight:700;">${escapeHtml(
        formatCurrencyBRL(sc.netProfit)
      )}</td>
        <td style="text-align:right;font-weight:800;color:${sc.roi >= 0 ? '#065f46' : '#991b1b'};">${sc.roi}%</td>
        <td style="text-align:right">${sc.irrAnnual}% a.a.</td>
      </tr>`
    )
    .join('');

  const benchmarksRows = viability.benchmarks
    .map(
      (b) => `
      <tr>
        <td>${escapeHtml(b.name)} (10 meses)</td>
        <td style="text-align:right">${escapeHtml(formatCurrencyBRL(b.profit))}</td>
        <td style="text-align:right">${escapeHtml(formatCurrencyBRL(b.finalValue))}</td>
        <td style="text-align:right;font-weight:700;">${b.roiPercent}%</td>
      </tr>`
    )
    .join('');

  const aiRisksHtml =
    isAiLive && (dossier.floodRisk || dossier.powerOutageRisk || dossier.safetyIndex)
      ? `
      <div class="grid-3">
        ${
          dossier.floodRisk
            ? `<div class="subcard">
                <div class="subcard-head">
                  <strong>Enchentes / Alagamentos</strong>
                  ${pillHtml(dossier.floodRisk.level || 'N/I')}
                </div>
                <p>${escapeHtml(dossier.floodRisk.summary)}</p>
                ${
                  dossier.floodRisk.recentIncidents?.length
                    ? `<ul>${dossier.floodRisk.recentIncidents
                        .map((i) => `<li>${escapeHtml(i)}</li>`)
                        .join('')}</ul>`
                    : ''
                }
              </div>`
            : ''
        }
        ${
          dossier.powerOutageRisk
            ? `<div class="subcard">
                <div class="subcard-head">
                  <strong>Falta de Energia</strong>
                  ${pillHtml(dossier.powerOutageRisk.level || 'N/I')}
                </div>
                ${
                  dossier.powerOutageRisk.utilityCompany
                    ? `<div class="meta-chip">Concessionária: ${escapeHtml(
                        dossier.powerOutageRisk.utilityCompany
                      )}</div>`
                    : ''
                }
                <p>${escapeHtml(dossier.powerOutageRisk.summary)}</p>
                ${
                  dossier.powerOutageRisk.recentIncidents?.length
                    ? `<ul>${dossier.powerOutageRisk.recentIncidents
                        .map((i) => `<li>${escapeHtml(i)}</li>`)
                        .join('')}</ul>`
                    : ''
                }
              </div>`
            : ''
        }
        ${
          dossier.safetyIndex
            ? `<div class="subcard">
                <div class="subcard-head">
                  <strong>Segurança Pública</strong>
                  ${pillHtml(
                    `${dossier.safetyIndex.level || 'N/I'}${
                      typeof dossier.safetyIndex.score0to10 === 'number'
                        ? ` (${dossier.safetyIndex.score0to10.toFixed(1)}/10)`
                        : ''
                    }`,
                    dossier.safetyIndex.level
                  )}
                </div>
                <p>${escapeHtml(dossier.safetyIndex.summary)}</p>
                ${
                  dossier.safetyIndex.riskFactors?.length
                    ? `<ul>${dossier.safetyIndex.riskFactors
                        .map((i) => `<li>${escapeHtml(i)}</li>`)
                        .join('')}</ul>`
                    : ''
                }
              </div>`
            : ''
        }
      </div>`
      : !isAiLive
      ? `<div class="alert-box">
          <strong>Observação sobre Riscos Urbanos &amp; Reputação:</strong>
          ${escapeHtml(
            dossier.aiDiagnostic?.detail ||
              'A pesquisa web ao vivo não foi concluída nesta sessão; portanto, apenas os dados públicos oficiais verificados (IBGE) e a análise de viabilidade financeira constam neste relatório.'
          )}
        </div>`
      : '';

  const aiReputationHtml =
    isAiLive && dossier.localReputation
      ? `<div class="subcard" style="margin-top:8px;">
          <div class="subcard-head">
            <strong>Avaliações &amp; Reputação do Bairro / Condomínio</strong>
            ${pillHtml(dossier.localReputation.sentiment || 'SEM_DADOS')}
          </div>
          <p>${escapeHtml(dossier.localReputation.summary)}</p>
          <div class="grid-2" style="margin-top:6px;">
            ${
              dossier.localReputation.highlights?.length
                ? `<div><strong>Pontos Positivos</strong><ul>${dossier.localReputation.highlights
                    .map((h) => `<li>${escapeHtml(h)}</li>`)
                    .join('')}</ul></div>`
                : '<div></div>'
            }
            ${
              dossier.localReputation.complaints?.length
                ? `<div><strong>Pontos de Atenção / Queixas</strong><ul>${dossier.localReputation.complaints
                    .map((c) => `<li>${escapeHtml(c)}</li>`)
                    .join('')}</ul></div>`
                : '<div></div>'
            }
          </div>
        </div>`
      : '';

  const aiInfraHtml =
    isAiLive && dossier.urbanInfrastructure
      ? `<div class="subcard" style="margin-top:8px;">
          <div class="subcard-head">
            <strong>Infraestrutura Urbana &amp; Entorno</strong>
            ${
              typeof dossier.urbanInfrastructure.walkabilityScore0to10 === 'number'
                ? `<span class="pill">Conveniência: ${dossier.urbanInfrastructure.walkabilityScore0to10.toFixed(
                    1
                  )}/10</span>`
                : ''
            }
          </div>
          <div class="grid-2" style="margin-top:4px;">
            <p><strong>Comércio &amp; Serviços:</strong> ${escapeHtml(
              dossier.urbanInfrastructure.commerceAndServices || 'N/I'
            )}</p>
            <p><strong>Transporte &amp; Vias:</strong> ${escapeHtml(
              dossier.urbanInfrastructure.publicTransport || 'N/I'
            )}</p>
            <p><strong>Escolas &amp; Educação:</strong> ${escapeHtml(
              dossier.urbanInfrastructure.schoolsAndEducation || 'N/I'
            )}</p>
            <p><strong>Saúde &amp; Hospitais:</strong> ${escapeHtml(
              dossier.urbanInfrastructure.healthAndHospitals || 'N/I'
            )}</p>
          </div>
          <p style="margin-top:4px;"><strong>Lazer &amp; Ruído:</strong> ${escapeHtml(
            dossier.urbanInfrastructure.leisureAndNoise || 'N/I'
          )}</p>
        </div>`
      : '';

  const officialSourcesHtml = dossier.officialLinks
    ? `<div style="margin-top:8px;font-size:9.5px;color:#334155;">
        <strong>Fontes Públicas Oficiais Referenciadas:</strong>
        ${
          dossier.officialLinks.ibgePanoramaUrl
            ? `IBGE Cidades@ (${escapeHtml(dossier.officialLinks.ibgePanoramaUrl)})`
            : ''
        }
        ${
          dossier.officialLinks.sspSpUrl
            ? ` · SSP/SP (${escapeHtml(dossier.officialLinks.sspSpUrl)})`
            : ''
        }
      </div>`
    : '';

  const webSourcesHtml =
    dossier.webSources && dossier.webSources.length > 0
      ? `<div style="margin-top:10px;">
          <strong>Fontes Web Consultadas ao Vivo (${dossier.webSources.length}):</strong>
          <ul style="margin:4px 0;padding-left:16px;font-size:9px;color:#475569;">
            ${dossier.webSources
              .map(
                (s) =>
                  `<li>${escapeHtml(s.title)} — <span style="color:#0369a1">${escapeHtml(s.url)}</span></li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Dossiê Completo do Imóvel — ${escapeHtml(propertyInfo.title)} | ${escapeHtml(
    tenant.brandName
  )}</title>
  <style>
    @page { size: A4; margin: 11mm; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 10px; line-height: 1.42; background: #fff; }
    .topbar { height: 6px; background: ${escapeHtml(tenant.primaryColor)}; border-radius: 4px; margin-bottom: 10px; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 9px; margin-bottom: 11px; gap: 12px; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand img { height: 40px; width: 40px; object-fit: contain; border-radius: 8px; border: 1px solid #e2e8f0; padding: 2px; }
    h1 { font-size: 14.5px; margin: 0; font-weight: 900; color: #0f172a; }
    h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #1e293b; margin: 13px 0 7px; border-left: 3.5px solid ${escapeHtml(
      tenant.primaryColor
    )}; padding-left: 8px; }
    p { margin: 3px 0; }
    ul { margin: 4px 0; padding-left: 15px; }
    .card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; margin-bottom: 9px; background: #fff; page-break-inside: avoid; }
    .subcard { border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px; background: #f8fafc; page-break-inside: avoid; }
    .subcard-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 4px; }
    .pill { display: inline-block; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 999px; padding: 2px 8px; font-size: 8.5px; font-weight: 700; color: #0f172a; }
    .meta-chip { display: inline-block; background: #e2e8f0; border-radius: 5px; padding: 1px 6px; font-size: 8.5px; font-weight: 700; color: #334155; margin-bottom: 4px; }
    .hero-grid { display: grid; grid-template-columns: ${
      propertyInfo.mainPhotoUrl ? '145px 1fr' : '1fr'
    }; gap: 12px; align-items: start; }
    .hero-photo { width: 145px; height: 108px; object-fit: cover; border-radius: 8px; border: 1px solid #cbd5e1; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px 8px; background: #f8fafc; }
    .kpi-label { font-size: 8px; text-transform: uppercase; font-weight: 800; color: #64748b; display: block; }
    .kpi-val { font-size: 12.5px; font-weight: 900; color: #0f172a; }
    .kpi-sub { font-size: 8.5px; color: #475569; }
    table { width: 100%; border-collapse: collapse; margin-top: 5px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 5px 6px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-size: 8.5px; text-transform: uppercase; color: #475569; font-weight: 800; }
    .highlight-row { background: #ecfdf5; }
    .alert-box { background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; border-radius: 8px; padding: 8px; margin-top: 8px; }
    .footer { margin-top: 14px; padding-top: 8px; border-top: 1px solid #cbd5e1; font-size: 8.5px; color: #64748b; }
    .print-toolbar { position: sticky; top: 0; z-index: 50; background: #0f172a; color: #fff; padding: 10px 14px; border-radius: 10px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; box-shadow: 0 4px 14px rgba(15,23,42,.18); }
    .print-toolbar-title { font-size: 11px; font-weight: 800; color: #e2e8f0; }
    .print-toolbar-actions { display: flex; align-items: center; gap: 8px; }
    .btn-print { background: #059669; color: #fff; border: 0; border-radius: 8px; padding: 7px 14px; font-size: 11px; font-weight: 800; cursor: pointer; }
    .btn-print:hover { background: #10b981; }
    .btn-close { background: #334155; color: #f1f5f9; border: 0; border-radius: 8px; padding: 7px 12px; font-size: 11px; font-weight: 700; cursor: pointer; }
    .btn-close:hover { background: #475569; }
    @media print { .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="print-toolbar no-print">
    <span class="print-toolbar-title">Visualização do Dossiê — Leia com calma e clique ao lado quando quiser imprimir ou salvar em PDF</span>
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
        <h1>${escapeHtml(tenant.brandName)} — Dossiê Completo de Investimento Imobiliário</h1>
        <div style="color:#475569;font-size:9.5px;">Dados do Imóvel &amp; Oferta · Viabilidade Financeira (3 Cenários) · Inteligência Urbana &amp; Riscos</div>
      </div>
    </div>
    <div style="text-align:right;font-size:9px;color:#475569;">
      <div><strong>Código:</strong> ${escapeHtml(propertyInfo.code)} · ${escapeHtml(
    propertyInfo.bankName
  )}</div>
      <div><strong>Emissão:</strong> ${new Date().toLocaleString('pt-BR')}</div>
      <div style="margin-top:3px;">${pillHtml(
        `Score Local: ${dossier.overallLocationScore}/100 · ${dossier.overallVerdict}`,
        dossier.overallVerdict
      )}</div>
    </div>
  </div>

  <h2>1. Dados do Imóvel &amp; Condições da Oferta</h2>
  <div class="card">
    <div class="hero-grid">
      ${
        propertyInfo.mainPhotoUrl
          ? `<img class="hero-photo" src="${escapeHtml(propertyInfo.mainPhotoUrl)}" alt="Foto do imóvel" />`
          : ''
      }
      <div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:4px;">
          <span class="pill">${escapeHtml(propertyInfo.category)}</span>
          <span class="pill">${escapeHtml(propertyInfo.modality)}</span>
          ${
            phase?.isApplicable
              ? `<span style="display:inline-block;background:${phaseColors.bg};color:${phaseColors.fg};border:1px solid ${phaseColors.border};border-radius:999px;padding:2px 8px;font-size:9px;font-weight:800;">Fase: ${escapeHtml(
                  phase.phaseLabel
                )}</span>`
              : ''
          }
          ${
            propertyInfo.occupancyLabel === 'Ocupação: Desocupado'
              ? pillHtml(propertyInfo.occupancyLabel, 'ALTA')
              : propertyInfo.occupancyLabel === 'Ocupação: Ocupado'
              ? pillHtml(propertyInfo.occupancyLabel, 'MEDIA')
              : `<span class="pill">${escapeHtml(propertyInfo.occupancyLabel)}</span>`
          }
          <span class="pill">${escapeHtml(propertyInfo.financingLabel)}</span>
        </div>
        <div style="font-size:13px;font-weight:900;margin-bottom:2px;">${escapeHtml(propertyInfo.title)}</div>
        <div style="font-size:10px;color:#334155;margin-bottom:6px;"><strong>Endereço:</strong> ${escapeHtml(
          propertyInfo.addressFull
        )}</div>
        <div class="grid-4">
          <div class="kpi">
            <span class="kpi-label">Avaliação Oficial</span>
            <span class="kpi-val">${escapeHtml(formatCurrencyBRL(offerInfo.appraisalValue))}</span>
            <span class="kpi-sub">${
              offerInfo.pricePerM2Appraisal
                ? `R$ ${offerInfo.pricePerM2Appraisal.toLocaleString('pt-BR')}/m²`
                : 'Avaliação referência'
            }</span>
          </div>
          <div class="kpi" style="background:${
            phase?.activePhase === 'FIRST' ? '#e0f2fe' : '#ecfdf5'
          };border-color:${phase?.activePhase === 'FIRST' ? '#7dd3fc' : '#a7f3d0'};">
            <span class="kpi-label" style="color:${
              phase?.activePhase === 'FIRST' ? '#075985' : '#065f46'
            };">${escapeHtml(offerKpiTitle)}</span>
            <span class="kpi-val" style="color:${
              phase?.activePhase === 'FIRST' ? '#075985' : '#065f46'
            };">${escapeHtml(formatCurrencyBRL(offerInfo.offerPrice))}</span>
            <span class="kpi-sub">${escapeHtml(offerKpiSub)}</span>
          </div>
          <div class="kpi">
            <span class="kpi-label">Deságio Aparente / Real</span>
            <span class="kpi-val">${offerInfo.discountPct}% OFF${
    typeof offerInfo.realDiscountVsMarketPct === 'number'
      ? ` <small style="font-size:9px;color:#065f46;">(${offerInfo.realDiscountVsMarketPct}% vs m²)</small>`
      : ''
  }</span>
            <span class="kpi-sub">${
              offerInfo.formattedSecondDate || offerInfo.formattedFirstDate
                ? `Data: ${escapeHtml(offerInfo.formattedSecondDate || offerInfo.formattedFirstDate)}`
                : 'Venda direta / Edital'
            }</span>
          </div>
          <div class="kpi">
            <span class="kpi-label">Dimensões &amp; Padrão</span>
            <span class="kpi-val">${propertyInfo.areaM2 ? `${propertyInfo.areaM2} m²` : 'N/I'} · ${
    propertyInfo.bedrooms > 0 ? `${propertyInfo.bedrooms} qts` : 'S/Q'
  }</span>
            <span class="kpi-sub">${
              propertyInfo.isFloorApplicable
                ? `Andar: ${escapeHtml(propertyInfo.floorLabel)}`
                : `Tipo: ${escapeHtml(propertyInfo.category)}`
            }</span>
          </div>
        </div>
      </div>
    </div>

    ${
      phase?.isApplicable
        ? `<div class="subcard" style="margin-top:8px;background:${phaseColors.bg};border-color:${phaseColors.border};color:${phaseColors.fg};line-height:1.45;">
            <div><strong>Fase do Leilão:</strong> ${escapeHtml(phase.phaseLabel)}</div>
            ${
              phase.scheduleDetail
                ? `<div style="margin-top:3px;"><strong>Cronograma &amp; Valores:</strong> ${escapeHtml(
                    phase.scheduleDetail
                  )}</div>`
                : ''
            }
          </div>`
        : ''
    }

    <div class="grid-2" style="margin-top:8px;">
      <div class="subcard">
        <strong>Garagem / Vaga:</strong> ${escapeHtml(propertyInfo.garageLabel)}
        ${
          propertyInfo.garageDetails
            ? `<div style="color:#475569;margin-top:2px;">${escapeHtml(propertyInfo.garageDetails)}</div>`
            : ''
        }
        ${
          propertyInfo.isFloorApplicable
            ? `<div style="margin-top:5px;padding-top:5px;border-top:1px solid #e2e8f0;">
                <strong>Andar / Pavimento:</strong> ${escapeHtml(propertyInfo.floorLabel)}
                ${
                  propertyInfo.floorHasElevator && propertyInfo.floorHasElevator !== 'NAO_APLICAVEL'
                    ? ` · <strong>Elevador:</strong> ${
                        propertyInfo.floorHasElevator === 'SIM'
                          ? 'Sim'
                          : propertyInfo.floorHasElevator === 'NAO'
                          ? 'Não'
                          : 'A confirmar'
                      }`
                    : ''
                }
                ${
                  propertyInfo.floorSummary
                    ? `<div style="color:#475569;margin-top:2px;">${escapeHtml(
                        propertyInfo.floorSummary
                      )}</div>`
                    : ''
                }
              </div>`
            : ''
        }
      </div>
      <div class="subcard">
        <strong>Registro &amp; Links:</strong>
        ${
          propertyInfo.registrationNumber
            ? `Matrícula ${escapeHtml(propertyInfo.registrationNumber)}${
                propertyInfo.registryOffice ? ` (${escapeHtml(propertyInfo.registryOffice)})` : ''
              }`
            : 'Validar matrícula no edital'
        }
        ${
          propertyInfo.sourceUrl
            ? `<div style="color:#0369a1;word-break:break-all;margin-top:2px;">Edital/Anúncio: ${escapeHtml(
                propertyInfo.sourceUrl
              )}</div>`
            : ''
        }
      </div>
    </div>
    ${
      offerInfo.regionalPricePerM2Avg
        ? `<div class="subcard" style="margin-top:8px;background:#f0fdf4;border-color:#bbf7d0;">
            <div class="subcard-head">
              <strong>Confronto: Avaliação Banco/Leiloeiro vs Mercado Regional (R$/m²)</strong>
              ${
                offerInfo.bankEvaluationVerdict && offerInfo.bankEvaluationVerdict !== 'SEM_DADOS'
                  ? pillHtml(`Banco/Leiloeiro: ${offerInfo.bankEvaluationVerdict}`, offerInfo.bankEvaluationVerdict)
                  : ''
              }
            </div>
            <p>
              <strong>Mercado Regional Est.:</strong> R$ ${offerInfo.regionalPricePerM2Avg.toLocaleString(
                'pt-BR'
              )}/m²
              ${
                offerInfo.regionalPricePerM2Min && offerInfo.regionalPricePerM2Max
                  ? `(faixa R$ ${offerInfo.regionalPricePerM2Min.toLocaleString(
                      'pt-BR'
                    )} – R$ ${offerInfo.regionalPricePerM2Max.toLocaleString('pt-BR')}/m²)`
                  : ''
              }
              ${
                offerInfo.regionalEstimatedValue
                  ? ` · <strong>Valor de Mercado Estimado:</strong> ${escapeHtml(
                      formatCurrencyBRL(offerInfo.regionalEstimatedValue)
                    )}`
                  : ''
              }
              ${
                typeof offerInfo.realDiscountVsMarketPct === 'number'
                  ? ` · <strong>Deságio Real vs Mercado:</strong> ${offerInfo.realDiscountVsMarketPct}% OFF`
                  : ''
              }
            </p>
            ${
              offerInfo.bankEvaluationNote
                ? `<p style="color:#166534;">${escapeHtml(offerInfo.bankEvaluationNote)}</p>`
                : ''
            }
          </div>`
        : ''
    }
    ${
      propertyInfo.descriptionClean
        ? `<div style="margin-top:6px;color:#475569;"><strong>Descrição Oficial:</strong> ${escapeHtml(
            propertyInfo.descriptionClean
          )}</div>`
        : ''
    }
  </div>

  <h2>2. Análise de Viabilidade Financeira</h2>
  <div class="card">
    <div style="margin-bottom:7px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
      <span class="pill" style="background:${
        viability.useRegionalMarketAsBase ? '#ecfdf5;color:#065f46;border-color:#a7f3d0' : '#f1f5f9'
      };">Base de Revenda Utilizada: ${escapeHtml(viability.referenceMarketBasis)} (${escapeHtml(
    formatCurrencyBRL(viability.referenceMarketValue)
  )})</span>
    </div>
    <div class="grid-4" style="margin-bottom:8px;">
      <div class="kpi">
        <span class="kpi-label">Lance Máximo Seguro (30% ROI)</span>
        <span class="kpi-val">${escapeHtml(formatCurrencyBRL(viability.maxBid.maxBidPrice))}</span>
        <span class="kpi-sub">${
          viability.isWithinSafeBid
            ? `Folga de ${escapeHtml(formatCurrencyBRL(viability.bidMarginDeltaBrl))} abaixo do teto`
            : `Oferta ${escapeHtml(formatCurrencyBRL(Math.abs(viability.bidMarginDeltaBrl)))} acima do teto`
        }</span>
      </div>
      <div class="kpi">
        <span class="kpi-label">Capital Total (Cenário Base)</span>
        <span class="kpi-val">${escapeHtml(
          formatCurrencyBRL(viability.costBreakdown.totalInvestedBase)
        )}</span>
        <span class="kpi-sub">Inclui lance, impostos, reforma e manutenção</span>
      </div>
      <div class="kpi" style="background:${
        viability.baseScenario.netProfit >= 0 ? '#ecfdf5' : '#fef2f2'
      };border-color:${viability.baseScenario.netProfit >= 0 ? '#a7f3d0' : '#fecaca'};">
        <span class="kpi-label">Lucro Líquido &amp; ROI (Base 10m)</span>
        <span class="kpi-val" style="color:${
          viability.baseScenario.netProfit >= 0 ? '#065f46' : '#991b1b'
        };">${escapeHtml(formatCurrencyBRL(viability.baseScenario.netProfit))} (${
    viability.baseScenario.roi
  }%)</span>
        <span class="kpi-sub">TIR estimada: ${viability.baseScenario.irrAnnual}% a.a.</span>
      </div>
      <div class="kpi">
        <span class="kpi-label">Aluguel Est. (0,5% a.m.)</span>
        <span class="kpi-val">${escapeHtml(formatCurrencyBRL(viability.estimatedMonthlyRent))}/mês</span>
        <span class="kpi-sub">Yield bruto s/ oferta: ${viability.grossAnnualYieldPct}% a.a.</span>
      </div>
    </div>

    <div class="grid-2">
      <div>
        <strong>Composição de Custos Estimados (Cenário Base — 10 meses)</strong>
        <table>
          <tbody>
            <tr><td>Lance / Aquisição</td><td style="text-align:right"><strong>${escapeHtml(
              formatCurrencyBRL(viability.costBreakdown.offerPrice)
            )}</strong></td></tr>
            <tr><td>Comissão Leiloeiro (5%)</td><td style="text-align:right">${escapeHtml(
              formatCurrencyBRL(viability.costBreakdown.auctioneerFee)
            )}</td></tr>
            <tr><td>ITBI + Registro Cartório (4%)</td><td style="text-align:right">${escapeHtml(
              formatCurrencyBRL(viability.costBreakdown.itbiRegistry)
            )}</td></tr>
            <tr><td>Reforma / Adequação Est.</td><td style="text-align:right">${escapeHtml(
              formatCurrencyBRL(viability.costBreakdown.renovation)
            )}</td></tr>
            <tr><td>Débitos + Assessoria Jurídica + Manutenção 10m</td><td style="text-align:right">${escapeHtml(
              formatCurrencyBRL(
                viability.costBreakdown.debtsToPay +
                  viability.costBreakdown.legalCosts +
                  viability.costBreakdown.holdingCosts
              )
            )}</td></tr>
            <tr class="highlight-row"><td><strong>Capital Total Investido</strong></td><td style="text-align:right"><strong>${escapeHtml(
              formatCurrencyBRL(viability.costBreakdown.totalInvestedBase)
            )}</strong></td></tr>
            <tr><td>Comissão de Revenda Est. (5% s/ base revenda)</td><td style="text-align:right">${escapeHtml(
              formatCurrencyBRL(viability.costBreakdown.saleCommissionBase)
            )}</td></tr>
          </tbody>
        </table>
      </div>

      <div>
        <strong>Comparativo vs Benchmarks Financeiros (Mesmo Capital / 10m)</strong>
        <table>
          <thead>
            <tr>
              <th>Aplicação</th>
              <th style="text-align:right">Rendimento</th>
              <th style="text-align:right">Montante Final</th>
              <th style="text-align:right">ROI 10m</th>
            </tr>
          </thead>
          <tbody>
            ${benchmarksRows}
            <tr class="highlight-row">
              <td><strong>Este Imóvel (Cenário Base)</strong></td>
              <td style="text-align:right"><strong>${escapeHtml(
                formatCurrencyBRL(viability.baseScenario.netProfit)
              )}</strong></td>
              <td style="text-align:right"><strong>${escapeHtml(
                formatCurrencyBRL(
                  viability.costBreakdown.totalInvestedBase + viability.baseScenario.netProfit
                )
              )}</strong></td>
              <td style="text-align:right;color:#065f46;"><strong>${viability.baseScenario.roi}%</strong></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div style="margin-top:9px;">
      <strong>Projeção em 3 Cenários de Saída (Revenda)</strong>
      <table>
        <thead>
          <tr>
            <th>Cenário</th>
            <th style="text-align:right">Preço Revenda Est.</th>
            <th style="text-align:right">Reforma Est.</th>
            <th style="text-align:right">Prazo</th>
            <th style="text-align:right">Lucro Líquido</th>
            <th style="text-align:right">ROI Líquido</th>
            <th style="text-align:right">TIR Anual</th>
          </tr>
        </thead>
        <tbody>${scenariosRows}</tbody>
      </table>
    </div>
  </div>

  <h2>3. Inteligência Urbana, Dados Oficiais (IBGE) &amp; Riscos Públicos</h2>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <span class="pill" style="background:#0f172a;color:#fff;border-color:#0f172a;">Score Local: ${
          dossier.overallLocationScore
        }/100</span>
        ${pillHtml(dossier.overallVerdict)}
        <span class="pill">${
          dossier.usedWebGrounding
            ? `IA + Web ao Vivo (${escapeHtml(dossier.modelUsed)})`
            : isAiLive
            ? `IA (${escapeHtml(dossier.modelUsed)})`
            : 'Dados Oficiais + Base Local'
        }</span>
      </div>
      <div style="font-size:9px;color:#475569;font-weight:700;">${escapeHtml(
        dossier.locationLabel
      )}</div>
    </div>

    <p style="margin-bottom:8px;"><strong>Síntese Executiva:</strong> ${escapeHtml(
      dossier.executiveSummary
    )}</p>

    ${
      dossier.ibge
        ? `<div class="grid-4" style="margin-bottom:8px;">
            <div class="kpi">
              <span class="kpi-label">População (IBGE)</span>
              <span class="kpi-val">${
                dossier.ibge.population
                  ? `${dossier.ibge.population.toLocaleString('pt-BR')} hab.`
                  : 'N/I'
              }</span>
              <span class="kpi-sub">${
                dossier.ibge.microrregiao ? escapeHtml(dossier.ibge.microrregiao) : 'Município'
              }</span>
            </div>
            <div class="kpi">
              <span class="kpi-label">Densidade Demográfica</span>
              <span class="kpi-val">${
                dossier.ibge.densityHabKm2
                  ? `${dossier.ibge.densityHabKm2.toLocaleString('pt-BR', {
                      maximumFractionDigits: 1,
                    })} hab/km²`
                  : 'N/I'
              }</span>
              <span class="kpi-sub">Código IBGE: ${escapeHtml(dossier.ibge.ibgeCode || 'N/I')}</span>
            </div>
            <div class="kpi">
              <span class="kpi-label">PIB Municipal ${
                dossier.ibge.gdpYear ? `(${escapeHtml(dossier.ibge.gdpYear)})` : ''
              }</span>
              <span class="kpi-val">${escapeHtml(formatGdpBrl(dossier.ibge.gdpThousandsBrl))}</span>
              <span class="kpi-sub">PIB per capita: ${
                dossier.ibge.gdpPerCapitaBrl
                  ? `R$ ${dossier.ibge.gdpPerCapitaBrl.toLocaleString('pt-BR')}`
                  : 'N/I'
              }</span>
            </div>
            <div class="kpi">
              <span class="kpi-label">Liquidez &amp; Prazo Venda</span>
              <span class="kpi-val">${escapeHtml(dossier.liquidity?.rating || 'N/I')} · ${escapeHtml(
            dossier.liquidity?.avgSaleTimeLabel || 'N/I'
          )}</span>
              <span class="kpi-sub">Locação: ${escapeHtml(
                dossier.liquidity?.avgRentDaysLabel || 'A confirmar'
              )}</span>
            </div>
          </div>`
        : ''
    }

    <div class="subcard" style="margin-bottom:8px;">
      <p><strong>Liquidez Bairro &amp; Condomínio:</strong> ${escapeHtml(
        dossier.liquidity?.condoAndNeighborhoodLiquidity || 'N/I'
      )}</p>
      <p><strong>Demanda Típica:</strong> ${escapeHtml(dossier.liquidity?.demandProfile || 'N/I')}</p>
    </div>

    ${aiRisksHtml}
    ${aiReputationHtml}
    ${aiInfraHtml}

    ${
      dossier.prePurchaseAlerts && dossier.prePurchaseAlerts.length > 0
        ? `<div class="alert-box">
            <strong>Checklist Prático Pré-Compra no Local:</strong>
            <ul>${dossier.prePurchaseAlerts.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul>
          </div>`
        : ''
    }

    ${officialSourcesHtml}
    ${webSourcesHtml}
  </div>

  ${buildPdfOriginBannerHtml(tenant, {
    propertyShareUrl,
    includePlansLink: true,
  })}

  <div class="footer">
    <strong>Aviso Técnico:</strong> Este relatório unifica os dados cadastrais da oferta, simulações financeiras determinísticas (com parâmetros padrão de ITBI+registro 4%, leiloeiro 5%, reforma e manutenção estimadas), dados públicos oficiais do IBGE e análise de inteligência local. Valide sempre a matrícula atualizada no CRI e o edital oficial antes de efetuar lances.
  </div>
</body>
</html>`;
}

export function buildLocationWhatsAppSummary(
  property: any,
  dossier: LocationAiDossier,
  tenant: TenantConfig
): string {
  const { propertyInfo, offerInfo, viability } = computePropertyViabilityForReport(property, dossier);
  const baseSc = viability.scenarios.find((s) => s.name === 'Base') || viability.scenarios[0];
  const shareUrl = buildPropertyShareUrl(property, tenant);
  return [
    `*${tenant.brandName} — Dossiê Completo de Oportunidade (PDF)*`,
    `🏠 *${propertyInfo.category}* — ${propertyInfo.city}/${propertyInfo.uf}${
      propertyInfo.neighborhood ? ` (${propertyInfo.neighborhood})` : ''
    }`,
    `📍 ${propertyInfo.addressFull}`,
    `💰 Oferta: *${formatCurrencyBRL(offerInfo.offerPrice)}* | Avaliação: ${formatCurrencyBRL(offerInfo.appraisalValue)}`,
    offerInfo.regionalEstimatedValue
      ? `📈 Mercado regional IA: *${formatCurrencyBRL(offerInfo.regionalEstimatedValue)}*`
      : null,
    baseSc ? `📊 Cenário Base: ROI *${baseSc.roi}%* | Lucro est. *${formatCurrencyBRL(baseSc.netProfit)}*` : null,
    `🌐 Score de Localização: *${dossier.overallLocationScore}/100 (${dossier.overallVerdict})*`,
    `🔗 Ver imóvel na plataforma: ${shareUrl}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function getLocationPdfFilename(property: any): string {
  const { propertyInfo } = computePropertyViabilityForReport(property, null);
  return `dossie-${propertyInfo.city}-${propertyInfo.neighborhood || propertyInfo.code}`;
}

export function openLocationFullReportPdf(
  property: any,
  dossier: LocationAiDossier,
  tenant: TenantConfig
): void {
  const html = buildLocationFullReportHtml(property, dossier, tenant);
  const shareText = buildLocationWhatsAppSummary(property, dossier, tenant);
  openCleanHtmlPreview(html, shareText);
}

export async function downloadAndOpenLocationFullReportPdf(
  property: any,
  dossier: LocationAiDossier,
  tenant: TenantConfig
) {
  const html = buildLocationFullReportHtml(property, dossier, tenant);
  return downloadAndOpenPdfFromHtml(html, getLocationPdfFilename(property), {
    originLinkUrl: buildPlatformHomeUrl(tenant),
  });
}

export async function shareLocationFullReportPdfOnWhatsApp(
  property: any,
  dossier: LocationAiDossier,
  tenant: TenantConfig
) {
  const html = buildLocationFullReportHtml(property, dossier, tenant);
  const shareText = buildLocationWhatsAppSummary(property, dossier, tenant);
  return sharePdfViaWhatsApp({
    html,
    filename: getLocationPdfFilename(property),
    shareText,
    originLinkUrl: buildPlatformHomeUrl(tenant),
  });
}
