import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { downloadStudentTemplate } from '../lib/exportExcel'
import { Icon } from './Icons'
import { Button } from './Shared'
import { MultiSelect, SelectionChips } from './MultiSelect'

const PAGE_SIZE = 25
const SEMESTERS = ['1', '2', '3', '4', '5', '6', '7', '8']

// Pop-up form to correct one student's details.
function StudentEditor({ student, students, onClose, onSaved }) {
  const [form, setForm] = useState({
    rollNumber: String(student.rollNumber || '').toUpperCase(),
    name: student.name || '',
    email: student.email || '',
    department: student.department || '',
    session: student.session || '',
    semester: String(student.semester || ''),
    section: student.section || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const options = field => [...new Set(students.map(item => String(item[field] || '').trim()).filter(Boolean))].sort()
  const set = field => event => setForm(current => ({ ...current, [field]: event.target.value }))

  useEffect(() => {
    const onKey = event => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = async event => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      onSaved(await api.updateStudent(student.id, form))
    } catch (err) {
      setError(err.message || 'Could not save this student.')
      setSaving(false)
    }
  }

  return (
    <div className="sd-modal-backdrop" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <form className="sd-modal card" onSubmit={save}>
        <div className="sd-modal-head">
          <h3>Edit student</h3>
          <button type="button" className="sd-icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="sd-modal-grid">
          <label className="field">
            <span className="field-label">Roll number</span>
            <input className="input" value={form.rollNumber} onChange={set('rollNumber')} required />
          </label>
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={form.name} onChange={set('name')} required />
          </label>
          <label className="field sd-span">
            <span className="field-label">Email (quiz codes are sent here)</span>
            <input className="input" type="email" value={form.email} onChange={set('email')} required />
          </label>
          <label className="field sd-span">
            <span className="field-label">Department</span>
            <input className="input" list="sd-departments" value={form.department} onChange={set('department')} required />
            <datalist id="sd-departments">{options('department').map(item => <option key={item} value={item} />)}</datalist>
          </label>
          <label className="field">
            <span className="field-label">Session</span>
            <input className="input" list="sd-sessions" value={form.session} onChange={set('session')} placeholder="e.g. Fall 2025" required />
            <datalist id="sd-sessions">{options('session').map(item => <option key={item} value={item} />)}</datalist>
          </label>
          <label className="field">
            <span className="field-label">Semester</span>
            <select className="input" value={form.semester} onChange={set('semester')} required>
              <option value="">Choose semester</option>
              {[...new Set([...SEMESTERS, form.semester].filter(Boolean))].map(item => (
                <option key={item} value={item}>Semester {item}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Section (optional)</span>
            <input className="input" value={form.section} onChange={set('section')} />
          </label>
        </div>
        {error && <p className="sd-modal-error">{error}</p>}
        <div className="sd-modal-actions">
          <Button className="secondary" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </form>
    </div>
  )
}

const ACADEMIC_TABS = [
  ['students', 'Students'],
  ['departments', 'Departments'],
  ['sessions', 'Sessions'],
  ['semesters', 'Semesters'],
  ['sections', 'Sections'],
]

const ACADEMIC_LABELS = {
  departments: 'department',
  sessions: 'session',
  semesters: 'semester',
  sections: 'section',
}

function AcademicValues({ field, adminUser }) {
  const [values, setValues] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const canManage = adminUser?.role !== 'department'
  const label = ACADEMIC_LABELS[field]

  const load = () => {
    setLoading(true)
    api.getAcademicValues()
      .then(result => setValues(result[field] || []))
      .catch(err => setError(err.message || `Could not load ${label}s.`))
      .finally(() => setLoading(false))
  }

  useEffect(load, [field])

  const save = async value => {
    const next = draft.trim()
    if (!next || busy) return
    setBusy(true)
    setError('')
    try {
      await api.updateAcademicValue(field, value, next)
      setEditing(null)
      load()
    } catch (err) {
      setError(err.message || `Could not update this ${label}.`)
    } finally {
      setBusy(false)
    }
  }

  const remove = async value => {
    if (busy || !window.confirm(`Delete ${label} “${value}”?`)) return
    setBusy(true)
    setError('')
    try {
      await api.deleteAcademicValue(field, value)
      setValues(current => current.filter(item => item !== value))
    } catch (err) {
      setError(err.message || `Could not delete this ${label}.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card card-padded academic-values-card">
      <div className="settings-card-head">
        <div>
          <h2>{field[0].toUpperCase() + field.slice(1)}</h2>
          <p>Manage the {label} values used by the student directory and quiz audiences.</p>
        </div>
      </div>
      {error && <div className="notice-banner error"><Icon name="alert" size={16} /><span>{error}</span></div>}
      {!canManage && <div className="notice-banner warning">Only the main administrator can update or delete academic values.</div>}
      {loading ? <p className="student-directory-empty">Loading {label}s…</p> : !values.length ? <p className="student-directory-empty">No {label}s found.</p> : (
        <div className="academic-values-list">
          {values.map(value => (
            <div className="academic-value-row" key={value}>
              {editing === value ? (
                <input className="input" value={draft} autoFocus onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') save(value); if (event.key === 'Escape') setEditing(null) }} />
              ) : <span>{field === 'semesters' ? `Semester ${value}` : value}</span>}
              {canManage && <div className="academic-value-actions">
                {editing === value ? <>
                  <Button className="primary sm" onClick={() => save(value)} disabled={busy || !draft.trim()}>Save</Button>
                  <Button className="secondary sm" onClick={() => setEditing(null)}>Cancel</Button>
                </> : <>
                  <Button className="secondary sm" onClick={() => { setEditing(value); setDraft(value) }}>Edit</Button>
                  <Button className="danger sm" onClick={() => remove(value)} disabled={busy}>Delete</Button>
                </>}
              </div>}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function StudentDirectoryPage({ adminUser }) {
  const [tab, setTab] = useState('students')
  return (
    <div className="directory-page">
      <div className="directory-tabs" role="tablist" aria-label="Directory sections">
        {ACADEMIC_TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab === 'students' ? <StudentDirectory adminUser={adminUser} /> : <AcademicValues field={tab} adminUser={adminUser} />}
    </div>
  )
}

export function StudentDirectory({ adminUser }) {
  const isDepartmentAdmin = adminUser?.role === 'department'
  const fileInput = useRef(null)
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [fieldFilters, setFieldFilters] = useState({ department: [], session: [], semester: [], section: [] })
  const [page, setPage] = useState(1)
  const [busyId, setBusyId] = useState('')
  const [editing, setEditing] = useState(null)

  useEffect(() => {
    api
      .getStudents()
      .then(setStudents)
      .catch(err => setError(err.message || 'Could not load students.'))
      .finally(() => setLoading(false))
  }, [])

  // Each list only offers values that exist for the filters chosen before it (Department → Session → Semester → Section).
  const FILTER_ORDER = ['department', 'session', 'semester', 'section']
  const fieldOptions = useMemo(() => {
    const unique = list => [...new Set(list.filter(Boolean).map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    const result = {}
    FILTER_ORDER.forEach((field, index) => {
      const upstream = FILTER_ORDER.slice(0, index)
      const pool = students.filter(student => upstream.every(key => !fieldFilters[key].length || fieldFilters[key].includes(String(student[key] || ''))))
      result[field] = unique(pool.map(student => student[field]))
    })
    return result
  }, [students, fieldFilters])

  // Changing a filter drops choices further down the chain that no longer exist.
  const setFieldFilter = (field, value) => {
    setFieldFilters(current => {
      const next = { ...current, [field]: value }
      const order = ['department', 'session', 'semester', 'section']
      for (let index = order.indexOf(field) + 1; index < order.length; index += 1) {
        const key = order[index]
        const upstream = order.slice(0, index)
        const allowed = new Set(
          students
            .filter(student => upstream.every(up => !next[up].length || next[up].includes(String(student[up] || ''))))
            .map(student => String(student[key] || '')),
        )
        next[key] = next[key].filter(item => allowed.has(item))
      }
      return next
    })
    setPage(1)
  }

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return students.filter(student => {
      for (const [field, values] of Object.entries(fieldFilters)) {
        if (values.length && !values.includes(String(student[field] || ''))) return false
      }
      const active = student.active !== false
      if (statusFilter === 'active' && !active) return false
      if (statusFilter === 'inactive' && active) return false
      if (!term) return true
      return [student.rollNumber, student.name, student.email, student.department, student.session, student.semester, student.section]
        .some(value => String(value || '').toLowerCase().includes(term))
    })
  }, [students, search, statusFilter, fieldFilters])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const activeCount = students.filter(student => student.active !== false).length

  const handleFile = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || uploading) return
    setUploading(true)
    setError('')
    setReport(null)
    try {
      const result = await api.importStudents(file)
      setStudents(result.students || [])
      setReport(result)
      setPage(1)
    } catch (err) {
      setError(err.message || 'Could not import this file.')
    } finally {
      setUploading(false)
    }
  }

  const toggleActive = async student => {
    if (busyId) return
    setBusyId(student.id)
    setError('')
    try {
      const updated = await api.setStudentActive(student.id, student.active === false)
      setStudents(current => current.map(item => (item.id === updated.id ? updated : item)))
    } catch (err) {
      setError(err.message || 'Could not update this student.')
    } finally {
      setBusyId('')
    }
  }

  const removeStudent = async student => {
    if (busyId) return
    const label = `${student.name} (${String(student.rollNumber || '').toUpperCase()})`
    if (!window.confirm(`Delete ${label} from the student directory?\n\nTheir past exam results are kept. This cannot be undone.`)) return
    setBusyId(student.id)
    setError('')
    try {
      await api.deleteStudent(student.id)
      setStudents(current => current.filter(item => item.id !== student.id))
    } catch (err) {
      setError(err.message || 'Could not delete this student.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <section className="card card-padded student-directory">
      {editing && (
        <StudentEditor
          student={editing}
          students={students}
          onClose={() => setEditing(null)}
          onSaved={updated => {
            setStudents(current => current.map(item => (item.id === updated.id ? updated : item)))
            setEditing(null)
          }}
        />
      )}
      <div className="settings-card-head">
        <div>
          <h2>Student Directory</h2>
          <p>
            {students.length} students ({activeCount} active)
            {isDepartmentAdmin ? ' in your assigned scope' : ''}. Students receive their quiz code at the email saved here.
            Uploading the same roll number again updates that student.
            {isDepartmentAdmin ? ' Rows outside your scope are skipped.' : ''}
          </p>
        </div>
        <div className="student-directory-actions">
          <Button className="secondary sm" onClick={downloadStudentTemplate}>
            <Icon name="download" size={14} />
            Download template
          </Button>
          <Button className="primary sm" onClick={() => fileInput.current?.click()} disabled={uploading}>
            <Icon name="upload" size={14} />
            {uploading ? 'Importing…' : 'Upload Excel / CSV'}
          </Button>
          <input ref={fileInput} type="file" accept=".xlsx,.csv" hidden onChange={handleFile} />
        </div>
      </div>

      {error && (
        <div className="notice-banner error" style={{ marginBottom: 14 }}>
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <div className={`notice-banner ${report.skipped?.length ? 'error' : 'success'}`} style={{ marginBottom: 14, display: 'block' }}>
          <b>
            Import finished: {report.added} added, {report.updated} updated, {report.skipped?.length || 0} skipped.
          </b>
          {report.skipped?.length > 0 && (
            <ul className="student-skip-list">
              {report.skipped.slice(0, 50).map(item => (
                <li key={`${item.row}-${item.reason}`}>
                  Row {item.row}{item.rollNumber ? ` (${item.rollNumber})` : ''}: {item.reason}
                </li>
              ))}
              {report.skipped.length > 50 && <li>…and {report.skipped.length - 50} more.</li>}
            </ul>
          )}
        </div>
      )}

      <div className="student-field-filters">
        {[
          ['department', 'Departments'],
          ['session', 'Sessions'],
          ['semester', 'Semesters'],
          ['section', 'Sections'],
        ].map(([field, label]) => (
          <MultiSelect
            key={field}
            label={label}
            options={fieldOptions[field]}
            value={fieldFilters[field]}
            onChange={values => setFieldFilter(field, values)}
            format={field === 'semester' ? option => `Semester ${option}` : field === 'section' ? option => `Section ${option}` : undefined}
          />
        ))}
      </div>
      <SelectionChips
        groups={[
          { label: 'Department', value: fieldFilters.department, onChange: values => setFieldFilter('department', values) },
          { label: 'Session', value: fieldFilters.session, onChange: values => setFieldFilter('session', values) },
          { label: 'Semester', value: fieldFilters.semester, onChange: values => setFieldFilter('semester', values) },
          { label: 'Section', value: fieldFilters.section, onChange: values => setFieldFilter('section', values) },
        ]}
        onClearAll={() => {
          setFieldFilters({ department: [], session: [], semester: [], section: [] })
          setPage(1)
        }}
      />

      <div className="student-directory-filters">
        <input
          className="input"
          value={search}
          onChange={event => { setSearch(event.target.value); setPage(1) }}
          placeholder="Search roll number, name, email, department…"
        />
        <select className="input" value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setPage(1) }}>
          <option value="all">All students</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </select>
      </div>

      {loading ? (
        <p className="student-directory-empty">Loading students…</p>
      ) : !filtered.length ? (
        <p className="student-directory-empty">
          {students.length ? 'No students match these filters.' : 'No students yet. Download the template, fill it in Excel, and upload it.'}
        </p>
      ) : (
        <div className="student-table-wrap">
          <table className="student-table">
            <thead>
              <tr>
                <th>Roll No.</th>
                <th>Name</th>
                <th>Email</th>
                <th>Department</th>
                <th>Session</th>
                <th>Sem.</th>
                <th>Sec.</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {visible.map(student => {
                const active = student.active !== false
                return (
                  <tr key={student.id} className={active ? '' : 'is-inactive'}>
                    <td className="mono">{String(student.rollNumber || '').toUpperCase()}</td>
                    <td>
                      {student.name}
                    </td>
                    <td>{student.email}</td>
                    <td>{student.department}</td>
                    <td>{student.session}</td>
                    <td>{student.semester}</td>
                    <td>{student.section || '—'}</td>
                    <td>
                      <button
                        type="button"
                        className={`student-status ${active ? 'is-active' : ''}`}
                        onClick={() => toggleActive(student)}
                        disabled={busyId === student.id}
                        title={active ? 'Click to deactivate' : 'Click to activate'}
                      >
                        {busyId === student.id ? '…' : active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td>
                      <div className="sd-row-actions">
                        <button type="button" className="sd-icon-btn" onClick={() => setEditing(student)} title="Edit student" aria-label={`Edit ${student.name}`}>
                          <Icon name="edit" size={15} />
                        </button>
                        <button type="button" className="sd-icon-btn danger" onClick={() => removeStudent(student)} disabled={busyId === student.id} title="Delete student" aria-label={`Delete ${student.name}`}>
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="student-pager">
          <Button className="secondary sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
            <Icon name="arrowLeft" size={14} />
            Previous
          </Button>
          <span>
            Page {currentPage} of {pageCount} · {filtered.length} students
          </span>
          <Button className="secondary sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
            Next
            <Icon name="arrowRight" size={14} />
          </Button>
        </div>
      )}
    </section>
  )
}
