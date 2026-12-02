#!/usr/bin/env python3
"""
Backup, verificação e restauração local do banco Supabase (schema public).

Uso:
  python scripts/backup_supabase.py --mode full       # Backup completo (todas as tabelas)
  python scripts/backup_supabase.py --mode core       # Backup rápido apenas dos dados de negócio
  python scripts/backup_supabase.py --verify backups/arquivo.sql.gz
  python scripts/backup_supabase.py --restore backups/arquivo.sql.gz --confirm-restore
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

import psycopg2
from dotenv import load_dotenv
from psycopg2.extensions import AsIs
from psycopg2.extras import Json

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = REPO_ROOT / "backups"

# Tabelas de catálogo re-sincronizáveis que ficam fora do modo --mode core
CATALOG_HEAVY_TABLES = {
    "properties",
    "caixa_imports",
    "property_photos",
    "property_documents",
}


def resolve_db_url() -> str:
    load_dotenv(REPO_ROOT / ".env")
    url = (os.environ.get("DIRECT_URL") or os.environ.get("DATABASE_URL") or "").strip()
    if not url:
        raise RuntimeError(
            "Variável DIRECT_URL (ou DATABASE_URL) não encontrada no .env."
        )
    return url


def fetch_ordered_public_tables(cur) -> list[str]:
    """Retorna todas as tabelas de public em ordem topológica (pais antes de filhos)."""
    cur.execute(
        """
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        ORDER BY table_name
        """
    )
    all_tables = [r[0] for r in cur.fetchall()]
    table_set = set(all_tables)

    cur.execute(
        """
        SELECT DISTINCT
            tc.relname AS child_table,
            pc.relname AS parent_table
        FROM pg_constraint c
        JOIN pg_class tc ON tc.oid = c.conrelid
        JOIN pg_namespace tn ON tn.oid = tc.relnamespace
        JOIN pg_class pc ON pc.oid = c.confrelid
        JOIN pg_namespace pn ON pn.oid = pc.relnamespace
        WHERE c.contype = 'f'
          AND tn.nspname = 'public'
          AND pn.nspname = 'public'
        """
    )
    deps: dict[str, set[str]] = {t: set() for t in all_tables}
    for child, parent in cur.fetchall():
        if child in table_set and parent in table_set and child != parent:
            deps[child].add(parent)

    ordered: list[str] = []
    remaining = set(all_tables)
    while remaining:
        ready = sorted(t for t in remaining if not (deps[t] & remaining))
        if not ready:
            # Ciclo raro de FK: desempata alfabeticamente (replica role ignora FK na restauração)
            ready = [sorted(remaining)[0]]
        for t in ready:
            ordered.append(t)
            remaining.remove(t)
    return ordered


def fetch_table_columns(cur, table: str) -> list[tuple[str, str, str]]:
    """Retorna [(column_name, data_type, udt_name), ...] na ordem física."""
    cur.execute(
        """
        SELECT column_name, data_type, udt_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = %s
        ORDER BY ordinal_position
        """,
        (table,),
    )
    return [(r[0], r[1], r[2]) for r in cur.fetchall()]


def adapt_cell_value(val: Any, data_type: str, udt_name: str) -> Any:
    if val is None:
        return None
    if data_type in ("json", "jsonb"):
        return Json(val)
    if data_type == "ARRAY" and isinstance(val, list) and len(val) == 0:
        elem_type = udt_name[1:] if udt_name.startswith("_") else "text"
        return AsIs(f"ARRAY[]::{elem_type}[]")
    if isinstance(val, (dict, list)) and data_type != "ARRAY":
        return Json(val)
    return val


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def rotate_backups(out_dir: Path, mode: str, keep: int) -> int:
    if keep <= 0:
        return 0
    pattern = f"supabase_{mode}_*.sql.gz"
    files = sorted(out_dir.glob(pattern), key=lambda p: p.stat().st_mtime, reverse=True)
    removed = 0
    for old in files[keep:]:
        manifest = Path(str(old).replace(".sql.gz", ".manifest.json"))
        old.unlink(missing_ok=True)
        manifest.unlink(missing_ok=True)
        removed += 1
    return removed


def run_backup(mode: str, out_dir: Path, keep: int) -> int:
    db_url = resolve_db_url()
    out_dir.mkdir(parents=True, exist_ok=True)

    now = dt.datetime.now(dt.timezone.utc).astimezone()
    stamp = now.strftime("%Y%m%d_%H%M%S")
    sql_gz_path = out_dir / f"supabase_{mode}_{stamp}.sql.gz"
    manifest_path = out_dir / f"supabase_{mode}_{stamp}.manifest.json"

    conn = psycopg2.connect(db_url)
    conn.set_session(readonly=True, autocommit=False)

    table_counts: dict[str, int] = {}
    total_rows = 0
    uncompressed_bytes = 0

    try:
        meta_cur = conn.cursor()
        tables = fetch_ordered_public_tables(meta_cur)
        if mode == "core":
            tables = [t for t in tables if t not in CATALOG_HEAVY_TABLES]

        with gzip.open(sql_gz_path, "wb", compresslevel=6) as gz:
            def write_str(text: str) -> None:
                nonlocal uncompressed_bytes
                raw = text.encode("utf-8")
                gz.write(raw)
                uncompressed_bytes += len(raw)

            write_str(
                f"-- Backup local Supabase (schema public)\n"
                f"-- Modo: {mode}\n"
                f"-- Gerado em: {now.isoformat()}\n"
                f"BEGIN;\n"
                f"SET session_replication_role = 'replica';\n\n"
            )

            for table in tables:
                cols_info = fetch_table_columns(meta_cur, table)
                if not cols_info:
                    table_counts[table] = 0
                    continue

                col_names = [c[0] for c in cols_info]
                quoted_cols = ", ".join(f'"{c}"' for c in col_names)
                select_sql = f'SELECT {quoted_cols} FROM public."{table}"'
                placeholders = "(" + ", ".join(["%s"] * len(col_names)) + ")"

                row_count = 0
                stream_cur = conn.cursor(name=f"bak_{table}")
                stream_cur.itersize = 250
                stream_cur.execute(select_sql)

                write_str(f'-- Tabela: public."{table}"\n')

                while True:
                    batch = stream_cur.fetchmany(250)
                    if not batch:
                        break
                    tuple_literals: list[bytes] = []
                    for row in batch:
                        adapted = tuple(
                            adapt_cell_value(val, dtype, udt)
                            for val, (_, dtype, udt) in zip(row, cols_info)
                        )
                        tuple_literals.append(meta_cur.mogrify(placeholders, adapted))

                    insert_header = (
                        f'INSERT INTO public."{table}" ({quoted_cols}) VALUES\n  '
                    ).encode("utf-8")
                    insert_body = b",\n  ".join(tuple_literals)
                    insert_footer = b"\nON CONFLICT DO NOTHING;\n"
                    block = insert_header + insert_body + insert_footer
                    gz.write(block)
                    uncompressed_bytes += len(block)

                    row_count += len(batch)
                    total_rows += len(batch)

                stream_cur.close()
                table_counts[table] = row_count
                if row_count > 0:
                    write_str("\n")

            write_str(
                "SET session_replication_role = 'origin';\n"
                "COMMIT;\n"
            )
    finally:
        conn.close()

    compressed_bytes = sql_gz_path.stat().st_size
    checksum = sha256_file(sql_gz_path)

    manifest = {
        "generated_at": now.isoformat(),
        "mode": mode,
        "schema": "public",
        "file": sql_gz_path.name,
        "sha256": checksum,
        "compressed_bytes": compressed_bytes,
        "uncompressed_bytes": uncompressed_bytes,
        "tables_count": len(table_counts),
        "total_rows": total_rows,
        "tables": table_counts,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    removed = rotate_backups(out_dir, mode, keep)

    print(f"BACKUP_OK: {sql_gz_path}")
    print(f"MANIFEST:  {manifest_path}")
    print(f"TABLES:    {len(table_counts)} | ROWS: {total_rows}")
    print(
        f"SIZE:      {compressed_bytes / 1024 / 1024:.2f} MB compactado "
        f"({uncompressed_bytes / 1024 / 1024:.2f} MB SQL)"
    )
    print(f"SHA256:    {checksum}")
    if removed:
        print(f"ROTATED:   {removed} backup(s) antigo(s) removido(s)")
    return 0


def verify_backup(path: Path) -> int:
    if not path.exists():
        print(f"ERRO: Arquivo não encontrado: {path}", file=sys.stderr)
        return 1

    manifest_path = Path(str(path).replace(".sql.gz", ".manifest.json"))
    actual_sha = sha256_file(path)

    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        expected_sha = manifest.get("sha256")
        if expected_sha and expected_sha != actual_sha:
            print(
                f"ERRO: SHA-256 divergente! Esperado={expected_sha}, Atual={actual_sha}",
                file=sys.stderr,
            )
            return 1

    has_begin = False
    has_commit = False
    insert_statements = 0
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for i, line in enumerate(f):
            if i < 20 and line.strip() == "BEGIN;":
                has_begin = True
            if line.startswith("INSERT INTO public."):
                insert_statements += 1
            if line.strip() == "COMMIT;":
                has_commit = True

    if not has_begin or not has_commit:
        print("ERRO: Marcadores BEGIN;/COMMIT; ausentes no dump.", file=sys.stderr)
        return 1

    print(
        f"VERIFY_OK: {path.name} | SHA256={actual_sha} | "
        f"INSERT_BATCHES={insert_statements} | INTEGRIDADE=OK"
    )
    return 0


def restore_backup(path: Path, confirmed: bool) -> int:
    if not confirmed:
        print(
            "AVISO: Passe --confirm-restore para executar a restauração no banco Supabase.",
            file=sys.stderr,
        )
        return 2

    if verify_backup(path) != 0:
        return 1

    db_url = resolve_db_url()
    with gzip.open(path, "rt", encoding="utf-8") as f:
        sql_text = f.read()

    conn = psycopg2.connect(db_url)
    conn.autocommit = False
    try:
        cur = conn.cursor()
        cur.execute(sql_text)
        conn.commit()
        print(f"RESTORE_OK: Dados restaurados com sucesso a partir de {path.name}.")
        return 0
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Backup local seguro (compactado em .sql.gz) do banco Supabase."
    )
    parser.add_argument(
        "--mode",
        choices=["full", "core"],
        default="full",
        help="full = todas as tabelas; core = apenas tabelas de negócio (sem catálogo)",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_OUT_DIR,
        help="Pasta de destino dos backups (padrão: ./backups)",
    )
    parser.add_argument(
        "--keep",
        type=int,
        default=10,
        help="Quantidade máxima de backups mantidos por modo (rotação automática)",
    )
    parser.add_argument(
        "--verify",
        type=Path,
        default=None,
        help="Verifica integridade de um backup .sql.gz existente",
    )
    parser.add_argument(
        "--restore",
        type=Path,
        default=None,
        help="Restaura um backup .sql.gz no banco Supabase",
    )
    parser.add_argument(
        "--confirm-restore",
        action="store_true",
        help="Confirmação obrigatória para executar --restore",
    )

    args = parser.parse_args()

    if args.verify:
        return verify_backup(args.verify)
    if args.restore:
        return restore_backup(args.restore, args.confirm_restore)
    return run_backup(args.mode, args.out_dir, args.keep)


if __name__ == "__main__":
    raise SystemExit(main())
