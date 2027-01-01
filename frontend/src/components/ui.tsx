import { Check, CircleAlert, CircleDot, Clock, Hourglass, type LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { Status } from '../api/types'

const STATUS: Record<Status, { label: string; icon: LucideIcon; cls: string }> = {
  queued: { label: 'Queued', icon: Clock, cls: 'bg-sunken text-muted' },
  running: { label: 'Investigating', icon: CircleDot, cls: 'bg-selected text-link' },
  awaiting_approval: { label: 'Needs approval', icon: Hourglass, cls: 'bg-wait-bg text-wait' },
  complete: { label: 'Complete', icon: Check, cls: 'bg-ok-bg text-ok' },
  failed: { label: 'Failed', icon: CircleAlert, cls: 'bg-bad-bg text-bad' },
}

export function StatusTag({ status }: { status: Status }) {
  const s = STATUS[status]
  return (
    <span className={`inline-flex items-center gap-1 rounded-[6px] px-2 text-xs leading-5 ${s.cls}`}>
      <s.icon size={12} aria-hidden />{s.label}
    </span>
  )
}

const KIND = {
  primary: 'bg-link text-white hover:bg-ink disabled:bg-sunken disabled:text-muted',
  plain: 'border border-field bg-surface text-ink hover:bg-sunken disabled:border-line disabled:text-muted disabled:hover:bg-surface',
  danger: 'bg-bad text-white hover:bg-ink disabled:bg-sunken disabled:text-muted',
}
export function Button({ kind = 'plain', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof KIND }) {
  return <button type="button" {...rest}
    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[6px] px-4 font-medium sm:min-h-10 ${KIND[kind]} ${className}`} />
}

export const INPUT = 'w-full rounded-[6px] border border-field bg-surface px-3 py-2'

export const H2 = ({ children }: { children: ReactNode }) => <h2 className="text-[15px] font-semibold">{children}</h2>

/** An error stays until the person fixes it or closes it. */
export function Problem({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-[6px] bg-bad-bg px-3 py-2 text-bad">
      <CircleAlert size={16} className="mt-[3px] shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {onClose && <button type="button" onClick={onClose} className="shrink-0 underline">Dismiss</button>}
    </div>
  )
}

export function Raw({ label, value }: { label: string; value: unknown }) {
  return (
    <details>
      <summary className="py-1 text-xs text-link">{label}</summary>
      <pre tabIndex={0} aria-label={label} className="max-h-72 overflow-auto rounded-[6px] bg-sunken p-3 font-mono text-xs leading-[18px] whitespace-pre-wrap break-words">
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </details>
  )
}

export const LinkButton = (p: ButtonHTMLAttributes<HTMLButtonElement>) =>
  <button type="button" {...p} className={`min-h-6 text-left text-link underline underline-offset-2 hover:text-ink ${p.className ?? ''}`} />
