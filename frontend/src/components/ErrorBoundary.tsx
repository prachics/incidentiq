import { Component, type ErrorInfo, type ReactNode } from 'react'

type State = { error: Error | null }

/** Keeps a render error in one view from blanking the whole console. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }
  static getDerivedStateFromError(error: Error): State { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="m-6 border border-bad/30 bg-bad/10 px-4 py-3 text-sm text-bad">
        Something went wrong rendering this view: {this.state.error.message}
        <button className="ml-3 underline" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    )
  }
}
