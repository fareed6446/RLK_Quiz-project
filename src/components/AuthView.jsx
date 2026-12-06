import { useState } from 'react'
import { api, setAuthToken } from '../lib/api'
import { Icon } from './Icons'
import { Brand, Button } from './Shared'

// Sign-in only. Administrator accounts are created on the server with:
//   node server/create-admin.js create "Full Name" email@example.com "password"
export function AuthView({ hasAdmin, onAuthenticated }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async event => {
    event.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const response = await api.authLogin({ email, password })
      setAuthToken(response.token)
      onAuthenticated(response.user)
    } catch (err) {
      setError(err.message || 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-frame">
        <aside className="auth-aside">
          <span className="brand-crest auth-crest">
            <img src="/rlmc-logo.png" alt="" />
          </span>
          <span>Ne Plus Ultra</span>
          <h2>Rashid Latif Medical College</h2>
          <p>Faculty assessments, live sessions, and graded results in one workspace.</p>
        </aside>
        <div className="auth-card">
          <div className="auth-header">
            <Brand />
            <h1>Welcome back</h1>
            <p>Sign in with your RLMC faculty credentials to manage assessments.</p>
          </div>

          {!hasAdmin && (
            <div className="notice-banner error" style={{ marginBottom: 18 }}>
              <Icon name="alert" size={17} />
              <span>No administrator account is configured yet. Please contact IT.</span>
            </div>
          )}

          {error && (
            <div className="notice-banner error" style={{ marginBottom: 18 }}>
              <Icon name="alert" size={17} />
              <span>{error}</span>
            </div>
          )}

          <form className="join-form" onSubmit={handleSubmit}>
            <label className="field">
              <span className="field-label">Email address</span>
              <input
                className="input"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="name@rlmc.edu.pk"
                autoComplete="email"
                required
              />
            </label>

            <label className="field">
              <span className="field-label">Password</span>
              <div className="password-field">
                <input
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button type="button" className="password-toggle" onClick={() => setShowPassword(v => !v)}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            <Button type="submit" className="primary lg full" disabled={busy}>
              {busy ? (
                <>
                  <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
                  Signing in…
                </>
              ) : (
                <>
                  Sign in to workspace
                  <Icon name="arrowRight" size={16} />
                </>
              )}
            </Button>
          </form>

          <div className="auth-footer-switch">
            Forgot your password? Contact IT to reset it.
          </div>
        </div>
      </div>
    </div>
  )
}
