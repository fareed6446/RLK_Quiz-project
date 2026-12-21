import { useEffect, useState } from 'react'
import { api, setAuthToken } from '../lib/api'
import { Icon } from './Icons'
import { Button } from './Shared'

const MODEL_PRESETS = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
]

function ChangePasswordCard({ onPasswordChanged }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)

  const handleSubmit = async event => {
    event.preventDefault()
    if (busy) return
    if (newPassword !== confirmPassword) {
      setNotice({ type: 'error', text: 'The new passwords do not match.' })
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const response = await api.changePassword({ currentPassword, newPassword })
      setAuthToken(response.token)
      onPasswordChanged?.(response.user)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setNotice({ type: 'success', text: 'Password changed. Other devices have been signed out.' })
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Could not change the password.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card card-padded">
      <p className="card-label">Change your password</p>
      {notice && (
        <div className={`notice-banner ${notice.type}`} style={{ marginBottom: 12 }}>
          <span>{notice.text}</span>
        </div>
      )}
      <form className="join-form" onSubmit={handleSubmit}>
        <input className="input" type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} placeholder="Current password" autoComplete="current-password" required />
        <input className="input" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password (at least 8 characters)" minLength={8} autoComplete="new-password" required />
        <input className="input" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="Repeat new password" minLength={8} autoComplete="new-password" required />
        <Button type="submit" className="secondary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
      </form>
    </section>
  )
}

