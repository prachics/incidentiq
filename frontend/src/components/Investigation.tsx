import { RotateCcw, Wrench } from 'lucide-react'
import type { DecisionBody, Detail, ToolCall } from '../types'
import ApprovalCard from './ApprovalCard'
import ClaimsCard from './ClaimsCard'
import { Card, Label, Mono, StatusPill, ago } from './ui'

const TOOL: Record<string, string> = {
  get_service_logs: 'Read error logs',
  get_metrics: 'Check a metric',
  get_recent_deploys: 'Look for recent deploys',
  get_service_dependencies: 'See what it depends on',
  search_similar_incidents: 'Search past incidents',
  restart_service: 'Restart service',
  rollback_deploy: 'Roll back deploy',
  scale_service: 'Change replica count',
}

/** One plain-English line per tool result, so the raw JSON isn't the first thing a reader meets. */
function summarise(t: ToolCall): string {
  const r = t.result as Record<string, unknown> | null
  if (!r || typeof r !== 'object') return ''
  const arr = (k: string) => (Array.isArray(r[k]) ? (r[k] as unknown[]) : null)
  switch (t.tool_name) {
    case 'get_service_logs': {
      const n = Number(r.total_matching ?? 0)
      const first = (arr('sample_lines')?.[0] as { message?: string } | undefined)?.message
      return n === 0 ? 'No matching errors.' : `${n} matching errors. e.g. “${(first ?? '').slice(0, 90)}”`
    }
    case 'get_metrics': {
      const c = r.current_value, d = r.pct_change_vs_baseline
      return c != null ? `${r.metric_name}: ${Number(c).toFixed(2)}${d != null ? ` (${Number(d) >= 0 ? '+' : ''}${Number(d).toFixed(0)}% vs normal)` : ''}` : ''
    }
    case 'get_recent_deploys': return (arr('deploys')?.length ?? 0) === 0 ? 'No deploys in the window.' : `${arr('deploys')!.length} recent deploys.`
    case 'get_service_dependencies': {
      const dep = arr('depends_on')?.map((x) => (x as { service: string }).service).join(', ')
      return dep ? `Depends on: ${dep}` : 'No downstream dependencies listed.'
    }
    case 'search_similar_incidents': return `${arr('results')?.length ?? 0} similar past incidents or runbooks found.`
    default: return ''
  }
}

function ToolRow({ t }: { t: ToolCall }) {
  const ok = t.status === 'success' || t.status === 'partial'
  const line = ok ? summarise(t) : t.error
  return (
    <li className="relative pl-6">
      <span className={`dot absolute left-0 top-1.5 grid size-4 place-items-center ${ok ? 'bg-ok/15 text-ok' : 'bg-bad/15 text-bad'}`}>
        {t.attempt > 1 ? <RotateCcw size={9} /> : <Wrench size={9} />}
      </span>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[13px] font-medium">{TOOL[t.tool_name] ?? t.tool_name}</span>
        <span className="font-mono text-[11px] text-faint">{Object.values(t.arguments).join(', ')}</span>
        <span className="ml-auto font-mono text-[11px] text-faint">{t.latency_ms ?? '–'} ms{t.attempt > 1 ? ` · retry ${t.attempt - 1}` : ''}</span>
      </div>
      {line && <p className={`mt-0.5 text-[13px] ${ok ? 'text-muted' : 'text-bad'}`}>{line}{t.injected_failure && ' (failure injected on purpose to test recovery)'}</p>}
      <details className="mt-0.5"><summary className="cursor-pointer font-mono text-[11px] text-faint hover:text-muted">raw output</summary>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all bg-bg p-2 font-mono text-[11px] text-muted">{ok ? JSON.stringify(t.result, null, 1) : t.error}</pre></details>
    </li>
  )
}

interface Props {
  inv: Detail; canDecide: boolean
  onDecide: (approvalId: string, body: DecisionBody) => void
  onCheck?: () => Promise<void>
}

export default function Investigation({ inv, canDecide, onDecide, onCheck }: Props) {
  const p = inv.proposal
  const pending = inv.approvals.find((a) => a.decision === null)

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-6 py-8">
      <div>
        <div className="flex items-center gap-3 font-mono text-xs text-faint">
          <StatusPill status={inv.status} /><span>·</span><span>{inv.id}</span><span>·</span><span>{ago(inv.created_at)}</span>
        </div>
        <h1 className="mt-2 text-xl font-semibold">{inv.user_query}</h1>
      </div>

      {inv.failure_reason && <Card><p className="text-sm text-bad">{inv.failure_reason}</p></Card>}

      <Card title="Diagnosis" right={p?.confidence != null && <span className="text-xs text-muted">{Math.round(p.confidence * 100)}% confidence</span>}>
        {p?.abstained ? (
          <div>
            <p className="text-sm font-medium text-warn">Abstained — not enough evidence</p>
            <p className="mt-1 text-sm text-muted">{inv.final_summary}</p>
          </div>
        ) : p?.root_cause ? (
          <div className="space-y-3">
            <div><Label>Likely root cause</Label>
              <p className="mt-1 text-[15px] leading-relaxed">{p.root_cause}</p></div>
            <div><Label>Proposed fix</Label>
              <p className="mt-1 text-[15px] leading-relaxed">{p.remediation}</p></div>
            {inv.final_summary && <p className="text-sm text-muted">{inv.final_summary}</p>}
          </div>
        ) : pending ? (
          <p className="text-sm text-muted">The agent finished investigating and proposed an action. Review it below before anything changes.</p>
        ) : inv.status === 'complete' ? (
          <p className="text-sm text-muted">{inv.final_summary ?? 'Investigation finished.'}</p>
        ) : <p className="text-sm text-muted">The agent is still gathering evidence…</p>}
      </Card>

      {pending && (
        <ApprovalCard approval={pending} canDecide={canDecide} onDecide={(b) => onDecide(pending.id, b)} />
      )}

      {(inv.status === 'complete' || (inv.claims && inv.claims.length > 0)) && (
        <ClaimsCard claims={inv.claims} meta={inv.claims_meta} canCheck={!!inv.final_summary || !!inv.claims?.length} onCheck={onCheck} />
      )}

      {inv.tool_calls.length > 0 && (
        <Card title={`What the agent checked · ${inv.tool_calls.length} steps`}>
          <ul className="space-y-3.5 border-l border-line ml-2 pl-2">{inv.tool_calls.map((t, i) => <ToolRow key={i} t={t} />)}</ul>
        </Card>
      )}

      {inv.retrieved_docs && inv.retrieved_docs.length > 0 && (
        <Card title={`Past incidents and runbooks it read · ${inv.retrieved_docs.length}`}>
          <ul className="divide-y divide-line">
            {inv.retrieved_docs.map((d) => (
              <li key={d.parent_doc_id}>
                <details className="group py-2">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-sm">
                    <Mono>{d.parent_doc_id}</Mono><span className="truncate text-muted">{d.title ?? d.doc_type}</span>
                    <span className="ml-auto shrink-0 text-xs text-faint">{(d.rrf_score ?? d.score)?.toFixed(3) ?? ''}</span>
                  </summary>
                  {d.excerpt && <p className="mt-2 whitespace-pre-wrap rounded-sm bg-bg p-3 font-mono text-[11px] leading-relaxed text-muted">{d.excerpt}</p>}
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {inv.approvals.filter((a) => a.decision).map((a) => (
        <ApprovalCard key={a.id} approval={a} canDecide={false} onDecide={() => {}} />
      ))}
    </div>
  )
}
