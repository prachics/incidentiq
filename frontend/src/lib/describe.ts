// Turns what the API returns into the sentences on screen. Plain functions, no React.
import type { AuditEvent, Decision, NodeEvent, RetrievedDoc, ToolCall } from '../api/types'

type Args = Record<string, unknown>
const list = (v: unknown) => (Array.isArray(v) ? (v as Args[]) : [])
const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

/** "restart payment-db": an action as a person would say it. */
export function action(tool: string, args: Args): string {
  const service = String(args.service ?? 'a service')
  if (tool === 'restart_service') return `restart ${service}`
  if (tool === 'rollback_deploy') return `roll ${service} back to ${args.target_version ?? 'an earlier version'}`
  if (tool === 'scale_service') return `run ${args.replica_count ?? 'more'} copies of ${service}`
  return `${tool} on ${service}`
}

const DECISION: Record<Decision, string> = {
  approved: 'Approved', modified: 'Approved with changes', rejected: 'Rejected',
}
export const decisionLabel = (d: string) => DECISION[d as Decision] ?? d

const CHECK: Record<string, string> = {
  get_service_logs: 'error logs', get_metrics: 'metrics', get_recent_deploys: 'recent releases',
  get_service_dependencies: 'connected services', search_similar_incidents: 'past incident search',
}
/** "payment-db error logs" */
export const checkName = (t: ToolCall) =>
  [t.arguments.service, CHECK[t.tool_name] ?? t.tool_name].filter(Boolean).join(' ')

export const worked = (t: ToolCall) => t.status === 'success' || t.status === 'partial'

const signed = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n).toLocaleString('en-US')}%`

/** One line on what a check found, so raw data is never the first thing a reader meets. */
export function finding(t: ToolCall): string {
  if (!worked(t)) return t.error ?? `The check ${t.status}.`
  const r = (t.result ?? {}) as Args
  const cut = t.status === 'partial' ? ' (incomplete result)' : ''
  switch (t.tool_name) {
    case 'get_service_logs': {
      const n = Number(r.total_matching ?? 0)
      const top = list(r.distinct_signatures)[0]?.message
      return (n ? `${plural(n, 'error')}, most often “${top}”` : 'No errors') + cut
    }
    case 'get_metrics': {
      const rows = list(r.metrics)
      if (r.metric_name) rows.push({ metric_name: r.metric_name, pct_change_vs_yesterday: r.pct_change_vs_baseline })
      const moved = rows.filter((m) => Math.abs(Number(m.pct_change_vs_yesterday ?? 0)) >= 30
        || (m.same_hour_yesterday === 0 && Number(m.latest_hour) > 0))
      if (!moved.length) return `${plural(rows.length, 'metric')}, none far from normal${cut}`
      const say = moved.slice(0, 2).map((m) => `${m.metric_name} ${m.pct_change_vs_yesterday == null ? 'up from zero' : signed(Number(m.pct_change_vs_yesterday))}`)
      return `${say.join(', ')} against ${r.metric_name ? 'the period before' : 'the same hour yesterday'}${cut}`
    }
    case 'get_recent_deploys': {
      const d = list(r.deploys)
      return (d.length ? `${plural(d.length, 'release')}, latest ${d[0].version} at ${clock(String(d[0].deployed_at))}` : `No releases in ${r.time_window}`) + cut
    }
    case 'get_service_dependencies': {
      const names = (k: string) => list(r[k]).map((s) => s.service).join(', ')
      return [names('depends_on') && `Relies on ${names('depends_on')}`, names('called_by') && `used by ${names('called_by')}`]
        .filter(Boolean).join('; ') + cut || 'No connected services'
    }
    case 'search_similar_incidents': return `${plural(list(r.results).length, 'similar document')}${cut}`
    default: return `Finished${cut}`
  }
}

/** Times in the simulated world and on the server are UTC; say so once, in the label. */
export const clock = (iso: string) => {
  const d = new Date(iso)
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} ${d.toISOString().slice(11, 16)} UTC`
}

export const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)

