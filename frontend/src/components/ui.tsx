import type { ReactNode } from 'react'
import type { Status } from '../types'

const STATUS: Record<Status, { label: string; cls: string; pulse?: boolean }> = {
  queued: { label: 'QUEUED', cls: 'text-muted' },
  running: { label: 'RUNNING', cls: 'text-fg', pulse: true },
  awaiting_approval: { label: 'NEEDS APPROVAL', cls: 'text-warn' },
  complete: { label: 'DONE', cls: 'text-ok' },
  failed: { label: 'FAILED', cls: 'text-bad' },
}

export function StatusPill({ status }: { status: Status }) {
  const s = STATUS[status]
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-medium tracking-wide ${s.cls}`}>
      <span className={`dot size-1.5 bg-current ${s.pulse ? 'animate-pulse' : ''}`} />{s.label}
    </span>
  )
}

export function ago(iso: string) {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

/** A bordered section with a mono caption, like a pane in a terminal multiplexer. */
export function Card({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="border border-line bg-panel">
      {title && (
        <header className="flex items-center justify-between border-b border-line px-4 py-2">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-faint">{title}</h2>{right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  )
}

export const Mono = ({ children }: { children: ReactNode }) =>
  <code className="bg-raised px-1.5 py-0.5 font-mono text-[12px] text-muted">{children}</code>

/** Small mono label above a value. */
export const Label = ({ children }: { children: ReactNode }) =>
  <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-faint">{children}</p>
