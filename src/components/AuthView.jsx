import { useState } from 'react'
import { api, setAuthToken } from '../lib/api'
import { Icon } from './Icons'
import { Brand, Button } from './Shared'

export function AuthView({ hasAdmin, onAuthenticated }) {
  const [mode, setMode] = useState(hasAdmin ? 'login' : 'signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isSignUp = mode === 'signup'

  const switchMode = nextMode => {
    setMode(nextMode)
    setError('')
  }

  const handleSubmit = async event => {
    event.preventDefault()
    if (busy) return
    setError('')

    if (isSignUp && password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setBusy(true)
    try {
      const response = isSignUp
        ? await api.authRegister({ name, email, password })
        : await api.authLogin({ email, password })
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
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={!isSignUp}
              className={`auth-tab ${!isSignUp ? 'active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSignUp}
              className={`auth-tab ${isSignUp ? 'active' : ''}`}
              onClick={() => switchMode('signup')}
            >
              Sign up
            </button>
          </div>
          <h1>{isSignUp ? 'Create an admin account' : 'Welcome back'}</h1>
          <p>
            {isSignUp
              ? 'Create an RLMC faculty account to build quizzes from study materials, run live sessions, and review results.'
              : 'Sign in with your RLMC faculty credentials to manage assessments.'}
          </p>
        </div>

        {error && (
          <div className="notice-banner error" style={{ marginBottom: 18 }}>
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}

        <form className="join-form" onSubmit={handleSubmit}>
          {isSignUp && (
            <label className="field">
              <span className="field-label">Full name</span>
              <input
                className="input"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Dr. Avery Morgan"
                autoComplete="name"
                required
              />
            </label>
          )}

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
                placeholder={isSignUp ? 'At least 6 characters' : 'Enter your password'}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword(v => !v)}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          {isSignUp && (
            <label className="field">
              <span className="field-label">Confirm password</span>
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                autoComplete="new-password"
                required
              />
            </label>
          )}

          <Button type="submit" className="primary lg full" disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
                {isSignUp ? 'Creating account…' : 'Signing in…'}
              </>
            ) : (
              <>
                {isSignUp ? 'Create account' : 'Sign in to workspace'}
                <Icon name="arrowRight" size={16} />
              </>
            )}
          </Button>
        </form>

        <div className="auth-footer-switch">
          {isSignUp ? (
            <>
              Already have an account?{' '}
              <button type="button" onClick={() => switchMode('login')}>
                Sign in
              </button>
            </>
          ) : (
            <>
              Don&apos;t have an account?{' '}
              <button type="button" onClick={() => switchMode('signup')}>
                Sign up
              </button>
            </>
          )}
        </div>
        </div>
      </div>
    </div>
  )
}
