#!/usr/bin/env node
/**
 * Script CLI do Operador — Importação Local de CSVs da CAIXA para G2Auction (White-Label).
 *
 * Uso:
 *   node scripts/sync_caixa_local.mjs --help
 *   node scripts/sync_caixa_local.mjs --dir "C:\Users\SeuUsuario\Downloads" --url "https://seu-app.vercel.app" --secret "SUA_CHAVE"
 *   node scripts/sync_caixa_local.mjs --file "C:\caminho\Lista_imoveis_geral.csv" --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  detectInvalidCaixaCsvContent,
  parseCaixaCsvOnServer,
  VALID_BRAZILIAN_UFS,
} from '../api/import-caixa-csv.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function printHelp() {
  console.log(`
G2Auction — Sincronizador Local CAIXA (CLI do Operador)

Atualiza toda a plataforma (todos os tenants White-Label) a partir de arquivos
Lista_imoveis_*.csv legitimamente baixados no seu computador pela página oficial:
https://venda-imoveis.caixa.gov.br/sistema/download-lista.asp

Opções:
  --help, -h            Exibe esta ajuda e sai.
  --file <caminho.csv>  Importa um arquivo CSV específico (ex.: Lista_imoveis_geral.csv).
  --dir <pasta>         Pasta para buscar Lista_imoveis_*.csv (padrão: ~/Downloads).
  --url <https://...>   URL base da plataforma (ou APP_URL / SYNC_API_URL no .env).
  --secret <chave>      Chave ADMIN_SECRET_KEY (ou ADMIN_SECRET_KEY no .env).
  --batch-size <n>      Tamanho do lote JSON (padrão: 350).
  --dry-run             Valida anti-HTML, faz parse e mostra resumo por UF sem enviar.
`);
}

function loadDotEnv(envPath) {
  const vars = {};
  if (!fs.existsSync(envPath)) return vars;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    vars[k] = v;
  }
  return vars;
}

function parseCliArgs(argv) {
  const opts = {
    help: false,
    file: '',
    dir: path.join(os.homedir(), 'Downloads'),
    url: '',
    secret: '',
    batchSize: 350,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (arg === '--dir' && argv[i + 1]) opts.dir = argv[++i];
    else if (arg === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (arg === '--secret' && argv[i + 1]) opts.secret = argv[++i];
    else if (arg === '--batch-size' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 20 && n <= 1000) opts.batchSize = Math.floor(n);
    }
  }
  return opts;
}

function decodeBufferSmart(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.toString('utf8');
  }
  const latin = buf.toString('latin1');
  if (/Ã£|Ã§|Ã¡|Ã©|Ã­|Ã³|Ãº|Ãª|Ã´/.test(latin)) {
    return buf.toString('utf8');
  }
  return latin;
}

function extractUfHint(filePath) {
  const base = path.basename(filePath);
  if (/lista_imoveis_geral/i.test(base)) return '';
  const m = base.match(/lista_imoveis_([a-z]{2})/i);
  if (m && VALID_BRAZILIAN_UFS.has(m[1].toUpperCase())) return m[1].toUpperCase();
  return '';
}

function resolveCandidateFiles(opts) {
  if (opts.file) {
    const abs = path.resolve(opts.file);
    if (!fs.existsSync(abs)) {
      throw new Error(`Arquivo não encontrado: ${abs}`);
    }
    return [abs];
  }

  const dirAbs = path.resolve(opts.dir);
  if (!fs.existsSync(dirAbs)) {
    throw new Error(`Pasta não encontrada: ${dirAbs}`);
  }

  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /^lista_imoveis_([a-z]{2}|geral).*\.csv$/i.test(e.name))
    .map((e) => {
      const full = path.join(dirAbs, e.name);
      const st = fs.statSync(full);
      return { full, mtimeMs: st.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map((x) => x.full);
}

async function run() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const envFile = loadDotEnv(path.join(ROOT_DIR, '.env'));
  const appUrl = String(
    opts.url || process.env.SYNC_API_URL || process.env.APP_URL || envFile.SYNC_API_URL || envFile.APP_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const adminSecret = String(
    opts.secret || process.env.ADMIN_SECRET_KEY || envFile.ADMIN_SECRET_KEY || ''
  ).trim();

  if (!opts.dryRun) {
    if (!appUrl || !/^https?:\/\//i.test(appUrl)) {
      console.error('Erro: informe --url https://seu-app.vercel.app (ou APP_URL no .env).');
      process.exit(1);
    }
    if (!adminSecret) {
      console.error('Erro: informe --secret <chave> (ou ADMIN_SECRET_KEY no .env).');
      process.exit(1);
    }
  }

  const files = resolveCandidateFiles(opts);
  if (files.length === 0) {
    console.log(`Nenhum arquivo Lista_imoveis_*.csv encontrado em "${opts.dir}".`);
    process.exit(0);
  }

  const t0 = Date.now();
  let totalProcessedFiles = 0;
  let totalSkippedInvalid = 0;
  let grandTotalRows = 0;
  let grandTotalRemoved = 0;

  for (const filePath of files) {
    const fileName = path.basename(filePath);
    const buf = fs.readFileSync(filePath);
    const content = decodeBufferSmart(buf);

    const validationError = detectInvalidCaixaCsvContent(content);
    if (validationError) {
      totalSkippedInvalid++;
      console.warn(`[PULADO] ${fileName}: ${validationError}`);
      continue;
    }

    const parsed = parseCaixaCsvOnServer(content, extractUfHint(filePath), `local-cli:${fileName}`);
    if (!parsed.ok || parsed.rows.length === 0) {
      totalSkippedInvalid++;
      console.warn(`[PULADO] ${fileName}: ${parsed.error || '0 linhas válidas.'}`);
      continue;
    }

    const byUf = new Map();
    for (const row of parsed.rows) {
      if (!byUf.has(row.state)) byUf.set(row.state, new Map());
      byUf.get(row.state).set(row.source_property_id, row);
    }

    console.log(
      `\n[ARQUIVO] ${fileName} -> ${parsed.rows.length.toLocaleString('pt-BR')} imóveis em ${byUf.size} UF(s) (data base: ${parsed.sourceGeneratedAt || 'N/I'})`
    );

    if (opts.dryRun) {
      for (const [uf, mapRows] of byUf.entries()) {
        console.log(`  - [DRY-RUN] ${uf}: ${mapRows.size.toLocaleString('pt-BR')} imóveis válidos`);
        grandTotalRows += mapRows.size;
      }
      totalProcessedFiles++;
      continue;
    }

    for (const [uf, mapRows] of byUf.entries()) {
      const rows = Array.from(mapRows.values());
      const activeIds = rows.map((r) => r.source_property_id);
      const totalBatches = Math.max(1, Math.ceil(rows.length / opts.batchSize));
      let ufWritten = 0;
      let ufRemoved = 0;

      for (let b = 0; b < totalBatches; b++) {
        const slice = rows.slice(b * opts.batchSize, (b + 1) * opts.batchSize);
        const isFinalBatch = b === totalBatches - 1;
        const resp = await fetch(`${appUrl}/api/import-caixa-csv`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-secret': adminSecret,
          },
          body: JSON.stringify({
            mode: 'batch',
            uf,
            rows: slice,
            isFinalBatch,
            activeSourceIds: isFinalBatch ? activeIds : undefined,
            totalRowsInUf: rows.length,
            invalidRowsInUf: parsed.invalidCount,
            sourceGeneratedAt: parsed.sourceGeneratedAt,
            fileHash: parsed.fileHash,
            fileName,
            sourceChannel: 'local-cli',
          }),
        });

        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.ok) {
          throw new Error(`Falha ao enviar ${uf} lote ${b + 1}/${totalBatches}: ${json?.error || `HTTP ${resp.status}`}`);
        }
        ufWritten += Number(json.upserted || slice.length);
        ufRemoved += Number(json.removed || 0);
      }

      grandTotalRows += ufWritten;
      grandTotalRemoved += ufRemoved;
      console.log(
        `  - [OK] ${uf}: ${ufWritten.toLocaleString('pt-BR')} atualizados, ${ufRemoved.toLocaleString('pt-BR')} removidos`
      );
    }

    totalProcessedFiles++;
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `\nResumo (${elapsedSec}s): ${totalProcessedFiles} arquivo(s) processado(s), ${totalSkippedInvalid} pulado(s), ${grandTotalRows.toLocaleString('pt-BR')} imóveis processados, ${grandTotalRemoved.toLocaleString('pt-BR')} removidos.`
  );
}

run().catch((err) => {
  console.error(`\n[ERRO FATAL] ${err?.message || err}`);
  process.exit(1);
});
