import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, BASE, describeError } from './api/client'
import { readStream } from './api/stream'
import type { ApprovalDetail, AuditEvent, Investigation, InvestigationSummary, Role, ToolCall } from './api/types'

export interface Case {
  inv: Investigation
  tools: ToolCall[]
  audit: AuditEvent[]
  approvals: ApprovalDetail[]
}

export const ACTIVE = new Set(['queued', 'running'])

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((done) => {
  const t = setTimeout(done, ms)
  signal.addEventListener('abort', () => { clearTimeout(t); done() }, { once: true })
})

async function around(inv: Investigation): Promise<Case> {
  const [tools, audit, approvals] = await Promise.all([
    api.toolCalls(inv.id), api.audit(inv.id), Promise.all(inv.approvals.map((a) => api.approval(a.id))),
  ])
  return { inv, tools, audit, approvals }
}

/**
 * One investigation, kept current. While the agent works it follows the server's
 * event stream: one snapshot per finished step. While an approval waits it looks
 * every few seconds, because someone else may decide it. If the server goes away
 * it keeps showing what it has and keeps trying.
 */
export function useCase(id: string, role: Role) {
  const [data, setData] = useState<Case | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const refresh = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    const show = (next: Case) => {
      if (signal.aborted) return
      // Details are fetched after a snapshot, so a slow answer can be older than what is shown.
      setData((now) => (now && now.inv.id === id && now.inv.updated_at > next.inv.updated_at ? now : next))
      setError(null)
    }
    const follow = async () => {
      while (!signal.aborted) {
        try {
          const inv = await api.investigation(id)
          show(await around(inv))
          if (ACTIVE.has(inv.status)) {
            let ended = false
            await readStream(`${BASE}/investigations/${encodeURIComponent(id)}/stream`, (m) => {
              if (m.event === 'end') ended = true
              else if (m.event === 'snapshot') void around(JSON.parse(m.data)).then(show).catch(() => {})
            }, signal)
            if (!ended) await wait(1000, signal)
          } else await wait(inv.status === 'awaiting_approval' ? 4000 : 15000, signal)
        } catch (e) {
          if (signal.aborted) return
          if (e instanceof ApiError && e.status < 500) { setError(describeError(e)); return }
          await wait(2000, signal)   // server unreachable: the banner says so, keep trying
        }
      }
    }
    void follow()
    return () => stop.abort()
  }, [id, role, round])

  return { data: data?.inv.id === id ? data : null, error, refresh }
}

/** The incident list. It also tells the page whether the server can be reached. */
export function useList(role: Role) {
  const [items, setItems] = useState<InvestigationSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastSeen, setLastSeen] = useState<Date | null>(null)
  const [offline, setOffline] = useState(false)
  const [recovered, setRecovered] = useState(false)
  const [round, setRound] = useState(0)
  const refresh = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    const stop = new AbortController()
    const poll = async () => {
      let down = false, answers = 0   // "Reconnected" shows for the first few answers after an outage
      while (!stop.signal.aborted) {
        try {
          const next = await api.investigations()
          if (stop.signal.aborted) return
          setItems(next); setLastSeen(new Date()); setOffline(false); setError(null)
          if (down) { down = false; answers = 0; setRecovered(true) } else if (++answers === 3) setRecovered(false)
        } catch (e) {
          if (stop.signal.aborted) return
          if (e instanceof ApiError) setError(describeError(e))
          else { down = true; setOffline(true); setRecovered(false) }
        }
        await wait(3000, stop.signal)
      }
    }
    void poll()
    return () => stop.abort()
  }, [role, round])

  return { items, error, lastSeen, offline, recovered, refresh }
}
