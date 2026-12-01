"""
Worker Automatizado de Sincronização Multi-Bancos -> Supabase (Etapa 3)
Coleta exclusivamente dados reais oficiais (sem fallbacks sintéticos) e grava
em `public.properties` + `public.caixa_imports` via PostgreSQL `UPSERT` em lote.

Fontes suportadas:
  - BRADESCO: API pública oficial (`api.vitrinebradesco.com.br/v1/auctions`)
  - CAIXA: Feed CSV oficial por UF ou arquivo CSV oficial local (`--caixa-csv`)

Uso:
    python scripts/sync_banks_to_supabase.py --banks bradesco,caixa --ufs SP,RJ,MG --caixa-csv public/Lista_imoveis_SP.csv --run-radar
"""
import argparse
import csv
import datetime as dt
import hashlib
import html as html_lib
import http.cookiejar
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

import psycopg2
import psycopg2.extras
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept-Language": "pt-BR,pt;q=0.9",
}


def get_pg_connection():
    load_dotenv(BASE_DIR / ".env")
    dsn = (os.getenv("DIRECT_URL") or os.getenv("DATABASE_URL") or "").strip()
    if not dsn or dsn.startswith("sqlite"):
        raise RuntimeError("DIRECT_URL ou DATABASE_URL PostgreSQL não configurada no .env")
    return psycopg2.connect(dsn, connect_timeout=15)


def parse_br_number(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    clean = str(val).replace("R$", "").replace("%", "").strip()
    if not clean:
        return None
    if "." in clean and "," in clean:
        clean = clean.replace(".", "").replace(",", ".")
    elif "," in clean:
        clean = clean.replace(",", ".")
    elif clean.count(".") > 1:
        clean = clean.replace(".", "")
    try:
        return float(clean)
    except ValueError:
        return None


def extract_hdn_imovel(url: str | None) -> str | None:
    if not url:
        return None
    m = re.search(r"hdnimovel=(\d{8,16})", url, re.IGNORECASE)
    return m.group(1) if m else None


def parse_caixa_description(desc: str | None) -> dict[str, Any]:
    if not desc:
        return {}
    lower = desc.lower()
    prop_type = "Imóvel"
    if "apartamento" in lower:
        prop_type = "Apartamento"
    elif "casa" in lower or "sobrado" in lower:
        prop_type = "Casa"
    elif "terreno" in lower or "lote" in lower or "gleba" in lower:
        prop_type = "Terreno"
    elif "galpão" in lower or "galpao" in lower:
        prop_type = "Galpão"
    elif "loja" in lower:
        prop_type = "Loja"
    elif "sala" in lower:
        prop_type = "Sala"
    elif "comercial" in lower or "prédio" in lower or "predio" in lower:
        prop_type = "Comercial"

    def grab_num(pattern: str) -> float | None:
        m = re.search(pattern, desc, re.IGNORECASE)
        return parse_br_number(m.group(1)) if m else None

    priv = grab_num(r"([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*privativa")
    total = grab_num(r"([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*total")
    land = grab_num(r"([\d.,]+)\s*(?:m2|m²)?\s*de\s*[áa]rea\s*do\s*terreno")
    beds_m = re.search(r"(\d+)\s*qto\(s\)|(\d+)\s*quarto", desc, re.IGNORECASE)
    beds = int(beds_m.group(1) or beds_m.group(2)) if beds_m else None
    vagas_m = re.search(r"(\d+)\s*vaga", desc, re.IGNORECASE)
    vagas = int(vagas_m.group(1)) if vagas_m else None

    return {
        "property_type": prop_type,
        "private_area": priv,
        "total_area": total,
        "land_area": land,
        "bedrooms": beds,
        "parking_spaces": vagas,
    }


ORDINAL_FLOOR_WORDS = {
    "primeiro": 1,
    "segundo": 2,
    "terceiro": 3,
    "quarto": 4,
    "quinto": 5,
    "sexto": 6,
    "setimo": 7,
    "sétimo": 7,
    "oitavo": 8,
    "nono": 9,
    "decimo": 10,
    "décimo": 10,
}


def extract_floor_and_garage_metadata(
    property_type: str | None,
    address: str | None,
    title: str | None,
    description: str | None,
    existing_parking: int | None,
) -> dict[str, Any]:
    clean_desc = re.sub(r"<[^>]*>", " ", description or "")
    combined = f"{title or ''} | {address or ''} | {clean_desc}"
    low = combined.lower()

    pkg = existing_parking
    if pkg is None:
        if re.search(r"\bsem\s+(?:vaga|garagem)\b|\b0\s*vagas?\b", low):
            pkg = 0
        else:
            m_num = re.search(r"\b(\d{1,2})\s*(?:vaga|vagas|vg\b|garagem|garagens)", low)
            if m_num:
                n = int(m_num.group(1))
                if 0 <= n <= 20:
                    pkg = n
            elif re.search(r"\buma\s+vaga\b|\bdireito\s+a\s+(?:uma\s+)?vaga\b|\bcom\s+(?:vaga|garagem)\b", low):
                pkg = 1
            elif re.search(r"\bduas\s+vagas\b", low):
                pkg = 2
            elif re.search(r"\btr[eê]s\s+vagas\b", low):
                pkg = 3

    garage_area = None
    m_garea = re.search(
        r"(?:vaga|garagem|box|estacionamento)[^.;,\n]{0,50}?(\d+(?:[.,]\d{1,2})?)\s*m[²2]",
        low,
    )
    if m_garea:
        try:
            val = float(m_garea.group(1).replace(",", "."))
            if 6.0 <= val <= 80.0:
                garage_area = round(val, 2)
        except Exception:
            pass

    garage_size_cat = None
    if garage_area is not None:
        if garage_area < 11.0:
            garage_size_cat = "PEQUENA"
        elif garage_area < 15.0:
            garage_size_cat = "MEDIA"
        elif garage_area <= 22.0:
            garage_size_cat = "GRANDE"
        else:
            garage_size_cat = "DUPLA_OU_MAIS"
    elif pkg is not None and pkg >= 2:
        garage_size_cat = "DUPLA_OU_MAIS"

    pt_low = (property_type or "").lower()
    is_vertical = any(
        k in pt_low for k in ("apart", "apto", "flat", "kitnet", "studio", "sala", "conjunto", "loft", "cobertura", "duplex")
    )
    is_non_building = any(
        k in pt_low for k in ("terreno", "lote", "gleba", "fazenda", "sitio", "sítio", "chacara", "chácara", "galpao", "galpão")
    )

    floor_num = None
    floor_lbl = None
    if not is_non_building:
        if re.search(r"\b(?:cobertura|penthouse)\b", low) and ("apart" in pt_low or "cobertura" in pt_low or "apto" in low):
            floor_num = 99
            floor_lbl = "Cobertura"
        elif re.search(r"\b(?:piso|pavimento|andar)?\s*t[eé]rreo\b", low):
            floor_num = 0
            floor_lbl = "Térreo"
        else:
            m_fl = re.search(r"\b(\d{1,2})\s*[º°oª]?\s*(?:andar|pavimento|pav\.?)\b", low)
            if m_fl:
                n = int(m_fl.group(1))
                if 1 <= n <= 60:
                    floor_num = n
                    floor_lbl = f"{n}º andar"
            else:
                for word, val in ORDINAL_FLOOR_WORDS.items():
                    if re.search(rf"\b{word}\s+(?:andar|pavimento)\b", low):
                        floor_num = val
                        floor_lbl = f"{val}º andar"
                        break

            if floor_num is None and is_vertical:
                m_unit = re.search(
                    r"\b(?:apto\.?|apartamento|apt\.?|unid\.?|unidade)\s*(?:n[°ºo.]?\s*)?(\d{2,4})\b",
                    low,
                )
                if m_unit:
                    digits = m_unit.group(1)
                    num = int(digits)
                    if len(digits) >= 3:
                        f = num // 100
                        u = num % 100
                        if 1 <= f <= 50 and 0 <= u <= 30:
                            floor_num = f
                            floor_lbl = f"{f}º andar (unid. {digits})"
                    elif len(digits) == 2:
                        f = num // 10
                        u = num % 10
                        if 1 <= f <= 9 and 1 <= u <= 8:
                            floor_num = f
                            floor_lbl = f"{f}º andar (unid. {digits})"

    return {
        "parking_spaces": pkg,
        "garage_area_m2": garage_area,
        "garage_size_category": garage_size_cat,
        "floor": floor_num,
        "floor_label": floor_lbl,
    }


def compute_hash(obj: dict[str, Any]) -> str:
    stable = {
        "source": obj.get("source"),
        "id": obj.get("source_property_id"),
        "min": obj.get("current_minimum_value"),
        "eval": obj.get("appraisal_value"),
        "disc": obj.get("discount_percentage"),
        "d1": obj.get("first_auction_date"),
        "d2": obj.get("second_auction_date"),
    }
    return hashlib.sha256(json.dumps(stable, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:32]


def parse_iso_dt(val: str | None) -> str | None:
    if not val:
        return None
    try:
        cleaned = val.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        dt.datetime.fromisoformat(cleaned)
        return val.strip()
    except Exception:
        return None


def _to_utc_dt(val: str | None) -> dt.datetime | None:
    if not val:
        return None
    try:
        cleaned = val.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        parsed = dt.datetime.fromisoformat(cleaned)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone(dt.timedelta(hours=-3)))
        return parsed.astimezone(dt.timezone.utc)
    except Exception:
        return None


def choose_active_auction_date(*candidates: str | None) -> str | None:
    """Seleciona a próxima data de leilão ativa (>= início do dia atual BRT) entre candidatas."""
    valid: list[tuple[str, dt.datetime]] = []
    for cand in candidates:
        if not cand:
            continue
        parsed = _to_utc_dt(cand)
        if parsed is not None:
            valid.append((cand, parsed))
    if not valid:
        return None

    brt = dt.timezone(dt.timedelta(hours=-3))
    now_brt = dt.datetime.now(brt)
    today_start_utc = now_brt.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(dt.timezone.utc)

    for raw, parsed in valid:
        if parsed >= today_start_utc:
            return raw

    return valid[-1][0]


# =====================================================================
# CONECTOR REAL: BRADESCO (API Vitrine Bradesco)
# =====================================================================
def fetch_bradesco_uf(uf: str) -> tuple[list[dict[str, Any]], bool]:
    uf_upper = uf.strip().upper()
    headers = {
        **BROWSER_HEADERS,
        "Accept": "application/json, text/plain, */*",
        "Origin": "https://vitrinebradesco.com.br",
        "Referer": "https://vitrinebradesco.com.br/",
    }

    items: list[dict[str, Any]] = []
    page = 1
    total_pages = 1
    completed_all_pages = True

    while page <= total_pages:
        url = f"https://api.vitrinebradesco.com.br/v1/auctions?type=realstate&ufs={uf_upper}&page={page}"
        page_ok = False
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=15) as resp:
                    if resp.status != 200:
                        raise RuntimeError(f"HTTP {resp.status}")
                    payload = json.loads(resp.read().decode("utf-8", errors="ignore"))
                    total_pages = int(payload.get("total_pages") or 1)
                    data = payload.get("data") or []
                    for item in data:
                        items.append(normalize_bradesco_item(item, uf_upper))
                    page_ok = True
                    break
            except Exception as exc:
                if attempt < 2:
                    time.sleep(1.0)
                else:
                    print(f"[BRADESCO {uf_upper} pág {page}] aviso: {exc}")
        if not page_ok:
            completed_all_pages = False
            break
        page += 1
        if page <= total_pages:
            time.sleep(0.25)

    return items, completed_all_pages


