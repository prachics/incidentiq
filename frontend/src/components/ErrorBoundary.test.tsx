import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense, lazy } from 'react'
import { describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary'

let broken = true
const Bomb = () => { if (broken) throw new Error('boom'); return <p>fine</p> }

describe('ErrorBoundary', () => {
  it('shows the error and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ErrorBoundary><Bomb /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('boom')
    broken = false
    await userEvent.click(screen.getByText('Try again'))
    expect(screen.getByText('fine')).toBeInTheDocument()
  })

  it('renders a lazy child behind Suspense', async () => {
    const Lazy = lazy(async () => ({ default: () => <p>loaded</p> }))
    render(<ErrorBoundary><Suspense fallback={<p>loading</p>}><Lazy /></Suspense></ErrorBoundary>)
    expect(screen.getByText('loading')).toBeInTheDocument()
    expect(await screen.findByText('loaded')).toBeInTheDocument()
  })
})
