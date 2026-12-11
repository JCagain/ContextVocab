import { Component, type ComponentChildren } from 'preact'
import { getMessages } from '../../i18n'

interface PageErrorBoundaryProps {
  children?: ComponentChildren
}

interface PageErrorBoundaryState {
  error: Error | null
}

export class PageErrorBoundary extends Component<
  PageErrorBoundaryProps,
  PageErrorBoundaryState
> {
  state: PageErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): PageErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown): void {
    console.error('Page render failed:', error)
  }

  render() {
    const { error } = this.state
    if (!error) {
      return this.props.children
    }
    const m = getMessages()
    return (
      <div class="card stack-sm">
        <div class="alert alert-danger">
          <strong>{m.pageErrorTitle}</strong>
          <div>{error.message}</div>
        </div>
        {error.stack && (
          <pre
            class="small"
            style="white-space: pre-wrap; max-height: 240px; overflow: auto; margin: 0"
          >
            {error.stack}
          </pre>
        )}
        <div class="row">
          <button
            type="button"
            class="btn"
            onClick={() => this.setState({ error: null })}
          >
            {m.pageErrorRetry}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            {m.pageErrorReload}
          </button>
        </div>
        <div class="small muted">{m.pageErrorHint}</div>
      </div>
    )
  }
}
