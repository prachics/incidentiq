#!/usr/bin/env python3
"""Re-score stored investigations with the *current* groundedness judge.

Compares against an earlier claims file (same inputs, older judge), so a judge
change can be measured instead of assumed.

    python scripts/rejudge.py evals/results/run_X.json evals/results/claims_X.json
"""
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "api"), str(ROOT)]

import psycopg  # noqa: E402
from psycopg.rows import dict_row  # noqa: E402

from evals.judge import _render_evidence, score_groundedness  # noqa: E402
from incidentiq.config import get_settings  # noqa: E402
from incidentiq.llm import get_llm  # noqa: E402


def frac(claims: list[dict]) -> float:
    return sum(c.get("verdict") == "supported" for c in claims) / len(claims) if claims else 0.0


def main(run_path: str, before_path: str) -> None:
    run = json.loads(Path(run_path).read_text())
    before = {r["scenario_id"]: r["claims"] for r in json.loads(Path(before_path).read_text())["results"]}
    cfg = get_settings()
    llm = get_llm(cfg)
    rows = []
    with psycopg.connect(cfg.database_url, autocommit=True, row_factory=dict_row) as conn:
        for r in run["results"]:
            sid = r["scenario_id"]
            if sid not in before:
                continue
            inv = conn.execute("SELECT final_summary, retrieved_docs FROM investigations WHERE id = %s",
                               (f"EVAL-{sid}",)).fetchone()
            if not inv or not inv["final_summary"]:
                continue
            tools = conn.execute("SELECT tool_name, status, result FROM tool_calls "
                                 "WHERE investigation_id = %s ORDER BY id", (f"EVAL-{sid}",)).fetchall()
            state = {"retrieved_docs": inv["retrieved_docs"] or [], "tool_calls": tools,
                     "final_summary": inv["final_summary"], "proposal": {}}
            t = time.time()
            g = score_groundedness(llm, state)
            rows.append({"scenario_id": sid, "before": before[sid], "after": g.claims,
                         "evidence": _render_evidence(state)})
            print(sid, len(before[sid]), "->", g.n_claims, "claims", round(time.time() - t), "s", flush=True)
    b = [c for x in rows for c in x["before"]]
    a = [c for x in rows for c in x["after"]]
    summary = {
        "judge_model": llm.model_name, "n_scenarios": len(rows),
        "claims_before": len(b), "claims_after": len(a),
        "grounded_before": round(sum(frac(x["before"]) for x in rows) / len(rows), 4),
        "grounded_after": round(sum(frac(x["after"]) for x in rows) / len(rows), 4),
        "fully_grounded_before": sum(frac(x["before"]) == 1 and x["before"] != [] for x in rows),
        "fully_grounded_after": sum(frac(x["after"]) == 1 and x["after"] != [] for x in rows),
    }
    out = Path(run_path).with_name(Path(run_path).stem.replace("run_", "rejudge_") + ".json")
    out.write_text(json.dumps({"summary": summary, "results": rows}, indent=1))
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:3])
