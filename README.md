# IncidentIQ

An AI agent that investigates production incidents and proposes a fix. Anything that would change a system waits for a human to approve it.

An on-call engineer describes a problem in plain language. A LangGraph agent searches past incidents and runbooks, calls read-only diagnostic tools over MCP, reasons over several steps, and proposes a remediation. Write actions stop at an approval gate that is enforced in code, not by prompt.

![An incident waiting for approval: the diagnosis, the decision and the evidence side by side](docs/ui-investigation.png)

## Run it

Needs Docker, and nothing else: no API key, no model download, no `.env`.

```bash
docker compose up --build     # then open http://localhost:8000
```

The first build takes a few minutes, mostly PyTorch. Pick one of the examples on the first screen, switch **Viewing as** to Approver, and approve, edit or reject what the agent asks for.

**What is real and what is not.** The infrastructure is simulated: 33 services with generated logs, metrics, releases and 500 past incidents, at a clock fixed on 1 September 2026. Approved actions go to a mock control plane that records them. Out of the box the reasoning is a set of fixed rules, **not an AI model**, so the whole system can be run offline; the page says so at the top. Everything else is the same code a model uses: the graph, the MCP tool calls, the pgvector search, the approval gate and the audit trail.

To put a model in charge, create `.env` with one of these and run `docker compose up -d` again:

```bash
LLM_PROVIDER=anthropic        # Claude
ANTHROPIC_API_KEY=...

LLM_PROVIDER=ollama           # a local model: ollama pull qwen2.5:14b
```

## How it fits together

```mermaid
flowchart LR
    UI[React + TypeScript UI] -->|REST, live event stream| API[FastAPI]
    API --> G[LangGraph agent]
    G -->|MCP over stdio| T[MCP tool server<br/>read-only database session]
    G --> R[Hybrid search<br/>pgvector + full text]
    G -->|write proposed| A{Approval gate}
    A -->|approved by a person| C[Mock control plane]
    API --> DB[(PostgreSQL)]
    T --> DB
    R --> DB
    A --> DB
```

- **Read-only tools over MCP.** The agent starts a separate MCP server and reaches logs, metrics, releases, dependencies and incident search only through it. That server lists no write tools and its database session refuses writes.
- **Hybrid retrieval.** pgvector similarity plus Postgres full-text search, fused with reciprocal rank fusion, over incidents, runbooks and service docs.
- **Durable investigations.** State is checkpointed in Postgres after every step. Stop the API while an approval waits, start it again, and the approval is still there.
- **Approval-gated writes.** A viewer cannot decide. An approver can approve, edit the arguments, or reject with a reason the agent revises from. The approver's identity comes from the API key, never the request body, and one approval can run its action only once.
- **Saying "I don't know".** With no current evidence of a fault, or no matching past incident, the agent names no cause and proposes nothing.
- **Evaluation harness.** 100 scenarios of five kinds, a retrieval regression gate in CI, and a groundedness judge. The published agent run is 10 scenarios on a local 14B model: 70% solved. The System page shows it, with the three it got wrong.

[Design](docs/DESIGN.md) · [Decisions](docs/DECISIONS.md) · [Evals](docs/EVALS.md) · [UI specification](docs/UI_SPEC.md) · [More detail](docs/DETAILS.md) · [Earlier UI demo with sample data](https://github.com/prachics/incidentiq-demo)

## Layout

| Path | What is there |
|---|---|
| `api/incidentiq/` | FastAPI app, LangGraph agent, hybrid search, tools, MCP server and client, mock control plane |
| `frontend/` | The React UI, served by the API at `/app` |
| `evals/` | 100 scenarios, grader, groundedness judge, retrieval gate |
| `db/`, `seeds/` | Postgres migrations and the sample-data generator |
| `tests/` | Backend tests |

## Work on it

```bash
python3 -m venv .venv && source .venv/bin/activate   # Python 3.11+
pip install -e ".[dev]"
cp .env.example .env
docker compose up -d postgres
python scripts/setup_db.py                           # schema, sample data, search index
PYTHONPATH=api:. uvicorn incidentiq.api.main:app --port 8000

cd frontend && npm install && npm run dev            # in a second terminal, with live reload
```

## Tests

```bash
PYTHONPATH=api:. pytest -q                     # API, agent, approvals, search, MCP (needs the compose Postgres)
python -m evals.retrieval_eval --ablation      # retrieval quality
cd frontend && npm test                        # UI (Vitest)
```

CI runs the Python tests against Postgres + pgvector, the retrieval regression gate, and the frontend type-check, tests and build.

## Stack

Python, FastAPI, LangGraph, MCP, PostgreSQL + pgvector · React 18, TypeScript, Vite, Tailwind · Docker Compose

MIT licensed.