def normalize_bradesco_item(item: dict[str, Any], uf_fallback: str) -> dict[str, Any]:
    val1 = float(item.get("min_auction_value_1") or 0)
    val2 = float(item.get("min_auction_value_2") or 0)
    price_raw = float(item.get("price") or 0)
    final_val = float(item.get("final_auction_value") or 0)

    sale_val = val2 if val2 > 0 else (price_raw if price_raw > 0 else (val1 if val1 > 0 else final_val))
    appraisal_val = val1 if val1 > 0 else (final_val if final_val > 0 else sale_val)

    discount = 0.0
    if sale_val > 0 and appraisal_val > sale_val:
        discount = round(((appraisal_val - sale_val) / appraisal_val) * 100.0, 2)
    if discount >= 100 or discount < 0:
        discount = 0.0

    date1 = parse_iso_dt(item.get("date_auction_1"))
    date2 = parse_iso_dt(item.get("date_auction_2"))
    final_date = parse_iso_dt(item.get("final_date_auction"))
    raw_auction_date = parse_iso_dt(item.get("auction_date"))
    main_date = choose_active_auction_date(date1, date2, final_date, raw_auction_date)

    desc_text = item.get("description") or ""
    images = item.get("images") or []
    brd_code = ""
    m_cod = re.search(r"c[oó]d(?:\.|igo)?(?:\s+do\s+im[oó]vel)?\s*:?\s*(\d{3,8})", desc_text, re.IGNORECASE)
    if m_cod:
        brd_code = m_cod.group(1)
    if not brd_code and isinstance(images, list):
        for img in images:
            if isinstance(img, str):
                m_img = re.search(r"/([a-z0-9_-]+)/(\d{4,8})/", img, re.IGNORECASE)
                if m_img:
                    brd_code = m_img.group(2)
                    break
    if not brd_code and item.get("slug"):
        m_slug = re.search(r"-(\d{4,8})(?:_\d+)?$", str(item["slug"]))
        if m_slug:
            brd_code = m_slug.group(1)
    if not brd_code and item.get("guid"):
        brd_code = str(item["guid"]).split("-")[0].upper()

    prop_id = f"BRD-{brd_code or item.get('guid', 'IMOVEL')}"

    raw_name = item.get("name") or ""
    parts = re.split(r"\s*-\s*", raw_name)
    real_addr = " - ".join(parts[2:]).strip() if len(parts) >= 3 else ""
    neigh = (item.get("neighborhood") or "").strip()
    city = (item.get("city") or "").strip()
    state = (item.get("state") or uf_fallback).strip().upper()[:2]
    if not real_addr:
        real_addr = ", ".join([x for x in [neigh, city, state] if x])
    elif neigh and neigh.lower() not in real_addr.lower():
        real_addr = f"{real_addr}, {neigh}"

    can_finance = sale_val >= 100000
    max_inst = 360 if can_finance else 1
    min_down = round(sale_val * 0.20, 2) if can_finance else sale_val
    financed = max(0.0, sale_val - min_down)
    min_inst_val = round((financed / max_inst) + (financed * 0.0088), 2) if (can_finance and financed > 0) else 0.0

    images = images or (item.get("images") or [])
    photo = images[0] if isinstance(images, list) and images else None

    auct = item.get("auctioneer")
    auct_name = auct.get("name") if isinstance(auct, dict) else "Bradesco Leilões"

    is_af = item.get("realstate_auction_type") == "alienacao-fiduciaria"
    modality = "Leilão Extrajudicial — Alienação Fiduciária" if is_af else "Leilão Extrajudicial Bradesco"

    record = {
        "source": "BRADESCO",
        "source_property_id": prop_id,
        "title": raw_name or f"Imóvel Bradesco — {city}/{state}",
        "state": state,
        "city": city,
        "neighborhood": neigh or None,
        "address": real_addr,
        "property_type": item.get("category") or "Imóvel",
        "sale_value": sale_val if sale_val > 0 else None,
        "current_minimum_value": sale_val if sale_val > 0 else None,
        "appraisal_value": appraisal_val if appraisal_val > 0 else None,
        "first_auction_value": val1 if val1 > 0 else None,
        "second_auction_value": val2 if val2 > 0 else None,
        "discount_percentage": discount if discount > 0 else None,
        "calculated_discount_percentage": discount if discount > 0 else None,
        "accepts_financing": can_finance,
        "occupancy_status": "UNKNOWN",
        "description": re.sub(r"<[^>]*>", " ", desc_text).strip()[:2000] if desc_text else None,
        "sale_modality": modality,
        "source_url": f"https://vitrinebradesco.com.br/auctions/{item['slug']}" if item.get("slug") else f"https://vitrinebradesco.com.br/auctions?type=realstate&ufs={state}",
        "total_area": None,
        "private_area": None,
        "land_area": None,
        "bedrooms": None,
        "parking_spaces": None,
        "main_photo_url": photo,
        "first_auction_date": date1 or main_date,
        "second_auction_date": date2,
        "auction_date": main_date,
        "auctioneer": auct_name,
        "payment_conditions": (
            f"À vista ou Financiamento Bradesco em até {max_inst}x (entrada mín. 20%)."
            if can_finance
            else "Somente à vista (Bradesco financia a partir de R$ 100 mil)."
        ),
        "max_installments": max_inst,
        "min_down_payment": min_down,
        "min_installment_value": min_inst_val,
        "status": "ACTIVE",
        "source_generated_at": dt.date.today().isoformat(),
        "source_file_url": "https://api.vitrinebradesco.com.br/v1/auctions",
        "raw_list_data": item,
    }
    record["source_hash"] = compute_hash(record)
    return record


