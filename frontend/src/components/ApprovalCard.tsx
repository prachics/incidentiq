import { Check, ShieldAlert, X } from 'lucide-react'
import { useState } from 'react'
import type { Approval, DecisionBody } from '../types'
import { Label, Mono } from './ui'

interface Props {
  approval: Approval; canDecide: boolean
  onDecide: (body: DecisionBody) => void
}

const ACTIONS: Record<string, string> = {
  restart_service: 'Restart a service',
  rollback_deploy: 'Roll back a deploy',
  scale_service: 'Change how many copies of a service are running',
}
const FIELD: Record<string, string> = {
  service: 'Service', version: 'Roll back to version', replicas: 'Replicas', target_replicas: 'Replicas', reason: 'Reason',
}
const humanKey = (k: string) => FIELD[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

type Args = Record<string, unknown>
const isScalar = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v)

export default function ApprovalCard({ approval, canDecide, onDecide }: Props) {
  const original = approval.proposed_arguments as Args
  const [args, setArgs] = useState<Args>(original)
  const [json, setJson] = useState(JSON.stringify(original, null, 2))
  const [advanced, setAdvanced] = useState(false)
  const [reason, setReason] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const decided = approval.decision !== null

  let parsed: Args | null = args
  if (advanced) { try { parsed = JSON.parse(json) } catch { parsed = null } }
  const edited = parsed !== null && JSON.stringify(parsed) !== JSON.stringify(original)
  const simple = Object.values(original).every(isScalar)

  const setField = (k: string, raw: string) => {
    const was = original[k]
    setArgs((a) => ({ ...a, [k]: typeof was === 'number' ? (raw === '' || Number.isNaN(Number(raw)) ? raw : Number(raw)) : raw }))
  }

  return (
    <div className="border border-warn/50 bg-warn/[0.04] p-4">
      <div className="flex items-center gap-2 text-warn">
        <ShieldAlert size={15} />
        <span className="font-mono text-[11px] uppercase tracking-[0.12em]">{decided ? 'Decision recorded' : 'Your decision is needed'}</span>
      </div>
      <p className="mt-2 text-sm text-muted">
        The agent wants to <b className="text-fg">{ACTIONS[approval.proposed_tool]?.toLowerCase() ?? approval.proposed_tool}</b>
        {' '}(<Mono>{approval.proposed_tool}</Mono>). Nothing changes until someone approves.
      </p>
      {approval.reasoning && <p className="mt-3 text-sm leading-relaxed">{approval.reasoning}</p>}

      {approval.evidence && approval.evidence.length > 0 && (
        <div className="mt-3">
          <Label>Based on</Label>
          <ul className="mt-1.5 space-y-1.5">
            {approval.evidence.map((e) => (
              <li key={e.ref} className="flex gap-2 text-[13px] text-muted"><Mono>{e.ref}</Mono><span>{e.text}</span></li>
            ))}
          </ul>
        </div>
      )}

      {decided ? (
        <p className="mt-4 text-sm text-muted">
          {approval.decision === 'approve' ? 'Approved' : 'Rejected'} by <b className="text-fg">{approval.decided_by}</b>
          {approval.rejection_reason && <> — “{approval.rejection_reason}”</>}
        </p>
      ) : (
        <>
          <div className="mt-4 flex items-baseline justify-between">
            <Label>Details (you can change these)</Label>
            {simple && (
              <button className="font-mono text-[11px] text-faint underline underline-offset-2 hover:text-muted"
                onClick={() => { if (advanced) { try { setArgs(JSON.parse(json)) } catch { /* keep */ } } else setJson(JSON.stringify(args, null, 2)); setAdvanced(!advanced) }}>
                {advanced ? 'use form' : 'edit as JSON'}
              </button>
            )}
          </div>

          {!advanced && simple ? (
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              {Object.keys(original).map((k) => (
                <label key={k} className="block text-xs text-muted">{humanKey(k)}
                  <input value={String(args[k] ?? '')} onChange={(e) => setField(k, e.target.value)} disabled={!canDecide}
                    className="mt-1 w-full border border-line bg-bg px-3 py-2 font-mono text-[13px] text-fg outline-none focus:border-muted disabled:opacity-60" />
                </label>
              ))}
            </div>
          ) : (
            <>
              <textarea value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} rows={4} aria-label="Arguments as JSON"
                className="mt-2 w-full border border-line bg-bg p-3 font-mono text-[12px] outline-none focus:border-muted" />
              {parsed === null && <p className="mt-1 text-xs text-bad">That is not valid JSON yet.</p>}
            </>
          )}

          {rejecting && (
            <input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="Why reject? Required: the agent reads this."
              className="mt-3 w-full border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-bad/60" />
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {!rejecting ? (
              <>
                <button disabled={!canDecide || parsed === null}
                  onClick={() => onDecide({ decision: 'approve', ...(edited ? { arguments: parsed as Record<string, unknown> } : {}) })}
                  className="inline-flex items-center gap-1.5 bg-ok px-4 py-2 text-sm font-medium text-bg transition hover:brightness-110 disabled:opacity-40">
                  <Check size={15} />{edited ? 'Approve with my changes' : 'Approve'}
                </button>
                <button disabled={!canDecide} onClick={() => setRejecting(true)}
                  className="inline-flex items-center gap-1.5 border border-line px-4 py-2 text-sm text-muted transition hover:bg-raised disabled:opacity-40">
                  <X size={15} />Reject
                </button>
              </>
            ) : (
              <>
                <button disabled={!reason.trim()} onClick={() => onDecide({ decision: 'reject', reason: reason.trim() })}
                  className="bg-bad px-4 py-2 text-sm font-medium text-bg disabled:opacity-40">Confirm rejection</button>
                <button onClick={() => setRejecting(false)} className="px-3 py-2 text-sm text-muted hover:bg-raised">Cancel</button>
              </>
            )}
          </div>
          {!canDecide && <p className="mt-3 text-xs text-faint">You are a viewer. Switch “Acting as” to approver (top right) to decide.</p>}
        </>
      )}
    </div>
  )
}
