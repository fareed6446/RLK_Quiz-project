import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'
import { AcademicEditor } from './LearningMetadataEditors'

const Field = ({ label, ...props }) => <label className="learning-field"><span>{label}</span><input {...props} /></label>
const Select = ({ label, children, ...props }) => <label className="learning-field"><span>{label}</span><select {...props}>{children}</select></label>

export function AcademicStructureCards({ data, isMain, busy, action, error }) {
  const [create, setCreate] = useState('')
  const [form, setForm] = useState({})
  const [editingProgram, setEditingProgram] = useState('')
  const departments = data.departments.filter(row => row.active)
  const close = () => { setCreate(''); setForm({}) }
  const open = kind => { setForm(kind === 'program' ? { departmentId: departments[0]?.id || '' } : {}); setCreate(kind) }
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  useEffect(() => {
    if (!create) return undefined
    const escape = event => { if (event.key === 'Escape' && !busy) close() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [create, busy])
  const submit = async event => {
    event.preventDefault()
    const result = create === 'department'
      ? await action(() => learningApi.staff('/departments', 'POST', { name: form.departmentName, code: form.departmentCode }), 'Department created.')
      : await action(() => learningApi.staff('/programs', 'POST', { departmentId: form.departmentId, name: form.programName, code: form.programCode }), 'Program created.')
    if (result) close()
  }
  return <>
    {isMain && <section className="card card-padded learning-academic-card">
      <div className="learning-academic-head"><div><p className="eyebrow">ORGANIZATION</p><h2>Departments</h2><p>Assign a Head of Department to manage programs.</p></div><span aria-label={`${data.departments.length} departments`}>{data.departments.length}</span></div>
      <div className="learning-academic-list">{data.departments.length ? data.departments.map(row => <div className="learning-academic-list-row" key={row.id}>
        <div className="learning-academic-identity"><span className="learning-academic-monogram" aria-hidden="true">{row.code.slice(0, 2)}</span><div><strong>{row.name}</strong><small>{row.code}{row.active === false ? ' · Archived' : ''}</small></div></div>
        <Select label="Head of Department" value={row.hodAdminId || ''} disabled={busy} onChange={event => action(() => learningApi.staff(`/departments/${row.id}`, 'PATCH', { revision: row.revision, hodAdminId: event.target.value || null }), 'HOD assignment updated.')}><option value="">Unassigned</option>{data.admins.filter(admin => admin.role === 'hod' && admin.active && admin.scope?.departments?.includes(row.code)).map(admin => <option key={admin.id} value={admin.id}>{admin.name}</option>)}</Select>
      </div>) : <p className="learning-academic-empty">No departments yet. Create one to organize your programs.</p>}</div>
      <div className="learning-academic-card-footer"><Button type="button" onClick={() => open('department')}>Add department</Button></div>
    </section>}
    <section className="card card-padded learning-academic-card">
      <div className="learning-academic-head"><div><p className="eyebrow">ACADEMICS</p><h2>Programs</h2><p>Organize the books and learning plans in each department.</p></div><span aria-label={`${data.programs.length} programs`}>{data.programs.length}</span></div>
      <div className="learning-academic-list">{data.programs.length ? data.programs.map(row => <div className="learning-academic-program-row" key={row.id}>
        <button type="button" className="learning-academic-program-toggle" aria-expanded={editingProgram === row.id} onClick={() => setEditingProgram(current => current === row.id ? '' : row.id)}><span className="learning-academic-identity"><span className="learning-academic-monogram" aria-hidden="true">{row.code.slice(0, 2)}</span><span><strong>{row.name}</strong><small>{row.code} · {data.departments.find(dept => dept.id === row.departmentId)?.name || 'No department'}</small></span></span><span className="learning-academic-chevron" aria-hidden="true">⌄</span></button>
        {editingProgram === row.id && <div className="learning-academic-program-editor"><AcademicEditor kind="programs" row={row} busy={busy} action={action} />{isMain && <Select label="Department" value={row.departmentId || ''} disabled={busy} onChange={event => action(() => learningApi.staff(`/programs/${row.id}`, 'PATCH', { revision: row.revision, departmentId: event.target.value }), 'Program department updated.')}><option value="">Choose department</option>{departments.map(dept => <option key={dept.id} value={dept.id}>{dept.name}</option>)}</Select>}</div>}
      </div>) : <p className="learning-academic-empty">No programs yet. Add a program or import a spreadsheet.</p>}</div>
      <div className="learning-academic-card-footer"><Button type="button" onClick={() => open('program')} disabled={!departments.length}>Add program</Button>{!departments.length && <small>Create or assign a department first.</small>}</div>
    </section>
    {create && <div className="learning-academic-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) close() }}><div className="learning-academic-modal" role="dialog" aria-modal="true" aria-labelledby="academic-create-title"><div className="learning-academic-modal-head"><div><p className="eyebrow">ACADEMIC STRUCTURE</p><h2 id="academic-create-title">{create === 'department' ? 'Add department' : 'Add program'}</h2><p>{create === 'department' ? 'Create a department before assigning its HOD.' : 'Choose the department that will own this program.'}</p></div><button type="button" className="learning-academic-modal-close" aria-label="Close" disabled={busy} onClick={close}>×</button></div>{error && <p className="notice-banner error" role="alert">{error}</p>}<form onSubmit={submit}>
      {create === 'department' ? <><Field label="Department name" value={form.departmentName || ''} onChange={event => set('departmentName', event.target.value)} required autoFocus /><Field label="Department code" value={form.departmentCode || ''} onChange={event => set('departmentCode', event.target.value)} required placeholder="For example, SCI" maxLength={30} /></> : <><Select label="Department" value={form.departmentId || ''} onChange={event => set('departmentId', event.target.value)} required autoFocus><option value="">Choose department</option>{departments.map(dept => <option key={dept.id} value={dept.id}>{dept.name}</option>)}</Select><Field label="Program name" value={form.programName || ''} onChange={event => set('programName', event.target.value)} required /><Field label="Program code" value={form.programCode || ''} onChange={event => set('programCode', event.target.value)} required placeholder="For example, BIO" maxLength={30} /></>}
      <div className="learning-academic-modal-actions"><Button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving…' : create === 'department' ? 'Create department' : 'Create program'}</Button></div>
    </form></div></div>}
  </>
}