export function SettingsView({ adminUser, onLogout, onPasswordChanged }) {
  const isMain = adminUser?.role !== 'department'
  const [loading, setLoading] = useState(true)
  const [aiStatus, setAiStatus] = useState(null)
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [model, setModel] = useState('gemini-3.8-flash')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState(null)


  useEffect(() => {
    if (!isMain) {
      setLoading(false)
      return
    }
    api
      .getSettings()
      .then(res => {
        setAiStatus(res.ai)
        if (res.ai?.model) setModel(res.ai.model)
      })
      .catch(err => setNotice({ type: 'error', text: err.message || 'Could not load settings.' }))
      .finally(() => setLoading(false))
  }, [])

  const handleSaveAi = async event => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setNotice(null)
    try {
      const res = await api.updateAiSettings({
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        model: model.trim(),
      })
      setAiStatus(res.ai)
      setApiKey('')
      setNotice({
        type: 'success',
        text: 'AI settings saved. New API key and model are active immediately.',
      })
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Failed to save AI settings.' })
    } finally {
      setSaving(false)
    }
  }

  const handleTestKey = async () => {
    if (testing) return
    setTesting(true)
    setNotice(null)
    try {
      const res = await api.testAiSettings({
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        model: model.trim(),
      })
      setNotice({
        type: res.ok ? 'success' : 'error',
        text: res.message,
      })
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'API test failed.' })
    } finally {
      setTesting(false)
    }
  }

  const handleResetToEnv = async () => {
    if (saving) return
    setSaving(true)
    setNotice(null)
    try {
      const res = await api.updateAiSettings({ clearKey: true, model: '' })
      setAiStatus(res.ai)
      if (res.ai?.model) setModel(res.ai.model)
      setApiKey('')
      setNotice({ type: 'success', text: 'Reverted to default server .env API configuration.' })
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Could not reset API key.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Workspace Settings</p>
        <h1>{isMain ? 'AI & Admin Configuration' : 'Settings'}</h1>
        <p>{isMain ? 'Rotate your Gemini API key if rate limits are reached, switch models, and change your password.' : 'View your access and change your password.'}</p>
      </div>

      <div className="settings-layout">
        {!isMain ? (
          <section className="card card-padded">
            <h2 style={{ marginTop: 0 }}>Your access</h2>
            <p style={{ color: 'var(--muted)', fontSize: 13.5 }}>
              You are a department admin. You can manage students and quizzes inside this scope:
            </p>
            <ul className="scope-list">
              <li><b>Departments:</b> {(adminUser?.scope?.departments || []).join(', ') || '—'}</li>
              <li><b>Sessions:</b> {(adminUser?.scope?.sessions || []).join(', ') || 'All'}</li>
              <li><b>Semesters:</b> {(adminUser?.scope?.semesters || []).join(', ') || 'All'}</li>
              <li><b>Sections:</b> {(adminUser?.scope?.sections || []).join(', ') || 'All'}</li>
            </ul>
            <p style={{ color: 'var(--muted)', fontSize: 13 }}>AI settings and admin accounts are managed by the main administrator.</p>
          </section>
        ) : (
        <section className="card card-padded">
          <div className="settings-card-head">
            <div>
              <h2>Gemini API Key & Model</h2>
              <p>Used for PDF topic extraction, quiz question generation, and AI concept similarity grading.</p>
            </div>
            {aiStatus && (
              <span className={`status-pill ${aiStatus.configured ? 'is-live' : 'is-ended'}`}>
                <span className="status-dot" />
                {aiStatus.configured ? 'Key configured' : 'Not configured'}
              </span>
            )}
          </div>

          {notice && (
            <div className={`notice-banner ${notice.type}`} style={{ marginBottom: 16 }}>
              <Icon name={notice.type === 'success' ? 'check' : 'alert'} size={17} />
              <span>{notice.text}</span>
            </div>
          )}

          {loading ? (
            <p style={{ color: 'var(--muted)', fontSize: 13.5 }}>Loading current configuration…</p>
          ) : (
            <form className="join-form" onSubmit={handleSaveAi}>
              <div className="api-status-box">
                <div>
                  <span>Active key</span>
                  <strong style={{ fontFamily: 'var(--font-mono)' }}>
                    {aiStatus?.maskedKey || 'None set'}
                  </strong>
                </div>
                <div>
                  <span>Source</span>
                  <strong>
                    {aiStatus?.source === 'custom'
                      ? 'Admin override (saved)'
                      : aiStatus?.source === 'env'
                        ? 'Server .env file'
                        : 'Not set'}
                  </strong>
                </div>
                <div>
                  <span>Active model</span>
                  <strong style={{ fontFamily: 'var(--font-mono)' }}>{aiStatus?.model || model}</strong>
                </div>
              </div>

              <label className="field">
                <span className="field-label">New Gemini API key</span>
                <div className="password-field">
                  <input
                    className="input"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={e => setApiKey(e.target.value)}
                    placeholder="Paste a new Gemini API key to replace the current one…"
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowKey(v => !v)}
                  >
                    {showKey ? 'Hide' : 'Show'}
                  </button>
                </div>
              </label>

              <label className="field">
                <span className="field-label">Gemini model</span>
                <input
                  className="input"
                  list="gemini-model-presets"
                  value={model}
                  onChange={e => setModel(e.target.value)}
                  placeholder="gemini-3.1-flash-lite"
                />
                <datalist id="gemini-model-presets">
                  {MODEL_PRESETS.map(preset => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
              </label>

              <div className="settings-actions">
                <Button type="submit" disabled={saving || (!apiKey.trim() && model.trim() === aiStatus?.model)}>
                  <Icon name="key" size={15} />
                  {saving ? 'Saving…' : 'Save API settings'}
                </Button>
                <Button type="button" className="secondary" onClick={handleTestKey} disabled={testing}>
                  <Icon name="sparkles" size={15} />
                  {testing ? 'Testing…' : 'Test API key'}
                </Button>
                {aiStatus?.source === 'custom' && aiStatus?.hasEnvFallback && (
                  <Button type="button" className="ghost" onClick={handleResetToEnv} disabled={saving}>
                    Reset to .env key
                  </Button>
                )}
              </div>
            </form>
          )}
        </section>
        )}

        <div className="settings-side-stack">
          <section className="card card-padded">
            <p className="card-label">Signed-in Administrator</p>
            <div className="admin-profile-row">
              <div>
                <b>{adminUser?.name || 'Administrator'}</b>
                <small>{adminUser?.email}</small>
              </div>
              <Button className="danger sm" onClick={onLogout}>
                <Icon name="logout" size={14} />
                Sign out
              </Button>
            </div>
          </section>

          <ChangePasswordCard onPasswordChanged={onPasswordChanged} />
        </div>
      </div>

    </>
  )
}
