import { ArrowLeft } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { api, describeError } from '../api/client'
import type { Claims, Role } from '../api/types'
import { ago, checkName, documents, finding, worked } from '../lib/describe'
import { ACTIVE, type Case } from '../useCase'
import { PendingApproval, Receipt } from './Approval'
import { AuditTrail } from './AuditTrail'
import { Evidence } from './Evidence'
import { Steps } from './Steps'
import { Button, H2, LinkButton, Problem, StatusTag } from './ui'

type Tab = 'case' | 'steps' | 'evidence' | 'audit'
const TABS: [Tab, string][] = [['case', 'Case'], ['steps', 'Steps'], ['evidence', 'Evidence'], ['audit', 'Audit trail']]

interface Props { data: Case; role: Role; offline: boolean; hasModel: boolean; onChange: () => void }

export function CaseView({ data, role, offline, hasModel, onChange }: Props) {
  const { inv, audit, approvals } = data
  const [tab, setTab] = useState<Tab>('case')
  const [open, setOpen] = useState<{ source: string; n: number } | null>(null)
  const back = useRef<{ tab: Tab; focus: Element | null; y: number }>({ tab: 'case', focus: null, y: 0 })
  const main = useRef<HTMLDivElement>(null)

  const show = (source: string) => {
    if (tab === 'case' || tab === 'steps') back.current = { tab, focus: document.activeElement, y: main.current?.scrollTop ?? 0 }
    setOpen((o) => ({ source, n: (o?.n ?? 0) + 1 }))
    setTab('evidence')
  }
  const goBack = () => {
    setTab(back.current.tab)
    requestAnimationFrame(() => {
      if (main.current) main.current.scrollTop = back.current.y
      if (back.current.focus instanceof HTMLElement) back.current.focus.focus({ preventScroll: true })
    })
  }

  const pending = approvals.find((a) => a.decision === null)
  const decided = approvals.filter((a) => a.decision !== null).reverse()
  // On a wide screen the case and its steps share a column, and the evidence sits beside them.
  const only = (t: Tab) => (tab === t ? '' : 'max-lg:hidden')
  const side = tab === 'audit' ? 'audit' : 'evidence'

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <nav aria-label="Parts of this incident" className="flex shrink-0 border-b border-line bg-surface lg:hidden">
        {TABS.map(([t, label]) => (
          <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
            className={`min-h-11 flex-1 border-b-2 text-[13px] ${tab === t ? 'border-link font-semibold text-link' : 'border-transparent text-muted'}`}>{label}</button>
        ))}
      </nav>

      <div ref={main} className={`relative min-w-0 flex-1 overflow-y-auto ${tab === 'evidence' || tab === 'audit' ? 'max-lg:hidden' : ''}`}>
        <div className="mx-auto max-w-[768px] space-y-6 p-4 lg:p-6">
          <header className="space-y-2">
            <a href="#/" className="inline-flex min-h-6 items-center gap-1 text-link xl:hidden"><ArrowLeft size={14} aria-hidden />All incidents</a>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <StatusTag status={inv.status} /><span className="font-mono">{inv.id}</span><span>{ago(inv.created_at)}</span>
            </div>
            <h1 className="text-[22px] leading-[30px] font-semibold break-words">{inv.user_query}</h1>
          </header>
          <div className={`space-y-6 ${only('case')}`}>
            {inv.status === 'failed' && <Failed data={data} role={role} offline={offline} onChange={onChange} />}
            <Diagnosis data={data} hasModel={hasModel} offline={offline} onOpen={show} />
            {pending && <PendingApproval key={pending.id} approval={pending} role={role} offline={offline} onDecided={onChange}
              sources={<Sources data={data} onOpen={show} />} />}
            {decided.map((a) => <Receipt key={a.id} approval={a} record={inv.actions.findLast((r) => r.approval_id === a.id)} />)}
          </div>
          <div className={only('steps')}><Steps data={data} onOpen={show} /></div>
        </div>
      </div>

      <aside className={`min-h-0 flex-col bg-surface lg:flex lg:w-[400px] lg:border-l lg:border-line xl:w-[420px] ${tab === 'evidence' || tab === 'audit' ? 'flex flex-1 lg:flex-none' : 'hidden'}`} aria-label="Sources">
        <div className="hidden shrink-0 border-b border-line lg:flex">
          {(['evidence', 'audit'] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-pressed={side === t}
              className={`min-h-11 flex-1 border-b-2 ${side === t ? 'border-link font-semibold text-link' : 'border-transparent text-muted hover:text-ink'}`}>
              {t === 'evidence' ? 'Evidence' : 'Audit trail'}</button>
          ))}
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {side === 'evidence' ? <>
            <div className="lg:hidden"><Evidence data={data} open={open} onBack={goBack} /></div>
            <div className="max-lg:hidden"><Evidence data={data} open={open} /></div>
          </> : <AuditTrail events={audit} />}
        </div>
      </aside>
    </div>
  )
}

