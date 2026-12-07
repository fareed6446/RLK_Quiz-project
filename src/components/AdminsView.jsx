import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { Icon } from './Icons'
import { Button } from './Shared'

const EMPTY_LINE = { department: '', session: '', semester: '', section: '' }
const EMPTY_FORM = { id: '', name: '', email: '', password: '', role: 'department', scopes: [{ ...EMPTY_LINE }], active: true }

export function scopeLineLabel(line) {
  return [
    line.department,
    line.session || 'all sessions',
    line.semester ? `Sem ${line.semester}` : 'all semesters',
    line.section ? `Sec ${line.section}` : 'all sections',
  ].join(' · ')
}

function ScopeEditor({ scopes, setScopes, options }) {
  const update = (index, field, value) =>
    setScopes(scopes.map((line, i) => (i === index ? { ...line, [field]: value } : line)))
  return (
    <div className="scope-editor">
      <div className="scope-editor-head">
        <span>Department *</span>
        <span>Session</span>
        <span>Semester</span>
        <span>Section</span>
        <span />
      </div>
      {scopes.map((line, index) => (
        <div className="scope-row" key={index}>
          {['department', 'session', 'semester', 'section'].map(field => (
            <input
              key={field}
              className="input"
              list={`scope-${field}`}
              value={line[field]}
              onChange={event => update(index, field, event.target.value)}
              placeholder={field === 'department' ? 'Choose department' : 'All'}
            />
          ))}
          <button
            type="button"
            className="scope-remove"
            onClick={() => setScopes(scopes.filter((_, i) => i !== index))}
            disabled={scopes.length === 1}
            title="Remove this line"
          >
            ×
          </button>
        </div>
      ))}
      {['department', 'session', 'semester', 'section'].map(field => (
        <datalist id={`scope-${field}`} key={field}>
          {options[field].map(option => <option key={option} value={option} />)}
        </datalist>
      ))}
      <Button type="button" className="ghost sm" onClick={() => setScopes([...scopes, { ...EMPTY_LINE }])}>
        + Add another scope line
      </Button>
      <p className="scope-help">Leave Session, Semester or Section blank to include all of them.</p>
    </div>
  )
}

