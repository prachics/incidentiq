import { Check, CircleAlert, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Case } from '../useCase'
import { ACTIVE } from '../useCase'
import { duration, steps } from '../lib/describe'
import { H2, LinkButton } from './ui'

/** Counts from when this page last saw a step finish, so a slow step never looks frozen. */
function Working() {
  const [start] = useState(() => Date.now())
  const [now, setNow] = useState(start)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round((now - start) / 1000))
  return (
    <li className="flex items-center gap-3 py-2 text-link">
      <LoaderCircle size={16} className="shrink-0 motion-safe:animate-spin" aria-hidden />
      {s > 15 ? `Still working. Last step finished ${s} s ago.` : `Working on the next step · ${s} s`}
    </li>
  )
}

export function Steps({ data, onOpen }: { data: Case; onOpen: (source: string) => void }) {
  const { inv, tools, approvals } = data
  const all = steps(inv.events ?? [], inv.scratchpad ?? [], tools)
  const reasons = approvals.filter((a) => a.decision === 'rejected').map((a) => a.rejection_reason)
  const last = all[all.length - 1]
  return (
    <section aria-label="Steps" className="space-y-2">
      <H2>Steps</H2>
      <p className="sr-only" role="status">{last ? `Step ${all.length} finished: ${last.label}` : ''}</p>
      <ol className="divide-y divide-line">
        {all.map((s, i) => (
          <li key={i} className="py-2">
            <div className="flex gap-3">
              {s.ok ? <Check size={16} className="mt-[3px] shrink-0 text-ok" aria-label="Done" /> : <CircleAlert size={16} className="mt-[3px] shrink-0 text-bad" aria-label="Problem" />}
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-3">
                  {s.tool !== undefined && tools[s.tool]
                    ? <LinkButton onClick={() => onOpen(`check:${s.tool}`)} className="font-medium">{s.label}</LinkButton>
                    : <span className="font-medium">{s.label}</span>}
                  <span className="shrink-0 text-xs text-muted tabular-nums">{duration(s.ms)}</span>
                </div>
                {s.text && <p className="break-words text-muted">{s.text}</p>}
                {s.notes.length > 0 && <p className="text-xs text-muted">{s.notes.join(' · ')}</p>}
              </div>
            </div>
            {s.rejection !== undefined && <p className="mt-2 rounded-[6px] bg-wait-bg px-3 py-2 text-wait">Revised after rejection: “{reasons[s.rejection]}”</p>}
          </li>
        ))}
        {ACTIVE.has(inv.status) && <Working key={all.length} />}
      </ol>
    </section>
  )
}
