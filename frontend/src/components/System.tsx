import { useEffect, useState } from 'react'
import { api, describeError } from '../api/client'
import type { Calibration, EvalRunRow, SystemStatus, ToolInfo } from '../api/types'
import { clock } from '../lib/describe'
import { H2, Problem } from './ui'

const Table = ({ rows }: { rows: [string, string][] }) => (
  <dl className="divide-y divide-line border-y border-line">
    {rows.map(([k, v]) => <div key={k} className="gap-4 py-2 sm:grid sm:grid-cols-[220px_1fr]"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
  </dl>
)
/** Failure notes can carry a whole validation dump after the sentence that matters. */
const short = (why: string) => why.split(': [{')[0].replace(/^./, (c) => c.toUpperCase())
const pct = (x: number | null) => (x === null ? 'not recorded' : `${Math.round(x * 100)}%`)

export function System({ status }: { status: SystemStatus | null }) {
  const [tools, setTools] = useState<{ read_only: ToolInfo[]; approval_required: ToolInfo[] } | null>(null)
  const [runs, setRuns] = useState<EvalRunRow[]>([])
  const [cal, setCal] = useState<Calibration | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    Promise.all([api.tools().then(setTools), api.evalRuns().then(setRuns), api.calibration().then(setCal)])
      .catch((e) => setError(describeError(e)))
  }, [])
  const k = cal?.present ? cal.data : undefined
  return (
    <div className="mx-auto max-w-[820px] space-y-8 p-4 lg:p-8">
      <h1 className="text-[22px] leading-[30px] font-semibold">System</h1>
      {error && <Problem>{error}</Problem>}
      <section className="space-y-2"><H2>Running now</H2>
        {status ? <Table rows={[
          ['Database', status.database === 'ok' ? 'PostgreSQL, connected' : status.database],
          ['Search index', `${(status.indexed_chunks ?? 0).toLocaleString('en-US')} passages in pgvector`],
          ['Reasoning', status.llm_provider === 'rules' ? 'Offline rules, no AI model' : `${status.llm_model} (${status.llm_provider})`],
          ['Meaning search model', status.embedding_model],
          ['How the agent reaches its checks', status.tool_transport === 'mcp' ? 'Through a separate MCP tool server with read-only database access' : 'Directly, in the same process'],
        ]} /> : <p className="text-muted">Loading…</p>}
      </section>
      {tools && <>
        <section className="space-y-2"><H2>The agent can run these alone</H2><Table rows={tools.read_only.map((t) => [t.name, t.description])} /></section>
        <section className="space-y-2"><H2>These need a person's approval</H2><Table rows={tools.approval_required.map((t) => [t.name, t.description])} /></section>
      </>}
      <section className="space-y-2"><H2>Quality results</H2>
        <p className="text-muted">Each scenario is a made-up incident with a known answer. These were measured earlier with the model named here, not with what is running now.</p>
        {runs.length === 0 ? <p>No quality results yet.</p> : runs.map((r) => (
          <div key={r.id} className="space-y-2 border-t border-line pt-3">
            <p><strong>{r.valid ? `${pct(r.task_completion)} solved` : 'Not a valid result'}</strong>, {r.n} scenarios, {r.model ?? 'unknown model'}{r.generated_at ? `, ${clock(r.generated_at)}` : ''}.
              {r.valid ? r.n < 100 && ' A sample this small is not conclusive.' : ` ${r.harness_errors} scenarios broke before the agent ran.`}</p>
            {r.failed.length > 0 && <details><summary className="cursor-pointer text-link">What it got wrong ({r.failed.length})</summary>
              <ul className="mt-2 space-y-2">{r.failed.map((f) => <li key={f.query} className="min-w-0 break-words">“{f.query}”<span className="block text-muted">{short(f.why)}</span></li>)}</ul></details>}
          </div>))}
        {k?.kappa != null && <p>The automatic judge agreed with {k.labeller ?? 'a person'} on {k.n_labelled} claims at a kappa of {k.kappa.toFixed(2)} (1 is full agreement, 0 is chance).</p>}
      </section>
    </div>
  )
}
