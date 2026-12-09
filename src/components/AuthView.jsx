import { useState } from 'react'
import { api, setAuthToken } from '../lib/api'
import { Icon } from './Icons'
import { InstitutionsFooter, RlkBrand } from './Brand'

// Sign-in only. Main admins are created on the server (node server/create-admin.js);
// department admins are created by a main admin on the Admins page.
export function AuthView({ hasAdmin, onAuthenticated, learningEnabled = true }) {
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
    <div className="rlk-auth">
      <div className="rlk-auth__body">
        <aside className="rlk-auth__panel">
          <img src="/brand/rlk-logo-white.png" alt="" aria-hidden="true" className="rlk-auth__watermark" />
          <RlkBrand dark sub="Rashid Latif Khan Group" />
          <div className="rlk-auth__pitch">
            <span className="rlk-auth__rule" />
            <h1>
              Set the quiz.
              <br />
              <span>Run it live.</span>
            </h1>
            <p>
              Faculty assessments, live sessions and graded results across every RLK Group institution — each quiz with its own join
              link and its own audience.
            </p>
          </div>
          <dl className="rlk-auth__facts">
            <div><dt>Live sessions</dt><dd>Parallel</dd></div>
            <div><dt>Audience control</dt><dd>Per quiz</dd></div>
            <div><dt>Results</dt><dd>Auto-graded</dd></div>
          </dl>
        </aside>

        <main className="rlk-auth__main">
          <img src="/brand/rlk-logo-gold.png" alt="" aria-hidden="true" className="rlk-auth__ring" />
          <div className="rlk-auth__card">
            <h2>Welcome back</h2>
            <p className="rlk-auth__lead">Sign in with your faculty credentials to manage assessments.</p>

            {!hasAdmin && (
              <div className="notice-banner error" style={{ marginBottom: 16 }}>
                <Icon name="alert" size={17} />
                <span>No administrator account is configured yet. Please contact IT.</span>
              </div>
            )}
            {error && (
              <div className="notice-banner error" style={{ marginBottom: 16 }}>
                <Icon name="alert" size={17} />
                <span>{error}</span>
              </div>
            )}

            <form className="rlk-auth__form" onSubmit={handleSubmit}>
              <label className="rlk-field">
                <span>Email address</span>
                <input
                  className="input"
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Enter your work email"
                  autoComplete="email"
                  required
                />
              </label>
              <label className="rlk-field">
                <span>Password</span>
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
              <button type="submit" className="button gold lg full" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in to workspace'}
                {!busy && <Icon name="arrowRight" size={16} />}
              </button>
            </form>
            <p className="rlk-auth__help">
              Forgot your password? <b>Contact IT to reset it.</b>
            </p>
            {learningEnabled && <p className="rlk-auth__help"><a href="/study">Student study portal</a></p>}
          </div>
        </main>
      </div>
      <InstitutionsFooter variant="auth" />
    </div>
  )
}