export function AdminsView({ adminUser }) {
  const [admins, setAdmins] = useState([])
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)

  useEffect(() => {
    Promise.all([api.listAdmins(), api.getStudents()])
      .then(([adminList, studentList]) => {
        setAdmins(adminList)
        setStudents(studentList)
      })
      .catch(err => setNotice({ type: 'error', text: err.message || 'Could not load admins.' }))
      .finally(() => setLoading(false))
  }, [])

  const options = useMemo(() => {
    const unique = field => [...new Set(students.map(student => student[field]).filter(Boolean))].sort()
    return { department: unique('department'), session: unique('session'), semester: unique('semester'), section: unique('section') }
  }, [students])

  const startCreate = () => {
    setNotice(null)
    setForm({ ...EMPTY_FORM, scopes: [{ ...EMPTY_LINE }] })
  }

  const startEdit = admin => {
    setNotice(null)
    setForm({
      id: admin.id,
      name: admin.name,
      email: admin.email,
      password: '',
      role: admin.role,
      scopes: admin.scopes?.length ? admin.scopes.map(line => ({ ...EMPTY_LINE, ...line })) : [{ ...EMPTY_LINE }],
      active: admin.active,
    })
  }

  const handleSave = async event => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setNotice(null)
    const scopes = form.role === 'department' ? form.scopes.filter(line => line.department.trim()) : []
    try {
      if (form.id) {
        const updated = await api.updateAdmin(form.id, { name: form.name, role: form.role, scopes })
        setAdmins(items => items.map(item => (item.id === updated.id ? updated : item)))
        setNotice({ type: 'success', text: `${updated.name} updated.` })
      } else {
        const created = await api.createAdmin({ name: form.name, email: form.email, password: form.password, role: form.role, scopes })
        setAdmins(items => [created, ...items])
        setNotice({ type: 'success', text: `${created.name} can now sign in with ${created.email}.` })
      }
      setForm(null)
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Could not save this admin.' })
    } finally {
      setSaving(false)
    }
  }

  const toggleActive = async admin => {
    setNotice(null)
    try {
      const updated = await api.updateAdmin(admin.id, { active: !admin.active })
      setAdmins(items => items.map(item => (item.id === updated.id ? updated : item)))
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Could not update this admin.' })
    }
  }

  const resetPassword = async admin => {
    const password = window.prompt(`New password for ${admin.name} (at least 8 characters):`)
    if (!password) return
    setNotice(null)
    try {
      await api.resetAdminPassword(admin.id, password)
      setNotice({ type: 'success', text: `Password reset for ${admin.name}. Their open sessions were signed out.` })
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Could not reset the password.' })
    }
  }

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Admins</p>
          <h1>Administrator accounts</h1>
          <p>Department admins can only see and manage the students and quizzes inside their assigned scope.</p>
        </div>
        {!form && (
          <Button onClick={startCreate}>
            <Icon name="sparkles" size={15} />
            New admin
          </Button>
        )}
      </div>

      {notice && (
        <div className={`notice-banner ${notice.type}`} style={{ marginBottom: 16 }}>
          <Icon name={notice.type === 'error' ? 'alert' : 'check'} size={16} />
          <span>{notice.text}</span>
        </div>
      )}

      {form && (
        <section className="card card-padded admin-form-card">
          <h2>{form.id ? `Edit ${form.name}` : 'New admin'}</h2>
          <form onSubmit={handleSave} className="admin-form">
            <div className="admin-form-grid">
              <label className="field">
                <span className="field-label">Full name</span>
                <input className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required />
              </label>
              <label className="field">
                <span className="field-label">Email (login)</span>
                <input
                  className="input"
                  type="email"
                  value={form.email}
                  onChange={e => setForm({ ...form, email: e.target.value })}
                  disabled={Boolean(form.id)}
                  required
                />
              </label>
              {!form.id && (
                <label className="field">
                  <span className="field-label">Initial password</span>
                  <input
                    className="input"
                    type="text"
                    value={form.password}
                    onChange={e => setForm({ ...form, password: e.target.value })}
                    minLength={8}
                    placeholder="At least 8 characters"
                    required
                  />
                </label>
              )}
              <label className="field">
                <span className="field-label">Role</span>
                <select
                  className="input"
                  value={form.role}
                  onChange={e => setForm({ ...form, role: e.target.value })}
                  disabled={form.id === adminUser?.id}
                >
                  <option value="department">Department admin (limited scope)</option>
                  <option value="main">Main admin (full access)</option>
                </select>
              </label>
            </div>

            {form.role === 'department' ? (
              <>
                <p className="card-label" style={{ marginTop: 6 }}>Scope: what this admin can manage</p>
                <ScopeEditor scopes={form.scopes} setScopes={scopes => setForm({ ...form, scopes })} options={options} />
              </>
            ) : (
              <p className="scope-help">A main admin can see and manage everything, including other admins and AI settings.</p>
            )}

            <div className="settings-actions">
              <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Create admin'}</Button>
              <Button type="button" className="secondary" onClick={() => setForm(null)} disabled={saving}>Cancel</Button>
            </div>
          </form>
        </section>
      )}

      <section className="card card-padded">
        {loading ? (
          <p className="student-directory-empty">Loading admins…</p>
        ) : (
          <div className="student-table-wrap">
            <table className="student-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Scope</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {admins.map(admin => (
                  <tr key={admin.id} className={admin.active ? '' : 'is-inactive'}>
                    <td>
                      <b>{admin.name}</b>
                      {admin.id === adminUser?.id && <small className="quiz-id"> (you)</small>}
                    </td>
                    <td>{admin.email}</td>
                    <td>{admin.role === 'department' ? 'Department admin' : 'Main admin'}</td>
                    <td className="admin-scope-cell">
                      {admin.role === 'department'
                        ? admin.scopes.map((line, index) => <div key={index}>{scopeLineLabel(line)}</div>)
                        : 'Everything'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`student-status ${admin.active ? 'is-active' : ''}`}
                        onClick={() => toggleActive(admin)}
                        disabled={admin.id === adminUser?.id}
                        title={admin.id === adminUser?.id ? 'You cannot deactivate yourself' : admin.active ? 'Click to deactivate' : 'Click to activate'}
                      >
                        {admin.active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="quiz-actions">
                      <Button className="secondary sm" onClick={() => startEdit(admin)}>Edit</Button>
                      <Button className="ghost sm" onClick={() => resetPassword(admin)}>Reset password</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
