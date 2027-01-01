import { authHeaders } from '../session'
import type {
  ApprovalDetail, AuditEvent, Calibration, Claims, DecisionRequest, EvalRunRow,
  Investigation, InvestigationSummary, SystemStatus, ToolCall, ToolInfo,
} from './types'

export const BASE = '/api'

/** The server answered, and said no. */
export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown
  constructor(status: number, detail: unknown) {
    super(typeof detail === 'string' ? detail : `HTTP ${status}`)
    this.status = status
    this.detail = detail
  }
}

/** Nothing that speaks our API answered: the server is down or unreachable. */
export class OfflineError extends Error {
  constructor() { super("Can't reach the IncidentIQ server.") }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  let body: unknown
  try {
    response = await fetch(BASE + path, {
      ...init,
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...authHeaders() },
    })
    // A proxy in front of a dead server answers with something that is not our JSON.
    body = JSON.parse(await response.text())
  } catch { throw new OfflineError() }
  if (!response.ok) throw new ApiError(response.status, (body as { detail?: unknown } | null)?.detail ?? body)
  return body as T
}

const post = <T,>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) })
const at = (id: string) => encodeURIComponent(id)

export const api = {
  investigations: () => request<InvestigationSummary[]>('/investigations?limit=200'),
  investigation: (id: string) => request<Investigation>(`/investigations/${at(id)}`),
  toolCalls: (id: string) => request<ToolCall[]>(`/investigations/${at(id)}/tool-calls`),
  audit: (id: string) => request<AuditEvent[]>(`/investigations/${at(id)}/audit`),
  approval: (id: string) => request<ApprovalDetail>(`/approvals/${at(id)}`),
  start: (query: string) => post<{ id: string }>('/investigations', { query }),
  resume: (id: string) => post<{ id: string }>(`/investigations/${at(id)}/resume`),
  decide: (id: string, body: DecisionRequest) => post<{ decision: string }>(`/approvals/${at(id)}/decision`, body),
  claims: (id: string) => request<Claims>(`/investigations/${at(id)}/claims`),
  checkClaims: (id: string) => post<Claims>(`/investigations/${at(id)}/claims`),
  tools: () => request<{ read_only: ToolInfo[]; approval_required: ToolInfo[] }>('/tools'),
  evalRuns: () => request<EvalRunRow[]>('/evals/runs'),
  calibration: () => request<Calibration>('/evals/calibration'),
  async status(): Promise<SystemStatus> {
    try { return await request<SystemStatus>('/readyz') } catch (e) {
      // "Not ready" still says what is configured and what is missing.
      if (e instanceof ApiError && e.status === 503) return e.detail as SystemStatus
      throw e
    }
  },
}

/** A readable message for any error the API returns, including 422 field lists. */
export function describeError(error: unknown): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : String(error)
  const d = error.detail
  if (typeof d === 'string') return d
  const line = (e: { loc?: unknown[]; msg?: string }, skip: number) =>
    [(e.loc ?? []).slice(skip).join('.'), e.msg].filter(Boolean).join(': ')
  if (Array.isArray(d)) return d.map((e) => line(e, 1)).join('; ')
  if (d && typeof d === 'object' && 'message' in d) {
    const { message, errors = [] } = d as { message: string; errors?: { loc: unknown[]; msg: string }[] }
    return errors.length ? `${message} (${errors.map((e) => line(e, 0)).join('; ')})` : message
  }
  return `The server answered with error ${error.status}.`
}
