import { Component, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import './learning.css'
import './responsive.css'

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="auth-shell">
          <div className="card auth-card" style={{ textAlign: 'center' }}>
            <h1 style={{ marginTop: 0, fontSize: 22 }}>Something went wrong</h1>
            <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 18 }}>
              {this.state.error.message || 'An unexpected UI error occurred.'}
            </p>
            <button
              type="button"
              className="button primary full"
              onClick={() => {
                this.setState({ error: null })
                window.location.reload()
              }}
            >
              Reload application
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
