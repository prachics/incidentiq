# IncidentIQ frontend

React + TypeScript + Vite + Tailwind. Four things on screen:

- **Investigation**: diagnosis, the human-approval card (edit arguments, approve, or reject with a reason), the agent's tool-call steps, and the retrieved incident history with expandable evidence.
- **Claims check**: runs the eval harness's groundedness judge on one investigation's real evidence and shows each claim as supported, unsupported or contradicted. The UI states whether the judge has been calibrated against human labels.
- **Evals**: the latest valid run from `evals/results`, per-kind completion, failure modes, and judge calibration. Runs dominated by harness errors are marked invalid rather than shown as results.
- **Roles**: viewer or approver, matching the API keys.

## Run it

```bash
# API (from the repo root). PYTHONPATH lets the claims endpoint import the eval judge.
PYTHONPATH=. API_KEYS="dev-viewer-key:viewer:viewer,dev-approver-key:approver:approver" \
  uvicorn incidentiq.api.main:app --port 8000 --app-dir api

cd frontend && npm install && npm run dev      # proxies /api to localhost:8000
API_URL=http://localhost:8001 npm run dev      # or point the proxy elsewhere
```

If no API answers, the UI falls back to clearly labelled **sample data**, so a static build (`npm run build`) works as a public demo without Ollama or a database.
