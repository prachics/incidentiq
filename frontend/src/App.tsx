import { Menu, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { backendUp, demo, live, type Role } from './api'
import Investigation from './components/Investigation'
import ErrorBoundary from './components/ErrorBoundary'
import Sidebar from './components/Sidebar'
import type { DecisionBody, Detail, Summary } from './types'

const EvalDashboard = lazy(() => import('./components/EvalDashboard'))

export default function App() {
  const [isDemo, setDemo] = useState(false)
  const [role, setRole] = useState<Role>('approver')
  const [items, setItems] = useState<Summary[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [inv, setInv] = useState<Detail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [view, setView] = useState<'incidents' | 'evals'>('incidents')
  const [nav, setNav] = useState(false)   // mobile drawer
  const [seenIntro, setSeenIntro] = useState(() => { try { return localStorage.getItem('iq-intro') === '1' } catch { return false } })
  const dismissIntro = () => { setSeenIntro(true); try { localStorage.setItem('iq-intro', '1') } catch { /* private mode */ } }
  const pick = (id: string) => { setSel(id); setView('incidents'); setNav(false) }

  const refresh = useCallback(async (demoMode: boolean) => {
    const list = await (demoMode ? demo.list() : live.list(role))
    setItems(list)
    setSel((s) => s ?? list.find((i) => i.status === 'awaiting_approval')?.id ?? list[0]?.id ?? null)
  }, [role])

  useEffect(() => { backendUp().then((up) => { setDemo(!up); refresh(!up).catch((e) => setErr(String(e))) }) }, [refresh])

  useEffect(() => {
    if (!sel) return
    const load = () => (isDemo ? demo.detail(sel) : live.detail(sel, role)).then((d) => { setInv(d); setErr(null) }).catch((e) => setErr(String(e)))
    load()
    if (isDemo) return
    const t = setInterval(() => { load(); refresh(false) }, 3000)   // live view: poll while it runs
    return () => clearInterval(t)
  }, [sel, isDemo, role, refresh])

  const decide = async (id: string, body: DecisionBody) => {
    if (isDemo) {
      setInv((cur) => cur && { ...cur, status: 'complete', approvals: cur.approvals.map((a) =>
        a.id === id ? { ...a, decision: body.decision, decided_by: role, rejection_reason: body.decision === 'reject' ? body.reason : null } : a) })
      return
    }
    try { await live.decide(id, body, role) } catch (e) { setErr(String(e)) }
  }

  const check = async () => {
    if (!sel) return
    try { await live.checkClaims(sel, role); setInv(await live.detail(sel, role)) } catch (e) { setErr(String(e)) }
  }

  const start = async (q: string) => {
    try { const r = await live.start(q, role); await refresh(false); setSel(r.id) } catch (e) { setErr(String(e)) }
  }

  return (
    <div className="flex h-full">
      <Sidebar items={items} selected={sel} onSelect={pick} onStart={start} demo={isDemo} view={view} onView={(v) => { setView(v); setNav(false) }} open={nav} />
      <main className={`relative flex-1 overflow-y-auto ${nav ? 'hidden md:block' : ''}`}>
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur md:px-6">
          <button className="md:hidden" aria-label="Open menu" onClick={() => setNav(true)}><Menu size={18} /></button>
          <span className="hidden font-mono text-[11px] uppercase tracking-[0.12em] text-faint sm:inline">Acting as</span>
          <div className="ml-auto flex border border-line font-mono text-xs sm:ml-0" role="group" aria-label="Role">
            {(['viewer', 'approver'] as Role[]).map((r) => (
              <button key={r} onClick={() => setRole(r)} aria-pressed={role === r}
                className={`px-3 py-1.5 transition-colors ${role === r ? 'bg-raised text-fg' : 'text-faint hover:text-muted'}`}>{r}</button>
            ))}
          </div>
          <span className="hidden text-xs text-faint lg:inline">{role === 'approver' ? 'can approve or reject actions' : 'read-only'}</span>
        </div>
        {!seenIntro && view === 'incidents' && (
          <div className="mx-4 mt-4 max-w-3xl border border-line bg-panel px-4 py-3 md:mx-6 md:mt-6 lg:mx-auto">
            <div className="flex items-start gap-3">
              <p className="text-sm leading-relaxed text-muted">
                <b className="text-fg">What this is.</b> An AI agent investigates a production incident and proposes a fix.
                Anything that would change a system <b className="text-fg">waits for a human to approve it</b>.
                <span className="hidden sm:inline"> It searches past incidents and runbooks and reads logs and metrics first.
                Pick an investigation from the list; the one marked <span className="text-warn">NEEDS APPROVAL</span> is the interesting one.</span>
              </p>
              <button onClick={dismissIntro} aria-label="Dismiss" className="text-faint hover:text-fg"><X size={16} /></button>
            </div>
          </div>
        )}
        {err && <div className="mx-6 mt-4 rounded-lg border border-bad/30 bg-bad/10 px-4 py-2 text-sm text-bad">{err}</div>}
        <ErrorBoundary>
          {view === 'evals'
            ? <Suspense fallback={<p className="p-10 text-sm text-faint">Loading evals…</p>}><EvalDashboard role={role} demo={isDemo} /></Suspense>
            : inv ? <Investigation inv={inv} canDecide={role === 'approver'} onDecide={decide} onCheck={isDemo ? undefined : check} />
            : <p className="p-10 text-sm text-faint">Select an investigation on the left, or describe an incident to start one.</p>}
        </ErrorBoundary>
      </main>
    </div>
  )
}
