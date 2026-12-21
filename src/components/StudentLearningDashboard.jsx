import { Button } from './Shared'

export function StudentLearningDashboard({ user, books, progress, plan, revision, onOpenBook, onOpenTask, onNavigate }) {
  const nextTask = plan?.tasks.find(task => task.status === 'OPEN')
  return <section className="learning-dashboard">
    <div className="page-head"><p className="eyebrow">My learning</p><h1>Welcome back, {user.name}</h1><p>Continue your RLKG learning plan and track what needs attention next.</p></div>
    <div className="learning-grid">
      <section className="card card-padded"><h2>My books</h2><p>{books.length} assigned {books.length === 1 ? 'book' : 'books'}</p><Button className="secondary sm" onClick={() => onNavigate('library')}>Open library</Button></section>
      <section className="card card-padded"><h2>Reading progress</h2><p>{progress ? `${progress.readNodes} of ${progress.requiredNodes} units read` : 'Loading progress…'}</p><Button className="secondary sm" onClick={() => onNavigate('progress')}>View progress</Button></section>
      <section className="card card-padded"><h2>Reviews due</h2><p>{revision.due.length} {revision.due.length === 1 ? 'topic' : 'topics'}</p><Button className="secondary sm" onClick={() => onNavigate('revision')}>Open revision</Button></section>
    </div>
    {nextTask && <section className="card card-padded learning-next-task"><p className="eyebrow">Next recommended task</p><h2>{nextTask.title}</h2><p>{nextTask.reason} · About {nextTask.estimatedMinutes} minutes</p><Button onClick={() => onOpenTask(nextTask)}>{nextTask.type === 'READ' ? 'Read topic' : 'Open task'}</Button></section>}
    <h2>Continue with a book</h2>
    {books.length ? <div className="learning-grid">{books.slice(0, 3).map(book => <button className="learning-row" type="button" key={book.id} onClick={() => onOpenBook(book.id)}>{book.title}</button>)}</div> : <p>No published books are assigned yet. Ask your faculty team about enrollment.</p>}
  </section>
}
