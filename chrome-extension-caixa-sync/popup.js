const CAIXA_DOWNLOAD_URL = 'https://venda-imoveis.caixa.gov.br/sistema/download-lista.asp';
const MAIN_UFS = ['SP', 'RJ', 'MG', 'PR', 'RS', 'SC'];
const ALL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];
const VALID_UF_SET = new Set(ALL_UFS);
const BATCH_SIZE = 350;

const el = (id) => document.getElementById(id);

function appendLog(msg) {
  const box = el('logBox');
  const now = new Date().toLocaleTimeString('pt-BR', { hour12: false });
  box.textContent += `\n[${now}] ${msg}`;
  box.scrollTop = box.scrollHeight;
}

function setProgress(pct, label) {
  el('progressWrap').style.display = 'flex';
  el('progressFill').style.width = `${Math.max(0, Math.min(100, pct))}%`;
  el('progressPct').textContent = `${Math.round(pct)}%`;
  el('progressLabel').textContent = label;
}

function detectInvalidCaixaCsv(content) {
  if (!content || typeof content !== 'string' || content.trim().length < 60) {
    return 'Arquivo vazio retornado pela CAIXA.';
  }
  const head = content.slice(0, 4000).toLowerCase();
  const markers = ['<!doctype', '<html', '<head', '<body', '<script', 'access denied', 'radware', 'azion', 'cloudflare', 'g-recaptcha', 'acesso negado'];
  const hit = markers.find((m) => head.includes(m));
  if (hit) {
    return `A CAIXA retornou HTML/proteção (${hit}) em vez de CSV. Atualize a aba da CAIXA, confirme que a página abriu normalmente e tente de novo.`;
  }
  const lines = content.split(/\r?\n/).slice(0, 30);
  const terms = ['imóvel', 'imovel', 'uf', 'cidade', 'preço', 'preco', 'descrição', 'descricao'];
  const okHeader = lines.some((l) => {
    if (!l.includes(';') && !l.includes(',')) return false;
    const low = l.toLowerCase();
    return terms.filter((t) => low.includes(t)).length >= 2;
  });
  return okHeader ? null : 'Cabeçalho CSV oficial da CAIXA não encontrado na resposta.';
}

function parseBrNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).replace(/R\$/gi, '').replace(/\s+/g, '').replace(/[^0-9,.-]/g, '').trim();
  if (!s) return null;
  const lc = s.lastIndexOf(',');
  const ld = s.lastIndexOf('.');
  if (lc !== -1 && ld !== -1) {
    s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lc !== -1) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function normalizeCaixaId(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  if (/e\+/i.test(s)) {
    const n = Number(s.replace(',', '.'));
    if (Number.isFinite(n) && n > 0) s = Math.round(n).toFixed(0);
  }
  return s.replace(/\D/g, '');
}