# =====================================================================
# CONECTOR REAL: CAIXA (Feed CSV Oficial ou Arquivo CSV Oficial)
# =====================================================================
def parse_caixa_csv_text(text: str, uf_default: str, source_file_url: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    lines = [l for l in text.splitlines() if l.strip()]
    gen_date: str | None = None
    header_idx = 0

    for idx, line in enumerate(lines[:10]):
        m_dt = re.search(r"(\d{2})/(\d{2})/(\d{4})", line)
        if m_dt and not gen_date:
            gen_date = f"{m_dt.group(3)}-{m_dt.group(2)}-{m_dt.group(1)}"
        low = line.lower()
        if "cidade" in low and ("preço" in low or "preco" in low):
            header_idx = idx
            break

    reader = csv.reader(lines[header_idx:], delimiter=";")
    headers = next(reader, None) or []
    h_low = [h.strip().lower() for h in headers]

    def find_col(terms: list[str], fallback: int) -> int:
        for i, h in enumerate(h_low):
            if any(t in h for t in terms):
                return i
        return fallback

    i_id = find_col(["imóvel", "imovel"], 0)
    i_uf = find_col(["uf"], 1)
    i_city = find_col(["cidade"], 2)
    i_neigh = find_col(["bairro"], 3)
    i_addr = find_col(["endereço", "endereco"], 4)
    i_price = find_col(["preço", "preco"], 5)
    i_eval = find_col(["avaliação", "avaliacao"], 6)
    i_disc = find_col(["desconto"], 7)
    i_fin = find_col(["financiamento"], 8)
    i_desc = find_col(["descrição", "descricao"], 9)
    i_mod = find_col(["modalidade"], 10)
    i_link = find_col(["link"], 11)

    rows: list[dict[str, Any]] = []
    invalid = 0

    for row in reader:
        if len(row) < 6:
            invalid += 1
            continue

        link = row[i_link].strip() if i_link < len(row) else ""
        hdn_id = extract_hdn_imovel(link)
        raw_id_digits = re.sub(r"\D", "", row[i_id]) if i_id < len(row) else ""
        prop_id = hdn_id or raw_id_digits
        if not prop_id:
            invalid += 1
            continue

        uf = (row[i_uf].strip() if i_uf < len(row) else uf_default).upper()[:2]
        city = row[i_city].strip() if i_city < len(row) else ""
        neigh = row[i_neigh].strip() if i_neigh < len(row) else ""
        addr = row[i_addr].strip() if i_addr < len(row) else ""
        sale_val = parse_br_number(row[i_price]) if i_price < len(row) else None
        eval_val = parse_br_number(row[i_eval]) if i_eval < len(row) else None
        disc_val = parse_br_number(row[i_disc]) if i_disc < len(row) else None

        if sale_val and eval_val and eval_val > sale_val and (disc_val is None or disc_val <= 0):
            disc_val = round(((eval_val - sale_val) / eval_val) * 100.0, 2)
        if disc_val is not None and (disc_val >= 100 or disc_val <= 0):
            disc_val = None

        fin_raw = (row[i_fin].strip().lower() if i_fin < len(row) else "")
        accepts_fin = True if fin_raw.startswith("s") else (False if fin_raw.startswith("n") else None)

        desc = row[i_desc].strip() if i_desc < len(row) else ""
        modality = row[i_mod].strip() if i_mod < len(row) else "Venda Direta Caixa"
        parsed_desc = parse_caixa_description(desc)

        if not link:
            link = f"https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnOrigem=index&hdnimovel={prop_id}"

        raw_dict = {headers[idx]: (row[idx].strip() if idx < len(row) else "") for idx in range(len(headers))}
        photo_url = f"https://venda-imoveis.caixa.gov.br/fotos/F{prop_id}21.jpg"

        record = {
            "source": "CAIXA",
            "source_property_id": prop_id,
            "title": f"{parsed_desc.get('property_type', 'Imóvel')} — {neigh or city}/{uf}",
            "state": uf,
            "city": city,
            "neighborhood": neigh or None,
            "address": addr or None,
            "property_type": parsed_desc.get("property_type") or "Imóvel",
            "sale_value": sale_val,
            "current_minimum_value": sale_val,
            "appraisal_value": eval_val,
            "first_auction_value": None,
            "second_auction_value": None,
            "discount_percentage": disc_val,
            "calculated_discount_percentage": disc_val,
            "accepts_financing": accepts_fin,
            "occupancy_status": "UNKNOWN",
            "description": desc or None,
            "sale_modality": modality,
            "source_url": link,
            "total_area": parsed_desc.get("total_area"),
            "private_area": parsed_desc.get("private_area"),
            "land_area": parsed_desc.get("land_area"),
            "bedrooms": parsed_desc.get("bedrooms"),
            "parking_spaces": parsed_desc.get("parking_spaces"),
            "main_photo_url": photo_url,
            "first_auction_date": None,
            "second_auction_date": None,
            "auction_date": None,
            "auctioneer": "Caixa Econômica Federal",
            "payment_conditions": None,
            "max_installments": 360 if accepts_fin else 1,
            "min_down_payment": round(sale_val * 0.05, 2) if (accepts_fin and sale_val) else sale_val,
            "min_installment_value": None,
            "status": "ACTIVE",
            "raw_list_data": raw_dict,
            "source_generated_at": gen_date,
            "source_file_url": source_file_url,
        }
        record["source_hash"] = compute_hash(record)
        rows.append(record)

    meta = {
        "source_generated_at": gen_date,
        "source_file_hash": hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()[:32],
        "total_rows": len(rows) + invalid,
        "valid_rows": len(rows),
        "invalid_rows": invalid,
    }
    return rows, meta


def fetch_caixa_uf(uf: str, csv_path: Path | None = None) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    uf_upper = uf.strip().upper()
    if csv_path and csv_path.exists():
        raw_bytes = csv_path.read_bytes()
        text = raw_bytes.decode("cp1252", errors="ignore")
        rows, meta = parse_caixa_csv_text(text, uf_upper, str(csv_path.name))
        return "OK", rows, meta

    url = f"https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_{uf_upper}.csv"
    try:
        # Envia exatamente os headers padrão do cliente HTTP (sem User-Agent Python-urllib/browser que dispara WAF)
        req = urllib.request.Request(url, headers={"User-Agent": "undici", "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw_bytes = resp.read()
            text = raw_bytes.decode("cp1252", errors="ignore")
            low = text.lower()
            if "captcha" in low or "radware" in low or "<html" in low[:200]:
                return "CAPTCHA_BLOCKED", [], {"error": "WAF/Radware CAPTCHA na origem"}
            rows, meta = parse_caixa_csv_text(text, uf_upper, url)
            if len(rows) == 0 and int(meta.get("total_rows", 0) or 0) == 0:
                return "WAF_BLOCKED", [], {"error": "CSV vazio ou bloqueio WAF na resposta da CAIXA"}
            return "OK", rows, meta
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403, 429):
            return "WAF_BLOCKED", [], {"error": f"HTTP {exc.code} (WAF/IP em nuvem bloqueado pela CAIXA)"}
        return "ERROR", [], {"error": f"HTTP {exc.code}: {exc.reason}"}
    except Exception as exc:
        return "ERROR", [], {"error": str(exc)}


# =====================================================================
# CONECTORES REAIS: MEGA LEILÕES E PORTAL ZUK (SANTANDER, ITAÚ, BB, JUDICIAIS)
# =====================================================================
def parse_br_datetime_to_iso(text: str | None) -> str | None:
    if not text:
        return None
    m = re.search(r"(\d{2})/(\d{2})/(\d{4})(?:[^\d]+(\d{2}):(\d{2}))?", text)
    if not m:
        return None
    day, month, year = m.group(1), m.group(2), m.group(3)
    hh = m.group(4) or "10"
    mm = m.group(5) or "00"
    return f"{year}-{month}-{day}T{hh}:{mm}:00-03:00"


def classify_source_from_text(text: str, is_judicial: bool, fallback_source: str) -> str:
    low = (text or "").lower()
    if "santander" in low:
        return "SANTANDER"
    if "itaú" in low or "itau" in low:
        return "ITAU"
    if "banco do brasil" in low or "bb" in re.findall(r"\bbb\b", low):
        return "BB"
    if "bradesco" in low:
        return "BRADESCO"
    if "caixa" in low or "cef" in re.findall(r"\bcef\b", low):
        return "CAIXA"
    if is_judicial:
        return "JUDICIAL"
    return fallback_source


def infer_property_type(text: str | None) -> str:
    low = (text or "").lower()
    if "apartamento" in low or "apto" in low:
        return "Apartamento"
    if "casa" in low or "sobrado" in low:
        return "Casa"
    if "terreno" in low or "lote" in low or "gleba" in low:
        return "Terreno"
    if "galpão" in low or "galpao" in low:
        return "Galpão"
    if "loja" in low:
        return "Loja"
    if "sala" in low or "conjunto" in low:
        return "Sala"
    if "comercial" in low or "industrial" in low or "prédio" in low or "predio" in low:
        return "Comercial"
    if "rural" in low or "fazenda" in low or "sítio" in low or "chácara" in low:
        return "Rural"
    return "Imóvel"


def strip_html_tags(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = re.sub(r"<[^>]+>", " ", raw)
    return re.sub(r"\s+", " ", html_lib.unescape(cleaned)).strip()


def fetch_mega_leiloes_uf(uf: str, max_pages: int = 20) -> tuple[list[dict[str, Any]], bool]:
    uf_upper = uf.strip().upper()
    uf_lower = uf_upper.lower()
    items: list[dict[str, Any]] = []
    page = 1
    total_pages = 1
    today_iso = dt.date.today().isoformat()
    completed_all_pages = True

    while page <= min(total_pages, max_pages):
        url = f"https://www.megaleiloes.com.br/imoveis/{uf_lower}?pagina={page}"
        html_text = ""
        page_ok = False
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={**BROWSER_HEADERS, "Accept": "text/html,application/xhtml+xml"})
                with urllib.request.urlopen(req, timeout=20) as resp:
                    if resp.status != 200:
                        raise RuntimeError(f"HTTP {resp.status}")
                    html_text = resp.read().decode("utf-8", errors="ignore")
                    page_ok = True
                    break
            except Exception as exc:
                if attempt < 2:
                    time.sleep(1.0)
                else:
                    print(f"[MEGA {uf_upper} pág {page}] aviso: {exc}")
        if not page_ok:
            completed_all_pages = False
            break

        if page == 1:
            m_last = re.search(r'pagina=(\d+)["\']\s+rel=["\']last["\']', html_text)
            if not m_last:
                m_last = re.search(r'rel=["\']last["\'][^>]+pagina=(\d+)', html_text)
            if m_last:
                total_pages = max(1, int(m_last.group(1)))

        blocks = re.split(r'<div[^>]+class="col-sm-6 col-md-4 col-lg-3"[^>]+data-key="(\d+)"[^>]*>', html_text)
        # re.split com grupo retorna [prefix, key1, block1, key2, block2, ...]
        for idx in range(1, len(blocks) - 1, 2):
            data_key = blocks[idx]
            card = blocks[idx + 1]

            m_title = re.search(r'<a[^>]+class="card-title"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)</a>', card)
            if not m_title:
                continue
            raw_url = html_lib.unescape(m_title.group(1)).split("?")[0]
            title = strip_html_tags(m_title.group(2))

            m_num = re.search(r'<div class="card-number[^"]*">([^<]+)</div>', card)
            card_num = strip_html_tags(m_num.group(1)) if m_num else data_key
            prop_id = f"MEGA-{card_num}"

            m_img = re.search(r'data-bg="([^"]+)"', card)
            photo_url = html_lib.unescape(m_img.group(1)) if m_img else None

            m_bank = re.search(r'bank_icons/leilao-banco-([^.]+)\.png', card)
            bank_hint = m_bank.group(1) if m_bank else ""

            m_mod = re.search(r'<div class="card-instance-title">\s*<a[^>]*>([^<]+)</a>', card)
            mod_label = strip_html_tags(m_mod.group(1)) if m_mod else "Extrajudicial"
            is_judicial = "judicial" in mod_label.lower() and "extra" not in mod_label.lower()

            source = classify_source_from_text(f"{bank_hint} {title}", is_judicial, "MEGA")

            m_loc = re.search(r'<a class="card-locality"[^>]*>([^<]+)</a>', card)
            loc_str = strip_html_tags(m_loc.group(1)) if m_loc else ""
            city = loc_str.split(",")[0].strip() if "," in loc_str else loc_str
            state = loc_str.split(",")[1].strip().upper()[:2] if "," in loc_str else uf_upper

            m_down = re.search(r'<div class="card-down">[\s\S]*?<span class="value">(\d+(?:[.,]\d+)?)%</span>', card)
            disc_val = parse_br_number(m_down.group(1)) if m_down else None

            m_card_price = re.search(r'<div class="card-price">([^<]+)</div>', card)
            card_price = parse_br_number(m_card_price.group(1)) if m_card_price else None

            inst_vals = [parse_br_number(v) for v in re.findall(r'<span class="card-instance-value">([^<]+)</span>', card)]
            inst_vals = [v for v in inst_vals if v and v > 0]
            first_val = inst_vals[0] if len(inst_vals) >= 1 else card_price
            second_val = inst_vals[1] if len(inst_vals) >= 2 else None

            m_d1 = re.search(r'<span class="card-first-instance-date">([\s\S]*?)</span>', card)
            m_d2 = re.search(r'<span class="card-second-instance-date">([\s\S]*?)</span>', card)
            d1_iso = parse_br_datetime_to_iso(strip_html_tags(m_d1.group(1))) if m_d1 else None
            d2_iso = parse_br_datetime_to_iso(strip_html_tags(m_d2.group(1))) if m_d2 else None

            sale_val = second_val or first_val or card_price
            appraisal_val = first_val
            if sale_val and appraisal_val and appraisal_val <= sale_val and disc_val and 0 < disc_val < 99:
                appraisal_val = round(sale_val / (1 - disc_val / 100.0), 2)
            elif sale_val and not appraisal_val and disc_val and 0 < disc_val < 99:
                appraisal_val = round(sale_val / (1 - disc_val / 100.0), 2)

            if sale_val and appraisal_val and appraisal_val > sale_val and not disc_val:
                disc_val = round(((appraisal_val - sale_val) / appraisal_val) * 100.0, 2)

            m_area = re.search(r'(\d+(?:[.,]\d+)?)\s*m²', title, re.IGNORECASE)
            area_val = parse_br_number(m_area.group(1)) if m_area else None
            m_vagas = re.search(r'(\d+)\s*vaga', title, re.IGNORECASE)
            vagas_val = int(m_vagas.group(1)) if m_vagas else None

            modality = f"Leilão {mod_label} (Mega Leilões)"
            record = {
                "source": source,
                "source_property_id": prop_id,
                "title": title,
                "state": state,
                "city": city,
                "neighborhood": None,
                "address": title,
                "property_type": infer_property_type(title),
                "sale_value": sale_val,
                "current_minimum_value": sale_val,
                "appraisal_value": appraisal_val,
                "first_auction_value": first_val,
                "second_auction_value": second_val,
                "discount_percentage": disc_val if (disc_val and 0 < disc_val < 100) else None,
                "calculated_discount_percentage": disc_val if (disc_val and 0 < disc_val < 100) else None,
                "accepts_financing": None,
                "occupancy_status": "UNKNOWN",
                "description": f"{title} — {modality}. Comitente/Origem: {bank_hint or source}.",
                "sale_modality": modality,
                "source_url": raw_url,
                "total_area": area_val,
                "private_area": area_val,
                "land_area": None,
                "bedrooms": None,
                "parking_spaces": vagas_val,
                "main_photo_url": photo_url,
                "first_auction_date": d1_iso,
                "second_auction_date": d2_iso,
                "auction_date": choose_active_auction_date(d1_iso, d2_iso),
                "auctioneer": "Mega Leilões",
                "payment_conditions": None,
                "max_installments": None,
                "min_down_payment": None,
                "min_installment_value": None,
                "status": "ACTIVE",
                "source_generated_at": today_iso,
                "source_file_url": url,
                "raw_list_data": {"auctioneer": "Mega Leilões", "bank_hint": bank_hint, "card_number": card_num},
            }
            record["source_hash"] = compute_hash(record)
            items.append(record)

        page += 1
        if page <= min(total_pages, max_pages):
            time.sleep(0.25)

    if total_pages > max_pages:
        completed_all_pages = False
    return items, completed_all_pages


def _parse_zuk_cards(html_text: str, uf_upper: str, source_file_url: str, today_iso: str) -> list[dict[str, Any]]:
    blocks = html_text.split('class="card-property card_lotes_div"')
    items: list[dict[str, Any]] = []

    for card in blocks[1:]:
        m_link = re.search(r'<a[^>]+href="(https://www\.portalzuk\.com\.br/imovel/[^"]+)"[^>]*title="([^"]*)"', card)
        if not m_link:
            m_link = re.search(r'<a[^>]+href="(https://www\.portalzuk\.com\.br/imovel/[^"]+)"', card)
        if not m_link:
            continue

        item_url = html_lib.unescape(m_link.group(1)).split("?")[0]
        title_attr = html_lib.unescape(m_link.group(2)) if m_link.lastindex and m_link.lastindex >= 2 else ""

        m_id = re.search(r'-(\d+)$', item_url)
        if not m_id:
            m_id = re.search(r'id="(\d+)"', card)
        lot_id = m_id.group(1) if m_id else hashlib.md5(item_url.encode("utf-8")).hexdigest()[:10]
        prop_id = f"ZUK-{lot_id}"

        m_img = re.search(r'<img[^>]+src="(https://imagens\.portalzuk\.com\.br/[^"]+)"', card)
        photo_url = html_lib.unescape(m_img.group(1)) if m_img else None

        m_type = re.search(r'<span class="card-property-price-lote">([^<]+)</span>', card)
        raw_type = strip_html_tags(m_type.group(1)) if m_type else "Imóvel"

        m_addr_block = re.search(r'<address class="card-property-address">([\s\S]*?)</address>', card)
        city, state, neigh, street = "", uf_upper, None, None
        if m_addr_block:
            addr_blk = m_addr_block.group(1)
            m_city_st = re.search(r'<a[^>]*>([^<]+)</a>\s*(?:-\s*([^<]+))?</span>', addr_blk)
            if m_city_st:
                city_st = strip_html_tags(m_city_st.group(1))
                if "/" in city_st:
                    city = city_st.split("/")[0].strip()
                    state = city_st.split("/")[1].strip().upper()[:2]
                else:
                    city = city_st
                if m_city_st.group(2):
                    neigh = strip_html_tags(m_city_st.group(2))
            spans = re.findall(r'<span[^>]*>([\s\S]*?)</span>', addr_blk)
            if spans:
                last_span = strip_html_tags(spans[-1])
                if last_span and city not in last_span:
                    street = last_span

        m_area = re.search(r'<span class="card-property-info-label">([^<]+)</span>', card)
        area_val = None
        if m_area:
            m_a_num = re.search(r'([\d.,]+)\s*m²', m_area.group(1))
            if m_a_num:
                area_val = parse_br_number(m_a_num.group(1))

        # Preços, descontos e datas das praças (HTML do Zuk frequentemente omite </span> no 2º leilão)
        price_matches = re.findall(
            r'<span class="card-property-price-value">R\$\s*([\d.,]+)(?:[\s\S]*?<span class="card-property-price-percent">[\s\S]*?(\d+)[\s\S]*?</span>)?',
            card,
        )
        parsed_prices = [(parse_br_number(p), parse_br_number(d) if d else None) for p, d in price_matches]
        parsed_prices = [(p, d) for p, d in parsed_prices if p and p > 0]

        first_val = parsed_prices[0][0] if len(parsed_prices) >= 1 else None
        second_val = parsed_prices[1][0] if len(parsed_prices) >= 2 else None
        sale_val = second_val or first_val

        discounts = [d for _, d in parsed_prices if d and 0 < d < 100]
        disc_val = discounts[-1] if discounts else None

        appraisal_val = first_val
        if sale_val and appraisal_val and appraisal_val <= sale_val and disc_val and 0 < disc_val < 99:
            appraisal_val = round(sale_val / (1 - disc_val / 100.0), 2)

        date_matches = re.findall(r'<span class="card-property-price-data">([^<]+)', card)
        d1_iso = parse_br_datetime_to_iso(date_matches[0]) if len(date_matches) >= 1 else None
        d2_iso = parse_br_datetime_to_iso(date_matches[1]) if len(date_matches) >= 2 else None

        is_judicial = "judicial" in (title_attr + " " + item_url).lower() and "extrajudicial" not in (title_attr + " " + item_url).lower()
        source = classify_source_from_text(title_attr, is_judicial, "ZUK")

        clean_title = f"{raw_type} — {street or neigh or city}, {city}/{state}".strip(" —,")
        if title_attr and "|" in title_attr:
            comitente_part = title_attr.split("|")[0].replace("em leilão -", "").strip()
        else:
            comitente_part = title_attr or "Portal Zuk"

        record = {
            "source": source,
            "source_property_id": prop_id,
            "title": clean_title,
            "state": state,
            "city": city,
            "neighborhood": neigh,
            "address": street or neigh or f"{city}/{state}",
            "property_type": infer_property_type(raw_type),
            "sale_value": sale_val,
            "current_minimum_value": sale_val,
            "appraisal_value": appraisal_val,
            "first_auction_value": first_val,
            "second_auction_value": second_val,
            "discount_percentage": disc_val,
            "calculated_discount_percentage": disc_val,
            "accepts_financing": None,
            "occupancy_status": "UNKNOWN",
            "description": f"{comitente_part} (Portal Zuk)".strip(),
            "sale_modality": "Leilão Judicial (Portal Zuk)" if is_judicial else "Leilão Extrajudicial (Portal Zuk)",
            "source_url": item_url,
            "total_area": area_val,
            "private_area": area_val,
            "land_area": None,
            "bedrooms": None,
            "parking_spaces": None,
            "main_photo_url": photo_url,
            "first_auction_date": d1_iso,
            "second_auction_date": d2_iso,
            "auction_date": choose_active_auction_date(d1_iso, d2_iso),
            "auctioneer": "Portal Zuk",
            "payment_conditions": None,
            "max_installments": None,
            "min_down_payment": None,
            "min_installment_value": None,
            "status": "ACTIVE",
            "source_generated_at": today_iso,
            "source_file_url": source_file_url,
            "raw_list_data": {"auctioneer": "Portal Zuk", "title_attr": title_attr},
        }
        record["source_hash"] = compute_hash(record)
        items.append(record)

    return items


def fetch_portal_zuk_uf(uf: str, max_items: int = 450) -> tuple[list[dict[str, Any]], bool]:
    uf_upper = uf.strip().upper()
    url = f"https://www.portalzuk.com.br/leilao-de-imoveis/u/todos-imoveis/{uf_upper.lower()}"
    today_iso = dt.date.today().isoformat()

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    try:
        req = urllib.request.Request(url, headers={**BROWSER_HEADERS, "Accept": "text/html,application/xhtml+xml"})
        with opener.open(req, timeout=20) as resp:
            if resp.status != 200:
                return [], False
            html_text = resp.read().decode("utf-8", errors="ignore")
    except Exception as exc:
        print(f"[ZUK {uf_upper}] aviso: {exc}")
        return [], False

    items_by_id: dict[str, dict[str, Any]] = {}
    first_page_items = _parse_zuk_cards(html_text, uf_upper, url, today_iso)
    for it in first_page_items:
        items_by_id[it["source_property_id"]] = it

    m_clo = re.search(r'_clo\s*=\s*Number\(\s*["\'](\d+)["\']\s*\)', html_text)
    if not m_clo:
        m_clo = re.search(r'_clo\s*=\s*(\d+)', html_text)
    total_clo = int(m_clo.group(1)) if m_clo else len(first_page_items)

    m_zuk_cnt = re.search(r'count_lotes_zuk\s*=\s*["\']?(\d+)', html_text)
    count_zuk = int(m_zuk_cnt.group(1)) if m_zuk_cnt else len(first_page_items)

    m_tok = re.search(r'name="_token"\s+value="([^"]+)"', html_text)
    if not m_tok:
        m_tok = re.search(r'<meta[^>]+name="csrf-token"[^>]+content="([^"]+)"', html_text)
    csrf_token = m_tok.group(1) if m_tok else ""

    completed_all = True
    target_limit = min(total_clo, max_items) if total_clo > 0 else len(first_page_items)

    if csrf_token and len(items_by_id) < target_limit and len(first_page_items) > 0:
        loaded_dom_count = len(first_page_items)
        parceiro_div_count = html_text.count('id="list-items-parceiro-carregar-mais"')
        for _ in range(20):
            if len(items_by_id) >= target_limit:
                break
            form_data = urllib.parse.urlencode({
                "limit": loaded_dom_count,
                "count_imovel_zuk": count_zuk,
                "path": url,
                "order": "relevancia",
                "div_parceiro_count": parceiro_div_count,
                "_token": csrf_token,
            }).encode("utf-8")

            post_headers = {
                **BROWSER_HEADERS,
                "Accept": "*/*",
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "Origin": "https://www.portalzuk.com.br",
                "Referer": url,
                "X-Requested-With": "XMLHttpRequest",
            }
            try:
                post_req = urllib.request.Request(
                    "https://www.portalzuk.com.br/leilao-de-imoveis/mais",
                    data=form_data,
                    headers=post_headers,
                    method="POST",
                )
                with opener.open(post_req, timeout=20) as p_resp:
                    if p_resp.status != 200:
                        completed_all = False
                        break
                    chunk_html = p_resp.read().decode("utf-8", errors="ignore")
            except Exception as exc:
                print(f"[ZUK {uf_upper} mais limit={loaded_dom_count}] aviso: {exc}")
                completed_all = False
                break

            new_cards = _parse_zuk_cards(chunk_html, uf_upper, url, today_iso)
            if not new_cards:
                break

            added_new = 0
            for it in new_cards:
                if it["source_property_id"] not in items_by_id:
                    items_by_id[it["source_property_id"]] = it
                    added_new += 1

            loaded_dom_count += len(new_cards)
            parceiro_div_count += chunk_html.count('id="list-items-parceiro-carregar-mais"')
            if added_new == 0:
                break
            time.sleep(0.25)

    if total_clo > max_items and len(items_by_id) < total_clo:
        completed_all = False

    return list(items_by_id.values()), completed_all


def reconcile_auctioneer_uf(conn, id_prefix: str, uf: str, active_ids: set[str]) -> int:
    if not active_ids:
        return 0
    cur = conn.cursor()
    cur.execute(
        """
        UPDATE public.properties
        SET status = 'POSSIBLY_REMOVED', updated_at = NOW()
        WHERE source_property_id LIKE %s
          AND state = %s
          AND status = 'ACTIVE'
          AND NOT (source_property_id = ANY(%s));
        """,
        (f"{id_prefix}%", uf.upper(), list(active_ids)),
    )
    removed = cur.rowcount
    conn.commit()
    return removed


# =====================================================================
# PERSISTÊNCIA EM LOTE NO SUPABASE
# =====================================================================
UPSERT_COLUMNS = [
    "source", "source_property_id", "title", "state", "city", "neighborhood", "address",
    "property_type", "sale_value", "current_minimum_value", "appraisal_value",
    "first_auction_value", "second_auction_value", "discount_percentage",
    "calculated_discount_percentage", "accepts_financing", "occupancy_status",
    "description", "sale_modality", "source_url", "total_area", "private_area",
    "land_area", "bedrooms", "parking_spaces", "garage_area_m2", "garage_size_category",
    "floor", "floor_label", "main_photo_url",
    "first_auction_date", "second_auction_date", "auction_date", "auctioneer",
    "payment_conditions", "max_installments", "min_down_payment", "min_installment_value",
    "status", "source_hash", "source_generated_at", "source_file_url", "raw_list_data",
]

MATRICULA_PROTECTED_COLS = {"parking_spaces", "garage_area_m2", "garage_size_category", "floor", "floor_label"}


def upsert_properties_batch(conn, rows: list[dict[str, Any]], batch_size: int = 250) -> int:
    if not rows:
        return 0

    # Deduplica por (source, source_property_id) e enriquece andar/garagem antes do UPSERT
    dedup: dict[tuple[str, str], dict[str, Any]] = {}
    for r in rows:
        gf = extract_floor_and_garage_metadata(
            r.get("property_type"),
            r.get("address"),
            r.get("title"),
            r.get("description"),
            r.get("parking_spaces"),
        )
        enriched = dict(r)
        enriched["parking_spaces"] = gf["parking_spaces"]
        enriched["garage_area_m2"] = r.get("garage_area_m2") if r.get("garage_area_m2") is not None else gf["garage_area_m2"]
        enriched["garage_size_category"] = r.get("garage_size_category") or gf["garage_size_category"]
        enriched["floor"] = r.get("floor") if r.get("floor") is not None else gf["floor"]
        enriched["floor_label"] = r.get("floor_label") or gf["floor_label"]
        dedup[(r["source"], str(r["source_property_id"]))] = enriched
    unique_rows = list(dedup.values())

    cols_sql = ", ".join(UPSERT_COLUMNS)
    assignments = []
    for col in UPSERT_COLUMNS:
        if col in ("source", "source_property_id"):
            continue
        if col in MATRICULA_PROTECTED_COLS:
            assignments.append(
                f"{col} = CASE WHEN public.properties.matricula_analyzed_at IS NOT NULL THEN public.properties.{col} ELSE COALESCE(EXCLUDED.{col}, public.properties.{col}) END"
            )
        else:
            assignments.append(f"{col} = EXCLUDED.{col}")
    update_assignments = ", ".join(assignments)
    sql = f"""
        INSERT INTO public.properties ({cols_sql})
        VALUES %s
        ON CONFLICT (source, source_property_id) DO UPDATE SET
            {update_assignments},
            last_seen_at = NOW(),
            updated_at = NOW();
    """

    cur = conn.cursor()
    total_written = 0
    for i in range(0, len(unique_rows), batch_size):
        chunk = unique_rows[i:i + batch_size]
        values = []
        for r in chunk:
            tup = []
            for col in UPSERT_COLUMNS:
                val = r.get(col)
                if col == "raw_list_data" and val is not None:
                    tup.append(json.dumps(val, ensure_ascii=False))
                else:
                    tup.append(val)
            values.append(tuple(tup))
        psycopg2.extras.execute_values(cur, sql, values, page_size=batch_size)
        total_written += len(chunk)

    conn.commit()
    return total_written


def _strip_accents_lower(text: str | None) -> str:
    if not text:
        return ""
    nfkd = unicodedata.normalize("NFKD", str(text).strip())
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch)).lower()


