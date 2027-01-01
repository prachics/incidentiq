"""Claim-level groundedness for one investigation.

Runs the same judge the evaluation harness uses (`evals.judge`) over the
evidence the agent actually had, and caches the verdicts in the append-only
audit log so a page reload does not pay for inference twice.

The result is one model's opinion of another's output. It is returned together
with the judge's model name and an explicit `calibrated` flag so the UI can say
so, rather than presenting the verdicts as ground truth.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, status
from psycopg.types.json import Jsonb

from incidentiq.api.auth import Viewer
from incidentiq.api.deps import DB
from incidentiq.config import get_settings

router = APIRouter(prefix="/investigations", tags=["claims"])

EVENT = "claims_checked"


def _latest(conn, investigation_id: str) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT payload, occurred_at FROM audit_log WHERE investigation_id = %s "
        "AND event_type = %s ORDER BY id DESC LIMIT 1", (investigation_id, EVENT)).fetchone()
    return None if row is None else {**row["payload"], "checked_at": row["occurred_at"]}


@router.get("/{investigation_id}/claims")
def get_claims(investigation_id: str, conn: DB, _: Viewer) -> dict[str, Any]:
    return _latest(conn, investigation_id) or {"checked": False}


@router.post("/{investigation_id}/claims", status_code=status.HTTP_200_OK)
def check_claims(investigation_id: str, conn: DB, _: Viewer) -> dict[str, Any]:
    try:
        from evals.judge import score_groundedness  # lives beside the API in the repo
        from incidentiq.llm import get_llm
    except ImportError as exc:  # pragma: no cover - deployment without the eval package
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED,
                            "the evaluation package is not installed with this API") from exc

    if get_settings().llm_provider == "rules":
        raise HTTPException(status.HTTP_409_CONFLICT,
                            "checking claims needs a language model; this server runs "
                            "offline rules")

    inv = conn.execute(
        "SELECT status, final_summary, retrieved_docs FROM investigations WHERE id = %s",
        (investigation_id,)).fetchone()
    if inv is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"no investigation {investigation_id!r}")
    if not inv["final_summary"]:
        raise HTTPException(status.HTTP_409_CONFLICT, "nothing to check yet: no final summary")

    # Rebuild the evidence the agent saw: the retrieved chunks' text plus tool results.
    docs = []
    for d in inv["retrieved_docs"] or []:
        chunk = conn.execute("SELECT content FROM chunks WHERE id = %s", (d.get("chunk_id"),)).fetchone()
        docs.append({"parent_doc_id": d.get("parent_doc_id"), "title": d.get("doc_type"),
                     "excerpt": chunk["content"] if chunk else ""})
    tools = conn.execute(
        "SELECT tool_name, status, result FROM tool_calls WHERE investigation_id = %s ORDER BY id",
        (investigation_id,)).fetchall()
    state = {"retrieved_docs": docs, "tool_calls": tools, "final_summary": inv["final_summary"], "proposal": {}}

    llm = get_llm(get_settings())
    g = score_groundedness(llm, state)
    if g.error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"judge failed: {g.error}")

    payload = {
        "checked": True, "judge_model": g.judge_model, "calibrated": False,
        "grounded_fraction": g.grounded_fraction, "notes": g.notes,
        "claims": [{"text": c.get("claim", ""), "verdict": c.get("verdict", "unsupported"),
                    "ref": c.get("evidence_ref")} for c in g.claims],
    }
    conn.execute("INSERT INTO audit_log (investigation_id, event_type, actor, payload) "
                 "VALUES (%s, %s, %s, %s)", (investigation_id, EVENT, "judge", Jsonb(payload)))
    return payload
