/**
 * Utilitários para Leilões em 1ª e 2ª Praça e Condições de Pagamento / Financiamento Bancário
 * Suporta Caixa, Santander, Bradesco e leiloeiros oficiais.
 */

export type ActiveAuctionPhase = 'FIRST' | 'SECOND' | 'SINGLE' | 'DIRECT';

export interface AuctionValuesResult {
  hasBothAuctions: boolean;
  hasBoth: boolean;
  firstAuctionValue: number | null;
  secondAuctionValue: number | null;
  firstAuctionDate?: string | null;
  secondAuctionDate?: string | null;
  formattedFirstAuctionDate?: string | null;
  formattedSecondAuctionDate?: string | null;
  firstAuctionExpired?: boolean;
  mainAuctionDate?: string | null;
  formattedMainAuctionDate?: string | null;
  activeAuctionNotice?: string | null;
  higherPriceForFilter: number;
  lowestPrice: number;
  singleAuctionPrice: number;
  activePhase: ActiveAuctionPhase;
  activePhaseLabel: string;
  activePhaseShortLabel: string;
  activeMinimumPrice: number;
  isAuction: boolean;
}

export interface PaymentConditionsResult {
  canFinance: boolean;
  paymentConditionsText: string;
  officialConditionText: string;
  isSantander: boolean;
  maxInstallments: number;
  minDownPayment: number;
  minInstallmentValue: number;
  ruleNote: string;
}

/**
 * Converte qualquer string de data em um objeto Date local seguro contra desvios de fuso horário.
 */
export function parseAuctionDateSafely(rawDate?: string | null): Date | null {
  if (!rawDate) return null;
  const cleanStr = String(rawDate).trim();
  if (!cleanStr) return null;

  // 1. Formato brasileiro DD/MM/AAAA ou DD/MM/AAAA às HH:mm (ou DD/MM/AAAA HH:mm)
  const brMatch = cleanStr.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|-)?\s*(\d{2}):(\d{2}))?/i);
  if (brMatch) {
    const d = parseInt(brMatch[1], 10);
    const m = parseInt(brMatch[2], 10) - 1;
    const y = parseInt(brMatch[3], 10);
    const hh = brMatch[4] ? parseInt(brMatch[4], 10) : 23;
    const mm = brMatch[5] ? parseInt(brMatch[5], 10) : 59;
    return new Date(y, m, d, hh, mm, 59);
  }

  // 2. Formato ISO YYYY-MM-DD com ou sem hora local
  const isoMatch = cleanStr.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    // Se explicitamente tiver 'Z' ou offset UTC (+00:00 / -03:00)
    if (cleanStr.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(cleanStr)) {
      const d = new Date(cleanStr);
      return isNaN(d.getTime()) ? null : d;
    }
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    const hh = isoMatch[4] ? parseInt(isoMatch[4], 10) : 23;
    const mm = isoMatch[5] ? parseInt(isoMatch[5], 10) : 59;
    const ss = isoMatch[6] ? parseInt(isoMatch[6], 10) : 59;
    return new Date(y, m, d, hh, mm, ss);
  }

  const fallback = new Date(cleanStr);
  return isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * Valida se uma data de leilão é válida e NÃO é anterior ao dia de hoje (zero horas de hoje).
 * Qualquer data estritamente anterior ao hoje (ex: ontem ou datas passadas) é sempre desconsiderada.
 */
export function isAuctionDateActive(rawDate?: string | null): boolean {
  if (!rawDate) return false;
  try {
    const targetDate = parseAuctionDateSafely(rawDate);
    if (!targetDate) return false;

    // "Hoje" no início do dia local (00:00:00)
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

    return targetDate.getTime() >= todayStart.getTime();
  } catch {
    return false;
  }
}

/**
 * Formata datas de leilões e prazos para o padrão brasileiro (DD/MM/AAAA às HH:mm).
 * Por padrão, desconsidera e retorna vazio se a data for anterior ao Hoje.
 */
export function formatAuctionDate(rawDate?: string | null, allowPast = false): string {
  if (!rawDate) return '';
  if (!allowPast && !isAuctionDateActive(rawDate)) {
    return '';
  }
  try {
    const cleanStr = String(rawDate).trim();
    if (!cleanStr) return '';

    // Se já estiver formatado como DD/MM/AAAA
    if (/^\d{2}\/\d{2}\/\d{4}/.test(cleanStr)) {
      return cleanStr;
    }

    // Se for formato ISO local YYYY-MM-DD
    const isoMatch = cleanStr.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
    if (isoMatch && !cleanStr.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(cleanStr)) {
      const [, y, m, d, hh, mm] = isoMatch;
      if (hh && mm && !(hh === '00' && mm === '00')) {
        return `${d}/${m}/${y} às ${hh}:${mm}`;
      }
      return `${d}/${m}/${y}`;
    }

    const d = new Date(cleanStr);
    if (isNaN(d.getTime())) {
      return cleanStr;
    }

    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();

    const hasTime = cleanStr.includes('T') || cleanStr.includes(':');
    if (hasTime) {
      const hours = String(d.getHours()).padStart(2, '0');
      const mins = String(d.getMinutes()).padStart(2, '0');
      if (hours === '00' && mins === '00' && !cleanStr.includes('00:00:00')) {
        return `${day}/${month}/${year}`;
      }
      return `${day}/${month}/${year} às ${hours}:${mins}`;
    }

    return `${day}/${month}/${year}`;
  } catch {
    return String(rawDate);
  }
}

/**
 * Verifica se um imóvel ainda possui 1º e 2º leilões constando de forma autêntica.
 * Evita o falso positivo de assumir que toda avaliação é um 1º leilão.
 */
export function hasBothAuctions(prop: any): boolean {
  if (!prop) return false;

  // 1. Flag explícita do backend/proxy
  if (prop.has_both_auctions === true || prop.hasBothAuctions === true) {
    return true;
  }

  // 2. Datas distintas de 1º e 2º Leilão explicitamente presentes
  const date1 = prop.first_auction_date || prop.firstAuctionDate || prop.date_auction_1 || prop.dataPrimeiroLeilao;
  const date2 = prop.second_auction_date || prop.secondAuctionDate || prop.date_auction_2 || prop.dataSegundoLeilao;
  if (date1 && date2 && String(date1).trim() !== String(date2).trim()) {
    return true;
  }

  // 3. Chaves Bradesco Vitrine API (min_auction_value_1 e min_auction_value_2)
  const brdVal1 = Number(prop.min_auction_value_1 || 0);
  const brdVal2 = Number(prop.min_auction_value_2 || 0);
  if (brdVal1 > 0 && brdVal2 > 0 && brdVal1 !== brdVal2) {
    return true;
  }

  // 4. Valores de 1º e 2º Leilão explícitos e distintos
  const firstVal = Number(prop.first_auction_value || prop.firstAuctionPrice || 0);
  const secondVal = Number(prop.second_auction_value || prop.secondAuctionPrice || 0);
  if (firstVal > 0 && secondVal > 0 && firstVal !== secondVal) {
    const modality = (prop.sale_modality || prop.realstate_auction_type || '').toLowerCase();
    const isExplicitMultiAuction =
      modality.includes('1º e 2º') ||
      modality.includes('1ª e 2ª') ||
      modality.includes('alienacao') ||
      modality.includes('alienação') ||
      modality.includes('fiduciária') ||
      modality.includes('fiduciaria') ||
      modality.includes('sfi') ||
      Boolean(date1 || date2);

    if (isExplicitMultiAuction) {
      return true;
    }
  }

  return false;
}

