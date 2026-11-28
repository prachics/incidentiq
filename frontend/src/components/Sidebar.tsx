import { useState } from 'react'
import type { Summary } from '../types'
import { StatusPill, ago } from './ui'

interface Props {
  items: Summary[]; selected: string | null; onSelect: (id: string) => void
  onStart: (q: string) => void; demo: boolean
  view: 'incidents' | 'evals'; onView: (v: 'incidents' | 'evals') => void
  open: boolean
}

// Investigations created by the eval harness are test fixtures, not real incidents.
const isEval = (i: Summary) => i.id.startsWith('EVAL-')

export default function Sidebar({ items, selected, onSelect, onStart, demo, view, onView, open }: Props) {
  const [q, setQ] = useState('')
  const [showEval, setShowEval] = useState(false)
  const evalCount = items.filter(isEval).length
  const shown = showEval ? items : items.filter((i) => !isEval(i))
  const pending = shown.filter((i) => i.status === 'awaiting_approval').length

  return (
    <aside className={`${open ? 'flex' : 'hidden'} h-full w-full shrink-0 flex-col border-r border-line bg-panel md:flex md:w-[320px]`}>
      <div className="flex items-baseline gap-2 border-b border-line px-4 py-3">
        <span className="font-mono text-sm font-medium">incidentiq<span className="caret text-warn">_</span></span>
        {demo && <span className="ml-auto border border-line px-1.5 py-0.5 font-mono text-[10px] text-faint">SAMPLE DATA</span>}
      </div>

      <nav className="grid grid-cols-2 border-b border-line font-mono text-xs">
        {([['incidents', 'Incidents'], ['evals', 'Quality checks']] as const).map(([v, label]) => (
          <button key={v} onClick={() => onView(v)}
            className={`py-2.5 transition-colors ${view === v ? 'bg-raised text-fg' : 'text-faint hover:text-muted'}`}>{label}</button>
        ))}
      </nav>

      <form className="border-b border-line p-3" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { onStart(q.trim()); setQ('') } }}>
        <label htmlFor="new-incident" className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.12em] text-faint">New investigation</label>
        <div className="flex border border-line bg-bg focus-within:border-muted">
          <span className="select-none py-2 pl-3 font-mono text-sm text-faint">&gt;</span>
          <input id="new-incident" value={q} onChange={(e) => setQ(e.target.value)} disabled={demo}
            placeholder={demo ? 'disabled in sample mode' : 'checkout is timing out…'}
            className="w-full bg-transparent px-2 py-2 text-sm outline-none placeholder:text-faint" />
        </div>
      </form>

      <div className="flex items-center justify-between px-4 py-2 font-mono text-[11px] uppercase tracking-[0.12em] text-faint">
        <span>Investigations · {shown.length}</span>
        {pending > 0 && <span className="text-warn">{pending} waiting on you</span>}
      </div>

      <ul className="flex-1 overflow-y-auto">
        {shown.length === 0 && <li className="px-4 py-6 text-sm text-faint">Nothing yet. Describe an incident above.</li>}
        {shown.map((i) => (
          <li key={i.id} className="border-t border-line first:border-t-0">
            <button onClick={() => onSelect(i.id)}
              className={`w-full border-l-2 px-4 py-3 text-left transition-colors hover:bg-raised ${selected === i.id ? 'border-l-fg bg-raised' : 'border-l-transparent'}`}>
              <p className="line-clamp-2 text-[13px] leading-snug">{i.user_query}</p>
              <div className="mt-1.5 flex items-center justify-between">
                <StatusPill status={i.status} /><span className="font-mono text-[11px] text-faint">{ago(i.created_at)}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>

      {evalCount > 0 && (
        <button onClick={() => setShowEval((s) => !s)}
          className="border-t border-line px-4 py-2.5 text-left font-mono text-[11px] text-faint hover:text-muted">
          {showEval ? 'hide' : 'show'} {evalCount} automated test runs
        </button>
      )}
    </aside>
  )
}
