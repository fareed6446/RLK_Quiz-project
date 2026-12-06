import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Icon } from './Icons'
import { Button } from './Shared'

const MODEL_PRESETS = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
]

export function SettingsView({ adminUser, onLogout }) {
  const [loading, setLoading] = useState(true)
  const [aiStatus, setAiStatus] = useState(null)
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [model, setModel] = useState('gemini-3.8-flash')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState(null)

  const [newAdminName, setNewAdminName] = useState('')
  const [newAdminEmail, setNewAdminEmail] = useState('')
  const [newAdminPassword, setNewAdminPassword] = useState('')
  const [addingAdmin, setAddingAdmin] = useState(false)
  const [adminNotice, setAdminNotice] = useState(null)
  const [students, setStudents] = useState([])
  const [studentCsv, setStudentCsv] = useState('')
  const [studentNotice, setStudentNotice] = useState(null)
  const [importingStudents, setImportingStudents] = useState(false)

  useEffect(() => {
    api
      .getSettings()
      .then(res => {
        setAiStatus(res.ai)
        if (res.ai?.model) setModel(res.ai.model)
      })
      .catch(err => setNotice({ type: 'error', text: err.message || 'Could not load settings.' }))
      .finally(() => setLoading(false))
    api.getStudents().then(setStudents).catch(() => {})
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

  const handleAddAdmin = async event => {
    event.preventDefault()
    if (addingAdmin) return
    setAddingAdmin(true)
    setAdminNotice(null)
    try {
      await api.authSetup({
        name: newAdminName,
        email: newAdminEmail,
        password: newAdminPassword,
      })
      setNewAdminName('')
      setNewAdminEmail('')
      setNewAdminPassword('')
      setAdminNotice({ type: 'success', text: 'New administrator account created.' })
    } catch (err) {
      setAdminNotice({ type: 'error', text: err.message || 'Could not create admin account.' })
    } finally {
      setAddingAdmin(false)
    }
  }

  const importStudents = async event => {
    event.preventDefault()
    if (importingStudents) return
    const rows = studentCsv.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    const dataRows = rows[0]?.toLowerCase().startsWith('rollnumber') ? rows.slice(1) : rows
    const records = dataRows.map(row => {
      const [rollNumber, name, email, section, department, session, semester] = row.split(',').map(value => value.trim())
      return { rollNumber, name, email, section, department, session, semester }
    }).filter(item => item.rollNumber && item.name && item.email)
    if (!records.length) {
      setStudentNotice({ type: 'error', text: 'Add at least one valid CSV row before importing.' })
      return
    }
    setImportingStudents(true)
    setStudentNotice(null)
    try {
      const saved = []
      for (const record of records) saved.push(await api.saveStudent(record))
      setStudents(current => [...saved, ...current.filter(item => !saved.some(next => next.id === item.id))])
      setStudentCsv('')
      setStudentNotice({ type: 'success', text: `${saved.length} student record${saved.length === 1 ? '' : 's'} imported.` })
    } catch (error) {
      setStudentNotice({ type: 'error', text: error.message || 'Could not import student records.' })
    } finally {
      setImportingStudents(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Workspace Settings</p>
        <h1>AI & Admin Configuration</h1>
        <p>Rotate your Gemini API key anytime if rate limits are reached, switch models, and manage administrator access.</p>
      </div>

      <div className="settings-layout">
        <section className="card card-padded">
          <div className="settings-card-head">
            <div>
              <h2>Gemini API Key & Model</h2>
              <p>Used for PDF topic extraction, quiz question generation, and AI concept similarity grading.</p>
            </div>
            {aiStatus && (
              <span className={`status-pill ${aiStatus.configured ? 'is-live' : 'is-ended'}`}>
                <span className="status-dot" />
                {aiStatus.configured ? 'Connected' : 'Not configured'}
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

        <div className="settings-side-stack">
          <section className="card card-padded">
            <p className="card-label">Student Directory</p>
            {studentNotice && (
              <div className={`notice-banner ${studentNotice.type}`} style={{ marginBottom: 14 }}>
                <Icon name={studentNotice.type === 'success' ? 'check' : 'alert'} size={16} />
                <span>{studentNotice.text}</span>
              </div>
            )}
            <p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.5 }}>
              {students.length} records. Import CSV columns in this order: <code>rollNumber,name,email,section,department,session,semester</code>
            </p>
            <form className="join-form" onSubmit={importStudents}>
              <textarea
                className="textarea"
                rows={5}
                value={studentCsv}
                onChange={event => setStudentCsv(event.target.value)}
                placeholder={'rollNumber,name,email,section,department,session,semester\nCS-001,Ali Khan,ali@example.com,A,Computer Science,2025-2029,2'}
              />
              <Button type="submit" className="secondary full" disabled={importingStudents}>
                <Icon name="upload" size={15} />
                {importingStudents ? 'Importing…' : 'Import students'}
              </Button>
            </form>
          </section>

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

          <section className="card card-padded">
            <p className="card-label">Add Another Admin</p>
            {adminNotice && (
              <div className={`notice-banner ${adminNotice.type}`} style={{ marginBottom: 14 }}>
                <Icon name={adminNotice.type === 'success' ? 'check' : 'alert'} size={16} />
                <span>{adminNotice.text}</span>
              </div>
            )}
            <form className="join-form" onSubmit={handleAddAdmin}>
              <label className="field">
                <span className="field-label">Full name</span>
                <input
                  className="input"
                  value={newAdminName}
                  onChange={e => setNewAdminName(e.target.value)}
                  placeholder="Instructor name"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Email</span>
                <input
                  className="input"
                  type="email"
                  value={newAdminEmail}
                  onChange={e => setNewAdminEmail(e.target.value)}
                  placeholder="teacher@school.edu"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Password</span>
                <input
                  className="input"
                  type="password"
                  value={newAdminPassword}
                  onChange={e => setNewAdminPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  required
                />
              </label>
              <Button type="submit" className="secondary full" disabled={addingAdmin}>
                <Icon name="plus" size={15} />
                {addingAdmin ? 'Adding…' : 'Create admin account'}
              </Button>
            </form>
          </section>
        </div>
      </div>
    </>
  )
}
