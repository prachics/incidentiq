import { Check, Pencil, ShieldAlert, X } from 'lucide-react'
import { useState } from 'react'
import { api, describeError } from '../api/client'
import type { ActionRecord, ApprovalDetail, DecisionRequest, Role } from '../api/types'
import { action, clock, decisionLabel } from '../lib/describe'
import { fieldsFromSchema, toArguments, toFormValues, validate } from '../lib/schemaForm'
import { SchemaForm } from './SchemaForm'
import { Button, H2, INPUT, Problem, Raw } from './ui'

const Arguments = ({ args }: { args: Record<string, unknown> }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
    {Object.entries(args).filter(([, v]) => v !== null).map(([k, v]) => (
      <div key={k} className="contents">
        <dt className="text-muted">{k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</dt>
        <dd className={`min-w-0 break-words ${k === 'reason' ? '' : 'font-mono text-[13px]'}`}>{String(v)}</dd>
      </div>
    ))}
  </dl>
)

interface PendingProps {
  approval: ApprovalDetail; role: Role; offline: boolean; sources: React.ReactNode; onDecided: () => void
}

export function PendingApproval({ approval, role, offline, sources, onDecided }: PendingProps) {
  const fields = fieldsFromSchema(approval.arguments_schema)
  const original = toFormValues(fields, approval.proposed_arguments)
  const problems = approval.argument_problems ?? []
  const [mode, setMode] = useState<'read' | 'edit' | 'reject'>(problems.length ? 'edit' : 'read')
  const [values, setValues] = useState(original)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  const errors = validate(fields, values)
  const changed = fields.some((f) => String(values[f.name] ?? '') !== String(original[f.name] ?? ''))
  const locked = role !== 'approver' || offline || sending

  const send = async (body: DecisionRequest) => {
    setSending(true); setError(null)
    // The card changes only when the server's own record says so.
    try { await api.decide(approval.id, body); onDecided() } catch (e) { setError(describeError(e)); setSending(false) }
  }

  return (
    <section aria-label="Decision" className="space-y-4 rounded-[6px] border border-wait bg-surface p-4">
      <div className="flex gap-2 rounded-[6px] bg-wait-bg p-3 text-wait">
        <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden />
        <p><strong>Approval needed: {action(approval.proposed_tool, approval.proposed_arguments)}.</strong> Nothing changes until someone approves.</p>
      </div>
      {problems.length > 0 && <Problem>This can't run as proposed. Edit it first: {problems.join('; ')}</Problem>}
      {mode === 'edit'
        ? <SchemaForm fields={fields} values={values} original={original} errors={errors} onChange={setValues} />
        : <Arguments args={approval.proposed_arguments} />}
      {sources}
      {mode === 'reject' && (
        <label className="block"><span className="mb-1 block font-medium">What should the agent reconsider?</span>
          <textarea autoFocus rows={3} className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="text-xs text-muted">The agent reads this and looks again. At least 5 characters.</span>
        </label>
      )}
      {error && <Problem onClose={() => setError(null)}>{error}</Problem>}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {mode === 'read' && <>
          <Button kind="primary" disabled={locked} onClick={() => send({ decision: 'approve' })}><Check size={16} aria-hidden />Approve</Button>
          <Button disabled={locked} onClick={() => setMode('edit')}><Pencil size={15} aria-hidden />Edit</Button>
          <Button disabled={locked} onClick={() => setMode('reject')}><X size={16} aria-hidden />Reject</Button>
        </>}
        {mode === 'edit' && <>
          <Button kind="primary" disabled={locked || !changed || Object.keys(errors).length > 0}
            onClick={() => send({ decision: 'approve', arguments: toArguments(fields, values) })}>Approve with changes</Button>
          {problems.length === 0 && <Button onClick={() => { setMode('read'); setValues(original) }}>Cancel</Button>}
          {problems.length > 0 && <Button disabled={locked} onClick={() => setMode('reject')}>Reject</Button>}
        </>}
        {mode === 'reject' && <>
          <Button kind="danger" disabled={locked || reason.trim().length < 5} onClick={() => send({ decision: 'reject', reason: reason.trim() })}>Reject and revise</Button>
          <Button onClick={() => setMode(problems.length ? 'edit' : 'read')}>Cancel</Button>
        </>}
      </div>
      <p role="status" className="text-muted empty:hidden">
        {sending ? 'Recording decision…' : offline ? "Decisions are paused until the server is back. What you typed is kept."
          : role !== 'approver' ? "Viewers can't decide. Switch to Approver in the header." : ''}
      </p>
    </section>
  )
}

export function Receipt({ approval, record }: { approval: ApprovalDetail; record?: ActionRecord }) {
  const rejected = approval.decision === 'rejected'
  const edits = Object.entries(approval.modified_arguments ?? {})
    .filter(([k, v]) => (v ?? null) !== (approval.proposed_arguments[k] ?? null))
  const operation = record?.result?.operation_id
  const final = approval.modified_arguments ?? approval.proposed_arguments
  return (
    <section aria-label="Decision record" className="space-y-3 rounded-[6px] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <H2>{rejected ? <X size={15} className="mr-1 inline text-bad" aria-hidden /> : <Check size={15} className="mr-1 inline text-ok" aria-hidden />}
          {decisionLabel(approval.decision ?? '')}: {action(approval.proposed_tool, final)}</H2>
        <span className="text-xs text-muted">by {approval.decided_by}, {approval.decided_at && clock(approval.decided_at)}</span>
      </div>
      {approval.rejection_reason && <p>Reason given: “{approval.rejection_reason}”</p>}
      {edits.map(([k, v]) => (
        <p key={k} className="break-words"><span className="text-muted">{k.replace(/_/g, ' ')} was</span> {String(approval.proposed_arguments[k] ?? 'empty')} <span className="text-muted">→ now</span> <strong>{String(v ?? 'empty')}</strong></p>
      ))}
      {record && (
        <div className={`rounded-[6px] px-3 py-2 ${record.outcome === 'executed' ? 'bg-ok-bg text-ok' : 'bg-bad-bg text-bad'}`}>
          <p><strong>{record.outcome === 'executed' ? 'Executed (simulated)' : 'Failed'}</strong> after {record.attempts} {record.attempts === 1 ? 'attempt' : 'attempts'}
            {operation ? <>, operation <span className="font-mono text-[13px]">{String(operation)}</span></> : ''}.</p>
          {record.error && <p className="break-words">{record.error}</p>}
          <p className="text-xs">This approval can run the action only once.</p>
        </div>
      )}
      {record?.result && <Raw label="Raw result" value={record.result} />}
    </section>
  )
}
