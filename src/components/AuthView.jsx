import { useState } from 'react'
import { api, setAuthToken } from '../lib/api'
import { Icon } from './Icons'
import { Brand, Button } from './Shared'

export function AuthView({ hasAdmin, onAuthenticated }) {
  const [mode, setMode] = useState(hasAdmin ? 'login' : 'setup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isSetup = mode === 'setup'

  const handleSubmit = async event => {
    event.preventDefault()
    if (busy) return
    setError('')

    if (isSetup && password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setBusy(true)
    try {
      const response = isSetup
        ? await api.authSetup({ name, email, password })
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
      <div className="card auth-card">
        <div className="auth-header">
          <Brand />
          <span className="session-tag" style={{ marginTop: 18 }}>
            <Icon name="lock" size={12} />
            {isSetup ? 'Initial Admin Setup' : 'Admin Portal'}
          </span>
          <h1>{isSetup ? 'Create your admin account' : 'Sign in to Quizora'}</h1>
          <p>
            {isSetup
              ? 'Set up the administrator account to manage study materials, AI quiz generation, live sessions, and student results.'
              : 'Sign in with your administrator credentials to access your assessments and analytics.'}
          </p>
        </div>

        {error && (
          <div className="notice-banner error" style={{ marginBottom: 18 }}>
            <Icon name="alert" size={17} />
            <span>{error}</span>
          </div>
        )}

        <form className="join-form" onSubmit={handleSubmit}>
          {isSetup && (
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
            <span className="field-label">Admin email</span>
            <input
              className="input"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="admin@school.edu"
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
                placeholder={isSetup ? 'At least 6 characters' : 'Enter your password'}
                autoComplete={isSetup ? 'new-password' : 'current-password'}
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

          {isSetup && (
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
                {isSetup ? 'Creating account…' : 'Signing in…'}
              </>
            ) : (
              <>
                {isSetup ? 'Create admin account' : 'Sign in to workspace'}
                <Icon name="arrowRight" size={16} />
              </>
            )}
          </Button>
        </form>

        {!hasAdmin && mode !== 'setup' && (
          <div className="auth-footer-switch">
            No admin account yet?{' '}
            <button type="button" onClick={() => { setError(''); setMode('setup') }}>
              Set up now
            </button>
          </div>
        )}
        {hasAdmin && mode === 'setup' && (
          <div className="auth-footer-switch">
            Already configured?{' '}
            <button type="button" onClick={() => { setError(''); setMode('login') }}>
              Sign in
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
