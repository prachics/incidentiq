"""The eval-results endpoints: validity detection and path safety.

A run in which most scenarios died with a harness error measures the
infrastructure, not the agent. The dashboard must refuse to present it as a
result, which is exactly what happened with the September run when Postgres was
down, so that case is pinned here.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

from incidentiq.api import evalruns  # noqa: E402


def _write(tmp_path: Path, name: str, rows: list[dict]) -> Path:
    p = tmp_path / name
    p.write_text(json.dumps({"summary": {"model": "m"}, "failure_analysis": {}, "results": rows}))
    return p


def _row(kind="single_service", ok=True, error=None):
    return {"kind": kind, "task_success": ok, "latency_s": 10.0, "error": error}


def test_run_with_mostly_harness_errors_is_invalid(tmp_path):
    rows = [_row(error="connection refused")] * 9 + [_row()]
    r = evalruns._load(_write(tmp_path, "run_X.json", rows))
    assert r["harness_errors"] == 9
    assert r["valid"] is False


def test_clean_run_is_valid_and_grouped_by_kind(tmp_path):
    rows = [_row(ok=True), _row(ok=False), _row("cascading", ok=False)]
    r = evalruns._load(_write(tmp_path, "run_Y.json", rows))
    assert r["valid"] is True
    by = {k["kind"]: k for k in r["by_kind"]}
    assert by["single_service"]["task_success"] == 0.5
    assert by["cascading"]["n"] == 1


def test_empty_run_is_invalid(tmp_path):
    assert evalruns._load(_write(tmp_path, "run_Z.json", []))["valid"] is False


def test_run_id_cannot_escape_the_results_directory():
    from fastapi import HTTPException
    from incidentiq.api.auth import Principal

    try:
        evalruns.run("../../pyproject", Principal(user="v", role="viewer"))
    except HTTPException as exc:
        assert exc.status_code == 404
    else:
        raise AssertionError("path traversal was not rejected")


def test_the_published_run_is_listed_with_what_it_got_wrong():
    from incidentiq.api.auth import Principal

    row = evalruns.runs(Principal(user="v", role="viewer"))[-1]
    assert row["id"] == "m4" and row["valid"]
    assert len(row["failed"]) == round(row["n"] * (1 - row["task_completion"]))