export function ago(iso: string) {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  return s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

// ── Steps ───────────────────────────────────────────────────
export interface Step {
  label: string
  text: string
  ms: number
  ok: boolean
  notes: string[]
  /** Index into the tool calls, when this step ran a check. */
  tool?: number
  /** Which rejection this step handled, counting from 0. */
  rejection?: number
}

/**
 * Pairs each finished step with what the agent wrote down about it. Notes start with
 * their step's name ("plan: ...") and come in the same order as the steps, but a
 * step can leave several, so they are matched by name and not by position.
 */
export function steps(events: NodeEvent[], scratchpad: string[], tools: ToolCall[]): Step[] {
  let line = 0, call = 0, searches = 0, rejections = 0
  return events.map((e) => {
    const said: string[] = []
    while (line < scratchpad.length && scratchpad[line].startsWith(`${e.node}:`)) {
      said.push(scratchpad[line].slice(e.node.length + 1).trim())
      line += 1
    }
    const step: Step = { label: e.node, text: said.join(' '), ms: e.duration_ms, ok: e.ok !== false, notes: [] }
    switch (e.node) {
      case 'intake':
        step.label = 'Read the report'
        step.text = e.service ? `It is about ${e.service}.` : 'It does not name a service.'
        break
      case 'retrieve':
        step.label = searches++ ? 'Searched again with new findings' : 'Searched past incidents'
        if (step.ok) step.text = `${plural(Number(e.count ?? 0), 'matching document')}.`
        break
      case 'plan':
        step.label = 'Chose a check'
        step.text = step.text.replace(/^\w+ - /, '')
        break
      case 'execute_tool': {
        const attempts = Number(e.attempts ?? 1)
        step.tool = call + attempts - 1
        call += attempts
        const done = tools[step.tool]
        step.label = !done ? `Ran ${e.tool}` : done.tool_name === 'search_similar_incidents' ? 'Looked up incidents with these errors' : `Checked ${checkName(done)}`
        if (done) step.text = finding(done)
        if (attempts > 1) step.notes.push(`${attempts} tries`)
        if (e.transport === 'mcp') step.notes.push('via MCP tool server')
        break
      }
      case 'reflect':
        step.label = 'Weighed the evidence'
        step.text = step.text.replace(/^(sufficient|need more) - /, '')
        if (e.sufficient === false) step.notes.push('Needs more evidence')
        break
      case 'propose':
        step.label = e.abstained ? 'Decided not to name a cause' : 'Proposed a cause'
        step.text = ''
        break
      case 'await_approval': step.label = 'Asked for approval'; step.text = ''; break
      case 'act':
        step.label = 'Acted on the decision'
        if (e.decision === 'rejected') step.rejection = rejections++
        step.text = step.rejection !== undefined ? 'The proposal was rejected, so nothing was changed.' : step.ok ? 'The approved action was carried out.' : step.text
        break
      case 'summarize': step.label = 'Wrote the summary'; step.text = ''; break
    }
    return step
  })
}

// ── Evidence ────────────────────────────────────────────────
/** One entry per document: search returns passages, and two can share a document. */
export function documents(docs: RetrievedDoc[], cited: string[]): (RetrievedDoc & { cited: boolean })[] {
  const seen = new Map<string, RetrievedDoc>()
  for (const d of docs) if (!seen.has(d.parent_doc_id)) seen.set(d.parent_doc_id, d)
  return [...seen.values()].map((d) => ({ ...d, cited: cited.includes(d.parent_doc_id) }))
    .sort((a, b) => Number(b.cited) - Number(a.cited))
}

const nth = (n: number) => {
  const tail = n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${tail}`
}
export function ranks(d: RetrievedDoc): string {
  const parts = [d.vector_rank && `${nth(d.vector_rank)} by meaning`, d.keyword_rank && `${nth(d.keyword_rank)} by keywords`].filter(Boolean)
  return parts.length ? `Ranked ${parts.join(', ')}` : ''
}

// ── Audit trail ─────────────────────────────────────────────
export function auditSentence(e: AuditEvent): string {
  const p = e.payload
  switch (e.event_type) {
    case 'investigation_requested': return 'Reported the incident.'
    case 'investigation_resumed': return 'Resumed the investigation from its last saved step.'
    case 'approval_requested': return `Asked for approval to ${action(String(p.tool), (p.arguments ?? {}) as Args)}.`
    case 'approval_decided': return `${decisionLabel(String(p.decision))} the proposal${p.reason ? `: “${p.reason}”` : '.'}`.replace('Approved with changes the proposal', 'Approved the proposal with changes')
    case 'approval_rejected': return 'The rejection and its reason were handed back to the agent.'
    case 'action_executed': {
      const r = (p.result ?? {}) as Args
      return `Carried out the approved action${r.operation_id ? `, operation ${r.operation_id}` : ''}.`
    }
    case 'action_already_executed': return 'Found the action already done, and did not run it again.'
    case 'action_failed': return `The approved action failed: ${p.error}`
    case 'claims_checked': return 'Checked the summary against the evidence.'
    default: return e.event_type.replace(/_/g, ' ')
  }
}
