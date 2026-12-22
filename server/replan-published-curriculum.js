import { randomUUID } from 'node:crypto'
import { updateLearning } from './store.js'
import { planCurriculum, validateCurriculumPlan } from './learning-curriculum.js'

const bookId = process.argv[2]
if (!bookId) throw new Error('Usage: node server/replan-published-curriculum.js <book-id>')

const result = await updateLearning(db => {
  const book = db.books.find(row => row.id === bookId)
  const version = db.versions.find(row => row.id === book?.activeVersionId && row.status === 'PUBLISHED')
  const curriculum = db.curricula.find(row => row.id === version?.curriculumId && row.status === 'PUBLISHED')
  if (!book || !version || !curriculum || book.draftVersionId) throw new Error('Choose a published book without an active draft.')
  if (db.enrollments.some(row => row.bookId === bookId && row.active) || db.attempts.some(row => row.bookId === bookId) || db.progress.some(row => row.versionId === version.id)) throw new Error('This book has learner activity. Replan it through a new draft version.')
  const nodes = db.nodes.filter(row => row.versionId === version.id && row.status !== 'HIDDEN')
  const proposal = planCurriculum(nodes, { weeklyMinutes: curriculum.config.weeklyMinutes })
  if (proposal.unscheduled.length || !proposal.weeks.filter(week => week.kind === 'LEARN').every(week => week.assignments.some(row => row.kind === 'LEARN'))) throw new Error('The book could not be placed into populated learning weeks.')
  validateCurriculumPlan(proposal, nodes)
  const at = new Date().toISOString()
  Object.assign(curriculum, proposal, { revision: curriculum.revision + 1, updatedAt: at })
  version.weekPlan = proposal.weeks.map(week => ({ number: week.number, title: `Month ${week.monthIndex}, Week ${((week.number - 1) % proposal.config.weeksPerMonth) + 1}` }))
  for (const node of nodes) {
    const assignment = proposal.weeks.find(week => week.assignments.some(row => row.kind === 'LEARN' && row.nodeId === node.id))
    if (assignment) { node.weekNumber = assignment.number; node.updatedAt = at }
  }
  version.updatedAt = at; book.updatedAt = at
  db.audit.push({ id: randomUUID(), actorId: 'SYSTEM', action: 'PUBLISHED_CURRICULUM_REPLANNED', targetId: book.id, at })
  return { title: book.title, weeks: proposal.weeks.length, learningWeeks: proposal.weeks.filter(week => week.kind === 'LEARN').length, chapters: proposal.coverage.assigned }
})
console.log(`${result.title}: ${result.chapters} chapters across ${result.learningWeeks} learning weeks; ${result.weeks} weeks total.`)
