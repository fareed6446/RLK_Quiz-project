import { useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

const fields = {
  programs: [['name', 'Program name'], ['code', 'Code']],
  cohorts: [['name', 'Cohort name'], ['code', 'Code'], ['department', 'Department'], ['session', 'Session'], ['semester', 'Semester'], ['section', 'Section']],
  subjects: [['name', 'Subject name'], ['code', 'Code']],
}

export function AcademicEditor({ kind, row, programs = [], busy, action }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields[kind].map(([key]) => [key, row[key] || '']).concat(kind === 'cohorts' ? [['programId', row.programId]] : [])))
  const label = kind.slice(0, -1)
  const set = (key, value) => setValues(current => ({ ...current, [key]: value }))
  return <form className="learning-metadata-editor" onSubmit={event => {
    event.preventDefault()
    const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== (row[key] || '')))
    if (!Object.keys(changes).length) return
    action(() => learningApi.staff(`/${kind}/${row.id}`, 'PATCH', { revision: row.revision || 0, ...changes }), `${label} updated.`)
  }}>
    <h3>{row.name} {row.active === false && <small>(archived)</small>}</h3>
    {kind === 'cohorts' && <label className="learning-field"><span>Program</span><select value={values.programId} onChange={event => set('programId', event.target.value)}>{programs.filter(program => program.active !== false || program.id === row.programId).map(program => <option key={program.id} value={program.id}>{program.name}</option>)}</select></label>}
    {fields[kind].map(([key, title]) => <label key={key} className="learning-field"><span>{title}</span><input value={values[key]} onChange={event => set(key, event.target.value)} required={key !== 'section'} /></label>)}
    <div className="learning-metadata-actions"><Button type="submit" disabled={busy}>Save changes</Button><Button type="button" className={row.active === false ? 'secondary sm' : 'danger sm'} disabled={busy} onClick={() => {
      if (row.active !== false && !window.confirm(`Archive ${row.name}? Active child records must be archived first.`)) return
      action(() => learningApi.staff(`/${kind}/${row.id}`, 'PATCH', { revision: row.revision || 0, active: row.active === false }), row.active === false ? `${label} restored.` : `${label} archived.`)
    }}>{row.active === false ? 'Restore' : 'Archive'}</Button></div>
  </form>
}

export function BookMetadataEditor({ book, busy, action, canArchive }) {
  const [values, setValues] = useState({ title: book.title, author: book.author || '', edition: book.edition || '' })
  const set = (key, value) => setValues(current => ({ ...current, [key]: value }))
  return <form className="learning-metadata-editor" onSubmit={event => {
    event.preventDefault()
    const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== (book[key] || '')))
    if (!Object.keys(changes).length) return
    action(() => learningApi.staff(`/books/${book.id}`, 'PATCH', { revision: book.revision || 0, ...changes }), 'Book details updated.', true)
  }}>
    <h3>Book details</h3>
    <label className="learning-field"><span>Title</span><input value={values.title} onChange={event => set('title', event.target.value)} required maxLength={200} /></label>
    <label className="learning-field"><span>Author</span><input value={values.author} onChange={event => set('author', event.target.value)} maxLength={200} /></label>
    <label className="learning-field"><span>Edition</span><input value={values.edition} onChange={event => set('edition', event.target.value)} maxLength={100} /></label>
    <div className="learning-metadata-actions"><Button type="submit" disabled={busy}>Save details</Button>{canArchive && <Button type="button" className={book.archived ? 'secondary sm' : 'danger sm'} disabled={busy} onClick={() => {
      if (!book.archived && !window.confirm('Archive this book? Learners and public readers will lose access until it is restored.')) return
      action(() => learningApi.staff(`/books/${book.id}`, 'PATCH', { revision: book.revision || 0, archived: !book.archived }), book.archived ? 'Book restored.' : 'Book archived.', true)
    }}>{book.archived ? 'Restore book' : 'Archive book'}</Button>}</div>
  </form>
}
