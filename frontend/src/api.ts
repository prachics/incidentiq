import type { Detail, Summary, Approval, ToolCall, ClaimsPayload, EvalRun, EvalRunRow, Calibration } from './types'
import { DEMO } from './demo'

const KEYS = { viewer: 'dev-viewer-key', approver: 'dev-approver-key' } as const
export type Role = keyof typeof KEYS

async function call<T>(path: string, role: Role, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEYS[role]}`, 'content-type': 'application/json' },
  })
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.json()
}

/** True when the backend answers; otherwise the UI runs on sample data. */
export async function backendUp(): Promise<boolean> {
  try {
    const r = await fetch('/api/healthz')
    // A static host answers every path with index.html; require the API's own JSON.
    return r.ok && (await r.json()).status === 'ok'
  } catch { return false }
}

export const live = {
  list: (role: Role) => call<Summary[]>('/investigations', role),
  async detail(id: string, role: Role): Promise<Detail> {
    const [inv, tools, cm] = await Promise.all([
      call<Detail>(`/investigations/${id}`, role),
      call<ToolCall[]>(`/investigations/${id}/tool-calls`, role),
      call<ClaimsPayload>(`/investigations/${id}/claims`, role).catch(() => ({ checked: false }) as ClaimsPayload),
    ])
    const approvals = await Promise.all(
      inv.approvals.map((a) => call<Approval>(`/approvals/${a.id}`, role).catch(() => a)))
    return { ...inv, tool_calls: tools, approvals, claims: cm.claims, claims_meta: cm }
  },
  checkClaims: (id: string, role: Role) => call<ClaimsPayload>(`/investigations/${id}/claims`, role, { method: 'POST' }),
  evalRuns: (role: Role) => call<EvalRunRow[]>('/evals/runs', role),
  evalRun: (id: string, role: Role) => call<EvalRun>(`/evals/runs/${id}`, role),
  calibration: (role: Role) => call<Calibration>('/evals/calibration', role),
  start: (query: string, role: Role) =>
    call<{ id: string }>('/investigations', role, { method: 'POST', body: JSON.stringify({ query }) }),
  decide: (id: string, body: object, role: Role) =>
    call(`/approvals/${id}/decision`, role, { method: 'POST', body: JSON.stringify(body) }),
}

export const demo = {
  list: async (): Promise<Summary[]> => DEMO,
  detail: async (id: string): Promise<Detail> => DEMO.find((d) => d.id === id) ?? DEMO[0],
}
