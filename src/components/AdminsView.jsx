import { useEffect, useMemo, useState } from 'react'
import { api, learningApi } from '../lib/api'
import { Icon } from './Icons'
import { Button } from './Shared'
import { MultiSelect } from './MultiSelect'

const EMPTY_SCOPE = { departments: [], sessions: [], semesters: [], sections: [] }
const EMPTY_FORM = { id: '', name: '', email: '', password: '', role: 'department', scope: EMPTY_SCOPE, active: true }
const SCOPE_FIELDS = [
  { key: 'departments', field: 'department', label: 'Departments', all: 'Choose departments', required: true },
  { key: 'sessions', field: 'session', label: 'Sessions', all: 'All sessions' },
  { key: 'semesters', field: 'semester', label: 'Semesters', all: 'All semesters', format: value => `Semester ${value}` },
  { key: 'sections', field: 'section', label: 'Sections', all: 'All sections', format: value => `Section ${value}` },
]

export function scopeSummary(scope) {
  const s = { ...EMPTY_SCOPE, ...(scope || {}) }
  return [
    `Departments: ${s.departments.join(', ') || '—'}`,
    `Sessions: ${s.sessions.length ? s.sessions.join(', ') : 'All'}`,
    `Semesters: ${s.semesters.length ? s.semesters.join(', ') : 'All'}`,
    `Sections: ${s.sections.length ? s.sections.join(', ') : 'All'}`,
  ]
}

// Departments → Sessions → Semesters → Sections, each list limited by the choices above it.
function ScopePicker({ scope, setScope, students, departments = [] }) {
  const optionsFor = index => {
    if (index === 0) return [...new Set([...departments.map(row => row.code), ...students.map(row => row.department)].filter(Boolean))].sort()
    const upstream = SCOPE_FIELDS.slice(0, index)
    const pool = students.filter(student => upstream.every(({ key, field }) => !scope[key].length || scope[key].includes(String(student[field] || ''))))
    return [...new Set(pool.map(student => String(student[SCOPE_FIELDS[index].field] || '')).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    )
  }
  const update = (index, values) => {
    const next = { ...scope, [SCOPE_FIELDS[index].key]: values }
    for (let later = index + 1; later < SCOPE_FIELDS.length; later += 1) {
      const { key, field } = SCOPE_FIELDS[later]
      const upstream = SCOPE_FIELDS.slice(0, later)
      const allowed = new Set(
        students
          .filter(student => upstream.every(({ key: k, field: f }) => !next[k].length || next[k].includes(String(student[f] || ''))))
          .map(student => String(student[field] || '')),
      )
      next[key] = next[key].filter(value => allowed.has(value))
    }
    setScope(next)
  }
  return (
    <div className="scope-picker">
      {SCOPE_FIELDS.map((item, index) => (
        <MultiSelect
          key={item.key}
          label={item.label}
          allLabel={item.all}
          options={optionsFor(index)}
          value={scope[item.key]}
          onChange={values => update(index, values)}
          format={item.format}
          disabled={index > 0 && !scope.departments.length}
          disabledHint="Choose departments first"
        />
      ))}
      <p className="scope-help">
        The admin manages students who match <b>all four</b>: one of the chosen departments, and (if chosen) one of the sessions, semesters and
        sections. Leave a box on “All” to include every value.
      </p>
    </div>
  )
}

export function AdminsView({ adminUser, learningMode = false }) {
  const [admins, setAdmins] = useState([])
  const [students, setStudents] = useState([])
  const [departments, setDepartments] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)

  useEffect(() => {
    Promise.all([api.listAdmins(), api.getStudents(), learningApi.staff('/departments').catch(() => [])])
      .then(([adminList, studentList, departmentList]) => {
        setAdmins(adminList)
        setStudents(studentList)
        setDepartments(departmentList)
      })
      .catch(err => setNotice({ type: 'error', text: err.message || 'Could not load admins.' }))
      .finally(() => setLoading(false))
  }, [])

  const startCreate = () => {
    setNotice(null)
    setForm({ ...EMPTY_FORM, role: learningMode ? 'hod' : EMPTY_FORM.role, scope: { ...EMPTY_SCOPE } })
  }

  const startEdit = admin => {
    setNotice(null)
    setForm({
      id: admin.id,
      name: admin.name,
      email: admin.email,
      password: '',
      role: admin.role,
      scope: { ...EMPTY_SCOPE, ...(admin.scope || {}) },
      active: admin.active,
    })
  }

  const handleSave = async event => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setNotice(null)
    const scope = form.role !== 'main' ? form.scope : null
    try {
      if (form.id) {
        const updated = await api.updateAdmin(form.id, { name: form.name, role: form.role, scope })
        setAdmins(items => items.map(item => (item.id === updated.id ? updated : item)))
        setNotice({ type: 'success', text: `${updated.name} updated.` })
      } else {
        const created = await api.createAdmin({ name: form.name, email: form.email, password: form.password, role: form.role, scope })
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
          <p className="eyebrow">{learningMode ? 'Learning management' : 'Admins'}</p>
          <h1>{learningMode ? 'Staff accounts' : 'Administrator accounts'}</h1>
          <p>Create HOD and teacher accounts for departments, or manage existing exam administrators.</p>
        </div>
        {!form && (
          <Button className="gold" onClick={startCreate}>
            <Icon name="plus" size={16} />
            {learningMode ? 'New staff account' : 'New admin'}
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
          <h2>{form.id ? `Edit ${form.name}` : learningMode ? 'New staff account' : 'New admin'}</h2>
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
                  <option value="hod">Head of Department</option>
                  <option value="teacher">Teacher</option>
                  <option value="main">Main admin (full access)</option>
                </select>
              </label>
            </div>

            {form.role !== 'main' ? (
              <>
                <p className="card-label" style={{ marginTop: 6 }}>Scope: what this admin can manage</p>
                <ScopePicker scope={form.scope} setScope={scope => setForm({ ...form, scope })} students={students} departments={departments} />
              </>
            ) : (
              <p className="scope-help">A main admin can see and manage everything, including other admins and AI settings.</p>
            )}

            <div className="settings-actions">
              <Button type="submit" disabled={saving || (form.role !== 'main' && !form.scope.departments.length)}>
                {saving ? 'Saving…' : form.id ? 'Save changes' : learningMode ? 'Create staff account' : 'Create admin'}
              </Button>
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
                    <td>{({ department: 'Department admin', hod: 'Head of Department', teacher: 'Teacher', main: 'Main admin' })[admin.role] || 'Main admin'}</td>
                    <td className="admin-scope-cell">
                      {admin.role !== 'main'
                        ? scopeSummary(admin.scope).map((part, index) => <div key={index}>{part}</div>)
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
                    <td>
                      <div className="quiz-actions">
                      <Button className="secondary sm" onClick={() => startEdit(admin)}>Edit</Button>
                      <Button className="ghost sm" onClick={() => resetPassword(admin)}>Reset password</Button>
                    </div>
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
