"""Read-only view of evaluation results written by `python -m evals.run`.

The dashboard shows what the harness measured and how much to trust it. A run in
which most scenarios died with a harness error (for example, the database was
down) measures the infrastructure, not the agent, so each run reports
`harness_errors` and the UI marks such runs invalid instead of showing their
completion rate as if it meant something.
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, status

from incidentiq.api.auth import Viewer

router = APIRouter(prefix="/evals", tags=["evals"])

RESULTS = Path(__file__).resolve().parents[3] / "evals" / "results"
# The run docs/EVALS.md publishes. Newer `run_*.json` files are local and not committed.
PUBLISHED = RESULTS / "phase4" / "m4.json"


def _load(path: Path) -> dict[str, Any]:
    d = json.loads(path.read_text())
    rows = d.get("results", [])
    errors = sum(1 for r in rows if r.get("error"))
    kinds: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        kinds[r["kind"]].append(r)
    by_kind = [{
        "kind": k, "n": len(v),
        "task_success": round(sum(1 for r in v if r.get("task_success")) / len(v), 3),
        "median_latency_s": sorted(r["latency_s"] for r in v)[len(v) // 2],
    } for k, v in sorted(kinds.items())]
    return {
        "id": path.stem.removeprefix("run_"), "summary": d.get("summary", {}),
        "failure_analysis": d.get("failure_analysis", {}), "by_kind": by_kind,
        "failed": [{"query": r.get("query"), "why": r.get("failure_note") or "wrong answer"}
                   for r in rows if not r.get("task_success") and not r.get("error")],
        "n": len(rows), "harness_errors": errors,
        "valid": len(rows) > 0 and errors / len(rows) < 0.2,
    }


@router.get("/runs")
def runs(_: Viewer) -> list[dict[str, Any]]:
    out = []
    published = [PUBLISHED] if PUBLISHED.is_file() else []
    for p in [*sorted(RESULTS.glob("run_*.json"), reverse=True), *published]:
        r = _load(p)
        out.append({k: r[k] for k in ("id", "n", "harness_errors", "valid")} | {
            "model": r["summary"].get("model"),
            "task_completion": r["summary"].get("task_completion"),
            "generated_at": r["summary"].get("generated_at"),
            "failed": r["failed"]})
    return out


@router.get("/runs/{run_id}")
def run(run_id: str, _: Viewer) -> dict[str, Any]:
    p = RESULTS / f"run_{run_id}.json"
    if not p.is_file() or p.parent != RESULTS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"no eval run {run_id!r}")
    return _load(p)


@router.get("/calibration")
def calibration(_: Viewer) -> dict[str, Any]:
    files = sorted(RESULTS.glob("calibration_*.json"), reverse=True)
    for p in files:
        d = json.loads(p.read_text())
        if "kappa" in json.dumps(d).lower() and d.get("scored", d.get("kappa") is not None):
            return {"present": True, "id": p.stem, "data": d}
    return {"present": False}
