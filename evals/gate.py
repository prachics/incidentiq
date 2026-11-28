#!/usr/bin/env python3
"""Fail a build when retrieval quality regresses.

    python -m evals.retrieval_eval --json out.json
    python -m evals.gate out.json            # compares against evals/baseline.json

Only the retrieval eval is gated in CI: it needs Postgres and a local embedding
model, both available on a stock runner. The agent eval needs an LLM and takes
hours, so it is run by hand and is not a merge gate.

Tolerance exists because embedding models are not bit-for-bit reproducible across
hardware. It is deliberately small: a drop larger than it is a real change.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

BASELINE = Path(__file__).with_name("baseline.json")


def headline(results: dict) -> dict:
    rows = [r for r in results.get("headline", []) if r.get("enriched")]
    if not rows:
        raise SystemExit("no enriched headline row in results; run without --ablation/--sweep")
    r = rows[0]
    return {"recall_at_5": r["recall_at_5"], "mrr": r["mrr"]}


def check(current: dict, baseline: dict, tol: float) -> list[str]:
    return [
        f"{k}: {current[k]:.4f} < baseline {baseline[k]:.4f} - tolerance {tol}"
        for k in ("recall_at_5", "mrr") if current[k] < baseline[k] - tol
    ]


def main(argv: list[str]) -> int:
    cur = headline(json.loads(Path(argv[1]).read_text()))
    base = json.loads(BASELINE.read_text())
    failures = check(cur, base["metrics"], base["tolerance"])
    print(f"current   recall@5={cur['recall_at_5']:.4f}  mrr={cur['mrr']:.4f}")
    print(f"baseline  recall@5={base['metrics']['recall_at_5']:.4f}  mrr={base['metrics']['mrr']:.4f}"
          f"  (tolerance {base['tolerance']})")
    for f in failures:
        print("REGRESSION", f)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
