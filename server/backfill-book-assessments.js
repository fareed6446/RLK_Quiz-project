import { randomUUID } from 'node:crypto'
import { updateLearning } from './store.js'
import { bookAssessmentPlans } from './learning-assessments.js'

const bookId = process.argv[2]
if (!bookId) throw new Error('Usage: node server/backfill-book-assessments.js <book-id>')

const result = await updateLearning(db => {
  const book = db.books.find(row => row.id === bookId)
  const version = db.versions.find(row => row.id === book?.activeVersionId && row.status === 'PUBLISHED')
  if (!book || !version || book.draftVersionId) throw new Error('Choose a published book without an active draft.')
  const plans = bookAssessmentPlans(db, book, version)
  if (!plans.some(row => row.assessmentKind === 'BOOK_ASSESSMENT')) throw new Error('Every chapter needs approved multiple-choice questions before a book assessment can be created.')
  const existing = new Set(db.blueprints.filter(row => row.versionId === version.id && row.active).map(row => row.assessmentKind))
  const at = new Date().toISOString()
  const added = []
  for (const plan of plans) {
    if (existing.has(plan.assessmentKind)) continue
    db.blueprints.push({ id: randomUUID(), ...plan, revision: 0, createdAt: at, updatedAt: at })
    added.push(plan.assessmentKind)
  }
  if (added.length) db.audit.push({ id: randomUUID(), actorId: 'SYSTEM', action: 'PUBLISHED_ASSESSMENTS_BACKFILLED', targetId: book.id, at })
  return { title: book.title, added }
})
console.log(`${result.title}: ${result.added.length ? result.added.join(', ') : 'assessments already present'}.`)
