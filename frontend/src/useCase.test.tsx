import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCase, useList } from './useCase'

const inv = (status: string, at: string) => ({ id: 'i-1', status, updated_at: at, approvals: [], events: [] })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const sse = (...messages: [string, unknown][]) =>
  new Response(messages.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''))

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 20 }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('useCase', () => {
  it('follows the event stream until the run settles', async () => {
    let now = inv('running', '1')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/stream')) {
        now = inv('awaiting_approval', '2')
        return sse(['snapshot', now], ['end', {}])
      }
      return json(/tool-calls|audit/.test(url) ? [] : now)
    }))
    const { result } = renderHook(() => useCase('i-1', 'viewer'))
    await waitFor(() => expect(result.current.data?.inv.status).toBe('awaiting_approval'))
  })

  it('keeps showing the case while the server is away, and picks up where it was', async () => {
    let up = true, status = 'awaiting_approval', at = '1'
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!up) throw new TypeError('connection refused')
      return json(/tool-calls|audit/.test(url) ? [] : inv(status, at))
    }))
    const { result } = renderHook(() => useCase('i-1', 'viewer'))
    await waitFor(() => expect(result.current.data).not.toBeNull())
    up = false
    await act(() => vi.advanceTimersByTimeAsync(7000))
    expect(result.current.data?.inv.status).toBe('awaiting_approval')
    up = true; status = 'complete'; at = '2'
    await act(() => vi.advanceTimersByTimeAsync(3000))
    await waitFor(() => expect(result.current.data?.inv.status).toBe('complete'))
  })

  it('reports an incident that does not exist', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ detail: "no investigation 'i-1'" }, 404)))
    const { result } = renderHook(() => useCase('i-1', 'viewer'))
    await waitFor(() => expect(result.current.error).toMatch(/no investigation/))
  })
})

it('useList reports an outage and the recovery', async () => {
  let up = true
  vi.stubGlobal('fetch', vi.fn(async () => { if (!up) throw new TypeError('down'); return json([]) }))
  const { result } = renderHook(() => useList('viewer'))
  await waitFor(() => expect(result.current.items).toEqual([]))
  up = false
  await act(() => vi.advanceTimersByTimeAsync(3100))
  await waitFor(() => expect(result.current.offline).toBe(true))
  expect(result.current.items).toEqual([])
  up = true
  await act(() => vi.advanceTimersByTimeAsync(3100))
  await waitFor(() => expect(result.current).toMatchObject({ offline: false, recovered: true }))
})
