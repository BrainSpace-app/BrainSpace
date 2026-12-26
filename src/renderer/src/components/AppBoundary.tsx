import { Component, type ReactNode } from 'react'
import { ErrorScreen } from './ErrorScreen'

interface State {
  failed: boolean
  error: unknown
}

export class AppBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false, error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, error }
  }

  render(): ReactNode {
    return this.state.failed ? <ErrorScreen error={this.state.error} /> : this.props.children
  }
}