/**
 * Extrai os valores e datas do 1º e 2º Leilão,
 * calculando o MAIOR VALOR obrigatório para efeitos de filtros de preço
 * e DESCONSIDERANDO datas de leilões que sejam anteriores ao Hoje (base desatualizada).
 */
export function getAuctionValues(prop: any): AuctionValuesResult {
  const appraisal = Number(prop.appraisal_value || prop.appraisalValue || 0);
  const saleVal = Number(prop.sale_value || prop.current_minimum_value || prop.price || prop.secondAuctionPrice || 0);

  const isBoth = hasBothAuctions(prop);

  // Extrai datas de todas as variações de nomes possíveis
  const rawDate1 =
    prop.first_auction_date ||
    prop.firstAuctionDate ||
    prop.date_auction_1 ||
    prop.dataPrimeiroLeilao ||
    prop.data_primeiro_leilao ||
    prop.raw_list_data?.first_auction_date ||
    prop.raw_list_data?.dataPrimeiroLeilao ||
    prop.raw_detail_data?.first_auction_date ||
    null;

  const rawDate2 =
    prop.second_auction_date ||
    prop.secondAuctionDate ||
    prop.date_auction_2 ||
    prop.dataSegundoLeilao ||
    prop.data_segundo_leilao ||
    prop.raw_list_data?.second_auction_date ||
    prop.raw_list_data?.dataSegundoLeilao ||
    prop.raw_detail_data?.second_auction_date ||
    null;

  const rawMainDate =
    prop.auction_date ||
    prop.auctionDate ||
    prop.main_auction_date ||
    prop.mainAuctionDate ||
    prop.dataLeilao ||
    prop.data_leilao ||
    prop.dtLeilao ||
    prop.final_date_auction ||
    prop.finalDateAuction ||
    prop.raw_list_data?.auction_date ||
    prop.raw_list_data?.dataLeilao ||
    prop.raw_detail_data?.auction_date ||
    rawDate2 ||
    rawDate1 ||
    null;

  // Validação estrita: Desconsiderar datas anteriores ao Hoje
  const isDate1Active = isAuctionDateActive(rawDate1);
  const isDate2Active = isAuctionDateActive(rawDate2);
  const isMainDateActive = isAuctionDateActive(rawMainDate);

  const activeDate1 = isDate1Active ? rawDate1 : null;
  const activeDate2 = isDate2Active ? rawDate2 : null;

  // Verifica se o 1º leilão é anterior ao hoje mas o 2º leilão é futuro/ativo
  const firstAuctionExpired = !isDate1Active && Boolean(rawDate1) && isDate2Active;

  // Determina a data do leilão ativo mais próximo (>= Hoje)
  let activeMainDate: string | null = null;
  if (isBoth) {
    if (isDate1Active) {
      activeMainDate = activeDate1;
    } else if (isDate2Active) {
      activeMainDate = activeDate2;
    } else if (isMainDateActive) {
      activeMainDate = rawMainDate;
    }
  } else {
    if (isMainDateActive) {
      activeMainDate = rawMainDate;
    } else if (isDate1Active) {
      activeMainDate = activeDate1;
    } else if (isDate2Active) {
      activeMainDate = activeDate2;
    }
  }

  const formattedMain = formatAuctionDate(activeMainDate);

  if (isBoth) {
    const rawFirst = Number(prop.min_auction_value_1 || prop.first_auction_value || prop.firstAuctionPrice || appraisal || 0);
    const rawSecond = Number(prop.min_auction_value_2 || prop.second_auction_value || prop.secondAuctionPrice || saleVal || 0);

    let firstAuctionValue = rawFirst > 0 ? rawFirst : appraisal > 0 ? appraisal : saleVal;
    let secondAuctionValue = rawSecond > 0 ? rawSecond : saleVal > 0 ? saleVal : appraisal;

    if (firstAuctionValue < secondAuctionValue && firstAuctionValue > 0) {
      const temp = firstAuctionValue;
      firstAuctionValue = secondAuctionValue;
      secondAuctionValue = temp;
    }

    const higherPriceForFilter = Math.max(firstAuctionValue, secondAuctionValue);
    const lowestPrice = Math.min(firstAuctionValue, secondAuctionValue);

    const modNorm = String(prop.sale_modality || prop.acquisitionType || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    let activePhase: ActiveAuctionPhase = 'SECOND';
    if (isDate1Active) {
      activePhase = 'FIRST';
    } else if (firstAuctionExpired || isDate2Active) {
      activePhase = 'SECOND';
    } else if (/1[º°o]?\s*(leilao|praca)/.test(modNorm) && !/2[º°o]?\s*(leilao|praca)/.test(modNorm)) {
      activePhase = 'FIRST';
    } else {
      activePhase = 'SECOND';
    }

    const isFirstActive = activePhase === 'FIRST';
    const activePhaseLabel = isFirstActive ? '1º Leilão (1ª Fase)' : '2º Leilão (2ª Fase)';
    const activePhaseShortLabel = isFirstActive ? '1ª Fase' : '2ª Fase';
    const activeMinimumPrice = isFirstActive ? firstAuctionValue : secondAuctionValue;
    const activeNotice = isFirstActive
      ? '1º Leilão Ativo (Próxima Praça)'
      : firstAuctionExpired
      ? '2º Leilão Ativo (1ª Praça já encerrada)'
      : null;

    return {
      hasBothAuctions: true,
      hasBoth: true,
      firstAuctionValue,
      secondAuctionValue,
      firstAuctionDate: activeDate1,
      secondAuctionDate: activeDate2,
      formattedFirstAuctionDate: formatAuctionDate(activeDate1),
      formattedSecondAuctionDate: formatAuctionDate(activeDate2),
      firstAuctionExpired,
      mainAuctionDate: activeMainDate,
      formattedMainAuctionDate: formattedMain,
      activeAuctionNotice: activeNotice,
      higherPriceForFilter,
      lowestPrice,
      singleAuctionPrice: secondAuctionValue,
      activePhase,
      activePhaseLabel,
      activePhaseShortLabel,
      activeMinimumPrice,
      isAuction: true,
    };
  }

  // Apenas 1 Leilão ou Venda Direta com deságio
  const singlePrice = saleVal > 0 ? saleVal : appraisal;
  const modRawSingle = String(prop.sale_modality || prop.acquisitionType || '').trim();
  const modNormSingle = modRawSingle
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  let activePhase: ActiveAuctionPhase = 'DIRECT';
  let activePhaseLabel = modRawSingle || 'Venda Direta / Online';
  let activePhaseShortLabel = 'Venda Direta';
  let isAuction = false;

  if (isDate2Active || /2[º°o]?\s*(leilao|praca)/i.test(modNormSingle)) {
    activePhase = 'SECOND';
    activePhaseLabel = '2º Leilão (2ª Fase)';
    activePhaseShortLabel = '2ª Fase';
    isAuction = true;
  } else if (isDate1Active || /1[º°o]?\s*(leilao|praca)/i.test(modNormSingle)) {
    activePhase = 'FIRST';
    activePhaseLabel = '1º Leilão (1ª Fase)';
    activePhaseShortLabel = '1ª Fase';
    isAuction = true;
  } else if (/(leilao|licitacao|judicial|praca)/i.test(modNormSingle) || isMainDateActive) {
    activePhase = 'SINGLE';
    activePhaseLabel = modRawSingle || 'Leilão (Praça Única)';
    activePhaseShortLabel = 'Praça Única';
    isAuction = true;
  }

  return {
    hasBothAuctions: false,
    hasBoth: false,
    firstAuctionValue: activePhase === 'FIRST' ? singlePrice : null,
    secondAuctionValue: activePhase === 'SECOND' ? singlePrice : null,
    firstAuctionDate: null,
    secondAuctionDate: null,
    formattedFirstAuctionDate: null,
    formattedSecondAuctionDate: null,
    firstAuctionExpired: false,
    mainAuctionDate: activeMainDate,
    formattedMainAuctionDate: formatAuctionDate(activeMainDate),
    activeAuctionNotice: null,
    higherPriceForFilter: singlePrice,
    lowestPrice: singlePrice,
    singleAuctionPrice: singlePrice,
    activePhase,
    activePhaseLabel,
    activePhaseShortLabel,
    activeMinimumPrice: singlePrice,
    isAuction,
  };
}

/**
 * Retorna o preço efetivo a ser considerado na filtragem (priceMin / priceMax)
 * Se constar 1º e 2º leilões, UTILIZA O MAIOR conforme regra de negócio.
 */
export function getPropertyFilterPrice(prop: any): number {
  if (!prop) return 0;
  const values = getAuctionValues(prop);
  return values.higherPriceForFilter;
}

/**
 * Extrai e calcula as Condições de Pagamento e Financiamento Bancário:
 * - Santander: Exige valor mínimo de R$ 90 mil para financiar; até 420x (residencial) ou 360x (comercial)
 * - Caixa: Financia até 420x (35 anos) com entrada de 5% a 20%
 * - Bradesco: Financia a partir de R$ 100 mil em até 360x
 */
export function getPaymentConditions(prop: any): PaymentConditionsResult {
  const bank = String(prop.source || prop.bankName || prop.originBank || 'CAIXA').toUpperCase();
  const saleVal = Number(prop.sale_value || prop.current_minimum_value || prop.price || prop.secondAuctionPrice || 0);
  const propType = (prop.property_type || prop.category || '').toLowerCase();
  const isSantander = bank.includes('SANTANDER');

  const isCommercial = propType.includes('sala') || propType.includes('comercial') || propType.includes('loja') || propType.includes('prédio') || propType.includes('galpão');

  // 1. SANTANDER
  if (isSantander) {
    // Regra oficial Santander: financia apenas a partir de R$ 90.000
    if (saleVal < 90000 && saleVal > 0) {
      const condText = prop.payment_conditions || 'À vista com recursos próprios. O Santander não concede financiamento para ofertas com valor inferior a R$ 90.000,00.';
      return {
        canFinance: false,
        maxInstallments: 1,
        minDownPayment: saleVal,
        minInstallmentValue: 0,
        paymentConditionsText: condText,
        officialConditionText: condText,
        isSantander: true,
        ruleNote: 'Santander: Somente à vista (mínimo R$ 90 mil para financiar)',
      };
    }

    const maxInstallments = prop.max_installments || (isCommercial ? 360 : 420);
    const minDownPayment = prop.min_down_payment || Math.round(saleVal * 0.20);
    const financed = Math.max(0, saleVal - minDownPayment);
    // Taxa referencial bancária média para parcela inicial SAC/Price
    const minInstallmentValue = prop.min_installment_value || (financed > 0 ? Math.round((financed / maxInstallments) + (financed * 0.0084)) : 0);

    const paymentText = prop.payment_conditions ||
      `À vista com recursos próprios ou Financiamento Imobiliário Santander em até ${maxInstallments} meses (Entrada mínima de 20%: R$ ${minDownPayment.toLocaleString('pt-BR')}, parcelas a partir de R$ ${minInstallmentValue.toLocaleString('pt-BR')}/mês).`;

    return {
      canFinance: saleVal >= 90000,
      maxInstallments,
      minDownPayment,
      minInstallmentValue,
      paymentConditionsText: paymentText,
      officialConditionText: paymentText,
      isSantander: true,
      ruleNote: `Financiável Santander: Entrada 20% | até ${maxInstallments}x`,
    };
  }

  // 2. BRADESCO
  if (bank.includes('BRADESCO')) {
    if (saleVal < 100000 && saleVal > 0) {
      const condText = prop.payment_conditions || 'À vista com recursos próprios. O Banco Bradesco exige valor mínimo de R$ 100.000,00 para operações de crédito imobiliário em leilões.';
      return {
        canFinance: false,
        maxInstallments: 1,
        minDownPayment: saleVal,
        minInstallmentValue: 0,
        paymentConditionsText: condText,
        officialConditionText: condText,
        isSantander: false,
        ruleNote: 'Bradesco: Somente à vista (mínimo R$ 100 mil para financiar)',
      };
    }

    const maxInstallments = prop.max_installments || 360;
    const minDownPayment = prop.min_down_payment || Math.round(saleVal * 0.20);
    const financed = Math.max(0, saleVal - minDownPayment);
    const minInstallmentValue = prop.min_installment_value || (financed > 0 ? Math.round((financed / maxInstallments) + (financed * 0.0088)) : 0);

    const paymentText = prop.payment_conditions ||
      `À vista ou Financiamento Bradesco em até ${maxInstallments} meses (Entrada mínima de 20%: R$ ${minDownPayment.toLocaleString('pt-BR')}).`;

    return {
      canFinance: saleVal >= 100000,
      maxInstallments,
      minDownPayment,
      minInstallmentValue,
      paymentConditionsText: paymentText,
      officialConditionText: paymentText,
      isSantander: false,
      ruleNote: `Financiável Bradesco: Entrada 20% | até ${maxInstallments}x`,
    };
  }

  // 3. BANCO DO BRASIL
  if (bank.includes('BRASIL') || bank.includes('BB')) {
    const maxInstallments = prop.max_installments || 420;
    const minDownPayment = prop.min_down_payment || Math.round(saleVal * 0.20);
    const financed = Math.max(0, saleVal - minDownPayment);
    const minInstallmentValue = prop.min_installment_value || (financed > 0 ? Math.round((financed / maxInstallments) + (financed * 0.0082)) : 0);

    const paymentText = prop.payment_conditions ||
      `À vista com recursos próprios ou Financiamento Imobiliário Banco do Brasil em até ${maxInstallments} meses (Entrada mínima de 20%: R$ ${minDownPayment.toLocaleString('pt-BR')}, aceita FGTS conforme regras do SFH).`;

    return {
      canFinance: saleVal > 0,
      maxInstallments,
      minDownPayment,
      minInstallmentValue,
      paymentConditionsText: paymentText,
      officialConditionText: paymentText,
      isSantander: false,
      ruleNote: `Financiável BB: Entrada 20% | até ${maxInstallments}x`,
    };
  }

  // 4. CAIXA ECONÔMICA FEDERAL (PADRÃO)
  const acceptsFinancing = prop.accepts_financing !== false && prop.acceptsBankFinancing !== false;
  const maxInstallments = acceptsFinancing ? (prop.max_installments || 420) : 1;
  const minDownPayment = acceptsFinancing ? Math.round(saleVal * 0.05) : saleVal;
  const financed = Math.max(0, saleVal - minDownPayment);
  const minInstallmentValue = acceptsFinancing && financed > 0 ? Math.round((financed / maxInstallments) + (financed * 0.0075)) : 0;

  const paymentText = prop.payment_conditions ||
    (acceptsFinancing
      ? `À vista com recursos próprios, Financiamento Habitacional CAIXA em até 420 meses e/ou utilização de FGTS (conforme edital regulamentar).`
      : 'Venda exclusiva à vista com recursos próprios. Este imóvel não admite financiamento bancário nem parcelamento.');

  return {
    canFinance: acceptsFinancing && saleVal > 0,
    maxInstallments,
    minDownPayment,
    minInstallmentValue,
    paymentConditionsText: paymentText,
    officialConditionText: paymentText,
    isSantander: false,
    ruleNote: acceptsFinancing ? 'Financiável CAIXA: até 420x parcelas' : 'CAIXA: Somente à vista',
  };
}

/**
 * Cria um ID Padrão para Auditoria e Varredura Rastreável:
 * Identifica o banco e utiliza o código real dele no banco.
 * Exemplos:
 * - Santander: SAN-436833
 * - Bradesco: BRD-484406 ou BRD-27019
 * - Caixa: CXA-844440012345
 */
export function formatStandardPropertyId(sourceOrProp?: any, rawId?: string | number | null, propParam?: any): string {
  let bank = '';
  let idStr = '';
  let prop: any = null;

  if (sourceOrProp && typeof sourceOrProp === 'object') {
    prop = sourceOrProp;
    bank = String(prop?.source || prop?.bankName || prop?.originBank || 'CAIXA').toUpperCase();
    idStr = String(prop?.id || prop?.source_property_id || prop?.code || '').trim();
  } else {
    prop = propParam;
    bank = String(sourceOrProp || prop?.source || prop?.bankName || 'CAIXA').toUpperCase();
    idStr = String(rawId || prop?.id || prop?.source_property_id || '').trim();
  }

  // 1. SANTANDER
  if (bank.includes('SANTANDER')) {
    let code = prop?.codigo || prop?.raw_list_data?.codigo || '';
    if (!code) {
      const match = idStr.match(/(?:snt_|san_|santander_)?(\d{4,10})/i);
      if (match) code = match[1];
    }
    if (!code && prop?.idExterno) code = String(prop.idExterno).replace(/[^a-zA-Z0-9]/g, '');
    if (!code) code = idStr.replace(/^snt_/i, '').replace(/^san-/i, '');
    return `SAN-${code || 'IMOVEL'}`;
  }

  // 2. BRADESCO
  if (bank.includes('BRADESCO')) {
    let code = '';
    const desc = String(prop?.description || prop?.raw_list_data?.description || '');
    // Tenta pegar "Cód. do imóvel 27019" ou "Cód. 27019"
    const codMatch = desc.match(/c[oó]d(?:\.|igo)?(?:\s+do\s+im[oó]vel)?\s*:?\s*(\d{3,8})/i);
    if (codMatch) {
      code = codMatch[1];
    }

    // Tenta pegar lote na URL da imagem oficial (ex: milan_leiloes/484406/)
    if (!code) {
      const images = prop?.images || prop?.raw_list_data?.images || (prop?.main_photo_url ? [prop.main_photo_url] : []);
      if (Array.isArray(images)) {
        for (const img of images) {
          const imgMatch = typeof img === 'string' && img.match(/\/([a-z0-9_-]+)\/(\d{4,8})\//i);
          if (imgMatch && imgMatch[2]) {
            code = imgMatch[2];
            break;
          }
        }
      }
    }

    // Tenta pegar código do slug (ex: ...-5_2 ou ...-27019)
    if (!code && (prop?.slug || prop?.raw_list_data?.slug)) {
      const slug = String(prop?.slug || prop?.raw_list_data?.slug);
      const slugMatch = slug.match(/-(\d{4,8})(?:_\d+)?$/);
      if (slugMatch) code = slugMatch[1];
    }

    // Se ainda não achou, se for UUID longo (ex: brd_7bdbc6e7-dbfb-49e4...)
    if (!code && idStr) {
      const clean = idStr.replace(/^brd_/i, '').replace(/^bradesco_/i, '');
      const parts = clean.split('-');
      code = parts[0].toUpperCase();
    }

    return `BRD-${code || 'IMOVEL'}`;
  }

  // 3. CAIXA
  if (bank.includes('CAIXA')) {
    let code = idStr.replace(/^cxa_/i, '').replace(/^cx_/i, '').replace(/^caixa_/i, '');
    const numMatch = code.match(/\d{5,16}/);
    if (numMatch) code = numMatch[0];
    return `CXA-${code || 'IMOVEL'}`;
  }

  // 4. BANCO DO BRASIL
  if (bank.includes('BRASIL') || bank.includes('BB')) {
    const code = idStr.replace(/^bb_/i, '').replace(/^brasil_/i, '');
    return `BB-${code || 'IMOVEL'}`;
  }

  // 5. ITAU
  if (bank.includes('ITAU') || bank.includes('ITAÚ')) {
    const code = idStr.replace(/^itau_/i, '');
    return `ITAU-${code || 'IMOVEL'}`;
  }

  // Genérico padrão: BANCO-CODIGO
  const prefix = bank.slice(0, 3).toUpperCase();
  const cleanId = idStr.replace(/^[a-z]+_/i, '');
  return `${prefix}-${cleanId || 'IMOVEL'}`;
}

/**
 * Extrai o Endereço Completo do imóvel (Logradouro, Número, Bairro)
 * padronizando todos os bancos para seguir o mesmo padrão do primeiro card (Santander).
 */
export function extractCleanPropertyAddress(prop: any): string {
  if (!prop) return '';

  let rawAddress = '';
  if (typeof prop.address === 'string') {
    rawAddress = prop.address.trim();
  } else if (prop.address && typeof prop.address === 'object') {
    const parts = [
      prop.address.street,
      prop.address.number,
      prop.address.neighborhood || prop.neighborhood,
      prop.address.city || prop.city,
      prop.address.state || prop.state,
    ].filter(Boolean);
    rawAddress = parts.join(', ');
  }

  const rawTitle = String(prop.title || prop.name || '').trim();
  const rawDesc = String(prop.description || '').replace(/<[^>]*>/g, ' ').trim();
  const neighborhood = String(prop.neighborhood || (typeof prop.address === 'object' ? prop.address?.neighborhood : '') || '').trim();
  const city = String(prop.city || (typeof prop.address === 'object' ? prop.address?.city : '') || '').trim();
  const state = String(prop.state || (typeof prop.address === 'object' ? prop.address?.state : '') || '').trim();

  // Verifica se rawAddress já contém logradouro explícito ou número
  const hasStreetIndicator = /\b(rua|r\.|avenida|av\.|alameda|al\.|travessa|trav\.|pra[çc]a|pc\.|rodovia|rod\.|estrada|est\.|quadra|qd\.|lote|lt\.|condom[ií]nio|cond\.)\b/i.test(rawAddress) ||
    /\b\d+\b/.test(rawAddress);

  const isGenericAddress = !hasStreetIndicator ||
    rawAddress === `${city} - ${state}` ||
    rawAddress === `${neighborhood}, ${city} - ${state}` ||
    rawAddress === `${neighborhood} - ${city}` ||
    rawAddress === `${city}/${state}`;

  // Se o endereço for genérico mas o título contiver a rua (padrão Bradesco: "Tipo - Cidade/UF - Rua...")
  if (isGenericAddress && rawTitle) {
    const parts = rawTitle.split(/\s*-\s*/);
    if (parts.length >= 3) {
      const streetPart = parts.slice(2).join(' - ').trim();
      if (streetPart && /\b(rua|r\.|avenida|av\.|alameda|al\.|travessa|pra[çc]a|rodovia|estrada|\d+)\b/i.test(streetPart)) {
        if (neighborhood && !streetPart.toLowerCase().includes(neighborhood.toLowerCase())) {
          return `${streetPart}, ${neighborhood}`;
        }
        return streetPart;
      }
    }
  }

  // Se ainda for genérico, tenta extrair da descrição
  if (isGenericAddress && rawDesc) {
    const streetMatch = rawDesc.match(/(?:Rua|Avenida|Av\.|Alameda|Al\.|Travessa|Praça|Rodovia|Estrada)[^.,;]+(?:,\s*(?:n[°ºo]\s*)?\d+[^.,;]*)?/i);
    if (streetMatch) {
      const street = streetMatch[0].trim();
      if (neighborhood && !street.toLowerCase().includes(neighborhood.toLowerCase())) {
        return `${street}, ${neighborhood}`;
      }
      return street;
    }
  }

  // Se rawAddress já for completo e detalhado, utiliza ele
  if (rawAddress && !isGenericAddress) {
    return rawAddress;
  }

  return rawAddress || rawTitle || `${city} - ${state}`;
}

export interface PropertyLocationTokens {
  neighborhood: string | null;
  street: string | null;
  condominium: string | null;
  condominiumLabel: string | null;
}

/**
 * Extrai bairro, logradouro (rua/avenida sem número) e condomínio/edifício
 * para filtros instantâneos de "Mesmo Condomínio / Mesmo Bairro / Mesma Rua".
 */
export function extractPropertyLocationTokens(prop: any): PropertyLocationTokens {
  if (!prop) {
    return { neighborhood: null, street: null, condominium: null, condominiumLabel: null };
  }

  const city = String(prop.city || '').trim();
  const rawNeigh = String(prop.neighborhood || (typeof prop.address === 'object' ? prop.address?.neighborhood : '') || '').trim();
  const neighborhood =
    rawNeigh && rawNeigh.length >= 2 && rawNeigh.toLowerCase() !== 'n/i' && rawNeigh.toLowerCase() !== city.toLowerCase()
      ? rawNeigh
      : null;

  const cleanAddr = extractCleanPropertyAddress(prop);
  const rawTitle = String(prop.title || prop.name || '').trim();
  const rawDesc = String(prop.description || '').replace(/<[^>]*>/g, ' ').trim();

  // 1. Extração da Rua / Logradouro sem número nem complemento
  let street: string | null = null;
  if (cleanAddr) {
    let candidate = cleanAddr
      .replace(/,\s*(?:n[°ºo.]?\s*)?(?:\d+|s\/?n|sn)\b.*$/i, '')
      .replace(/\s+(?:n[°ºo.]?\s*)?\d+\b.*$/i, '')
      .replace(/,\s*(?:apto|apartamento|bloco|bl|torre|sala|loja|lote|lt|quadra|qd|subcond|vg|vaga)\b.*$/i, '')
      .trim()
      .replace(/[,-]+$/g, '')
      .trim();

    if (
      candidate.length >= 5 &&
      candidate.toLowerCase() !== city.toLowerCase() &&
      (!neighborhood || candidate.toLowerCase() !== neighborhood.toLowerCase()) &&
      /\b(rua|r\.|avenida|av\.|alameda|al\.|travessa|trav\.|pra[çc]a|pc\.|rodovia|rod\.|estrada|est\.|largo|viaduto|viela|servid[aã]o|passeio)\b/i.test(candidate)
    ) {
      street = candidate;
    }
  }

  // 2. Extração de Condomínio / Edifício / Residencial
  let condominium: string | null = null;
  let condominiumLabel: string | null = null;
  const sources = [cleanAddr, rawTitle, rawNeigh, rawDesc].filter(Boolean);
  const condoRegex =
    /(?:condom[ií]nio|cond\.?|edif[ií]cio|ed\.?|residencial|res\.?|conjunto\s+habitacional|conj\.?\s+hab\.?|resort\s+residence|parque\s+residencial)\s*(?:residencial|edif[ií]cio)?[\s:.,-]*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s.'-]{2,55})/i;

  for (const src of sources) {
    const m = src.match(condoRegex);
    if (m && m[1]) {
      let extracted = m[1]
        .split(/\s*(?:,|\bapto\b|\bapartamento\b|\bbloco\b|\bbl\b|\btorre\b|\blote\b|\blt\b|\bquadra\b|\bqd\b|\bvaga\b|\bvg\b|\bcep\b|\bcom\s+direito\b|\bpv\b|\barea\b|\bárea\b|\b\d+\s*qto|\s-\s)/i)[0]
        .trim()
        .replace(/[.,-]+$/g, '')
        .trim();

      if (extracted.length >= 3 && !/^\d+$/.test(extracted)) {
        condominium = extracted;
        condominiumLabel = m[0].split(/\s*(?:,|\bapto\b|\bapartamento\b|\bbloco\b|\bbl\b|\btorre\b|\bcom\s+direito\b|\s-\s)/i)[0].trim();
        break;
      }
    }
  }

  // Fallback para prédios/condomínios identificados apenas por endereço+número + unidade (Apto/Bloco/Torre/Subcond)
  if (!condominium && cleanAddr) {
    const hasUnitHint = /\b(apto|apartamento|bloco|bl\s*\d|torre|subcond|conj|sala)\b/i.test(
      `${cleanAddr} ${rawDesc}`
    );
    const baseNumMatch = cleanAddr.match(
      /^((?:rua|r\.|avenida|av\.|alameda|al\.|travessa|pra[çc]a|estrada|rodovia)[^,]+,\s*(?:n[°ºo.]?\s*)?\d+)/i
    );
    if (hasUnitHint && baseNumMatch && baseNumMatch[1]) {
      const buildingKey = baseNumMatch[1].replace(/\s+/g, ' ').trim();
      condominium = buildingKey;
      condominiumLabel = buildingKey;
    }
  }

  return {
    neighborhood,
    street,
    condominium,
    condominiumLabel,
  };
}

export type GarageSizeCategory = 'PEQUENA' | 'MEDIA' | 'GRANDE' | 'DUPLA_OU_MAIS';
export type FloorRangeCategory = 'TERREO' | 'BAIXO' | 'MEDIO' | 'ALTO' | 'COBERTURA';

export interface PropertyGarageAndFloorInfo {
  hasGarage: boolean | null;
  parkingSpaces: number | null;
  garageAreaM2: number | null;
  garageSizeCategory: GarageSizeCategory | null;
  garageSizeLabel: string | null;
  garageType: string | null;
  garageDetails: string | null;
  garageBadgeText: string;
  floorNumber: number | null;
  floorLabel: string | null;
  floorCategory: FloorRangeCategory | null;
  isFloorEstimated: boolean;
  isFromMatriculaAi: boolean;
}

export const GARAGE_SIZE_LABELS: Record<GarageSizeCategory, string> = {
  PEQUENA: 'Pequena (<11 m²)',
  MEDIA: 'Média (11–15 m²)',
  GRANDE: 'Grande / SUV (15–22 m²)',
  DUPLA_OU_MAIS: 'Dupla / Ampla',
};

const ORDINAL_FLOOR_WORDS: Record<string, number> = {
  primeiro: 1,
  segundo: 2,
  terceiro: 3,
  quarto: 4,
  quinto: 5,
  sexto: 6,
  setimo: 7,
  'sétimo': 7,
  oitavo: 8,
  nono: 9,
  decimo: 10,
  'décimo': 10,
};

export function classifyGarageSizeCategory(
  garageAreaM2: number | null,
  parkingSpaces: number | null
): GarageSizeCategory | null {
  if (garageAreaM2 !== null && Number.isFinite(garageAreaM2) && garageAreaM2 > 0) {
    if (garageAreaM2 < 11) return 'PEQUENA';
    if (garageAreaM2 < 15) return 'MEDIA';
    if (garageAreaM2 <= 22) return 'GRANDE';
    return 'DUPLA_OU_MAIS';
  }
  if (parkingSpaces !== null && parkingSpaces >= 2) {
    return 'DUPLA_OU_MAIS';
  }
  return null;
}

export function classifyFloorCategory(floor: number | null): FloorRangeCategory | null {
  if (floor === null || !Number.isFinite(floor)) return null;
  if (floor === 0) return 'TERREO';
  if (floor >= 99) return 'COBERTURA';
  if (floor >= 1 && floor <= 3) return 'BAIXO';
  if (floor >= 4 && floor <= 7) return 'MEDIO';
  if (floor >= 8) return 'ALTO';
  return null;
}

/**
 * Extrai e normaliza informações de Garagem (vagas, área em m², tamanho/tipo)
 * e Andar/Pavimento combinando colunas gravadas no Supabase (incl. Matrícula IA)
 * com heurísticas determinísticas sobre título, endereço e descrição.
 */
export function extractPropertyGarageAndFloor(prop: any): PropertyGarageAndFloorInfo {
  const rawAddr = typeof prop?.address === 'object' ? prop?.address?.street || '' : String(prop?.address || '');
  const rawTitle = String(prop?.title || '');
  const rawDesc = String(prop?.description || '').replace(/<[^>]*>/g, ' ');
  const combined = `${rawTitle} | ${rawAddr} | ${rawDesc}`;
  const low = combined.toLowerCase();

  const isFromMatriculaAi = Boolean(prop?.matricula_analyzed_at);

  // 1. Garagem: vagas + área em m² + categoria + tipo
  let parkingSpaces: number | null =
    prop?.parking_spaces !== null && prop?.parking_spaces !== undefined && prop?.parking_spaces !== ''
      ? Number(prop.parking_spaces)
      : prop?.parkingSpaces !== null && prop?.parkingSpaces !== undefined
      ? Number(prop.parkingSpaces)
      : null;

  if (parkingSpaces === null || Number.isNaN(parkingSpaces)) {
    parkingSpaces = null;
    if (/\bsem\s+(?:vaga|garagem)\b|\b0\s*vagas?\b/i.test(low)) {
      parkingSpaces = 0;
    } else {
      const mVagas = low.match(/\b(\d{1,2})\s*(?:vaga|vagas|vg\b|garagem|garagens)/i);
      if (mVagas) {
        const n = Number(mVagas[1]);
        if (n >= 0 && n <= 20) parkingSpaces = n;
      } else if (/\buma\s+vaga\b|\bdireito\s+a\s+(?:uma\s+)?vaga\b|\bcom\s+(?:vaga|garagem)\b/i.test(low)) {
        parkingSpaces = 1;
      } else if (/\bduas\s+vagas\b/i.test(low)) {
        parkingSpaces = 2;
      } else if (/\btr[eê]s\s+vagas\b/i.test(low)) {
        parkingSpaces = 3;
      }
    }
  }

  let garageAreaM2: number | null =
    prop?.garage_area_m2 !== null && prop?.garage_area_m2 !== undefined && Number(prop.garage_area_m2) > 0
      ? Number(prop.garage_area_m2)
      : null;

  if (garageAreaM2 === null) {
    const mArea = low.match(/(?:vaga|garagem|box|estacionamento)[^.;,\n]{0,50}?(\d+(?:[.,]\d{1,2})?)\s*m[²2]/i);
    if (mArea) {
      const parsed = parseFloat(mArea[1].replace(',', '.'));
      if (Number.isFinite(parsed) && parsed >= 6 && parsed <= 80) {
        garageAreaM2 = Math.round(parsed * 100) / 100;
      }
    }
  }

  const rawCat = String(prop?.garage_size_category || '').trim().toUpperCase() as GarageSizeCategory;
  const garageSizeCategory: GarageSizeCategory | null =
    rawCat && rawCat in GARAGE_SIZE_LABELS
      ? rawCat
      : classifyGarageSizeCategory(garageAreaM2, parkingSpaces);

  const garageSizeLabel = garageSizeCategory ? GARAGE_SIZE_LABELS[garageSizeCategory] : null;
  const garageType = prop?.garage_type ? String(prop.garage_type) : null;
  const garageDetails = prop?.garage_details ? String(prop.garage_details) : null;
  const hasGarage: boolean | null =
    parkingSpaces !== null ? parkingSpaces > 0 : garageAreaM2 !== null ? true : null;

  let garageBadgeText = 'Garagem: N/I';
  if (parkingSpaces === 0) {
    garageBadgeText = 'Sem garagem';
  } else if (parkingSpaces !== null && parkingSpaces > 0) {
    const base = `${parkingSpaces} ${parkingSpaces === 1 ? 'vaga' : 'vagas'}`;
    if (garageAreaM2) {
      const shortCat =
        garageSizeCategory === 'PEQUENA'
          ? 'Pequena'
          : garageSizeCategory === 'MEDIA'
          ? 'Média'
          : garageSizeCategory === 'GRANDE'
          ? 'Grande'
          : garageSizeCategory === 'DUPLA_OU_MAIS'
          ? 'Ampla'
          : '';
      garageBadgeText = `${base} · ${garageAreaM2.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} m²${shortCat ? ` (${shortCat})` : ''}`;
    } else if (garageSizeCategory === 'DUPLA_OU_MAIS') {
      garageBadgeText = `${base} (Dupla/Ampla)`;
    } else if (garageType) {
      garageBadgeText = `${base} (${garageType.toLowerCase()})`;
    } else {
      garageBadgeText = base;
    }
  }

  // 2. Andar / Pavimento
  let floorNumber: number | null =
    prop?.floor !== null && prop?.floor !== undefined && prop?.floor !== ''
      ? Number(prop.floor)
      : null;
  if (floorNumber !== null && Number.isNaN(floorNumber)) floorNumber = null;

  let floorLabel: string | null = prop?.floor_label ? String(prop.floor_label) : null;
  let isFloorEstimated = Boolean(floorLabel && floorLabel.includes('unid.'));

  if (floorNumber === null) {
    const ptLow = String(prop?.property_type || prop?.category || '').toLowerCase();
    const isVertical = /(apart|apto|flat|kitnet|studio|sala|conjunto|loft|cobertura|duplex)/i.test(ptLow);
    const isNonBuilding = /(terreno|lote|gleba|fazenda|s[ií]tio|ch[aá]cara|galp[aã]o)/i.test(ptLow);

    if (!isNonBuilding) {
      if (/\b(cobertura|penthouse)\b/i.test(low) && /(apart|cobertura|apto)/i.test(ptLow + ' ' + low)) {
        floorNumber = 99;
        floorLabel = 'Cobertura';
      } else if (/\b(?:piso|pavimento|andar)?\s*t[eé]rreo\b/i.test(low)) {
        floorNumber = 0;
        floorLabel = 'Térreo';
      } else {
        const mFloor = low.match(/\b(\d{1,2})\s*[º°oª]?\s*(?:andar|pavimento|pav\.?)\b/i);
        if (mFloor) {
          const n = Number(mFloor[1]);
          if (n >= 1 && n <= 60) {
            floorNumber = n;
            floorLabel = `${n}º andar`;
          }
        } else {
          for (const [word, val] of Object.entries(ORDINAL_FLOOR_WORDS)) {
            if (new RegExp(`\\b${word}\\s+(?:andar|pavimento)\\b`, 'i').test(low)) {
              floorNumber = val;
              floorLabel = `${val}º andar`;
              break;
            }
          }
        }

        if (floorNumber === null && isVertical) {
          const mUnit = low.match(
            /\b(?:apto\.?|apartamento|apt\.?|unid\.?|unidade)\s*(?:n[°ºo.]?\s*)?(\d{2,4})\b/i
          );
          if (mUnit) {
            const digits = mUnit[1];
            const num = Number(digits);
            if (digits.length >= 3) {
              const f = Math.floor(num / 100);
              const u = num % 100;
              if (f >= 1 && f <= 50 && u >= 0 && u <= 30) {
                floorNumber = f;
                floorLabel = `${f}º andar (unid. ${digits})`;
                isFloorEstimated = true;
              }
            } else if (digits.length === 2) {
              const f = Math.floor(num / 10);
              const u = num % 10;
              if (f >= 1 && f <= 9 && u >= 1 && u <= 8) {
                floorNumber = f;
                floorLabel = `${f}º andar (unid. ${digits})`;
                isFloorEstimated = true;
              }
            }
          }
        }
      }
    }
  } else if (!floorLabel) {
    floorLabel = floorNumber === 0 ? 'Térreo' : floorNumber >= 99 ? 'Cobertura' : `${floorNumber}º andar`;
  }

  return {
    hasGarage,
    parkingSpaces,
    garageAreaM2,
    garageSizeCategory,
    garageSizeLabel,
    garageType,
    garageDetails,
    garageBadgeText,
    floorNumber,
    floorLabel,
    floorCategory: classifyFloorCategory(floorNumber),
    isFloorEstimated,
    isFromMatriculaAi,
  };
}

export interface AuctionPhasePdfInfo {
  isApplicable: boolean;
  phaseLabel: string;
  scheduleDetail: string | null;
  firstPriceValue: number | null;
  secondPriceValue: number | null;
  tone: 'amber' | 'sky' | 'emerald' | 'slate';
  activePhase: ActiveAuctionPhase;
  activePhaseLabel: string;
  activePhaseShortLabel: string;
  activeMinimumPrice: number;
  isAuction: boolean;
}

function formatBrlForSchedule(val?: number | null): string | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
  return `R$ ${Math.round(val).toLocaleString('pt-BR')}`;
}

/**
 * Determina a Fase do Leilão (1ª Praça, 2ª Praça Ativa, 2 Praças, Venda Online/Compra Direta)
 * e datas + valores pareados para exibição limpa nos relatórios em PDF.
 */
export function formatAuctionPhaseForPdf(prop: any): AuctionPhasePdfInfo {
  if (!prop || typeof prop !== 'object') {
    return {
      isApplicable: false,
      phaseLabel: '',
      scheduleDetail: null,
      firstPriceValue: null,
      secondPriceValue: null,
      tone: 'slate',
      activePhase: 'DIRECT',
      activePhaseLabel: 'Venda Direta',
      activePhaseShortLabel: 'Venda Direta',
      activeMinimumPrice: 0,
      isAuction: false,
    };
  }

  const av = getAuctionValues(prop);
  const modRaw = String(prop.sale_modality || prop.acquisitionType || '').trim();
  const modLower = modRaw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const d1 = av.formattedFirstAuctionDate || null;
  const d2 = av.formattedSecondAuctionDate || null;
  const dMain = av.formattedMainAuctionDate || null;
  const p1 = formatBrlForSchedule(av.firstAuctionValue);
  const p2 = formatBrlForSchedule(av.secondAuctionValue);
  const pActive = formatBrlForSchedule(av.activeMinimumPrice);

  const baseActive = {
    activePhase: av.activePhase,
    activePhaseLabel: av.activePhaseLabel,
    activePhaseShortLabel: av.activePhaseShortLabel,
    activeMinimumPrice: av.activeMinimumPrice,
    isAuction: av.isAuction,
  };

  if (av.hasBoth) {
    if (av.activePhase === 'FIRST') {
      const stages: string[] = [];
      if (d1 || p1) {
        stages.push(`1º Leilão: ${[d1, p1].filter(Boolean).join(' — ')}`);
      }
      if (d2 || p2) {
        stages.push(`2º Leilão: ${[d2, p2].filter(Boolean).join(' — ')}`);
      }
      if (stages.length === 0 && dMain) {
        stages.push(`Prazo: ${dMain}${pActive ? ` — ${pActive}` : ''}`);
      }

      return {
        isApplicable: true,
        phaseLabel: '1º Leilão Ativo (Próxima Praça · 1ª Fase)',
        scheduleDetail: stages.length > 0 ? stages.join(' | ') : null,
        firstPriceValue: av.firstAuctionValue,
        secondPriceValue: av.secondAuctionValue,
        tone: 'sky',
        ...baseActive,
      };
    }

    if (av.firstAuctionExpired) {
      const stages: string[] = [];
      if (d2) {
        stages.push(`2ª Praça até ${d2}${p2 ? ` — ${p2}` : ''}`);
      } else if (dMain) {
        stages.push(`Data ativa: ${dMain}${p2 ? ` — ${p2}` : ''}`);
      } else if (p2) {
        stages.push(`2ª Praça: ${p2}`);
      }
      if (p1 && p1 !== p2) {
        stages.push(`1ª Praça encerrada: ${p1}`);
      }

      return {
        isApplicable: true,
        phaseLabel: '2º Leilão Ativo (1ª Praça encerrada)',
        scheduleDetail: stages.length > 0 ? stages.join(' | ') : null,
        firstPriceValue: av.firstAuctionValue,
        secondPriceValue: av.secondAuctionValue,
        tone: 'amber',
        ...baseActive,
      };
    }

    const stages: string[] = [];
    if (d1 || p1) {
      stages.push(`1º Leilão: ${[d1, p1].filter(Boolean).join(' — ')}`);
    }
    if (d2 || p2) {
      stages.push(`2º Leilão: ${[d2, p2].filter(Boolean).join(' — ')}`);
    }
    if (stages.length === 0 && dMain) {
      stages.push(`Prazo: ${dMain}${pActive ? ` — ${pActive}` : ''}`);
    }

    return {
      isApplicable: true,
      phaseLabel: '2º Leilão (2ª Fase)',
      scheduleDetail: stages.length > 0 ? stages.join(' | ') : null,
      firstPriceValue: av.firstAuctionValue,
      secondPriceValue: av.secondAuctionValue,
      tone: 'amber',
      ...baseActive,
    };
  }

  if (av.activePhase === 'SECOND' || d2 || /2[º°o]?\s*(leilao|praca)/i.test(modLower)) {
    const pricePart = p2 || pActive;
    const baseDate = d2 ? `Data: ${d2}` : dMain ? `Data: ${dMain}` : null;
    return {
      isApplicable: true,
      phaseLabel: '2º Leilão (2ª Fase)',
      scheduleDetail: baseDate
        ? `${baseDate}${pricePart ? ` — ${pricePart}` : ''}`
        : pricePart
        ? `Lance mínimo: ${pricePart}`
        : null,
      firstPriceValue: av.firstAuctionValue,
      secondPriceValue: av.secondAuctionValue,
      tone: 'amber',
      ...baseActive,
    };
  }

  if (av.activePhase === 'FIRST' || d1 || /1[º°o]?\s*(leilao|praca)/i.test(modLower)) {
    const pricePart = p1 || pActive;
    const baseDate = d1 ? `Data: ${d1}` : dMain ? `Data: ${dMain}` : null;
    return {
      isApplicable: true,
      phaseLabel: '1º Leilão (1ª Fase)',
      scheduleDetail: baseDate
        ? `${baseDate}${pricePart ? ` — ${pricePart}` : ''}`
        : pricePart
        ? `Lance mínimo: ${pricePart}`
        : null,
      firstPriceValue: av.firstAuctionValue,
      secondPriceValue: av.secondAuctionValue,
      tone: 'sky',
      ...baseActive,
    };
  }

  if (/(venda\s+direta|compra\s+direta|venda\s+online|licitacao\s+aberta|leilao\s+sfi|leilao\s+judicial|leilao\s+unico|unico)/i.test(modLower)) {
    return {
      isApplicable: true,
      phaseLabel: modRaw || 'Venda Online / Edital',
      scheduleDetail: dMain ? `Prazo: ${dMain}${pActive ? ` — ${pActive}` : ''}` : null,
      firstPriceValue: av.firstAuctionValue,
      secondPriceValue: av.secondAuctionValue,
      tone: /direta|online/i.test(modLower) ? 'emerald' : 'slate',
      ...baseActive,
    };
  }

  if (dMain) {
    return {
      isApplicable: true,
      phaseLabel: modRaw || 'Praça Única / Edital',
      scheduleDetail: `Data do leilão: ${dMain}${pActive ? ` — ${pActive}` : ''}`,
      firstPriceValue: av.firstAuctionValue,
      secondPriceValue: av.secondAuctionValue,
      tone: 'sky',
      ...baseActive,
    };
  }

  return {
    isApplicable: false,
    phaseLabel: modRaw || '',
    scheduleDetail: null,
    firstPriceValue: av.firstAuctionValue,
    secondPriceValue: av.secondAuctionValue,
    tone: 'slate',
    ...baseActive,
  };
}

