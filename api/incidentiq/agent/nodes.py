"""The nine graph nodes.

Each is a pure-ish function: state in, partial state out. LangGraph merges the
partial into the checkpoint. Nodes never mutate the state they are given -
returning only the delta is what lets the `operator.add` reducers work and what
keeps every node's contribution auditable in the trace.

A node must never raise. An unhandled exception leaves the graph with no
checkpoint for that transition, which is precisely the case the persistence is
supposed to survive. Failures become `status: failed` with a reason, or a
recorded tool failure the agent can reason about.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from typing import Any

import psycopg

from incidentiq.agent import prompts
from incidentiq.agent.evidence import faults
from incidentiq.agent.schemas import (
    ArgumentsFixOut,
    IntakeOut,
    PlanOut,
    ProposeOut,
    ReflectOut,
    SummarizeOut,
    schema_of,
)
from incidentiq.agent.state import InvestigationState
from incidentiq.llm.base import LLMProvider, LLMResponse, extract_json
from incidentiq.telemetry import LLM_SECONDS, LLM_TOKENS, span
from incidentiq.tools import ToolStatus, argument_problems, execute_tool, registry
from incidentiq.tools.base import FailureInjector

log = logging.getLogger(__name__)


class NodeContext:
    """Everything the nodes need that is not state.

    Held outside the state object because none of it is serialisable - a live
    psycopg connection in a checkpoint would serialise and then fail to restore.
    """

    def __init__(
        self,
        conn: psycopg.Connection,
        llm: LLMProvider,
        injector: FailureInjector | None = None,
        tool_max_retries: int = 3,
        control_plane: Any | None = None,
        settings: Any | None = None,
        mcp: Any | None = None,
    ):
        self.conn = conn
        self.llm = llm
        self.injector = injector or FailureInjector()
        self.tool_max_retries = tool_max_retries
        # Where approved actions are sent. None means built from settings.
        self.control_plane = control_plane
        # The runner's settings; None means the environment's.
        self.settings = settings
        # MCP client for the read-only tools. None calls them in this process.
        self.mcp = mcp

    def embeddings(self) -> Any:
        """The embedding model retrieval uses, from the runner's settings (loaded once
        per process and model)."""
        from incidentiq.rag.embeddings import get_embedding_provider
        return get_embedding_provider(self.settings)


def _event(node: str, started: float, **extra: Any) -> dict[str, Any]:
    return {
        "node": node,
        "duration_ms": int((time.perf_counter() - started) * 1000),
        "at": time.time(),
        **extra,
    }


def _ask_json(
    ctx: NodeContext, system: str, user: str, *, max_tokens: int = 1024,
    model: type | None = None,
) -> tuple[dict | None, LLMResponse]:
    """One LLM call that is expected to return JSON.

    Tolerant parsing rather than strict, because smaller local models wrap JSON
    in prose or fences regardless of instructions. Being strict here would make
    the local-model path fail for formatting reasons rather than reasoning ones,
    which would make the local-vs-frontier comparison measure the wrong thing.
    """
    node = model.__name__.removesuffix("Out").lower() if model else "unknown"
    model_name = ctx.llm.model_name
    # Span attributes follow the OpenTelemetry GenAI semantic conventions.
    started, outcome = time.perf_counter(), "error"
    try:
        with span(f"chat {model_name}", **{
            "gen_ai.operation.name": "chat",
            "gen_ai.request.model": model_name,
            "gen_ai.request.max_tokens": max_tokens,
            "incidentiq.node": node,
        }) as current:
            resp = ctx.llm.complete_json(
                system, [{"role": "user", "content": user}],
                max_tokens=max_tokens,
                schema=schema_of(model) if model else None,
            )
            current.set_attribute("gen_ai.usage.input_tokens", resp.input_tokens)
            current.set_attribute("gen_ai.usage.output_tokens", resp.output_tokens)
            if resp.stop_reason:
                current.set_attribute("gen_ai.response.finish_reasons", [resp.stop_reason])
            outcome = "ok"
    finally:
        # Timed whatever happens: a provider timeout is the latency that matters most.
        LLM_SECONDS.labels(model_name, node, outcome).observe(time.perf_counter() - started)
    LLM_TOKENS.labels(model_name, "input").inc(resp.input_tokens)
    LLM_TOKENS.labels(model_name, "output").inc(resp.output_tokens)
    parsed = extract_json(resp.text)
    if parsed is None or model is None:
        return parsed, resp
    # Validate the shape even when it was constrained: a provider that ignores
    # `format` must not silently produce a differently-shaped result.
    try:
        return model.model_validate(parsed).model_dump(), resp
    except Exception:  # noqa: BLE001 - a bad shape is a parse failure
        expected = set(model.model_fields)
        if not expected & set(parsed):
            log.warning("response had none of the expected fields %s; got %s",
                        sorted(expected)[:4], sorted(parsed)[:4])
            return None, resp
        return parsed, resp


def _tokens(state: InvestigationState, resp: LLMResponse) -> dict[str, int]:
    return {
        "total_input_tokens": state.get("total_input_tokens", 0) + resp.input_tokens,
        "total_output_tokens": state.get("total_output_tokens", 0) + resp.output_tokens,
    }


# ── 1. intake ───────────────────────────────────────────────
def intake(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Parse the report into entities: service, error signature, window, severity."""
    started = time.perf_counter()
    user = f"On-call engineer's report:\n\n{state['user_query']}"
    parsed, resp = _ask_json(ctx, prompts.INTAKE, user, max_tokens=600, model=IntakeOut)

    if not parsed:
        # Not fatal. A failed extraction means retrieval works from the raw
        # query and the tools have to find the service - degraded, not broken.
        return {
            "entities": {"confidence": 0.0, "time_window": "6h"},
            "scratchpad": ["intake: could not extract structured entities; "
                           "proceeding from the raw report"],
            "events": [_event("intake", started, ok=False)],
            **_tokens(state, resp),
        }

    entities = {
        # Empty string is the schema's representation of "not present".
        "service": parsed.get("service") or None,
        "related_services": parsed.get("related_services") or [],
        "error_signature": parsed.get("error_signature") or None,
        "time_window": parsed.get("time_window") or "6h",
        "severity": parsed.get("severity") or None,
        "symptoms": parsed.get("symptoms") or [],
        "confidence": float(parsed.get("confidence") or 0.0),
    }
    note = (f"intake: service={entities['service']}, "
            f"error={entities['error_signature']}, "
            f"window={entities['time_window']}, "
            f"confidence={entities['confidence']:.2f}")
    return {
        "entities": entities,
        "scratchpad": [note],
        "events": [_event("intake", started, ok=True,
                          service=entities["service"])],
        **_tokens(state, resp),
    }


