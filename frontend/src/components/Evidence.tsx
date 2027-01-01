import { useEffect, useRef, type ReactNode } from 'react'
import type { Case } from '../useCase'
import { checkName, documents, duration, finding, ranks, worked } from '../lib/describe'
import { H2, LinkButton, Raw } from './ui'

/** A source that scrolls into view, highlights and takes focus when it is opened. */
function Source({ id, open, children }: { id: string; open: { source: string; n: number } | null; children: ReactNode }) {
  const ref = useRef<HTMLLIElement>(null)
  const chosen = open?.source === id
  useEffect(() => {
    if (!chosen) return
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView?.({ block: 'start' })
  }, [chosen, open?.n])
  return <li ref={ref} tabIndex={-1} className={`scroll-mt-14 space-y-1 px-4 py-3 ${chosen ? 'bg-selected' : ''}`}>{children}</li>
}

interface Props { data: Case; open: { source: string; n: number } | null; onBack?: () => void }

export function Evidence({ data, open, onBack }: Props) {
  const { inv, tools } = data
  const docs = documents(inv.retrieved_docs ?? [], inv.proposal?.evidence_citations ?? [])
  return (
    <div className="divide-y divide-line">
      {onBack && open && <div className="px-4 py-3"><LinkButton onClick={onBack}>Back to diagnosis</LinkButton></div>}
      <section aria-label="Checks the agent ran">
        <div className="px-4 pt-3"><H2>Checks the agent ran</H2></div>
        {tools.length === 0 && <p className="px-4 py-3 text-muted">None yet.</p>}
        <ul className="divide-y divide-line">
          {tools.map((t, i) => (
            <Source key={i} id={`check:${i}`} open={open}>
              <div className="flex justify-between gap-3">
                <p className="font-medium first-letter:uppercase">{checkName(t)}</p>
                <span className="shrink-0 text-xs text-muted">{duration(t.latency_ms ?? 0)}{t.attempt > 1 ? ` · try ${t.attempt}` : ''}</span>
              </div>
              <p className={`break-words ${worked(t) ? '' : 'text-bad'}`}>{finding(t)}</p>
              {t.injected_failure && <p className="text-xs text-wait">Failure added on purpose to test recovery.</p>}
              <p className="font-mono text-xs break-words text-muted">{t.tool_name}({Object.entries(t.arguments).map(([k, v]) => `${k}=${v}`).join(', ')})</p>
              <Raw label="Raw result" value={worked(t) ? t.result : t.error} />
            </Source>
          ))}
        </ul>
      </section>
      <section aria-label="Past incidents and runbooks">
        <div className="px-4 pt-3"><H2>Past incidents and runbooks</H2></div>
        {docs.length === 0 && <p className="px-4 py-3 text-muted">None found yet.</p>}
        <ul className="divide-y divide-line">
          {docs.map((d) => (
            <Source key={d.parent_doc_id} id={`doc:${d.parent_doc_id}`} open={open}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-mono text-xs">{d.parent_doc_id}</span>
                <span className={`text-xs ${d.cited ? 'font-semibold text-link' : 'text-muted'}`}>{d.cited ? 'Cited in diagnosis' : 'Found, not cited'}</span>
              </div>
              <p className="font-medium">{d.title}</p>
              <p className="text-xs text-muted">{ranks(d)}</p>
              <details open={open?.source === `doc:${d.parent_doc_id}` || undefined}>
                <summary className="py-1 text-xs text-link">What it says</summary>
                <p className="whitespace-pre-wrap break-words">{d.excerpt}</p>
              </details>
            </Source>
          ))}
        </ul>
      </section>
    </div>
  )
}
