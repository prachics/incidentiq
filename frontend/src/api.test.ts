import { afterEach, describe, expect, it, vi } from 'vitest'
import { backendUp } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('backendUp', () => {
  it('is true only for the API health JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ok' }) }))
    expect(await backendUp()).toBe(true)
  })
  it('is false when a static host answers with HTML', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new Error('not json') } }))
    expect(await backendUp()).toBe(false)
  })
  it('is false when the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await backendUp()).toBe(false)
  })
})