def _aggregator_priority(spid: str) -> tuple[int, str]:
    s = str(spid or "")
    if s.startswith("BRD-"):
        return (0, s)
    if s.startswith("ZUK-"):
        return (1, s)
    if s.startswith("MEGA-"):
        return (2, s)
    return (3, s)


def _aggregator_kind(spid: str) -> str:
    s = str(spid or "")
    if s.startswith("BRD-"):
        return "BRD"
    if s.startswith("ZUK-"):
        return "ZUK"
    if s.startswith("MEGA-"):
        return "MEGA"
    return "OTHER"


def deduplicate_cross_aggregator_active(conn) -> int:
    """
    Remove duplicidade cruzada entre a Vitrine oficial (ex: BRD-...) e leiloeiros (MEGA-... / ZUK-...)
    mantendo o registro de maior prioridade (BRD > ZUK > MEGA) e preservando area/vagas se faltarem.
    """
    cur = conn.cursor()
    cur.execute(
        """
        SELECT id, source, source_property_id, state, city,
               current_minimum_value, appraisal_value,
               private_area, total_area, parking_spaces
        FROM public.properties
        WHERE status = 'ACTIVE'
          AND source <> 'CAIXA'
          AND current_minimum_value > 0
          AND appraisal_value > 0;
        """
    )
    groups: dict[tuple[Any, ...], list[tuple[Any, ...]]] = {}
    for row in cur.fetchall():
        _, source, _, state, city, min_val, eval_val, _, _, _ = row
        key = (
            str(source or "").upper(),
            str(state or "").upper(),
            _strip_accents_lower(city),
            round(float(min_val) / 10.0),
            round(float(eval_val) / 10.0),
        )
        groups.setdefault(key, []).append(row)

    dup_ids: list[str] = []
    for items in groups.values():
        if len(items) <= 1:
            continue
        kinds = {_aggregator_kind(it[2]) for it in items}
        if len(kinds) <= 1:
            continue

        items_sorted = sorted(items, key=lambda it: _aggregator_priority(it[2]))
        winner = items_sorted[0]
        w_id, _, _, _, _, _, _, w_priv, w_tot, w_park = winner

        best_priv = w_priv
        best_tot = w_tot
        best_park = w_park
        for loser in items_sorted[1:]:
            if best_priv is None and loser[7] is not None:
                best_priv = loser[7]
            if best_tot is None and loser[8] is not None:
                best_tot = loser[8]
            if best_park is None and loser[9] is not None:
                best_park = loser[9]
            dup_ids.append(str(loser[0]))

        if (best_priv != w_priv) or (best_tot != w_tot) or (best_park != w_park):
            cur.execute(
                """
                UPDATE public.properties
                SET private_area = COALESCE(private_area, %s),
                    total_area = COALESCE(total_area, %s),
                    parking_spaces = COALESCE(parking_spaces, %s),
                    updated_at = NOW()
                WHERE id = %s;
                """,
                (best_priv, best_tot, best_park, str(w_id)),
            )

    if dup_ids:
        cur.execute(
            """
            UPDATE public.properties
            SET status = 'DUPLICATE', updated_at = NOW()
            WHERE id = ANY(%s::uuid[]);
            """,
            (dup_ids,),
        )
    conn.commit()
    return len(dup_ids)


