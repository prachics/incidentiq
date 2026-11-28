import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ApprovalCard from './ApprovalCard'
import type { Approval } from '../types'

const pending: Approval = {
  id: 'a1', proposed_tool: 'restart_service', proposed_arguments: { service: 'api' },
  decision: null, decided_by: null, rejection_reason: null, modified_arguments: null,
}

describe('ApprovalCard', () => {
  it('approves with a typed body', async () => {
    const onDecide = vi.fn()
    render(<ApprovalCard approval={pending} canDecide onDecide={onDecide} />)
    await userEvent.click(screen.getByRole('button', { name: /approve/i }))
    expect(onDecide).toHaveBeenCalledWith({ decision: 'approve' })
  })

  it('disables approving for a viewer', () => {
    render(<ApprovalCard approval={pending} canDecide={false} onDecide={vi.fn()} />)
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled()
  })

  it('shows who decided once decided', () => {
    render(<ApprovalCard approval={{ ...pending, decision: 'reject', decided_by: 'approver' }} canDecide onDecide={vi.fn()} />)
    expect(screen.getByText(/Rejected/)).toBeInTheDocument()
  })
})
