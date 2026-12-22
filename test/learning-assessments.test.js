import test from 'node:test'
import assert from 'node:assert/strict'
import { bookAssessmentPlans } from '../server/learning-assessments.js'

test('publication creates book and single-book subject assessments from reviewed chapter questions', () => {
  const book = { id: 'book', subjectId: 'subject', title: 'Economics' }, version = { id: 'version' }
  const db = {
    books: [book], versions: [version], subjects: [{ id: 'subject', name: 'Economics' }],
    nodes: [{ id: 'one', versionId: 'version', parentId: null, sortOrder: 1, status: 'DRAFT' }, { id: 'two', versionId: 'version', parentId: null, sortOrder: 2, status: 'DRAFT' }],
    questions: Array.from({ length: 6 }, (_, index) => ({ id: `q${index + 1}`, versionId: 'version', nodeId: index < 3 ? 'one' : 'two', status: 'APPROVED', type: 'MCQ' })),
  }
  const plans = bookAssessmentPlans(db, book, version)
  assert.deepEqual(plans.map(row => row.assessmentKind), ['BOOK_ASSESSMENT', 'SUBJECT_ASSESSMENT'])
  assert.deepEqual(plans[0].questionIds, ['q1', 'q4', 'q2', 'q5', 'q3', 'q6'])
  assert.equal(plans[1].questionCount, 6)
  db.books.push({ id: 'second-book', subjectId: 'subject', activeVersionId: 'second-version' })
  db.versions.push({ id: 'second-version', status: 'PUBLISHED' })
  assert.deepEqual(bookAssessmentPlans(db, book, version).map(row => row.assessmentKind), ['BOOK_ASSESSMENT'])
  db.questions[0].status = 'DRAFT'; db.questions[1].status = 'DRAFT'; db.questions[2].status = 'DRAFT'
  assert.deepEqual(bookAssessmentPlans(db, book, version), [])
})