def reconcile_source_uf(conn, source: str, uf: str, active_ids: set[str]) -> int:
    if not active_ids:
        return 0
    cur = conn.cursor()
    cur.execute(
        """
        UPDATE public.properties
        SET status = 'POSSIBLY_REMOVED', updated_at = NOW()
        WHERE source = %s
          AND state = %s
          AND status = 'ACTIVE'
          AND NOT (source_property_id = ANY(%s));
        """,
        (source, uf.upper(), list(active_ids)),
    )
    removed = cur.rowcount
    conn.commit()
    return removed


def expire_past_auctions(conn, grace_days: int = 2) -> int:
    """Marca como POSSIBLY_REMOVED leilões não-CAIXA cuja última data de praça expirou além do prazo de tolerância."""
    cur = conn.cursor()
    cur.execute(
        """
        UPDATE public.properties
        SET status = 'POSSIBLY_REMOVED', updated_at = NOW()
        WHERE status = 'ACTIVE'
          AND source <> 'CAIXA'
          AND COALESCE(second_auction_date, auction_date, first_auction_date) IS NOT NULL
          AND GREATEST(
                COALESCE(first_auction_date, '-infinity'::timestamptz),
                COALESCE(second_auction_date, '-infinity'::timestamptz),
                COALESCE(auction_date, '-infinity'::timestamptz)
              ) < NOW() - (%s || ' days')::interval;
        """,
        (str(grace_days),),
    )
    expired = cur.rowcount
    conn.commit()
    return expired


