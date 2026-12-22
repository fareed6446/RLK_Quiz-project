import { randomUUID } from 'node:crypto'
import { updateLearning } from './store.js'
import { topicQuizPlans } from './learning-topic-quizzes.js'

const counts = await updateLearning(db => {
  let books = 0, quizzes = 0
  for (const book of db.books.filter(row => row.activeVersionId && row.rightsStatus === 'AUTHORIZED')) {
    const version = db.versions.find(row => row.id === book.activeVersionId && row.status === 'PUBLISHED')
    if (!version) continue
    let added = 0
    for (const plan of topicQuizPlans(db, book, version)) {
      if (db.blueprints.some(row => row.versionId === version.id && row.assessmentKind === 'TOPIC_QUIZ' && row.nodeId === plan.nodeId && row.pageNumber === plan.pageNumber)) continue
      db.blueprints.push({ id: randomUUID(), bookId: book.id, versionId: version.id, nodeId: plan.nodeId, title: `${plan.topicTitle} quick quiz`, assessmentKind: 'TOPIC_QUIZ', purpose: 'PRACTICE', questionCount: plan.questionIds.length, mcqCount: plan.questionIds.length, writtenCount: 0, questionIds: plan.questionIds, pageNumber: plan.pageNumber, topicTitle: plan.topicTitle, active: true, origin: 'BOOK_PIPELINE', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      added++
    }
    if (added) books++
    quizzes += added
  }
  return { books, quizzes }
})
console.log(`Added ${counts.quizzes} topic quizzes across ${counts.books} published books.`)
