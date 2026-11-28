import { CheckCircle2, CircleAlert, CircleHelp, Loader2, ScanSearch } from 'lucide-react'
import { useState } from 'react'
import type { Claim, ClaimsPayload } from '../types'
import { Card, Mono } from './ui'

const VERDICT = {
  supported: { icon: CheckCircle2, cls: 'text-ok' },
  unsupported: { icon: CircleHelp, cls: 'text-warn' },
  contradicted: { icon: CircleAlert, cls: 'text-bad' },
} as const

function Row({ c }: { c: Claim }) {
  const v = VERDICT[c.verdict] ?? VERDICT.unsupported
  return (
    <li className="flex items-start gap-2.5 py-2">
      <v.icon size={15} className={`mt-0.5 shrink-0 ${v.cls}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-fg/90">{c.text}</p>
        <p className="mt-0.5 line-clamp-1 break-all text-xs text-faint">
          {c.ref ? <>Evidence <Mono>{c.ref}</Mono></> : 'No evidence found in context'}
        </p>
      </div>
    </li>
  )
}

interface Props { claims?: Claim[]; meta?: ClaimsPayload; canCheck: boolean; onCheck?: () => Promise<void> }

export default function ClaimsCard({ claims, meta, canCheck, onCheck }: Props) {
  const [busy, setBusy] = useState(false)
  const checked = !!claims && claims.length > 0
  const supported = claims?.filter((c) => c.verdict === 'supported').length ?? 0

  const run = async () => { setBusy(true); try { await onCheck?.() } finally { setBusy(false) } }

  return (
    <Card title="Claims checked against evidence"
      right={checked ? <span className="text-xs text-faint">{supported} of {claims!.length} supported</span> : undefined}>
      {checked ? (
        <>
          <ul className="divide-y divide-line">{claims!.map((c, i) => <Row key={i} c={c} />)}</ul>
          <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-faint">
            Judged by <Mono>{meta?.judge_model ?? 'an LLM'}</Mono>.{' '}
            {meta?.calibrated ? 'Calibrated against human labels.' : 'This judge is not yet calibrated against human labels, so treat verdicts as one model’s opinion, not ground truth.'}
          </p>
        </>
      ) : (
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-muted">Break the answer into individual claims and check each against the evidence the agent had.</p>
          {onCheck && (
            <button onClick={run} disabled={busy || !canCheck}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-line px-3 py-2 text-sm text-fg transition hover:bg-raised disabled:opacity-50">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <ScanSearch size={14} />}{busy ? 'Checking…' : 'Check claims'}
            </button>
          )}
        </div>
      )}
    </Card>
  )
}
