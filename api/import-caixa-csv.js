import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

export const VALID_BRAZILIAN_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

const ORDINAL_FLOOR_WORDS = {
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

function getEnvCaseInsensitive(name) {
  if (process.env[name]) return process.env[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === lower && v) return v;
  }
  return '';
}

function getSupabaseConfig() {
  const url =
    getEnvCaseInsensitive('SUPABASE_URL') ||
    getEnvCaseInsensitive('VITE_SUPABASE_URL');
  const serviceRoleKey = getEnvCaseInsensitive('SUPABASE_SERVICE_ROLE_KEY');
  return { url: String(url || '').trim(), serviceRoleKey: String(serviceRoleKey || '').trim() };
}

function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Detecta arquivos HTML de bloqueio/WAF/CAPTCHA ou CSVs vazios/corrompidos da CAIXA.
 * Retorna mensagem explicativa em português se inválido, ou null se válido.
 */
export function detectInvalidCaixaCsvContent(content) {
  if (!content || typeof content !== 'string') {
    return 'O arquivo está vazio ou não pôde ser lido como texto.';
  }
  const trimmed = content.trim();
  if (trimmed.length < 60) {
    return 'O arquivo enviado está praticamente vazio (menos de 60 caracteres). Baixe a lista novamente na página oficial da CAIXA.';
  }

  const head = trimmed.slice(0, 4000).toLowerCase();
  const htmlOrBlockMarkers = [
    '<!doctype',
    '<html',
    '<head',
    '<body',
    '<script',
    'access denied',
    'radware',
    'azion',
    'cloudflare',
    'g-recaptcha',
    'bot manager',
    'acesso negado',
    'erro 403',
    'service unavailable',
  ];
  const foundMarker = htmlOrBlockMarkers.find((m) => head.includes(m));
  if (foundMarker) {
    return (
      'Este arquivo não contém imóveis — a CAIXA retornou uma página HTML de proteção/bloqueio ' +
      `("${foundMarker}") com extensão .csv. Abra https://venda-imoveis.caixa.gov.br/sistema/download-lista.asp ` +
      'no navegador, selecione o estado e baixe novamente.'
    );
  }
  if (/\bcaptcha\b/i.test(head) && !head.includes('n° do imóvel') && !head.includes('nº do imóvel')) {
    return (
      'O arquivo recebido parece ser uma tela de verificação CAPTCHA da CAIXA, sem lista de imóveis. ' +
      'Baixe novamente pela página download-lista.asp após carregar normalmente no navegador.'
    );
  }

  const lines = trimmed.split(/\r?\n/).slice(0, 40);
  const expectedTerms = [
    'imóvel',
    'imovel',
    'uf',
    'cidade',
    'preço',
    'preco',
    'descrição',
    'descricao',
    'avaliação',
    'avaliacao',
    'endereço',
    'endereco',
  ];

  const hasValidHeader = lines.some((line) => {
    if (!line.includes(';') && !line.includes(',')) return false;
    const low = line.toLowerCase();
    let matches = 0;
    for (const term of expectedTerms) {
      if (low.includes(term)) matches++;
    }
    return matches >= 2;
  });

  if (!hasValidHeader) {
    return (
      'Cabeçalho oficial da CAIXA não reconhecido neste arquivo (esperado delimitador ";" e colunas ' +
      'como N° do imóvel, UF, Cidade, Preço, Descrição). Verifique se o download foi concluído por completo.'
    );
  }

  return null;
}

