import { useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

function WeekRow({ bookId, week, revision, busy, action }) {
  const [title, setTitle] = useState(week.title)
  const [description, setDescription] = useState(week.description || '')
  return <form className="learning-week-editor" onSubmit={event => {
    event.preventDefault()
    action(() => learningApi.staff(`/books/${bookId}/weeks/${week.number}`, 'PATCH', { revision, title, description }), `Week ${week.number} updated.`, true)
  }}>
    <h4>Week {week.number}</h4>
    <label className="learning-field"><span>Title</span><input value={title} onChange={event => setTitle(event.target.value)} required maxLength={100} /></label>
    <label className="learning-field"><span>Description</span><textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={500} /></label>
    <div className="learning-week-actions"><Button className="secondary sm" type="submit" disabled={busy}>Save week</Button><Button className="danger sm" type="button" disabled={busy} onClick={() => {
      if (window.confirm(`Remove Week ${week.number}? Move its chapters or topics first.`)) action(() => learningApi.staff(`/books/${bookId}/weeks/${week.number}`, 'DELETE', { revision }), `Week ${week.number} removed.`, true)
    }}>Remove</Button></div>
  </form>
}

export function WeekManager({ bookId, weeks, revision, busy, action }) {
  const [number, setNumber] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  return <div className="learning-week-manager">
    <h3>Weekly learning plan</h3>
    <p>Divide this book into weeks, then assign each root chapter or topic. Child topics follow their parent’s week.</p>
    {weeks.map(week => <WeekRow key={week.number} bookId={bookId} week={week} revision={revision} busy={busy} action={action} />)}
    <form className="learning-week-editor" onSubmit={async event => {
      event.preventDefault()
      const result = await action(() => learningApi.staff(`/books/${bookId}/weeks`, 'POST', { revision, number: Number(number), title, description }), 'Week added.', true)
      if (result) { setNumber(''); setTitle(''); setDescription('') }
    }}>
      <h4>Add week</h4>
      <label className="learning-field"><span>Week number</span><input type="number" min="1" max="52" value={number} onChange={event => setNumber(event.target.value)} required /></label>
      <label className="learning-field"><span>Title</span><input value={title} onChange={event => setTitle(event.target.value)} required maxLength={100} /></label>
      <label className="learning-field"><span>Description</span><textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={500} /></label>
      <Button type="submit" disabled={busy}>Add week</Button>
    </form>
  </div>
}
