import { useState } from 'react'
import { api, describeError } from '../api/client'
import type { InvestigationSummary, Status } from '../api/types'
import { ago } from '../lib/describe'
import { Button, INPUT, Problem, StatusTag } from './ui'

// The evaluation suite writes its runs to the same table.
const isTest = (i: InvestigationSummary) => i.id.startsWith('EVA')
const first = (s: Status) => (s === 'awaiting_approval' ? 0 : 1)

export function IncidentList({ items, selected }: { items: InvestigationSummary[]; selected: string | null }) {
  const [tests, setTests] = useState(false)
  const hidden = items.filter(isTest).length
  const shown = items.filter((i) => tests || !isTest(i)).sort((a, b) => first(a.status) - first(b.status))
  return (
    <nav aria-label="Incidents">
      <ul className="divide-y divide-line">
        {shown.map((i) => (
          <li key={i.id}>
            <a href={`#/incidents/${encodeURIComponent(i.id)}`} aria-current={selected === i.id ? 'page' : undefined}
              className={`block space-y-1 border-l-4 px-3 py-3 hover:bg-sunken ${selected === i.id ? 'border-link bg-selected' : 'border-transparent'}`}>
              <span className="line-clamp-2">{i.user_query}</span>
              <span className="flex items-center justify-between text-xs text-muted"><StatusTag status={i.status} />{ago(i.created_at)}</span>
            </a>
          </li>
        ))}
      </ul>
      {hidden > 0 && <button type="button" onClick={() => setTests(!tests)} className="min-h-10 px-4 text-xs text-link underline">{tests ? 'Hide' : 'Show'} test runs ({hidden})</button>}
    </nav>
  )
}

const EXAMPLES: [string, string][] = [
  ["getting paged for web-frontend, latency is way up. what's going on?", 'Ends in a request to undo a release.'],
  ["order-service looks unhealthy in the dashboard but I can't tell what changed", 'Ends in a request to restart a service.'],
  ['requests through payment-service are hanging. is it payment-service or something else?', 'Follows the errors to a different service.'],
  ['our nightly data warehouse export produced no rows', 'Has no matching evidence, so the agent should say so.'],
]

export function NewIncident({ offline, empty, onStarted }: { offline: boolean; empty: boolean; onStarted: (id: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const start = async (query: string) => {
    if (query.trim().length < 10) { setError('Add a little more detail (at least 10 characters).'); return }
    setBusy(true); setError(null)
    try { onStarted((await api.start(query.trim())).id) } catch (e) { setError(describeError(e)); setText(query); setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-[640px] space-y-6 p-4 lg:p-8">
      <div>
        <h1 className="text-[22px] leading-[30px] font-semibold">What is going wrong?</h1>
        <p className="text-muted">The agent checks logs, metrics and past incidents, then suggests a cause and a fix. It can't change anything until a person approves.</p>
      </div>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void start(text) }}>
        <textarea rows={3} aria-label="What is going wrong?" value={text} onChange={(e) => setText(e.target.value)} className={INPUT}
          placeholder="Describe it the way you would to a colleague, and name the service if you know it" />
        {error && <Problem onClose={() => setError(null)}>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy || offline}>{busy ? 'Starting…' : 'Investigate'}</Button>
      </form>
      <div>
        <h2 className="text-[15px] font-semibold">{empty ? 'Nothing here yet. Start with an example' : 'Or start with an example'}</h2>
        <ul className="divide-y divide-line">
          {EXAMPLES.map(([query, note]) => (
            <li key={query}><button type="button" disabled={busy || offline} onClick={() => start(query)} className="w-full py-3 text-left hover:bg-sunken disabled:text-muted">
              <span className="block text-link underline underline-offset-2">{query}</span><span className="text-muted">{note}</span></button></li>
          ))}
        </ul>
      </div>
    </div>
  )
}