function parseCsvLine(line, delimiter = ';') {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' || ch === "'") {
      if (inQ && line[i + 1] === ch) {
        cur += ch;
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === delimiter && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out.map((c) => c.replace(/^["']|["']$/g, '').trim());
}

function parseDescription(desc) {
  const low = String(desc || '').toLowerCase();
  let property_type = 'Imóvel';
  if (low.includes('apartamento')) property_type = 'Apartamento';
  else if (low.includes('casa') || low.includes('sobrado')) property_type = 'Casa';
  else if (low.includes('terreno') || low.includes('lote') || low.includes('gleba') || low.includes('chácara')) property_type = 'Terreno';
  else if (low.includes('loja')) property_type = 'Loja';
  else if (low.includes('sala')) property_type = 'Sala';
  else if (low.includes('galpão') || low.includes('galpao')) property_type = 'Galpão';
  else if (low.includes('comercial') || low.includes('prédio')) property_type = 'Comercial';

  const grab = (re) => {
    const m = String(desc || '').match(re);
    return m ? parseBrNumber(m[1]) : null;
  };
  const beds = String(desc || '').match(/(\d+)\s*qto\(s\)|(\d+)\s*quarto|(\d+)\s*dorms?/i);
  const vagas = String(desc || '').match(/(\d+)\s*vaga/i);
  return {
    property_type,
    private_area: grab(/([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*privativa/i),
    total_area: grab(/([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*total/i),
    land_area: grab(/([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*(?:do\s*)?terreno/i),
    bedrooms: beds ? Number(beds[1] || beds[2] || beds[3]) : null,
    parking_spaces: vagas ? Number(vagas[1]) : null,
  };
}

function parseCaixaCsvText(csvText, fallbackUf) {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  let genDate = null;
  let delimiter = ';';
  let headerIdx = 0;

  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const mDt = lines[i].match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (mDt && !genDate) genDate = `${mDt[3]}-${mDt[2]}-${mDt[1]}`;
    if (lines[i].includes(';')) delimiter = ';';
    else if (lines[i].includes(',')) delimiter = ',';
    const low = lines[i].toLowerCase();
    if ((low.includes('imóvel') || low.includes('imovel')) && (low.includes('cidade') || low.includes('link'))) {
      headerIdx = i;
      break;
    }
  }

  const headers = parseCsvLine(lines[headerIdx] || '', delimiter);
  const hLow = headers.map((h) => h.toLowerCase());
  const col = (terms, fb) => {
    const i = hLow.findIndex((h) => terms.some((t) => h.includes(t)));
    return i !== -1 ? i : fb;
  };

  const iId = col(['imóvel', 'imovel'], 0);
  const iUf = col(['uf', 'estado'], 1);
  const iCity = col(['cidade'], 2);
  const iNeigh = col(['bairro'], 3);
  const iAddr = col(['endereço', 'endereco'], 4);
  const iPrice = col(['preço', 'preco'], 5);
  const iEval = col(['avaliação', 'avaliacao'], 6);
  const iDisc = col(['desconto'], 7);
  const iFin = col(['financiamento'], 8);
  const iDesc = col(['descrição', 'descricao'], 9);
  const iMod = col(['modalidade'], 10);
  const iLink = col(['link'], 11);

  const byUf = new Map();
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const c = parseCsvLine(lines[i], delimiter);
    if (c.length < 4) continue;
    const rawLink = c[iLink] || '';
    const mHdn = rawLink.match(/hdnimovel=(\d{5,16})/i);
    const propId = mHdn ? mHdn[1] : normalizeCaixaId(c[iId]);
    if (!propId || !/^\d{5,16}$/.test(propId)) continue;

    const rowUfRaw = String(c[iUf] || '').trim().toUpperCase().slice(0, 2);
    const uf = VALID_UF_SET.has(rowUfRaw) ? rowUfRaw : VALID_UF_SET.has(fallbackUf) ? fallbackUf : '';
    if (!uf) continue;

    const saleVal = parseBrNumber(c[iPrice]);
    const evalVal = parseBrNumber(c[iEval]);
    let discVal = parseBrNumber(c[iDisc]);
    if (saleVal && evalVal && evalVal > saleVal && (discVal === null || discVal <= 0 || discVal >= 100)) {
      discVal = Math.round(((evalVal - saleVal) / evalVal) * 10000) / 100;
    }

    const finRaw = String(c[iFin] || '').trim().toLowerCase();
    const acceptsFin = finRaw.startsWith('s') ? true : finRaw.startsWith('n') ? false : null;
    const desc = String(c[iDesc] || '').trim() || null;
    const pd = parseDescription(desc || '');
    const neigh = String(c[iNeigh] || '').trim() || null;
    const city = String(c[iCity] || '').trim();

    if (!byUf.has(uf)) byUf.set(uf, new Map());
    byUf.get(uf).set(propId, {
      source: 'CAIXA',
      source_property_id: propId,
      title: `${pd.property_type} — ${neigh || city}/${uf}`,
      state: uf,
      city,
      neighborhood: neigh,
      address: String(c[iAddr] || '').trim() || null,
      property_type: pd.property_type,
      sale_value: saleVal,
      current_minimum_value: saleVal,
      appraisal_value: evalVal,
      discount_percentage: discVal,
      calculated_discount_percentage: discVal,
      accepts_financing: acceptsFin,
      description: desc,
      sale_modality: String(c[iMod] || '').trim() || 'Venda Direta Caixa',
      source_url: rawLink.startsWith('http')
        ? rawLink.trim()
        : `https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnOrigem=index&hdnimovel=${propId}`,
      total_area: pd.total_area,
      private_area: pd.private_area,
      land_area: pd.land_area,
      bedrooms: pd.bedrooms,
      parking_spaces: pd.parking_spaces,
    });
  }

  return { genDate, byUf };
}

async function fetchCaixaCsvInsideActiveTab(tabId, codeUpper) {
  const targetUrl = `https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_${codeUpper}.csv`;
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (url) => {
      try {
        const resp = await fetch(url, { credentials: 'include' });
        const status = resp.status;
        if (!resp.ok) return { ok: false, status, text: '' };
        const buf = await resp.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const text =
          bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
            ? new TextDecoder('utf-8').decode(bytes)
            : new TextDecoder('iso-8859-1').decode(bytes);
        return { ok: true, status, text };
      } catch (e) {
        return { ok: false, status: 0, text: '', error: String(e?.message || e) };
      }
    },
    args: [targetUrl],
  });
  return result;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

document.addEventListener('DOMContentLoaded', async () => {
  ALL_UFS.forEach((uf) => {
    const opt = document.createElement('option');
    opt.value = uf;
    opt.textContent = uf;
    if (uf === 'SP') opt.selected = true;
    el('ufSelect').appendChild(opt);
  });

  const saved = await chrome.storage.local.get(['appUrl', 'adminSecret', 'scope', 'uf']);
  if (saved.appUrl) el('appUrl').value = saved.appUrl;
  if (saved.adminSecret) el('adminSecret').value = saved.adminSecret;
  if (saved.scope) el('scopeSelect').value = saved.scope;
  if (saved.uf) el('ufSelect').value = saved.uf;
  el('ufRow').classList.toggle('hidden', el('scopeSelect').value !== 'single');

  const saveConfig = () => {
    chrome.storage.local.set({
      appUrl: el('appUrl').value.trim(),
      adminSecret: el('adminSecret').value.trim(),
      scope: el('scopeSelect').value,
      uf: el('ufSelect').value,
    });
  };

  el('appUrl').addEventListener('change', saveConfig);
  el('adminSecret').addEventListener('change', saveConfig);
  el('ufSelect').addEventListener('change', saveConfig);
  el('scopeSelect').addEventListener('change', () => {
    el('ufRow').classList.toggle('hidden', el('scopeSelect').value !== 'single');
    saveConfig();
  });

  el('toggleSecretBtn').addEventListener('click', () => {
    const inp = el('adminSecret');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  el('openCaixaBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: CAIXA_DOWNLOAD_URL });
  });

  const tab = await getActiveTab();
  const isOnCaixa = Boolean(tab?.url && tab.url.startsWith('https://venda-imoveis.caixa.gov.br/'));
  el('tabNotice').classList.toggle('hidden', isOnCaixa);

  el('syncBtn').addEventListener('click', async () => {
    saveConfig();
    const appUrl = el('appUrl').value.trim().replace(/\/+$/, '');
    const secret = el('adminSecret').value.trim();
    if (!appUrl || !/^https?:\/\//i.test(appUrl)) {
      appendLog('Erro: Informe uma URL válida da plataforma (ex: https://g2auction.vercel.app).');
      return;
    }
    if (!secret) {
      appendLog('Erro: Informe sua ADMIN_SECRET_KEY.');
      return;
    }

    const activeTab = await getActiveTab();
    if (!activeTab?.id || !activeTab.url?.startsWith('https://venda-imoveis.caixa.gov.br/')) {
      el('tabNotice').classList.remove('hidden');
      appendLog('Abra https://venda-imoveis.caixa.gov.br/sistema/download-lista.asp na aba ativa primeiro.');
      return;
    }

    const scope = el('scopeSelect').value;
    const codesToFetch =
      scope === 'geral' ? ['geral'] : scope === 'main' ? MAIN_UFS : [el('ufSelect').value || 'SP'];

    el('syncBtn').disabled = true;
    el('logBox').textContent = 'Iniciando sincronização via sessão ativa da CAIXA...';

    try {
      let grandWritten = 0;
      let grandRemoved = 0;

      for (let idx = 0; idx < codesToFetch.length; idx++) {
        const code = codesToFetch[idx];
        setProgress((idx / codesToFetch.length) * 100, `Lendo ${code} na aba CAIXA...`);
        appendLog(`Baixando Lista_imoveis_${code}.csv pela sessão da aba...`);

        const res = await fetchCaixaCsvInsideActiveTab(activeTab.id, code);
        if (!res?.ok) {
          throw new Error(`HTTP ${res?.status || 0} ao ler ${code} na CAIXA (${res?.error || 'sessão/WAF'}).`);
        }

        const errMsg = detectInvalidCaixaCsv(res.text);
        if (errMsg) throw new Error(`${code}: ${errMsg}`);

        const { genDate, byUf } = parseCaixaCsvText(res.text, code === 'geral' ? '' : code);
        const ufs = Array.from(byUf.keys());
        if (ufs.length === 0) throw new Error(`${code}: Nenhum imóvel válido encontrado.`);

        for (const uf of ufs) {
          const rows = Array.from(byUf.get(uf).values());
          const allIds = rows.map((r) => r.source_property_id);
          const totalBatches = Math.max(1, Math.ceil(rows.length / BATCH_SIZE));

          for (let b = 0; b < totalBatches; b++) {
            const slice = rows.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
            const isFinalBatch = b === totalBatches - 1;
            const overallPct =
              ((idx + (b + 1) / (totalBatches * ufs.length)) / codesToFetch.length) * 100;
            setProgress(overallPct, `Enviando ${uf} (${b + 1}/${totalBatches})...`);

            const apiResp = await fetch(`${appUrl}/api/import-caixa-csv`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-admin-secret': secret,
              },
              body: JSON.stringify({
                mode: 'batch',
                uf,
                rows: slice,
                isFinalBatch,
                activeSourceIds: isFinalBatch ? allIds : undefined,
                totalRowsInUf: rows.length,
                sourceGeneratedAt: genDate,
                fileName: `Lista_imoveis_${code}.csv`,
                sourceChannel: 'chrome-extension',
              }),
            });

            const json = await apiResp.json().catch(() => ({}));
            if (!apiResp.ok || !json?.ok) {
              throw new Error(json?.error || `Erro HTTP ${apiResp.status} na API (${uf}).`);
            }
            grandWritten += Number(json.upserted || slice.length);
            grandRemoved += Number(json.removed || 0);
          }
          appendLog(`OK ${uf}: ${rows.length.toLocaleString('pt-BR')} imóveis enviados.`);
        }
      }

      setProgress(100, 'Concluído!');
      appendLog(
        `FINALIZADO: ${grandWritten.toLocaleString('pt-BR')} imóveis atualizados e ${grandRemoved.toLocaleString('pt-BR')} removidos.`
      );
    } catch (err) {
      appendLog(`ERRO: ${err?.message || err}`);
    } finally {
      el('syncBtn').disabled = false;
    }
  });
});
