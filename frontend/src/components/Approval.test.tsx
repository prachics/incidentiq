import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActionRecord, ApprovalDetail, Role } from '../api/types'
import { PendingApproval, Receipt } from './Approval'

const approval: ApprovalDetail = {
  id: 'ap-1', investigation_id: 'i-1', proposed_tool: 'restart_service',
  proposed_arguments: { service: 'orders', reason: 'The pool is stuck.' },
  reasoning: '', evidence: {}, decision: null, decided_by: null, decided_at: null,
  rejection_reason: null, modified_arguments: null, created_at: '2026-09-01T00:00:00Z',
  arguments_schema: {
    type: 'object', required: ['service', 'reason'],
    properties: { service: { type: 'string' }, reason: { type: 'string', minLength: 10 } },
  },
}

const answer = (status: number, body: unknown) => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const show = (over: Partial<ApprovalDetail> = {}, role: Role = 'approver', offline = false) => {
  const onDecided = vi.fn()
  render(<PendingApproval approval={{ ...approval, ...over }} role={role} offline={offline} sources={null} onDecided={onDecided} />)
  return onDecided
}
const sent = (fetch: ReturnType<typeof answer>) => JSON.parse(String(fetch.mock.calls[0][1]?.body))
const button = (name: string) => screen.getByRole('button', { name })

afterEach(() => vi.unstubAllGlobals())

describe('PendingApproval', () => {
  it('sends a plain approval', async () => {
    const fetch = answer(200, { decision: 'approved' })
    const onDecided = show()
    await userEvent.click(button('Approve'))
    expect(fetch.mock.calls[0][0]).toBe('/api/approvals/ap-1/decision')
    expect(sent(fetch)).toEqual({ decision: 'approve' })
    expect(onDecided).toHaveBeenCalledOnce()
  })

  it('sends edited arguments only when they are valid and different', async () => {
    const fetch = answer(200, { decision: 'modified' })
    show()
    await userEvent.click(button('Edit'))
    expect(button('Approve with changes')).toBeDisabled()
    const reason = screen.getByRole('textbox', { name: /reason/i })
    await userEvent.clear(reason)
    await userEvent.type(reason, 'short')
    expect(button('Approve with changes')).toBeDisabled()
    await userEvent.type(reason, ' but now long enough')
    await userEvent.click(button('Approve with changes'))
    expect(sent(fetch)).toEqual({ decision: 'approve', arguments: { service: 'orders', reason: 'short but now long enough' } })
  })

  it('needs a reason to reject, and sends it', async () => {
    const fetch = answer(200, { decision: 'rejected' })
    show()
    await userEvent.click(button('Reject'))
    expect(button('Reject and revise')).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox'), 'Check the database first')
    await userEvent.click(button('Reject and revise'))
    expect(sent(fetch)).toEqual({ decision: 'reject', reason: 'Check the database first' })
  })

  it.each([['viewer', false, /Viewers can't decide/], ['approver', true, /paused until the server is back/]] as const)(
    'locks every decision for role %s, offline %s', (role, offline, why) => {
      show({}, role, offline)
      for (const name of ['Approve', 'Edit', 'Reject']) expect(button(name)).toBeDisabled()
      expect(screen.getByText(why)).toBeInTheDocument()
    })

  it('shows the server\'s refusal and stays undecided', async () => {
    answer(409, { detail: 'already approved by someone else' })
    const onDecided = show()
    await userEvent.click(button('Approve'))
    expect(await screen.findByText('already approved by someone else')).toBeInTheDocument()
    expect(onDecided).not.toHaveBeenCalled()
  })

  it('opens on the form when the proposal cannot run as written', () => {
    show({ argument_problems: ['v9 was never deployed'] })
    expect(screen.getByText(/v9 was never deployed/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })
})

it('shows what the approver changed and the operation that ran', () => {
  const record: ActionRecord = {
    approval_id: 'ap-1', tool_name: 'restart_service', arguments: {}, outcome: 'executed', attempts: 1,
    result: { operation_id: 'op-7' }, error: null, executed_at: '2026-09-01T00:00:00Z',
  }
  render(<Receipt record={record} approval={{
    ...approval, decision: 'modified', decided_by: 'approver', decided_at: '2026-09-01T00:00:00Z',
    modified_arguments: { service: 'orders', reason: 'Approved after a call.' },
  }} />)
  expect(screen.getByText('Approved after a call.')).toBeInTheDocument()
  expect(screen.getByText('op-7')).toBeInTheDocument()
})
