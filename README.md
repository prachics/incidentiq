# IncidentIQ

An AI agent that investigates production incidents and proposes a fix. Anything that would change a system waits for a human to approve it.

An on-call engineer describes a problem in plain language. A LangGraph agent searches past incidents and runbooks, calls read-only diagnostic tools, reasons over several steps, and proposes a remediation. Write actions stop at an approval gate that is enforced in code, not by prompt.

![An investigation awaiting approval](docs/ui-investigation.png)

[Interactive demo with sample data](https://github.com/prachics/incidentiq-demo) · [Design](docs/DESIGN.md) · [Decisions](docs/DECISIONS.md) · [Evals](docs/EVALS.md)

## What it does

- **Hybrid retrieval:** pgvector similarity plus Postgres full-text search, fused with reciprocal rank fusion, over incidents, runbooks and service docs.
- **Durable investigations:** state is persisted in Postgres, so a run survives a process restart.
- **Approval-gated writes:** a proposed write is stored as a pending approval. A viewer cannot decide; an approver can approve, edit the arguments, or reject with a reason. The approver's identity comes from the API key, never the request body.
- **Evaluation harness:** 100 scenarios across five kinds (single service, cascading, abstain, injected tool failure, approval-gated), a retrieval regression gate in CI, and a groundedness judge.
- **React console:** investigation view, approval card, claims check and eval dashboard.
- **MCP server and tracing:** the read-only tools are exposed over MCP, and each run is traced to Jaeger or Langfuse over OTLP.

```mermaid
flowchart LR
    UI[React console] --> API[FastAPI]
    API --> G[LangGraph agent]
    G --> R[Hybrid RAG<br/>pgvector + FTS]
    G --> T[Read-only tools]
    G -->|write proposed| A{Approval gate}
    A -->|approved| W[Write tool]
    API --> DB[(PostgreSQL)]
    R --> DB
    A --> DB
```

## Layout

| Path | What is there |
|---|---|
| `api/incidentiq/` | FastAPI app, LangGraph agent, hybrid RAG, tools, MCP server, mock control plane |
| `frontend/` | React console (the UI above) |
| `web/` | Smaller UI bundled into the Docker image at `/app` |
| `evals/` | 100 scenarios, grader, groundedness judge, retrieval gate |
| `db/`, `seeds/` | Postgres migrations and the sample-data generator |
| `tests/` | Backend tests |

## Run it

Needs Docker and Python 3.11+. No API key: the default uses local embeddings and a local model.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env
docker compose up -d postgres      # Postgres 16 + pgvector
python scripts/migrate.py
python seeds/generate.py           # sample incidents, runbooks, service docs
python -m incidentiq.rag.indexer   # chunk and embed
PYTHONPATH=api:. uvicorn incidentiq.api.main:app --port 8000 --app-dir api
```

The console, which falls back to labelled sample data when no API answers:

```bash
cd frontend && npm install && npm run dev
```

`docker compose --profile app up -d` runs the API with the bundled web UI at `:8000/app` (source in `web/`). `frontend/` is the React console above.

To use Claude instead of the local model, set `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `.env`.

## Tests

```bash
pytest -q                                      # API, agent, approvals, RAG (needs the compose Postgres)
python -m evals.retrieval_eval --ablation      # retrieval quality
cd frontend && npm test                        # components and API client (Vitest)
```

CI runs the Python tests against Postgres + pgvector, the retrieval regression gate, and the frontend type-check, tests and build.

## Stack

Python, FastAPI, LangGraph, PostgreSQL + pgvector · React 18, TypeScript, Vite, Tailwind · Docker Compose

MIT licensed. More detail: [docs/DETAILS.md](docs/DETAILS.md).
