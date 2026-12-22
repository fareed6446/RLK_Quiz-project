import { Icon } from './Icons'

export function LearningOverview({ data, isMain, onNavigate }) {
  const published = data.books.filter(book => book.activeVersionId && !book.archived && !book.unpublished)
  const needsReview = data.books.filter(book => book.draftVersionId && !book.archived)
  const learners = data.analytics.students.filter(row => row.enrolledBooks > 0).length
  const attempts = data.analytics.students.reduce((sum, row) => sum + row.gradedAttempts, 0)
  const pendingGrades = data.pending.reduce((sum, row) => sum + row.items.length, 0)
  const metrics = [
    ['Published books', published.length, 'books', 'Open library'],
    ['Books in review', needsReview.length, 'books', 'Review content'],
    ['Enrolled learners', learners, 'access', 'Manage enrollment'],
    ['Graded attempts', attempts, 'analytics', 'View reporting'],
  ]
  const pageFor = { books: 'books', access: 'access', analytics: 'analytics' }
  return <div className="learning-dashboard">
    <section className="learning-dashboard-hero"><div><p className="eyebrow">ACADEMIC OPERATIONS</p><h2>Learning at a glance</h2><p>Manage the path from department and program to reviewed, published books.</p></div><button type="button" onClick={() => onNavigate('books')}><Icon name="file" size={18} /> Open book library</button></section>
    <div className="learning-dashboard-metrics">{metrics.map(([label, value, page, action]) => <section className="learning-dashboard-metric" key={label}><p>{label}</p><strong>{value}</strong><button type="button" onClick={() => onNavigate(pageFor[page] || page)}>{action} <Icon name="arrowRight" size={15} /></button></section>)}</div>
    <div className="learning-dashboard-columns"><section className="learning-dashboard-panel"><div className="learning-dashboard-panel-head"><div><p className="eyebrow">LIBRARY</p><h3>Published books</h3></div><button type="button" onClick={() => onNavigate('books')}>View all</button></div>{published.length ? published.slice(0, 5).map(book => <div className="learning-dashboard-book" key={book.id}><span className="learning-dashboard-book-icon"><Icon name="file" size={18} /></span><div><strong>{book.title}</strong><small>Visible to learners</small></div><button type="button" onClick={() => onNavigate('edit', book.id)} aria-label={`Open ${book.title}`}><Icon name="arrowRight" size={16} /></button></div>) : <p className="learning-dashboard-empty">No books are published yet.</p>}</section>
      <section className="learning-dashboard-panel"><p className="eyebrow">NEXT ACTIONS</p><h3>Keep learning moving</h3><button className="learning-dashboard-task" type="button" onClick={() => onNavigate('curriculum')}><span><Icon name="cap" size={19} /></span><div><strong>Academic structure</strong><small>{data.departments.length} departments · {data.programs.length} programs</small></div><Icon name="arrowRight" size={16} /></button><button className="learning-dashboard-task" type="button" onClick={() => onNavigate('edit', needsReview[0]?.id)}><span><Icon name="edit" size={19} /></span><div><strong>Review book content</strong><small>{needsReview.length} books with a draft version</small></div><Icon name="arrowRight" size={16} /></button><button className="learning-dashboard-task" type="button" onClick={() => onNavigate('reviews')}><span><Icon name="check" size={19} /></span><div><strong>Written answers</strong><small>{pendingGrades} pending grades</small></div><Icon name="arrowRight" size={16} /></button>{isMain && <button className="learning-dashboard-task" type="button" onClick={() => onNavigate('team')}><span><Icon name="users" size={19} /></span><div><strong>Staff accounts</strong><small>Assign HODs and teachers</small></div><Icon name="arrowRight" size={16} /></button>}</section></div>
  </div>
}
