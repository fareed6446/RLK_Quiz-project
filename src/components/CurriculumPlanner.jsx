import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

export function CurriculumPlanner({ book, version, nodes, busy, action }) {
  const [plan, setPlan] = useState(null)
  const [minutes, setMinutes] = useState(360)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!book?.id || !version?.id) { setPlan(null); return }
    let active = true
    setLoading(true)
    learningApi.staff(`/books/${book.id}/curriculum`).then(row => { if (active) { setPlan(row); setMinutes(row.config.weeklyMinutes) } }).catch(() => { if (active) setPlan(null) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [book?.id, version?.id])
  const run = async (operation, success) => {
    const result = await action(operation, success, true)
    if (result) setPlan(result)
  }
  const names = new Map(nodes.map(node => [node.id, node.title]))
  return <section className="card card-padded learning-curriculum-planner">
    <h3>{plan?.weeks.length ? `${plan.weeks.length}-week` : 'Weekly'} curriculum</h3>
    <p>The planner sizes the course from the book’s chapters and study time, then reserves the final week for assessments.</p>
    {loading && <p role="status">Loading curriculum…</p>}
    {!version?.id && <p>Choose a book to see its curriculum.</p>}
    {version && !book?.draftVersionId && <p>Create the next draft to plan a new curriculum. The current publication stays available to learners.</p>}
    {book?.draftVersionId && <form className="learning-pref" onSubmit={event => { event.preventDefault(); run(() => learningApi.staff(`/books/${book.id}/curriculum`, 'POST', { revision: version.revision, config: { weeklyMinutes: Number(minutes) } }), 'Weekly plan generated for review.') }}>
      <label className="learning-field"><span>Minutes available each week</span><input type="number" min="60" max="2400" value={minutes} onChange={event => setMinutes(event.target.value)} required /></label>
      <Button type="submit" disabled={busy}>Generate weekly plan</Button>
    </form>}
    {plan && <>
      <p role="status">{plan.status} · {plan.coverage.assigned}/{plan.coverage.required} required units assigned · {plan.coverage.requiredMinutes} study minutes</p>
      {plan.sourceRevision !== version.revision && <p className="notice-banner error">Book structure changed. Regenerate this plan before approval or publication.</p>}
      {plan.warnings.map((warning, index) => <p className="notice-banner error" key={index}>{warning}</p>)}
      {plan.unscheduled.map(item => <p className="notice-banner error" key={item.nodeId}>{item.title}: {item.reason}</p>)}
      {[...new Set(plan.weeks.map(week => week.monthIndex))].map(month => <div key={month} className="learning-curriculum-month"><h4>Month {month}</h4><div className="learning-grid">{plan.weeks.filter(week => week.monthIndex === month).map(week => <div className="learning-item" key={week.number}>
        <h5>Week {week.number} · {week.kind === 'LEARN' ? 'Learning' : week.kind === 'REVISION' ? 'Revision' : 'Final assessment'}</h5>
        <p>{week.usedMinutes}/{week.budgetMinutes} min, including {week.reservedMinutes} min reserved</p>
        {week.assignments.length ? week.assignments.map((item, index) => <div key={`${item.nodeId}-${item.kind}-${index}`} className="learning-curriculum-assignment"><span>{item.kind === 'REVIEW' ? 'Review: ' : ''}{names.get(item.nodeId) || 'Unavailable topic'} · {item.minutes} min</span>{item.kind === 'LEARN' && plan.status === 'DRAFT' && book.draftVersionId && <label>Move to week <select value={week.number} disabled={busy} onChange={event => run(() => learningApi.staff(`/books/${book.id}/curriculum`, 'PATCH', { revision: plan.revision, nodeId: item.nodeId, toWeek: Number(event.target.value) }), 'Curriculum assignment moved.')}>{plan.weeks.filter(row => row.kind === 'LEARN').map(row => <option key={row.number} value={row.number}>{row.number}</option>)}</select></label>}</div>) : <p>{week.kind === 'FINAL' ? 'Book and subject assessments are prepared at publication.' : 'No assignments.'}</p>}
      </div>)}</div></div>)}
      {plan.status === 'DRAFT' && book?.draftVersionId && <Button disabled={busy || plan.unscheduled.length > 0 || plan.sourceRevision !== version.revision} onClick={() => run(() => learningApi.staff(`/books/${book.id}/curriculum/review`, 'POST', { revision: plan.revision }), 'Curriculum approved.')}>Approve curriculum</Button>}
    </>}
  </section>
}