export function parseBrNumber(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = String(raw).replace(/R\$/gi, '').replace(/\s+/g, '').replace(/[^0-9,.-]/g, '').trim();
  if (!s) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma !== -1) {
    s = s.replace(',', '.');
  } else if (lastDot !== -1) {
    const dotCount = (s.match(/\./g) || []).length;
    if (dotCount > 1) s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function normalizeCaixaId(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  if (/e\+/i.test(s)) {
    const normalized = s.replace(',', '.');
    const num = Number(normalized);
    if (Number.isFinite(num) && num > 0) {
      s = Math.round(num).toFixed(0);
    }
  }
  return s.replace(/\D/g, '');
}

export function parseCsvLine(line, delimiter = ';') {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' || ch === "'") {
      if (inQuotes && line[i + 1] === ch) {
        current += ch;
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result.map((c) => c.replace(/^["']|["']$/g, '').trim());
}

export function buildCaixaOfficialPhotoUrl(propId) {
  const digits = String(propId || '').replace(/\D/g, '');
  if (!digits) return null;
  return `https://venda-imoveis.caixa.gov.br/fotos/F${digits.padStart(13, '0')}21.jpg`;
}

export function parseCaixaDescription(desc) {
  if (!desc) return {};
  const rawStr = String(desc);
  const firstSegment = rawStr.split(',')[0].trim().toLowerCase();
  const bedsM = rawStr.match(/(\d+)\s*qto\(s\)|(\d+)\s*quarto|(\d+)\s*dorms?/i);
  const vagasM = rawStr.match(/(\d+)\s*vaga/i);
  const grabNum = (re) => {
    const m = rawStr.match(re);
    return m ? parseBrNumber(m[1]) : null;
  };

  const privateArea = grabNum(/([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*privativa/i);
  const totalArea = grabNum(/([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*total/i);
  const landArea = grabNum(/([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*(?:do\s*)?terreno/i);
  const parkingSpaces = vagasM ? Number(vagasM[1]) : null;

  let property_type = 'Imóvel';
  if (firstSegment.includes('apartamento')) property_type = 'Apartamento';
  else if (firstSegment.includes('casa') || firstSegment.includes('sobrado')) property_type = 'Casa';
  else if (firstSegment.includes('galpão') || firstSegment.includes('galpao')) property_type = 'Galpão';
  else if (firstSegment.includes('loja')) property_type = 'Loja';
  else if (firstSegment.includes('sala')) property_type = 'Sala';
  else if (firstSegment.includes('prédio') || firstSegment.includes('predio')) property_type = 'Prédio';
  else if (firstSegment.includes('comercial')) property_type = 'Comercial';
  else if (firstSegment.includes('imóvel rural') || firstSegment.includes('imovel rural')) property_type = 'Rural';
  else if (
    firstSegment.includes('terreno') ||
    firstSegment.includes('lote') ||
    firstSegment.includes('gleba') ||
    firstSegment.includes('chácara') ||
    firstSegment.includes('chacara') ||
    firstSegment.includes('sítio') ||
    firstSegment.includes('sitio') ||
    firstSegment.includes('fazenda')
  ) {
    property_type = 'Terreno';
  } else if (firstSegment === 'outros') {
    property_type = (privateArea && privateArea > 0) || (parkingSpaces && parkingSpaces > 0) ? 'Comercial' : 'Imóvel';
  } else {
    // Fallback sem contaminar com "0.00 de área do terreno"
    const cleanLower = rawStr
      .replace(/[\d.,]+\s*(?:m2|m²)?\s*de\s*[áa]rea\s*(?:do\s*)?terreno/gi, ' ')
      .toLowerCase();
    if (cleanLower.includes('apartamento')) property_type = 'Apartamento';
    else if (cleanLower.includes('casa') || cleanLower.includes('sobrado')) property_type = 'Casa';
    else if (cleanLower.includes('galpão') || cleanLower.includes('galpao')) property_type = 'Galpão';
    else if (cleanLower.includes('loja')) property_type = 'Loja';
    else if (cleanLower.includes('sala')) property_type = 'Sala';
    else if (cleanLower.includes('prédio') || cleanLower.includes('predio')) property_type = 'Prédio';
    else if (cleanLower.includes('comercial')) property_type = 'Comercial';
    else if (
      cleanLower.includes('terreno') ||
      cleanLower.includes('lote') ||
      cleanLower.includes('gleba') ||
      cleanLower.includes('chácara') ||
      cleanLower.includes('sítio') ||
      cleanLower.includes('fazenda')
    ) {
      property_type = 'Terreno';
    }
  }

  return {
    property_type,
    private_area: privateArea,
    total_area: totalArea,
    land_area: landArea,
    bedrooms: bedsM ? Number(bedsM[1] || bedsM[2] || bedsM[3]) : null,
    parking_spaces: parkingSpaces,
  };
}

export function extractFloorAndGarageMetadata(propertyType, address, title, description, existingParking) {
  const combined = `${title || ''} | ${address || ''} | ${String(description || '').replace(/<[^>]*>/g, ' ')}`;
  const low = combined.toLowerCase();

  let parkingSpaces = existingParking ?? null;
  if (parkingSpaces === null || parkingSpaces === undefined || Number.isNaN(Number(parkingSpaces))) {
    parkingSpaces = null;
    if (/\bsem\s+(?:vaga|garagem)\b|\b0\s*vagas?\b/i.test(low)) {
      parkingSpaces = 0;
    } else {
      const mNum = low.match(/\b(\d{1,2})\s*(?:vaga|vagas|vg\b|garagem|garagens)/i);
      if (mNum) {
        const n = Number(mNum[1]);
        if (n >= 0 && n <= 20) parkingSpaces = n;
      } else if (/\buma\s+vaga\b|\bdireito\s+a\s+(?:uma\s+)?vaga\b|\bcom\s+(?:vaga|garagem)\b/i.test(low)) {
        parkingSpaces = 1;
      } else if (/\bduas\s+vagas\b/i.test(low)) {
        parkingSpaces = 2;
      } else if (/\btr[eê]s\s+vagas\b/i.test(low)) {
        parkingSpaces = 3;
      }
    }
  } else {
    parkingSpaces = Number(parkingSpaces);
  }

  let garageAreaM2 = null;
  const mGarea = low.match(/(?:vaga|garagem|box|estacionamento)[^.;,\n]{0,50}?(\d+(?:[.,]\d{1,2})?)\s*m[²2]/i);
  if (mGarea) {
    const val = parseFloat(mGarea[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 6 && val <= 80) {
      garageAreaM2 = Math.round(val * 100) / 100;
    }
  }

  let garageSizeCategory = null;
  if (garageAreaM2 !== null) {
    garageSizeCategory =
      garageAreaM2 < 11 ? 'PEQUENA' : garageAreaM2 < 15 ? 'MEDIA' : garageAreaM2 <= 22 ? 'GRANDE' : 'DUPLA_OU_MAIS';
  } else if (parkingSpaces !== null && parkingSpaces >= 2) {
    garageSizeCategory = 'DUPLA_OU_MAIS';
  }

  const ptLow = String(propertyType || '').toLowerCase();
  const isVerticalUnit = /(apart|apto|flat|kitnet|studio|sala|conjunto|loft|cobertura|duplex)/i.test(ptLow);
  const isNonBuilding = /(terreno|lote|gleba|fazenda|s[ií]tio|ch[aá]cara|galp[aã]o)/i.test(ptLow);

  let floor = null;
  let floorLabel = null;
  if (!isNonBuilding) {
    if (/\b(cobertura|penthouse)\b/i.test(low) && /(apart|cobertura|apto)/i.test(`${ptLow} ${low}`)) {
      floor = 99;
      floorLabel = 'Cobertura';
    } else if (/\b(?:piso|pavimento|andar)?\s*t[eé]rreo\b/i.test(low)) {
      floor = 0;
      floorLabel = 'Térreo';
    } else {
      const mFloor = low.match(/\b(\d{1,2})\s*[º°oª]?\s*(?:andar|pavimento|pav\.?)\b/i);
      if (mFloor) {
        const n = Number(mFloor[1]);
        if (n >= 1 && n <= 60) {
          floor = n;
          floorLabel = `${n}º andar`;
        }
      } else {
        for (const [word, val] of Object.entries(ORDINAL_FLOOR_WORDS)) {
          if (new RegExp(`\\b${word}\\s+(?:andar|pavimento)\\b`, 'i').test(low)) {
            floor = val;
            floorLabel = `${val}º andar`;
            break;
          }
        }
      }

      if (floor === null && isVerticalUnit) {
        const mUnit = low.match(/\b(?:apto\.?|apartamento|apt\.?|unid\.?|unidade)\s*(?:n[°ºo.]?\s*)?(\d{2,4})\b/i);
        if (mUnit) {
          const digits = mUnit[1];
          const num = Number(digits);
          if (digits.length >= 3) {
            const f = Math.floor(num / 100);
            const u = num % 100;
            if (f >= 1 && f <= 50 && u >= 0 && u <= 30) {
              floor = f;
              floorLabel = `${f}º andar (unid. ${digits})`;
            }
          } else if (digits.length === 2) {
            const f = Math.floor(num / 10);
            const u = num % 10;
            if (f >= 1 && f <= 9 && u >= 1 && u <= 8) {
              floor = f;
              floorLabel = `${f}º andar (unid. ${digits})`;
            }
          }
        }
      }
    }
  }

  return {
    parking_spaces: parkingSpaces,
    garage_area_m2: garageAreaM2,
    garage_size_category: garageSizeCategory,
    floor,
    floor_label: floorLabel,
  };
}

export function computeHash(obj) {
  const stable = {
    source: obj.source || 'CAIXA',
    id: obj.source_property_id,
    min: obj.current_minimum_value,
    eval: obj.appraisal_value,
    disc: obj.discount_percentage,
    mod: obj.sale_modality,
    addr: obj.address,
  };
  return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 32);
}

/**
 * Faz o parse completo de um CSV da CAIXA (UF única ou Lista_imoveis_geral.csv multi-UF).
 */
export function parseCaixaCsvOnServer(csvText, fallbackUf = '', sourceUrlOverride = null) {
  const validationError = detectInvalidCaixaCsvContent(csvText);
  if (validationError) {
    return { ok: false, error: validationError, rows: [], invalidCount: 0, sourceGeneratedAt: null, fileHash: null };
  }

  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  let genDate = null;
  let delimiter = ';';
  let headerIdx = -1;

  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const mDt = lines[i].match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (mDt && !genDate) genDate = `${mDt[3]}-${mDt[2]}-${mDt[1]}`;

    if (lines[i].includes(';')) delimiter = ';';
    else if (lines[i].includes(',')) delimiter = ',';

    const low = lines[i].toLowerCase();
    if (
      (low.includes('imóvel') || low.includes('imovel') || low.includes('num_imovel')) &&
      (low.includes('cidade') || low.includes('link') || low.includes('preço') || low.includes('preco'))
    ) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) headerIdx = 0;
  const headers = parseCsvLine(lines[headerIdx] || '', delimiter);
  const hLow = headers.map((h) => h.toLowerCase());
  const findCol = (terms, fallback) => {
    const idx = hLow.findIndex((h) => terms.some((t) => h.includes(t)));
    return idx !== -1 ? idx : fallback;
  };

  const iId = findCol(['imóvel', 'imovel', 'num_imovel'], 0);
  const iUf = findCol(['uf', 'estado'], 1);
  const iCity = findCol(['cidade'], 2);
  const iNeigh = findCol(['bairro'], 3);
  const iAddr = findCol(['endereço', 'endereco'], 4);
  const iPrice = findCol(['preço', 'preco', 'valor de venda'], 5);
  const iEval = findCol(['avaliação', 'avaliacao'], 6);
  const iDisc = findCol(['desconto'], 7);
  const iFin = findCol(['financiamento'], 8);
  const iDesc = findCol(['descrição', 'descricao'], 9);
  const iMod = findCol(['modalidade'], 10);
  const iLink = findCol(['link'], 11);

  const fallbackUfUpper = String(fallbackUf || '').trim().toUpperCase().slice(0, 2);
  const rows = [];
  let invalidCount = 0;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    if (cols.length < 4) {
      invalidCount++;
      continue;
    }

    const rawLink = cols[iLink] || '';
    const mHdn = rawLink.match(/hdnimovel=(\d{5,16})/i);
    const propId = mHdn ? mHdn[1] : normalizeCaixaId(cols[iId]);
    if (!propId || !/^\d{5,16}$/.test(propId)) {
      invalidCount++;
      continue;
    }

    const colUf = String(cols[iUf] || '').trim().toUpperCase().slice(0, 2);
    const state = VALID_BRAZILIAN_UFS.has(colUf)
      ? colUf
      : VALID_BRAZILIAN_UFS.has(fallbackUfUpper)
      ? fallbackUfUpper
      : '';
    if (!state) {
      invalidCount++;
      continue;
    }

    const city = String(cols[iCity] || '').trim();
    const neigh = String(cols[iNeigh] || '').trim() || null;
    const addr = String(cols[iAddr] || '').trim() || null;
    const saleVal = parseBrNumber(cols[iPrice]);
    const evalVal = parseBrNumber(cols[iEval]);
    let discVal = parseBrNumber(cols[iDisc]);

    if (saleVal && evalVal && evalVal > saleVal && (discVal === null || discVal <= 0 || discVal >= 100)) {
      discVal = Math.round(((evalVal - saleVal) / evalVal) * 10000) / 100;
    }
    if (discVal !== null && (discVal >= 100 || discVal < 0)) discVal = null;

    const finRaw = String(cols[iFin] || '').trim().toLowerCase();
    const acceptsFin = finRaw.startsWith('s') || finRaw === 'true' ? true : finRaw.startsWith('n') || finRaw === 'false' ? false : null;
    const desc = String(cols[iDesc] || '').trim() || null;
    const modality = String(cols[iMod] || '').trim() || 'Venda Direta Caixa';
    const parsedDesc = parseCaixaDescription(desc || '');
    const link = rawLink && rawLink.startsWith('http')
      ? rawLink.trim()
      : `https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnOrigem=index&hdnimovel=${propId}`;

    const rawDict = {};
    headers.forEach((h, idx) => {
      if (cols[idx] !== undefined) rawDict[h] = cols[idx];
    });

    rows.push({
      source: 'CAIXA',
      source_property_id: propId,
      title: `${parsedDesc.property_type || 'Imóvel'} — ${neigh || city}/${state}`,
      state,
      city,
      neighborhood: neigh,
      address: addr,
      property_type: parsedDesc.property_type || 'Imóvel',
      sale_value: saleVal,
      current_minimum_value: saleVal,
      appraisal_value: evalVal,
      discount_percentage: discVal,
      calculated_discount_percentage: discVal,
      accepts_financing: acceptsFin,
      occupancy_status: 'UNKNOWN',
      description: desc,
      sale_modality: modality,
      source_url: link,
      total_area: parsedDesc.total_area ?? null,
      private_area: parsedDesc.private_area ?? null,
      land_area: parsedDesc.land_area ?? null,
      bedrooms: parsedDesc.bedrooms ?? null,
      parking_spaces: parsedDesc.parking_spaces ?? null,
      main_photo_url: buildCaixaOfficialPhotoUrl(propId),
      auctioneer: 'Caixa Econômica Federal',
      max_installments: acceptsFin ? 360 : 1,
      min_down_payment: acceptsFin && saleVal ? Math.round(saleVal * 0.05 * 100) / 100 : saleVal,
      source_generated_at: genDate,
      source_file_url: sourceUrlOverride || `https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_${state}.csv`,
      raw_list_data: rawDict,
    });
  }

  const fileHash = crypto.createHash('sha256').update(csvText).digest('hex').slice(0, 32);
  return {
    ok: rows.length > 0,
    error: rows.length === 0 ? 'Nenhum imóvel válido encontrado nas linhas do CSV enviado.' : null,
    rows,
    invalidCount,
    sourceGeneratedAt: genDate,
    fileHash,
  };
}

/**
 * Normaliza e enriquece um registro CAIXA (seja vindo de parse local, extensão ou CLI) para upsert seguro no Postgres.
 */
export function enrichCaixaRow(row, fallbackUf, nowIso, meta = {}) {
  if (!row || typeof row !== 'object') return null;
  const spid = normalizeCaixaId(row.source_property_id);
  if (!spid || !/^\d{5,16}$/.test(spid)) return null;

  const rawUf = String(row.state || fallbackUf || '').trim().toUpperCase().slice(0, 2);
  const state = VALID_BRAZILIAN_UFS.has(rawUf) ? rawUf : '';
  if (!state) return null;

  const saleVal = parseBrNumber(row.sale_value ?? row.current_minimum_value);
  const evalVal = parseBrNumber(row.appraisal_value);
  let discVal = parseBrNumber(row.discount_percentage ?? row.calculated_discount_percentage);
  if (saleVal && evalVal && evalVal > saleVal && (discVal === null || discVal <= 0 || discVal >= 100)) {
    discVal = Math.round(((evalVal - saleVal) / evalVal) * 10000) / 100;
  }

  const propType = row.property_type || parseCaixaDescription(row.description || '').property_type || 'Imóvel';
  const title =
    row.title ||
    `${propType} — ${row.neighborhood || row.city || 'Centro'}/${state}`;

  const gf = extractFloorAndGarageMetadata(
    propType,
    row.address,
    title,
    row.description,
    row.parking_spaces
  );

  const acceptsFin =
    typeof row.accepts_financing === 'boolean' ? row.accepts_financing : null;

  const enriched = {
    source: 'CAIXA',
    source_property_id: spid,
    title,
    state,
    city: String(row.city || '').trim(),
    neighborhood: row.neighborhood ? String(row.neighborhood).trim() : null,
    address: row.address ? String(row.address).trim() : null,
    property_type: propType,
    sale_modality: row.sale_modality || 'Venda Direta Caixa',
    sale_value: saleVal,
    current_minimum_value: saleVal,
    appraisal_value: evalVal,
    first_auction_value: row.first_auction_value ?? null,
    second_auction_value: row.second_auction_value ?? null,
    discount_percentage: discVal,
    calculated_discount_percentage: discVal,
    accepts_financing: acceptsFin,
    occupancy_status: row.occupancy_status || 'UNKNOWN',
    description: row.description ? String(row.description).trim() : null,
    source_url:
      row.source_url ||
      `https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnOrigem=index&hdnimovel=${spid}`,
    total_area: row.total_area ?? null,
    private_area: row.private_area ?? null,
    land_area: row.land_area ?? null,
    bedrooms: row.bedrooms ?? null,
    parking_spaces: gf.parking_spaces,
    garage_area_m2: row.garage_area_m2 ?? gf.garage_area_m2,
    garage_size_category: row.garage_size_category ?? gf.garage_size_category,
    floor: row.floor ?? gf.floor,
    floor_label: row.floor_label ?? gf.floor_label,
    main_photo_url:
      row.main_photo_url || buildCaixaOfficialPhotoUrl(spid),
    first_auction_date: row.first_auction_date ?? null,
    second_auction_date: row.second_auction_date ?? null,
    auction_date: row.auction_date ?? null,
    auctioneer: row.auctioneer || 'Caixa Econômica Federal',
    payment_conditions: row.payment_conditions ?? null,
    max_installments: row.max_installments ?? (acceptsFin ? 360 : 1),
    min_down_payment:
      row.min_down_payment ??
      (acceptsFin && saleVal ? Math.round(saleVal * 0.05 * 100) / 100 : saleVal),
    min_installment_value: row.min_installment_value ?? null,
    status: 'ACTIVE',
    raw_list_data: row.raw_list_data && typeof row.raw_list_data === 'object' ? row.raw_list_data : null,
    source_generated_at: row.source_generated_at ?? meta.sourceGeneratedAt ?? null,
    source_file_url: row.source_file_url ?? meta.sourceFileUrl ?? null,
    source_file_hash: row.source_file_hash ?? meta.fileHash ?? null,
    last_seen_at: nowIso,
    updated_at: nowIso,
  };
  enriched.source_hash = row.source_hash || computeHash(enriched);
  return enriched;
}

/**
 * Autentica via x-admin-secret (operador / extensão / CLI) ou Bearer JWT de gestor (tenant_members).
 */
export async function authenticateRequest(req, supabaseUrl, serviceRoleKey) {
  const headers = req?.headers || {};
  const adminSecretEnv = (
    getEnvCaseInsensitive('ADMIN_SECRET_KEY') ||
    getEnvCaseInsensitive('ADMIN_SECRET')
  ).trim();
  const providedSecret = String(headers['x-admin-secret'] || headers['X-Admin-Secret'] || '').trim();

  if (adminSecretEnv && providedSecret && safeEqualStrings(providedSecret, adminSecretEnv)) {
    return { ok: true, status: 200, actor: 'admin_secret' };
  }

  const authHeader = String(headers.authorization || headers.Authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch && supabaseUrl && serviceRoleKey) {
    const token = bearerMatch[1].trim();
    if (token) {
      try {
        const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
          method: 'GET',
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${token}`,
          },
        });
        if (userResp.ok) {
          const sbUser = await userResp.json();
          if (sbUser?.id) {
            const memberResp = await fetch(
              `${supabaseUrl}/rest/v1/tenant_members?select=role&user_id=eq.${encodeURIComponent(
                sbUser.id
              )}&role=in.(superadmin,tenant_admin)&limit=1`,
              {
                method: 'GET',
                headers: {
                  apikey: serviceRoleKey,
                  Authorization: `Bearer ${serviceRoleKey}`,
                },
              }
            );
            if (memberResp.ok) {
              const members = await memberResp.json();
              if (Array.isArray(members) && members.length > 0) {
                return {
                  ok: true,
                  status: 200,
                  actor: 'manager_jwt',
                  userId: sbUser.id,
                  email: sbUser.email || null,
                };
              }
            }
            return {
              ok: false,
              status: 403,
              error: 'Apenas administradores da plataforma podem importar a base CAIXA.',
            };
          }
        }
      } catch {
        // Fallback to 401 below
      }
    }
  }

  return {
    ok: false,
    status: 401,
    error:
      'Autenticação administrativa obrigatória (faça login como administrador ou informe a chave ADMIN_SECRET_KEY).',
  };
}

async function upsertEnrichedCaixaRows(supabase, rows) {
  if (!rows || rows.length === 0) return 0;

  const dedup = new Map();
  for (const r of rows) {
    dedup.set(`${r.source}__${r.source_property_id}`, r);
  }
  const uniqueRowsRaw = Array.from(dedup.values());

  // Preserva campos auditados por IA via Matrícula para não sobrescrever em reimportações
  const protectedIds = new Set();
  const allSpids = uniqueRowsRaw.map((r) => r.source_property_id).filter(Boolean);
  for (let i = 0; i < allSpids.length; i += 250) {
    const { data: analyzed } = await supabase
      .from('properties')
      .select('source_property_id')
      .eq('source', 'CAIXA')
      .in('source_property_id', allSpids.slice(i, i + 250))
      .not('matricula_analyzed_at', 'is', null);
    if (Array.isArray(analyzed)) {
      analyzed.forEach((a) => protectedIds.add(String(a.source_property_id)));
    }
  }

  const finalRows = uniqueRowsRaw.map((r) => {
    if (!protectedIds.has(String(r.source_property_id))) return r;
    const copy = { ...r };
    delete copy.parking_spaces;
    delete copy.garage_area_m2;
    delete copy.garage_size_category;
    delete copy.floor;
    delete copy.floor_label;
    return copy;
  });

  let written = 0;
  const batchSize = 250;
  for (let i = 0; i < finalRows.length; i += batchSize) {
    const chunk = finalRows.slice(i, i + batchSize);
    const { error } = await supabase
      .from('properties')
      .upsert(chunk, { onConflict: 'source,source_property_id' });
    if (error) {
      throw new Error(`Upsert falhou no lote ${Math.floor(i / batchSize) + 1}: ${error.message}`);
    }
    written += chunk.length;
  }
  return written;
}

async function reconcileCaixaByUf(supabase, uf, activeSourceIdsSet, nowIso) {
  if (!activeSourceIdsSet || activeSourceIdsSet.size === 0) return 0;
  const ufUpper = uf.toUpperCase();
  const existing = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('properties')
      .select('id, source_property_id')
      .eq('source', 'CAIXA')
      .eq('state', ufUpper)
      .eq('status', 'ACTIVE')
      .range(from, from + pageSize - 1);
    if (error || !data || data.length === 0) break;
    existing.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  const missingRowIds = existing
    .filter((row) => !activeSourceIdsSet.has(String(row.source_property_id)))
    .map((row) => row.id);

  for (let i = 0; i < missingRowIds.length; i += 200) {
    const chunk = missingRowIds.slice(i, i + 200);
    await supabase
      .from('properties')
      .update({ status: 'POSSIBLY_REMOVED', updated_at: nowIso })
      .in('id', chunk);
  }
  return missingRowIds.length;
}

async function insertCaixaSuccessLog(supabase, payload) {
  try {
    await supabase.from('caixa_imports').insert([payload]);
  } catch (err) {
    console.warn('[import-caixa-csv] Falha ao registrar log em caixa_imports:', err?.message);
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-admin-secret');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Método não permitido. Use POST.' });
  }

  const { url: supabaseUrl, serviceRoleKey } = getSupabaseConfig();
  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({
      ok: false,
      error: 'Configuração ausente no servidor: SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY.',
    });
  }

  const auth = await authenticateRequest(req, supabaseUrl, serviceRoleKey);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }

  const t0 = Date.now();
  const nowIso = new Date().toISOString();
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

    // =========================================================================
    // MODO 1: Lote pré-processado (suporta arquivos > 4,5 MB como SP / geral)
    // =========================================================================
    if (body.mode === 'batch') {
      const ufUpper = String(body.uf || '').trim().toUpperCase();
      if (!VALID_BRAZILIAN_UFS.has(ufUpper)) {
        return res.status(400).json({ ok: false, error: `UF inválida no lote: "${body.uf}".` });
      }
      if (!Array.isArray(body.rows)) {
        return res.status(400).json({ ok: false, error: 'Campo "rows" deve ser um array.' });
      }

      const meta = {
        sourceGeneratedAt: body.sourceGeneratedAt || null,
        fileHash: body.fileHash || null,
        sourceFileUrl: body.sourceChannel
          ? `${body.sourceChannel}:${body.fileName || `Lista_imoveis_${ufUpper}.csv`}`
          : undefined,
      };

      const enrichedRows = body.rows
        .map((r) => enrichCaixaRow(r, ufUpper, nowIso, meta))
        .filter(Boolean);

      const upserted = enrichedRows.length > 0 ? await upsertEnrichedCaixaRows(supabase, enrichedRows) : 0;

      let removed = 0;
      const isFinalBatch = Boolean(body.isFinalBatch);
      if (isFinalBatch) {
        if (Array.isArray(body.activeSourceIds) && body.activeSourceIds.length > 0) {
          const activeSet = new Set(body.activeSourceIds.map((id) => normalizeCaixaId(id)).filter(Boolean));
          if (activeSet.size > 0) {
            removed = await reconcileCaixaByUf(supabase, ufUpper, activeSet, nowIso);
          }
        }
        const totalInUf = Number(body.totalRowsInUf || body.activeSourceIds?.length || enrichedRows.length);
        await insertCaixaSuccessLog(supabase, {
          uf: ufUpper,
          source_generated_at: body.sourceGeneratedAt || null,
          source_file_hash: body.fileHash || null,
          filename: `${body.sourceChannel || 'manual-upload'}:${body.fileName || `Lista_imoveis_${ufUpper}.csv`}`,
          status: totalInUf > 0 ? 'SUCCESS' : 'EMPTY',
          total_rows: totalInUf,
          valid_rows: totalInUf,
          invalid_rows: Number(body.invalidRowsInUf || 0),
          inserted: totalInUf,
          updated: 0,
          possibly_removed: removed,
          execution_time_seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
        });
      }

      return res.status(200).json({
        ok: true,
        mode: 'batch',
        actor: auth.actor,
        uf: ufUpper,
        upserted,
        removed,
        isFinalBatch,
      });
    }

    // =========================================================================
    // MODO 2: csvText direto (para arquivos < 3,5 MB em chamada única)
    // =========================================================================
    if (typeof body.csvText === 'string') {
      const parsed = parseCaixaCsvOnServer(
        body.csvText,
        body.uf || '',
        body.sourceChannel
          ? `${body.sourceChannel}:${body.fileName || 'Lista_imoveis.csv'}`
          : undefined
      );
      if (!parsed.ok) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_CSV',
          error: parsed.error,
        });
      }

      const byUf = new Map();
      for (const row of parsed.rows) {
        if (!byUf.has(row.state)) byUf.set(row.state, []);
        byUf.get(row.state).push(row);
      }

      const summaryByUf = {};
      let totalUpserted = 0;
      let totalRemoved = 0;

      for (const [ufUpper, ufRows] of byUf.entries()) {
        const enriched = ufRows
          .map((r) =>
            enrichCaixaRow(r, ufUpper, nowIso, {
              sourceGeneratedAt: parsed.sourceGeneratedAt,
              fileHash: parsed.fileHash,
            })
          )
          .filter(Boolean);

        const written = await upsertEnrichedCaixaRows(supabase, enriched);
        const activeSet = new Set(enriched.map((r) => r.source_property_id));
        const removed = await reconcileCaixaByUf(supabase, ufUpper, activeSet, nowIso);

        totalUpserted += written;
        totalRemoved += removed;
        summaryByUf[ufUpper] = { parsed: ufRows.length, upserted: written, removed };

        await insertCaixaSuccessLog(supabase, {
          uf: ufUpper,
          source_generated_at: parsed.sourceGeneratedAt,
          source_file_hash: parsed.fileHash,
          filename: `${body.sourceChannel || 'manual-upload'}:${body.fileName || `Lista_imoveis_${ufUpper}.csv`}`,
          status: 'SUCCESS',
          total_rows: ufRows.length,
          valid_rows: ufRows.length,
          invalid_rows: 0,
          inserted: written,
          updated: 0,
          possibly_removed: removed,
          execution_time_seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
        });
      }

      return res.status(200).json({
        ok: true,
        mode: 'csvText',
        actor: auth.actor,
        totalParsed: parsed.rows.length,
        totalUpserted,
        totalRemoved,
        sourceGeneratedAt: parsed.sourceGeneratedAt,
        byUf: summaryByUf,
      });
    }

    return res.status(400).json({
      ok: false,
      error: 'Payload inválido. Envie "csvText" ou "mode: batch" com "uf" e "rows".',
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Erro interno ao processar importação da CAIXA.',
    });
  }
}