function Sources({ data, onOpen }: { data: Case; onOpen: (s: string) => void }) {
  const cited = documents(data.inv.retrieved_docs ?? [], data.inv.proposal?.evidence_citations ?? []).filter((d) => d.cited)
  const checks = data.tools.map((t, i) => ({ t, i })).filter(({ t }) => worked(t))
  const row = (label: string, body: ReactNode) => <div><p className="text-muted">{label}</p><ul className="space-y-1">{body}</ul></div>
  if (!cited.length && !checks.length) return null
  return (
    <div className="space-y-3">
      {cited.length > 0 && row('Past incidents cited', cited.map((d) => (
        <li key={d.parent_doc_id}><LinkButton onClick={() => onOpen(`doc:${d.parent_doc_id}`)}><span className="font-mono text-[13px]">{d.parent_doc_id}</span> {d.title}</LinkButton></li>
      )))}
      {checks.length > 0 && row('Checks run', checks.map(({ t, i }) => (
        <li key={i} className="break-words"><LinkButton onClick={() => onOpen(`check:${i}`)}>{checkName(t)}</LinkButton>: {finding(t)}</li>
      )))}
    </div>
  )
}

function Diagnosis({ data, hasModel, offline, onOpen }: { data: Case; hasModel: boolean; offline: boolean; onOpen: (s: string) => void }) {
  const { inv } = data
  const p = inv.proposal
  const sources = <div><H2>Sources</H2><Sources data={data} onOpen={onOpen} /></div>
  if (!p) return (
    <section aria-label="Diagnosis"><H2>Diagnosis</H2>
      <p className="text-muted">{ACTIVE.has(inv.status) ? 'No diagnosis yet. The agent is still gathering evidence.' : 'No diagnosis yet.'}</p></section>
  )
  if (p.abstained) return (
    <section aria-label="Diagnosis" className="space-y-4">
      <div><H2>Not enough evidence to name a cause</H2><p>The agent's reason: {p.abstention_reason}.</p>
        <p className="text-muted">The agent stops here instead of guessing. Nothing was changed.</p></div>
      {sources}
    </section>
  )
  const waiting = data.approvals.some((a) => a.decision === null)
  return (
    <section aria-label="Diagnosis" className="space-y-4">
      {ACTIVE.has(inv.status) && data.approvals.at(-1)?.decision === 'rejected' && (
        <p className="text-muted">The agent is looking again after the rejection. Its earlier diagnosis is below.</p>)}
      <div><H2>Likely cause</H2><p className="text-[18px] leading-7 break-words">{p.root_cause}</p>
        <p className="mt-1 text-xs text-muted">Agent's own estimate: {Math.round(p.confidence * 100)}%. Not a measured probability.</p></div>
      <div><H2>Suggested fix</H2><p className="break-words">{p.remediation}</p></div>
      {/* While a decision waits, the same sources sit inside the approval card. */}
      {!waiting && sources}
      {inv.status === 'complete' && inv.final_summary && (
        <details><summary className="text-link">Closing summary</summary><p className="whitespace-pre-wrap break-words">{inv.final_summary}</p></details>)}
      {inv.status === 'complete' && hasModel && <ClaimsCheck id={inv.id} offline={offline} />}
    </section>
  )
}

function ClaimsCheck({ id, offline }: { id: string; offline: boolean }) {
  const [claims, setClaims] = useState<Claims | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setBusy(true); setError(null)
    try {
      const earlier = await api.claims(id)
      setClaims(earlier.checked ? earlier : await api.checkClaims(id))
    } catch (e) { setError(describeError(e)) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-2">
      {!claims && <Button disabled={busy || offline} onClick={run}>{busy ? 'Checking…' : 'Check claims against evidence'}</Button>}
      {error && <Problem onClose={() => setError(null)}>{error}</Problem>}
      {claims && <>
        <H2>Claims checked</H2>
        <ul className="divide-y divide-line">{(claims.claims ?? []).map((c, i) => (
          <li key={i} className="py-2"><strong className="first-letter:uppercase">{c.verdict}</strong>: {c.text}{c.ref && <span className="text-muted"> ({c.ref})</span>}</li>))}</ul>
        {!claims.claims?.length && <p>The summary contained no factual claims to check.</p>}
        <p className="text-xs text-muted">Judged by {claims.judge_model}. One model's opinion, not checked against people's labels.</p>
      </>}
    </div>
  )
}

function Failed({ data, role, offline, onChange }: { data: Case; role: Role; offline: boolean; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const resume = async () => {
    setBusy(true); setError(null)
    try { await api.resume(data.inv.id); onChange() } catch (e) { setError(describeError(e)) } finally { setBusy(false) }
  }
  return (
    <section aria-label="Failure" className="space-y-3">
      <Problem>The investigation stopped: {data.inv.failure_reason ?? 'no reason was recorded'}</Problem>
      <div className="flex flex-wrap items-center gap-3">
        <Button kind="primary" disabled={busy || offline || role !== 'approver'} onClick={resume}>Resume</Button>
        <span className="text-muted">{role === 'approver' ? 'Continues from the last saved step.' : 'Switch to Approver in the header to resume.'}</span>
      </div>
      {error && <Problem onClose={() => setError(null)}>{error}</Problem>}
    </section>
  )
}
