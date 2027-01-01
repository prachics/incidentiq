# IncidentIQ UI

React 18, TypeScript, Vite and Tailwind. Design and behaviour: [docs/UI_SPEC.md](../docs/UI_SPEC.md).

```bash
npm install
npm run dev                                 # proxies /api to localhost:8000
API_URL=http://localhost:8001 npm run dev   # or to another API
npm test
```

| Path | What is there |
|---|---|
| `src/api/` | Types, requests and the event-stream reader |
| `src/useCase.ts` | Keeps one incident, and the list, current; notices when the server goes away |
| `src/lib/describe.ts` | Turns API data into the sentences on screen |
| `src/lib/schemaForm.ts` | Form fields and checks from a tool's JSON Schema |
| `src/components/` | The case, the decision, evidence, steps, audit trail and system pages |