def log_import_run(conn, uf: str, status: str, meta: dict[str, Any], written: int, removed: int, elapsed: float, filename: str):
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO public.caixa_imports (
            uf, source_generated_at, source_file_hash, filename, status,
            total_rows, valid_rows, invalid_rows, inserted, updated,
            possibly_removed, execution_time_seconds
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
        """,
        (
            uf,
            meta.get("source_generated_at"),
            meta.get("source_file_hash"),
            filename,
            status,
            meta.get("total_rows", written),
            meta.get("valid_rows", written),
            meta.get("invalid_rows", 0),
            written,
            0,
            removed,
            round(elapsed, 2),
        ),
    )
    conn.commit()


def main() -> int:
    parser = argparse.ArgumentParser(description="Sincronização real multi-bancos para o Supabase.")
    parser.add_argument("--banks", default="bradesco,caixa,mega,zuk", help="Fontes separadas por vírgula (ex: bradesco,caixa,mega,zuk)")
    parser.add_argument("--ufs", default="SP,RJ,MG,PR,RS,SC", help="UFs separadas por vírgula")
    parser.add_argument("--caixa-csv", default=None, help="Caminho opcional para CSV oficial da Caixa (ex: public/Lista_imoveis_SP.csv)")
    parser.add_argument("--run-radar", action="store_true", help="Executa o Radar IA após sincronizar")
    args = parser.parse_args()

    banks = [b.strip().lower() for b in args.banks.split(",") if b.strip()]
    ufs = [u.strip().upper() for u in args.ufs.split(",") if u.strip()]
    caixa_csv_path = Path(args.caixa_csv) if args.caixa_csv else None

    conn = get_pg_connection()
    grand_total = 0

    try:
        if "bradesco" in banks:
            for uf in ufs:
                t0 = time.time()
                rows, completed = fetch_bradesco_uf(uf)
                if rows:
                    written = upsert_properties_batch(conn, rows)
                    removed = reconcile_auctioneer_uf(conn, "BRD-", uf, {r["source_property_id"] for r in rows}) if completed else 0
                    grand_total += written
                    print(f"[BRADESCO {uf}] {written} imóveis sincronizados (removidos: {removed}{'' if completed else ', parcial'}) em {time.time() - t0:.1f}s")
                else:
                    print(f"[BRADESCO {uf}] 0 leilões ativos no momento.")

        if "caixa" in banks:
            for idx_uf, uf in enumerate(ufs):
                t0 = time.time()
                use_csv = None
                if caixa_csv_path:
                    if caixa_csv_path.is_dir():
                        candidate = caixa_csv_path / f"Lista_imoveis_{uf}.csv"
                        if candidate.exists():
                            use_csv = candidate
                    elif len(ufs) == 1 or f"_{uf}." in caixa_csv_path.name.upper():
                        use_csv = caixa_csv_path
                status, rows, meta = fetch_caixa_uf(uf, use_csv)
                if status == "OK" and rows:
                    written = upsert_properties_batch(conn, rows)
                    removed = reconcile_source_uf(conn, "CAIXA", uf, {r["source_property_id"] for r in rows})
                    log_import_run(conn, uf, "SUCCESS", meta, written, removed, time.time() - t0, str(use_csv.name if use_csv else f"Lista_imoveis_{uf}.csv"))
                    grand_total += written
                    print(f"[CAIXA {uf}] {written} imóveis sincronizados (removidos: {removed}) em {time.time() - t0:.1f}s")
                else:
                    log_import_run(conn, uf, status, meta, 0, 0, time.time() - t0, f"Lista_imoveis_{uf}.csv")
                    print(f"[CAIXA {uf}] {status}: {meta.get('error', 'sem registros')}")
                if idx_uf < len(ufs) - 1:
                    time.sleep(1.5)

        if "mega" in banks:
            for uf in ufs:
                t0 = time.time()
                rows, completed = fetch_mega_leiloes_uf(uf)
                if rows:
                    written = upsert_properties_batch(conn, rows)
                    removed = reconcile_auctioneer_uf(conn, "MEGA-", uf, {r["source_property_id"] for r in rows}) if completed else 0
                    grand_total += written
                    print(f"[MEGA LEILÕES {uf}] {written} imóveis sincronizados (removidos: {removed}{'' if completed else ', parcial'}) em {time.time() - t0:.1f}s")
                else:
                    print(f"[MEGA LEILÕES {uf}] 0 lotes encontrados.")

        if "zuk" in banks:
            for uf in ufs:
                t0 = time.time()
                rows, completed = fetch_portal_zuk_uf(uf)
                if rows:
                    written = upsert_properties_batch(conn, rows)
                    removed = reconcile_auctioneer_uf(conn, "ZUK-", uf, {r["source_property_id"] for r in rows}) if completed else 0
                    grand_total += written
                    print(f"[PORTAL ZUK {uf}] {written} imóveis sincronizados (removidos: {removed}{'' if completed else ', parcial'}) em {time.time() - t0:.1f}s")
                else:
                    print(f"[PORTAL ZUK {uf}] 0 lotes encontrados.")

        expired_removed = expire_past_auctions(conn, grace_days=2)
        print(f"[EXPIRAÇÃO] {expired_removed} leilão(ões) vencido(s) (>2 dias) marcado(s) como POSSIBLY_REMOVED.")
        dedup_removed = deduplicate_cross_aggregator_active(conn)
        print(f"[DEDUP CRUZADA] {dedup_removed} registro(s) duplicado(s) entre Vitrine/Leiloeiros marcados como DUPLICATE.")
        print(f"[SYNC FINALIZADO] Total sincronizado nesta execução: {grand_total} imóveis reais.")
    finally:
        conn.close()

    if args.run_radar:
        sys.path.insert(0, str(BASE_DIR / "scripts"))
        from run_radar_matcher import run_radar_matcher
        run_radar_matcher(dry_run=False)

    return 0


if __name__ == "__main__":
    sys.exit(main())
