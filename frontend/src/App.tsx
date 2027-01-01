import { useEffect, useState } from 'react'
import { api } from './api/client'
import type { Role, SystemStatus } from './api/types'
import { CaseView } from './components/CaseView'
import ErrorBoundary from './components/ErrorBoundary'
import { IncidentList, NewIncident } from './components/Incidents'
import { System } from './components/System'
import { Button, Problem } from './components/ui'
import { getRole, setRole as storeRole } from './session'
import { useCase, useList } from './useCase'

/** The address after # says what is open, so a refresh or a shared link lands in the same place. */
function useRoute() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  const id = hash.match(/^#\/incidents\/(.+)$/)?.[1]
  return { system: hash === '#/system', id: id ? decodeURIComponent(id) : null }
}

function Loading() {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 3000); return () => clearTimeout(t) }, [])
  return <div role="status" className="space-y-3 p-6"><div className="h-4 w-2/3 bg-sunken" /><div className="h-4 w-1/2 bg-sunken" />
    <p className="text-muted">{slow ? 'Still loading…' : <span className="sr-only">Loading</span>}</p></div>
}

function OpenCase({ id, role, offline, hasModel, onChange }: { id: string; role: Role; offline: boolean; hasModel: boolean; onChange: () => void }) {
  const { data, error, refresh } = useCase(id, role)
  const status = data?.inv.status
  useEffect(() => { if (status) onChange() }, [status, onChange])   // the list shows the same status at once
  if (error) return <div className="space-y-3 p-6"><Problem>{error}</Problem><a className="text-link underline" href="#/">All incidents</a></div>
  if (!data) return <Loading />
  return <CaseView data={data} role={role} offline={offline} hasModel={hasModel} onChange={() => { refresh(); onChange() }} />
}

export default function App() {
  const route = useRoute()
  const [role, setRole] = useState<Role>(getRole)
  const [status, setStatus] = useState<SystemStatus | null>(null)
  const list = useList(role)

  useEffect(() => { if (!list.offline) api.status().then(setStatus).catch(() => {}) }, [list.offline])
  const choose = (r: Role) => { storeRole(r); setRole(r) }
  const home = !route.id && !route.system
  const waiting = list.items?.some((i) => i.id === route.id && i.status === 'awaiting_approval')
  const tab = (href: string, label: string, on: boolean) =>
    <a href={href} aria-current={on ? 'page' : undefined} className={`inline-flex min-h-10 items-center border-b-2 px-1 ${on ? 'border-link font-semibold text-link' : 'border-transparent hover:text-link'}`}>{label}</a>

  return (
    <div className="relative flex h-full flex-col overflow-clip">
      <header className="shrink-0 border-b border-line bg-surface">
        <div className="flex min-h-14 flex-wrap items-center gap-x-5 px-4">
          <a href="#/" className="text-[17px] font-semibold max-sm:w-full max-sm:pt-2">IncidentIQ</a>
          <nav aria-label="Main" className="flex gap-4">{tab('#/', 'Incidents', !route.system)}{tab('#/system', 'System', route.system)}</nav>
          <div role="group" aria-label="Viewing as" className="ml-auto flex items-center gap-2">
            <span className="text-muted max-sm:hidden">Viewing as</span>
            <div className="flex rounded-[6px] border border-field p-0.5">
              {(['viewer', 'approver'] as const).map((r) => (
                <button key={r} type="button" aria-pressed={role === r} onClick={() => choose(r)}
                  className={`min-h-8 rounded-[4px] px-3 first-letter:uppercase ${role === r ? 'bg-link font-medium text-white' : 'text-muted hover:text-ink'}`}>{r === 'viewer' ? 'Viewer' : 'Approver'}</button>
              ))}
            </div>
          </div>
        </div>
        <p className="border-t border-line px-4 py-1 text-xs leading-[18px] text-muted">
          Simulated infrastructure; its clock is fixed at 1 September 2026.{' '}
          {status && <>Reasoning: <a href="#/system" className="text-link underline">{status.llm_provider === 'rules' ? 'offline rules, no AI model' : status.llm_model}</a></>}
        </p>
      </header>
      <div role="status" className="shrink-0">
        {list.offline && <p className="bg-bad-bg px-4 py-2 text-bad">
          <strong>Can't reach the IncidentIQ server.</strong> {list.lastSeen && `Showing data from ${list.lastSeen.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. `}Retrying…</p>}
        {list.recovered && <p className="bg-ok-bg px-4 py-2 text-ok">Reconnected.{waiting && ' This decision is still waiting.'}</p>}
      </div>
      <div className="flex min-h-0 flex-1">
        {!route.system && (
          <div className={`shrink-0 overflow-y-auto border-r border-line bg-surface xl:block xl:w-[280px] ${home ? 'w-[280px] max-md:hidden' : 'hidden'}`}>
            <div className="p-3"><Button className="w-full" onClick={() => { location.hash = '#/' }}>New incident</Button></div>
            {list.items && <IncidentList items={list.items} selected={route.id} />}
          </div>
        )}
        <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
          <ErrorBoundary key={route.system ? 'system' : route.id ?? 'home'}>
            {list.error && <div className="p-4"><Problem>{list.error}</Problem></div>}
            {route.system ? <System status={status} />
              : route.id ? <OpenCase key={route.id} id={route.id} role={role} offline={list.offline} hasModel={!!status && status.llm_provider !== 'rules'} onChange={list.refresh} />
              : <>
                <NewIncident offline={list.offline} empty={list.items?.length === 0} onStarted={(id) => { list.refresh(); location.hash = `#/incidents/${id}` }} />
                <div className="border-t border-line bg-surface md:hidden">{list.items && <IncidentList items={list.items} selected={null} />}</div>
              </>}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