# ── 2. retrieve ─────────────────────────────────────────────
def retrieve(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Hybrid search over incidents, runbooks, and service docs.

    Runs on every loop iteration, not once. Phase 2 measured why: retrieval on
    the bare report scores Recall@5 0.461, and on a query enriched with observed
    error signatures it scores 0.800. After a tool call the agent has those
    signatures, so re-retrieving is worth an iteration.
    """
    started = time.perf_counter()
    from incidentiq.rag.retrieval import Filters, hydrate, search

    entities = state.get("entities") or {}
    parts = [state["user_query"]]
    if entities.get("error_signature"):
        parts.append(f"Error: {entities['error_signature']}")
    if entities.get("symptoms"):
        parts.append("Observed: " + "; ".join(entities["symptoms"]))

    # Signatures seen in tool results so far - the enrichment that Phase 2
    # measured as worth +0.34 Recall@5.
    for call in (state.get("tool_calls") or [])[-4:]:
        if call["status"] not in ("success", "partial") or not call["result"]:
            continue
        for sig in (call["result"].get("distinct_signatures") or [])[:3]:
            parts.append(sig["message"])

    query = " ".join(parts)[:2000]

    service = entities.get("service")
    services = [service, *entities.get("related_services", [])] if service else None
    try:
        hits = hydrate(ctx.conn, search(
            ctx.conn, query,
            filters=Filters(service=services) if services else None,
            limit=6, mode="hybrid", provider=ctx.embeddings(),
        ))
    except Exception as exc:  # noqa: BLE001
        log.exception("retrieval failed")
        return {
            "scratchpad": [f"retrieve: search failed ({exc}); continuing without documents"],
            "events": [_event("retrieve", started, ok=False)],
        }

    docs = [
        {
            "chunk_id": h.chunk_id, "doc_type": h.doc_type,
            "parent_doc_id": h.parent_doc_id, "title": h.parent_title,
            "service": h.service, "excerpt": h.content[:900],
            "rrf_score": round(h.rrf_score, 6),
            "vector_rank": h.vector_rank, "keyword_rank": h.keyword_rank,
        }
        for h in hits
    ]
    merged = _merge_docs(state.get("retrieved_docs") or [], docs)

    note = (f"retrieve: {len(docs)} documents "
            f"({', '.join(d['parent_doc_id'] for d in docs[:5]) or 'none'})")
    return {
        "retrieved_docs": merged,
        "scratchpad": [note],
        "events": [_event("retrieve", started, ok=True, count=len(docs))],
    }


def _merge_docs(held: list[dict[str, Any]], new: list[dict[str, Any]], *,
                new_first: bool = False) -> list[dict[str, Any]]:
    """Union of passages, at most 12, the best-scoring copy of each chunk kept. Scores
    of different queries do not compare, so `new_first` ranks a search the agent asked
    for above what it already held; otherwise its results could be cut straight away."""
    if new_first:
        fresh = {d["chunk_id"] for d in new}
        return [*new, *(d for d in held if d["chunk_id"] not in fresh)][:12]
    best = {d["chunk_id"]: d for d in held}
    for d in new:
        if d["chunk_id"] not in best or d["rrf_score"] > best[d["chunk_id"]]["rrf_score"]:
            best[d["chunk_id"]] = d
    return sorted(best.values(), key=lambda d: d["rrf_score"], reverse=True)[:12]


# ── 3. plan ─────────────────────────────────────────────────
def plan(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Choose the next diagnostic tool."""
    started = time.perf_counter()
    tools = registry.read_only()
    catalog = "\n".join(
        f"- {t.name}: {t.description}\n  schema: "
        f"{json.dumps(t.args_model.model_json_schema().get('properties', {}))}"
        for t in tools
    )
    user = f"""\
Entities extracted from the report:
{prompts.render_entities(state.get('entities') or {})}

Original report: {state['user_query']}

Retrieved documents:
{prompts.render_retrieved(state.get('retrieved_docs') or [])}

Tools called so far:
{prompts.render_tool_calls(state.get('tool_calls') or [])}

Reasoning so far:
{prompts.render_scratchpad(state.get('scratchpad') or [])}

Available tools:
{catalog}

This is iteration {state.get('iteration', 0) + 1} of {state.get('max_iterations', 8)}.
"""
    parsed, resp = _ask_json(ctx, prompts.PLAN, user, max_tokens=700, model=PlanOut)

    valid = {t.name for t in tools}
    if not parsed or parsed.get("tool_name") not in valid:
        # Fall back to the standard opening move rather than failing: the
        # error signature identifies the failure mode more often than not.
        # Always build the fallback from known entities. Reusing the model's
        # arguments here was a bug: when it named an invalid tool its arguments
        # were usually empty too, so the fallback called get_service_logs with
        # service="" - which fails schema validation on every iteration and
        # burned the whole budget without ever calling a tool successfully.
        entities = state.get("entities") or {}
        service = entities.get("service") or ""
        args = {"time_window": entities.get("time_window") or "6h"}
        if service:
            args["service"] = service
        # Prefer the model's arguments only when they name a real service.
        if parsed and isinstance(parsed.get("arguments"), dict):
            proposed = parsed["arguments"]
            if proposed.get("service"):
                args = {**args, **proposed}
        chosen = {"tool_name": "get_service_logs", "arguments": args}
        return {
            "next_tool": chosen,
            "plan_rationale": "fallback: model did not select a valid tool",
            "iteration": state.get("iteration", 0) + 1,
            "scratchpad": [
                f"plan: invalid selection "
                f"{parsed.get('tool_name') if parsed else None!r}; "
                "defaulting to get_service_logs"
            ],
            "events": [_event("plan", started, ok=False)],
            **_tokens(state, resp),
        }

    chosen = {"tool_name": parsed["tool_name"], "arguments": parsed.get("arguments") or {}}
    rationale = parsed.get("rationale", "")
    return {
        "next_tool": chosen,
        "plan_rationale": rationale,
        "iteration": state.get("iteration", 0) + 1,
        "scratchpad": [f"plan: {chosen['tool_name']} - {rationale}"],
        "events": [_event("plan", started, ok=True, tool=chosen["tool_name"])],
        **_tokens(state, resp),
    }


# ── 4. execute_tool ─────────────────────────────────────────
def execute_tool_node(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Run the planned tool, retrying transient failures.

    Retry policy lives here rather than inside `execute_tool` so that it is
    visible, testable, and so every attempt is recorded separately. TIMEOUT and
    FAILED are retried; MALFORMED is not - a schema violation is unlikely to
    fix itself, and the error text goes back to the model so `plan` can correct
    the arguments next iteration.
    """
    started = time.perf_counter()
    planned = state.get("next_tool")
    if not planned:
        return {
            "scratchpad": ["execute_tool: nothing planned; skipping"],
            "events": [_event("execute_tool", started, ok=False)],
        }

    tool = registry.get(planned["tool_name"])
    if tool is None:
        return {
            "tool_calls": [{
                "tool_name": planned["tool_name"], "arguments": planned["arguments"],
                "attempt": 1, "status": "failed", "result": None,
                "error": f"no such tool {planned['tool_name']!r}",
                "latency_ms": 0, "injected_failure": False, "truncated": False,
            }],
            "scratchpad": [f"execute_tool: unknown tool {planned['tool_name']!r}"],
            "events": [_event("execute_tool", started, ok=False)],
        }

    records, last = [], None
    for attempt in range(1, ctx.tool_max_retries + 1):
        result = execute_tool(
            ctx.conn, tool, planned["arguments"],
            investigation_id=state["incident_id"], attempt=attempt, injector=ctx.injector,
            embeddings=ctx.embeddings, call=ctx.mcp.call if ctx.mcp else None,
        )
        records.append({
            "tool_name": result.tool_name, "arguments": result.arguments,
            "attempt": result.attempt, "status": result.status.value,
            "result": result.data, "error": result.error,
            "latency_ms": result.latency_ms,
            "injected_failure": result.injected_failure, "truncated": result.truncated,
        })
        last = result
        if result.ok:
            break
        if result.status is ToolStatus.MALFORMED:
            break   # arguments are wrong; retrying identical arguments cannot help

    if last is not None and last.ok:
        note = f"execute_tool: {last.tool_name} ok"
        if len(records) > 1:
            note += f" after {len(records)} attempts"
        if last.truncated:
            note += " (PARTIAL - result was incomplete)"
    else:
        note = (f"execute_tool: {planned['tool_name']} failed after {len(records)} "
                f"attempt(s): {last.error if last else 'unknown'}")

    # Passages the agent searched for itself are as citable as the ones `retrieve` found.
    found: dict[str, Any] = {}
    if last is not None and last.ok and last.tool_name == "search_similar_incidents":
        found["retrieved_docs"] = _merge_docs(state.get("retrieved_docs") or [], [
            {"chunk_id": r["chunk_id"], "doc_type": r["doc_type"],
             "parent_doc_id": r["doc_id"], "title": r["title"], "service": r["service"],
             "excerpt": r["excerpt"], "rrf_score": r["relevance"],
             "vector_rank": r["vector_rank"], "keyword_rank": r["keyword_rank"]}
            for r in (last.data or {}).get("results", [])], new_first=True)

    return {
        **found,
        "tool_calls": records,
        "scratchpad": [note],
        "events": [_event("execute_tool", started, ok=bool(last and last.ok),
                          tool=planned["tool_name"], attempts=len(records),
                          transport="mcp" if ctx.mcp else "inprocess")],
    }


# ── 5. reflect ──────────────────────────────────────────────
def reflect(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Decide whether to keep gathering evidence or move to a proposal."""
    started = time.perf_counter()
    iteration = state.get("iteration", 0)
    cap = state.get("max_iterations", 8)

    if iteration >= cap:
        return {
            "should_continue": False,
            "scratchpad": [f"reflect: iteration cap ({cap}) reached; proceeding to propose"],
            "events": [_event("reflect", started, ok=True, capped=True)],
        }

    user = f"""\
Original report: {state['user_query']}

Entities:
{prompts.render_entities(state.get('entities') or {})}

Retrieved documents:
{prompts.render_retrieved(state.get('retrieved_docs') or [], limit=4)}

Tools called:
{prompts.render_tool_calls(state.get('tool_calls') or [])}

Reasoning:
{prompts.render_scratchpad(state.get('scratchpad') or [])}

Iteration {iteration} of {cap}.
"""
    parsed, resp = _ask_json(ctx, prompts.REFLECT, user, max_tokens=500, model=ReflectOut)

    if not parsed:
        # Undecidable: continue while budget remains, so an unparseable
        # reflection costs an iteration rather than the whole investigation.
        keep_going = iteration < cap
        return {
            "should_continue": keep_going,
            "scratchpad": ["reflect: could not parse; continuing while budget remains"],
            "events": [_event("reflect", started, ok=False)],
            **_tokens(state, resp),
        }

    sufficient = bool(parsed.get("sufficient"))
    reasoning = parsed.get("reasoning", "")
    missing = parsed.get("missing") or []
    note = f"reflect: {'sufficient' if sufficient else 'need more'} - {reasoning}"
    if missing:
        note += f" (missing: {', '.join(map(str, missing))})"

    return {
        "should_continue": not sufficient,
        "scratchpad": [note],
        "events": [_event("reflect", started, ok=True, sufficient=sufficient)],
        **_tokens(state, resp),
    }


# ── 6. propose ──────────────────────────────────────────────
def propose(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """State the root cause and a remediation, or abstain."""
    started = time.perf_counter()
    user = f"""\
Original report: {state['user_query']}

Entities:
{prompts.render_entities(state.get('entities') or {})}

Retrieved documents (cite these by id):
{prompts.render_retrieved(state.get('retrieved_docs') or [])}

Tool results:
{prompts.render_tool_calls(state.get('tool_calls') or [])}

Reasoning:
{prompts.render_scratchpad(state.get('scratchpad') or [])}
"""
    parsed, resp = _ask_json(ctx, prompts.PROPOSE, user, max_tokens=1200, model=ProposeOut)

    if not parsed:
        # Cannot parse a proposal: abstain rather than emit an empty one. An
        # unparseable response is not evidence of a cause.
        proposal = {
            "root_cause": "", "confidence": 0.0, "evidence_citations": [],
            "remediation": "", "remediation_tool": None, "remediation_arguments": None,
            "requires_approval": False, "abstained": True,
            "abstention_reason": "the model did not return a parseable proposal",
        }
        return {
            "proposal": proposal,
            "scratchpad": ["propose: unparseable response; abstaining"],
            "events": [_event("propose", started, ok=False)],
            **_tokens(state, resp),
        }

    tool_name = parsed.get("remediation_tool") or None
    tool = registry.get(tool_name) if tool_name else None
    # A remediation must be a WRITE tool. The model reliably picks a diagnostic
    # tool here when it is uncertain - `get_service_logs` as a "remediation" -
    # which would produce an approval request for an action that changes
    # nothing. Registered-but-read-only is dropped as firmly as hallucinated.
    if tool_name and (tool is None or not tool.requires_approval):
        tool_name, tool = None, None

    # Confidence is specified as 0..1 and comes back as 5, 90, or 0.9 depending
    # on how the model read the field. Normalise rather than propagate: an
    # out-of-range confidence shown to an approver is worse than a rough one.
    raw_confidence = float(parsed.get("confidence") or 0.0)
    if raw_confidence > 1.0:
        raw_confidence = raw_confidence / 100.0 if raw_confidence > 10 else raw_confidence / 10.0
    confidence = max(0.0, min(1.0, raw_confidence))

    # Keep only citations that name a document actually in context. A citation
    # of something never retrieved is a fabrication, and passing it through
    # would let it reach the approver as though it were evidence.
    available = {d["parent_doc_id"] for d in (state.get("retrieved_docs") or [])}
    claimed = [str(c) for c in (parsed.get("evidence_citations") or [])]
    citations = [c for c in claimed if c in available]
    invented = [c for c in claimed if c not in available]

    arguments = parsed.get("remediation_arguments") or None
    problems: list[str] = []
    notes: list[str] = []
    abstained = bool(parsed.get("abstained"))
    abstention_reason = parsed.get("abstention_reason") or None
    def unseen(args: Any) -> str | None:
        """The action's target, if this investigation has seen nothing abnormal on it."""
        target = args.get("service") if isinstance(args, dict) else None
        return None if faults(state.get("tool_calls") or [], str(target or "")) \
            else str(target or "the target")

    def withhold(target: str) -> None:
        nonlocal abstained, tool_name, tool, arguments, abstention_reason, problems
        notes.append(f"propose: withheld {parsed.get('remediation_tool')} on {target}: "
                     "no current evidence")
        abstained, tool_name, tool, arguments, problems = True, None, None, None, []
        abstention_reason = (f"no current evidence of a problem on {target}: its logs and "
                             "metrics were not examined or showed nothing abnormal, and a "
                             "similar past incident is not evidence")

    # No action on a service this investigation has seen nothing abnormal on: checked
    # on the proposal, and again on the arguments a repair settled on, which may name
    # another service.
    if tool is not None and not abstained and (target := unseen(arguments)):
        withhold(target)
    if tool is not None:
        explanation = parsed.get("remediation") or parsed.get("root_cause") or ""
        arguments, problems, notes, resp = _settle_arguments(
            ctx, state, tool, dict(arguments or {}), explanation, resp)
        if target := unseen(arguments):
            withhold(target)

    proposal = {
        "root_cause": parsed.get("root_cause") or "",
        "confidence": round(confidence, 3),
        "evidence_citations": citations,
        "remediation": parsed.get("remediation") or "",
        "remediation_tool": tool_name,
        "remediation_arguments": arguments,
        # Shown to the approver; a proposal with problems cannot be approved as is.
        "argument_problems": problems,
        "requires_approval": bool(tool and tool.requires_approval),
        "abstained": abstained,
        "abstention_reason": abstention_reason,
    }

    headline = "ABSTAINED" if proposal["abstained"] else proposal["root_cause"][:120]
    notes.insert(0, f"propose: {headline}")
    if invented:
        notes.append(f"propose: dropped {len(invented)} citation(s) to documents that "
                     f"were never retrieved: {', '.join(invented)}")

    return {
        "proposal": proposal,
        "scratchpad": notes,
        "events": [_event("propose", started, ok=True,
                          abstained=proposal["abstained"],
                          dropped_citations=len(invented))],
        **_tokens(state, resp),
    }


# ── 7. await_approval ───────────────────────────────────────
def await_approval(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Create the approval record and mark the investigation as waiting.

    The interrupt itself is configured on the graph (`interrupt_before`), not
    performed here. This node's job is to make the pending decision durable so
    it survives the process that created it - an approval may sit for an hour,
    far longer than any HTTP request.
    """
    started = time.perf_counter()
    proposal = state.get("proposal") or {}
    # Derived from the proposal, not random: if the process dies after the row
    # is written but before this node's checkpoint, the node runs again on
    # resume and must find the same approval - including a decision a human
    # may already have made on it - rather than create a second one.
    approval_id = approval_id_for(state["incident_id"], state.get("run_id", ""),
                                  state.get("iteration", 0), proposal)

    evidence = [
        d for d in (state.get("retrieved_docs") or [])
        if d["parent_doc_id"] in set(proposal.get("evidence_citations") or [])
    ] or (state.get("retrieved_docs") or [])[:5]

    supporting = [c for c in (state.get("tool_calls") or []) if c["status"] in
                  ("success", "partial")][-6:]

    # The approval and its audit event commit together, so a rerun that finds
    # the approval already there can rely on its event being there too.
    with ctx.conn.transaction():
        created = ctx.conn.execute(
            "INSERT INTO approvals (id, investigation_id, proposed_tool, proposed_arguments, "
            "reasoning, evidence) VALUES (%s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (id) DO NOTHING RETURNING id",
            (approval_id, state["incident_id"], proposal.get("remediation_tool"),
             json.dumps(proposal.get("remediation_arguments") or {}),
             proposal.get("root_cause", "") + "\n\n" + proposal.get("remediation", ""),
             json.dumps({"documents": evidence, "tool_calls": supporting}, default=str)),
        ).fetchone()
        if created:
            ctx.conn.execute(
                "INSERT INTO audit_log (investigation_id, event_type, actor, payload) "
                "VALUES (%s, 'approval_requested', 'agent', %s)",
                (state["incident_id"], json.dumps({
                    "approval_id": approval_id,
                    "tool": proposal.get("remediation_tool"),
                    "arguments": proposal.get("remediation_arguments"),
                }, default=str)),
            )

    request = {
        "approval_id": approval_id,
        "tool_name": proposal.get("remediation_tool") or "",
        "arguments": proposal.get("remediation_arguments") or {},
        "reasoning": proposal.get("root_cause", ""),
        "evidence": evidence,
        "supporting_tool_calls": supporting,
        "decision": None,
        "rejection_reason": None,
        "modified_arguments": None,
    }
    return {
        "pending_approval": request,
        "status": "awaiting_approval",
        "scratchpad": [f"await_approval: {approval_id} created for "
                       f"{proposal.get('remediation_tool')}"],
        "events": [_event("await_approval", started, ok=True, approval_id=approval_id)],
    }


Settled = tuple[dict[str, Any], list[str], list[str], LLMResponse]


def _settle_arguments(ctx: NodeContext, state: InvestigationState, tool: Any,
                      arguments: dict[str, Any], explanation: str, resp: LLMResponse) -> Settled:
    """Make the proposed arguments executable, or say why they are not: fill a
    missing `reason` (prose for the approver) from the proposal's own remediation
    text, run the tool's checks, and give the model one repair with the exact error.
    The errors name real values ("Known versions: v1.23.4, ..."), which is where a
    made-up version gets fixed."""
    notes: list[str] = []
    fields = getattr(tool.args_model, "model_fields", {})
    reason_missing = len(str(arguments.get("reason") or "")) < 10
    if "reason" in fields and reason_missing and len(explanation) >= 10:
        arguments["reason"] = explanation[:500]
        notes.append("propose: filled the missing `reason` from the remediation text")

    problems = argument_problems(ctx.conn, tool, arguments)
    if not problems:
        return arguments, [], notes, resp

    user = (f"These arguments for {tool.name} cannot be executed:\n{json.dumps(arguments)}\n\n"
            f"Problem: {problems[0]}\n\nArgument schema:\n"
            f"{json.dumps(tool.args_model.model_json_schema().get('properties', {}))}\n\n"
            f"Tool results so far:\n{prompts.render_tool_calls(state.get('tool_calls') or [])}\n\n"
            "Return corrected arguments that use only values shown above.")
    fixed, fix_resp = _ask_json(ctx, prompts.FIX_ARGUMENTS, user, max_tokens=400,
                                model=ArgumentsFixOut)
    resp = LLMResponse(text=resp.text, input_tokens=resp.input_tokens + fix_resp.input_tokens,
                       output_tokens=resp.output_tokens + fix_resp.output_tokens,
                       model=resp.model, stop_reason=resp.stop_reason)
    candidate = dict((fixed or {}).get("remediation_arguments") or {})
    if "reason" in fields and len(str(candidate.get("reason") or "")) < 10:
        candidate["reason"] = arguments.get("reason") or explanation[:500]
    retried = argument_problems(ctx.conn, tool, candidate) if candidate else problems
    if not retried:
        notes.append(f"propose: repaired arguments after: {problems[0][:160]}")
        return candidate, [], notes, resp
    notes.append(f"propose: arguments still invalid after one repair: {retried[0][:160]}")
    # The proposal keeps its own arguments, so it reports their problems, not the repair's.
    return arguments, problems, notes, resp


def approval_id_for(investigation_id: str, run_id: str, iteration: int,
                    proposal: dict[str, Any]) -> str:
    """Stable id for one proposal at one point in one run. A later proposal - after
    a rejection, the iteration has moved on - or a fresh run gets a new id."""
    key = json.dumps({
        "investigation": investigation_id,
        "run": run_id,
        "iteration": iteration,
        "tool": proposal.get("remediation_tool"),
        "arguments": proposal.get("remediation_arguments") or {},
    }, sort_keys=True, default=str)
    return f"APR-{hashlib.sha256(key.encode()).hexdigest()[:12]}"


# ── 8. act ──────────────────────────────────────────────────
def act(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Execute an approved action, or route a rejection back into planning."""
    started = time.perf_counter()
    from incidentiq.tools.actions import execute_action

    pending = state.get("pending_approval") or {}
    approval_id = pending.get("approval_id")
    if not approval_id:
        return {
            "scratchpad": ["act: no pending approval; nothing to do"],
            "events": [_event("act", started, ok=False)],
        }

    row = ctx.conn.execute(
        "SELECT decision, rejection_reason, modified_arguments, decided_by "
        "FROM approvals WHERE id = %s",
        (approval_id,),
    ).fetchone()
    decision, rejection_reason, modified, decided_by = row if row else (None, None, None, None)

    if decision == "rejected":
        # A rejection is information, not a stop. It goes into the scratchpad so
        # the next `plan` sees why the human disagreed and can revise, rather
        # than the investigation simply ending.
        ctx.conn.execute(
            "INSERT INTO audit_log (investigation_id, event_type, actor, payload) "
            "VALUES (%s, 'approval_rejected', %s, %s)",
            (state["incident_id"], decided_by or "human",
             json.dumps({"approval_id": approval_id, "reason": rejection_reason},
                        default=str)),
        )
        return {
            "pending_approval": {**pending, "decision": "rejected",
                                 "rejection_reason": rejection_reason},
            "status": "running",
            "should_continue": True,
            "scratchpad": [
                f"act: the human REJECTED {pending.get('tool_name')} on "
                f"{(pending.get('arguments') or {}).get('service') or 'its target'}. "
                f"Reason: {(rejection_reason or 'not given').rstrip('.')}. "
                "Revise the diagnosis - do not propose this action again."
            ],
            "events": [_event("act", started, ok=True, decision="rejected")],
        }

    if decision not in ("approved", "modified"):
        return {
            "status": "awaiting_approval",
            "scratchpad": [f"act: {approval_id} is still pending"],
            "events": [_event("act", started, ok=False, decision=decision)],
        }

    tool = registry.get(pending.get("tool_name") or "")
    if tool is None:
        return {
            "status": "failed",
            "failure_reason": f"approved tool {pending.get('tool_name')!r} is not registered",
            "events": [_event("act", started, ok=False)],
        }

    try:
        result = execute_action(
            ctx.conn, tool, pending.get("arguments") or {},
            investigation_id=state["incident_id"], approval_id=approval_id,
            control_plane=ctx.control_plane,
        )
    except Exception as exc:  # noqa: BLE001
        log.exception("approved action failed")
        ctx.conn.execute(
            "INSERT INTO audit_log (investigation_id, event_type, actor, payload) "
            "VALUES (%s, 'action_failed', 'agent', %s)",
            (state["incident_id"], json.dumps({"approval_id": approval_id,
                                               "error": str(exc)}, default=str)),
        )
        return {
            "status": "failed",
            "failure_reason": f"approved action failed: {exc}",
            # The decision is carried so `route_after_act` can tell a failed
            # approved action, which is retried, from a rejection.
            "pending_approval": {**pending, "decision": decision,
                                 "modified_arguments": modified},
            "scratchpad": [f"act: execution failed - {exc}"],
            "events": [_event("act", started, ok=False)],
        }

    execution = result.get("execution") or {}
    # A second run of `act` for the same approval (after a crash, before the
    # checkpoint) finds the action already done. Logged as its own event so the
    # audit trail shows the re-run rather than a second execution.
    event = "action_already_executed" if execution.get("already_executed") \
        else "action_executed"
    ctx.conn.execute(
        "INSERT INTO audit_log (investigation_id, event_type, actor, payload) "
        "VALUES (%s, %s, 'agent', %s)",
        (state["incident_id"], event, json.dumps({"approval_id": approval_id,
                                                  "result": result}, default=str)),
    )
    return {
        "action_result": result,
        "pending_approval": {**pending, "decision": decision,
                             "modified_arguments": modified},
        "status": "running",
        "failure_reason": None,   # clears an earlier failed attempt
        "scratchpad": [f"act: executed {tool.name} under approval {approval_id} "
                       f"({execution.get('attempts', 1)} attempt(s))"],
        "events": [_event("act", started, ok=True, decision=decision,
                          attempts=execution.get("attempts", 1))],
    }


# ── 9. summarize ────────────────────────────────────────────
def summarize(state: InvestigationState, ctx: NodeContext) -> dict[str, Any]:
    """Write the closing summary and mark the investigation complete."""
    started = time.perf_counter()
    proposal = state.get("proposal") or {}
    user = f"""\
Original report: {state['user_query']}

Conclusion: {json.dumps(proposal, default=str)}

Action taken: {json.dumps(state.get('action_result'), default=str)}

Reasoning trace:
{prompts.render_scratchpad(state.get('scratchpad') or [], limit=20)}
"""
    parsed, resp = _ask_json(ctx, prompts.SUMMARIZE, user, max_tokens=800, model=SummarizeOut)

    if parsed and parsed.get("summary"):
        summary = parsed["summary"]
        uncertainties = parsed.get("uncertainties") or []
        if uncertainties:
            summary += "\n\nStill uncertain: " + "; ".join(map(str, uncertainties))
    else:
        # Deterministic fallback so an investigation always closes with
        # something readable, even when the model fails at the last step.
        summary = (
            f"Investigation {state['incident_id']} closed. "
            + (f"Root cause: {proposal.get('root_cause')}. " if proposal.get("root_cause")
               else "No root cause was established. ")
            + (f"Remediation: {proposal.get('remediation')}. "
               if proposal.get("remediation") else "")
            + f"{len(state.get('tool_calls') or [])} tool call(s), "
              f"{len(state.get('retrieved_docs') or [])} document(s) retrieved."
        )

    # Do not overwrite a failure. `act` sets status='failed' when an approved
    # action could not be executed, and unconditionally marking the
    # investigation complete here hid that: the eval graded such runs as
    # successes because the diagnosis was right and the status said complete,
    # while the remediation had not actually run.
    failed = state.get("status") == "failed" or state.get("failure_reason")
    return {
        "final_summary": summary,
        "status": "failed" if failed else "complete",
        "scratchpad": ["summarize: investigation closed"
                       + (" (an approved action failed to execute)" if failed else "")],
        "events": [_event("summarize", started, ok=not failed)],
        **_tokens(state, resp),
    }
