"""Prepare the database: schema, sample data, search index. Safe to run every time.

docker compose runs this once before the API starts. Each step is skipped when its
result is already there, so a restart keeps your investigations and takes seconds.

    PYTHONPATH=api:. python scripts/setup_db.py
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import psycopg
from pgvector.psycopg import register_vector

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "api")]

from incidentiq.config import get_settings  # noqa: E402
from incidentiq.rag import indexer  # noqa: E402

from seeds import generate  # noqa: E402


def main() -> int:
    subprocess.run([sys.executable, str(ROOT / "scripts" / "migrate.py")], check=True, cwd=ROOT)
    with psycopg.connect(get_settings().database_url, autocommit=False) as conn:
        if conn.execute("SELECT count(*) FROM services").fetchone()[0] == 0:
            print("loading the sample services, incidents, logs and metrics ...", flush=True)
            generate.load(conn, force=False)
            conn.commit()
        unembedded = conn.execute(
            "SELECT count(*) = 0 OR bool_or(embedding IS NULL) FROM chunks").fetchone()[0]
        if unembedded:
            print("building the search index ...", flush=True)
            register_vector(conn)
            indexer.index(conn)
            conn.commit()
    print("database ready", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
