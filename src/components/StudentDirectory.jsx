import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { downloadStudentTemplate } from '../lib/exportExcel'
import { Icon } from './Icons'
import { Button } from './Shared'

const PAGE_SIZE = 25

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
  const [fieldFilters, setFieldFilters] = useState({ department: '', session: '', semester: '', section: '' })
  const [page, setPage] = useState(1)
  const [busyId, setBusyId] = useState('')

  useEffect(() => {
    api
      .getStudents()
      .then(setStudents)
      .catch(err => setError(err.message || 'Could not load students.'))
      .finally(() => setLoading(false))
  }, [])

  const fieldOptions = useMemo(() => {
    const unique = field => [...new Set(students.map(student => student[field]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }))
    return { department: unique('department'), session: unique('session'), semester: unique('semester'), section: unique('section') }
  }, [students])

  const setFieldFilter = (field, value) => {
    setFieldFilters(current => ({ ...current, [field]: value }))
    setPage(1)
  }

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return students.filter(student => {
      for (const [field, value] of Object.entries(fieldFilters)) {
        if (value && String(student[field] || '') !== value) return false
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

  return (
    <section className="card card-padded student-directory">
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
          ['department', 'All departments'],
          ['session', 'All sessions'],
          ['semester', 'All semesters'],
          ['section', 'All sections'],
        ].map(([field, label]) => (
          <select key={field} className="input" value={fieldFilters[field]} onChange={event => setFieldFilter(field, event.target.value)}>
            <option value="">{label}</option>
            {fieldOptions[field].map(option => (
              <option key={option} value={option}>{field === 'semester' ? `Semester ${option}` : option}</option>
            ))}
          </select>
        ))}
      </div>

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
              </tr>
            </thead>
            <tbody>
              {visible.map(student => {
                const active = student.active !== false
                return (
                  <tr key={student.id} className={active ? '' : 'is-inactive'}>
                    <td className="mono">{String(student.rollNumber || '').toUpperCase()}</td>
                    <td>{student.name}</td>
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
