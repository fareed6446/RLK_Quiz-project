import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'

test('learning lifecycle is persistent, scoped, and separate from exams', async () => {
  const previous = process.cwd()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quizora-learning-'))
  process.chdir(dir)
  const { addAdmin, saveStudent, readLearning, updateLearning, listQuizzes, createVerificationChallenge } = await import('../server/store.js')
  const { hashPassword } = await import('../server/auth.js')
  const { createApiApp } = await import('../server/app.js')
  const admin = await addAdmin({ name: 'Teacher', email: 'teacher@example.test', ...hashPassword('strong-password-123') })
  const reviewer = await addAdmin({ name: 'Scoped Reviewer', email: 'reviewer@example.test', role: 'department', scope: { departments: ['Science'], sessions: ['2026'], semesters: ['1'], sections: ['A'] }, ...hashPassword('reviewer-password-123') })
  const student = await saveStudent({ name: 'Ada Learner', email: 'ada@example.test', rollNumber: 'a-1', department: 'Science', session: '2026', semester: '1', section: 'A' })
  const outsider = await saveStudent({ name: 'Other Learner', email: 'other@example.test', rollNumber: 'o-1', department: 'Science', session: '2026', semester: '1', section: 'A' })
  const originalFetch = globalThis.fetch
  let failNextGeneration = false
  globalThis.fetch = (url, options) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return originalFetch(url, options)
    if (failNextGeneration) { failNextGeneration = false; return Promise.resolve(Response.json({ error: 'temporary test failure' }, { status: 400 })) }
    const prompt = JSON.parse(options.body).contents[0].parts[0].text
    const output = prompt.startsWith('Create a concise learning lesson')
      ? { lesson: 'A cell has a membrane and cytoplasm.', questions: [{ prompt: 'Generated but ungrounded?', options: ['A', 'B', 'C', 'D'], correct: 'A', explanation: 'An ungrounded answer.', evidence: 'This quote is not in the source.' }], flashcards: [{ front: 'What surrounds a cell?', back: 'A membrane.', evidence: 'A cell has a membrane' }] }
      : { answer: 'The approved lesson says that a cell has a membrane.', evidence: 'A cell has a membrane' }
    return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }] }))
  }
  const app = await createApiApp({ SECRET_KEY: 'test-only-learning-secret', LEARNING_ENABLED: 'true', NODE_ENV: 'test', GEMINI_API_KEY: 'test-key' })
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  async function call(route, method = 'GET', body, token = '') {
    const headers = token ? { Authorization: `Bearer ${token}` } : {}
    if (body !== undefined) headers['Content-Type'] = Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json'
    const response = await fetch(`${origin}${route}`, { method, headers, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) })
    const data = await response.json().catch(() => null)
    return { status: response.status, data }
  }
  try {
    const login = await call('/api/auth/login', 'POST', { email: admin.email, password: 'strong-password-123' })
    assert.equal(login.status, 200)
    const staff = login.data.token
    const s = (route, method, body) => call(`/api/learning${route}`, method, body, staff)
    const reviewerLogin = await call('/api/auth/login', 'POST', { email: reviewer.email, password: 'reviewer-password-123' })
    const scoped = (route, method, body) => call(`/api/learning${route}`, method, body, reviewerLogin.data.token)
    assert.equal((await scoped('/students')).data.length, 0)
    assert.deepEqual((await scoped('/programs')).data, [])
    assert.deepEqual((await scoped('/cohorts')).data, [])
    assert.equal((await scoped('/programs', 'POST', { name: 'Denied', code: 'DEN' })).status, 403)
    assert.deepEqual((await call('/api/quizzes', 'GET', undefined, staff)).data, [])
    const program = (await s('/programs', 'POST', { name: 'Demo Science', code: 'SCI' })).data
    assert.equal((await s(`/programs/${program.id}`, 'PATCH', { revision: 0, name: 'Science Program' })).status, 200)
    assert.equal((await s(`/programs/${program.id}`, 'PATCH', { revision: 0, name: 'Stale' })).status, 409)
    const cohort = (await s('/cohorts', 'POST', { programId: program.id, name: 'Year 1', code: 'Y1', department: 'Science', session: '2026', semester: '1', section: 'A' })).data
    assert.equal((await s(`/cohorts/${cohort.id}`, 'PATCH', { revision: 0, name: 'First Year' })).status, 200)
    const subject = (await s('/subjects', 'POST', { cohortId: cohort.id, name: 'Biology', code: 'BIO' })).data
    assert.equal((await s(`/subjects/${subject.id}`, 'PATCH', { revision: 0, code: 'BIOLOGY' })).status, 200)
    const assignment = await s('/assignments', 'POST', { adminId: reviewer.id, subjectId: subject.id })
    assert.equal(assignment.status, 201)
    assert.equal((await scoped('/students')).data.length, 2)
    assert.deepEqual((await scoped('/programs')).data.map(row => row.id), [program.id])
    assert.deepEqual((await scoped('/cohorts')).data.map(row => row.id), [cohort.id])
    const book = (await s('/books', 'POST', { subjectId: subject.id, title: 'Invented Biology', rightsStatus: 'AUTHORIZED' })).data
    assert.ok(book.id)
    assert.equal((await s(`/books/${book.id}`, 'PATCH', { revision: 0, title: 'Invented Biology Reader', edition: 'First edition' })).status, 200)
    assert.equal((await scoped(`/books/${book.id}`, 'PATCH', { revision: 1, archived: true })).status, 403)
    assert.equal((await s(`/subjects/${subject.id}`, 'PATCH', { revision: 1, active: false })).status, 409)
    assert.equal((await s(`/cohorts/${cohort.id}`, 'PATCH', { revision: 1, department: 'Other' })).status, 409)
    assert.equal((await scoped('/books')).data.items.length, 1)
    const upload = await s(`/books/${book.id}/sources?fileName=demo.txt`, 'POST', Buffer.from('A cell has a membrane and cytoplasm. Photosynthesis uses light and produces sugar. Respiration releases energy from sugar. '.repeat(3)))
    assert.equal(upload.status, 202)
    assert.equal((await call(`/uploads/learning/${upload.data.sourceId}.txt`, 'GET', undefined, staff)).status, 404)
    let job
    for (let n = 0; n < 30; n++) {
      job = (await s(`/jobs/${upload.data.jobId}`)).data
      if (job.status === 'SUCCEEDED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(job.status, 'SUCCEEDED')
    const unusedUpload = await s(`/books/${book.id}/sources?fileName=unused.txt`, 'POST', Buffer.from('An original unused chapter for testing safe draft source removal. '.repeat(3)))
    assert.equal(unusedUpload.status, 202)
    let unusedJob
    for (let n = 0; n < 30; n++) {
      unusedJob = (await s(`/jobs/${unusedUpload.data.jobId}`)).data
      if (unusedJob.status === 'SUCCEEDED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(unusedJob.status, 'SUCCEEDED')
    assert.equal((await s(`/sources/${unusedUpload.data.sourceId}`, 'DELETE')).status, 204)
    assert.equal((await s(`/books/${book.id}/sources`)).data.some(source => source.id === unusedUpload.data.sourceId), false)
    const brokenUpload = await s(`/books/${book.id}/sources?fileName=broken.pdf`, 'POST', Buffer.from('%PDF-not-a-readable-document'))
    assert.equal(brokenUpload.status, 202)
    let brokenJob
    for (let n = 0; n < 30; n++) {
      brokenJob = (await s(`/jobs/${brokenUpload.data.jobId}`)).data
      if (brokenJob.status === 'FAILED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(brokenJob.status, 'FAILED')
    const extractionRetry = await s(`/jobs/${brokenUpload.data.jobId}/retry`, 'POST', {})
    assert.equal(extractionRetry.status, 202)
    assert.notEqual(extractionRetry.data.jobId, brokenUpload.data.jobId)
    const weekOne = await s(`/books/${book.id}/weeks`, 'POST', { revision: 0, number: 1, title: 'Cell biology', description: 'Learn the foundations of cells.' })
    assert.equal(weekOne.status, 201)
    assert.equal((await s(`/books/${book.id}/weeks`, 'POST', { revision: 0, number: 2, title: 'Stale' })).status, 409)
    assert.equal((await s(`/books/${book.id}/weeks`, 'POST', { revision: 1, number: 1, title: 'Duplicate' })).status, 409)
    const weekTwo = await s(`/books/${book.id}/weeks`, 'POST', { revision: 1, number: 2, title: 'Energy and life' })
    assert.equal(weekTwo.status, 201)
    assert.equal((await s(`/books/${book.id}/weeks/2`, 'PATCH', { revision: 2, title: 'Life processes' })).status, 200)
    assert.equal((await s(`/books/${book.id}/weeks/2`, 'DELETE', { revision: 3 })).status, 204)
    assert.equal((await s(`/books/${book.id}/weeks`, 'POST', { revision: 4, number: 2, title: 'Energy and life' })).status, 201)
    const node = (await s(`/books/${book.id}/nodes`, 'POST', { type: 'CHAPTER', title: 'Cells', nodeKey: 'cells', weekNumber: 1 })).data
    assert.equal(node.weekNumber, 1)
    assert.equal((await s(`/books/${book.id}/nodes`, 'POST', { type: 'TOPIC', title: 'Bad child week', nodeKey: 'bad-child', parentId: node.id, weekNumber: 2 })).status, 400)
    const child = (await s(`/books/${book.id}/nodes`, 'POST', { type: 'TOPIC', title: 'Cell membranes', nodeKey: 'membranes', parentId: node.id })).data
    assert.equal(child.weekNumber, null)
    assert.equal((await s(`/nodes/${child.id}`, 'DELETE')).status, 204)
    const generation = await s(`/books/${book.id}/generate`, 'POST', { nodeId: node.id, sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 })
    assert.equal(generation.status, 202)
    let generationJob
    for (let n = 0; n < 30; n++) {
      generationJob = (await s(`/jobs/${generation.data.jobId}`)).data
      if (generationJob.status === 'NEEDS_REVIEW') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(generationJob.status, 'NEEDS_REVIEW')
    assert.equal((await s(`/sources/${upload.data.sourceId}`, 'DELETE')).status, 409)
    assert.equal((await s(`/books/${book.id}/questions`)).data.length, 0)
    assert.equal((await s(`/nodes/${node.id}/content`)).data.resources[0].status, 'DRAFT')
    assert.equal((await call('/api/learning/public/books')).data.total, 0)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).status, 404)
    const retryNode = (await s(`/books/${book.id}/nodes`, 'POST', { type: 'CHAPTER', title: 'Retry test', nodeKey: 'retry-test' })).data
    failNextGeneration = true
    const failedGeneration = await s(`/books/${book.id}/generate`, 'POST', { nodeId: retryNode.id, sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 })
    assert.equal(failedGeneration.status, 202)
    let failedJob
    for (let n = 0; n < 30; n++) {
      failedJob = (await s(`/jobs/${failedGeneration.data.jobId}`)).data
      if (failedJob.status === 'FAILED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(failedJob.status, 'FAILED')
    const generationRetry = await s(`/jobs/${failedGeneration.data.jobId}/retry`, 'POST', {})
    assert.equal(generationRetry.status, 202)
    let retriedJob
    for (let n = 0; n < 30; n++) {
      retriedJob = (await s(`/jobs/${generationRetry.data.jobId}`)).data
      if (retriedJob.status === 'NEEDS_REVIEW') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(retriedJob.status, 'NEEDS_REVIEW')
    assert.equal((await s(`/nodes/${retryNode.id}`, 'PATCH', { revision: 0, status: 'HIDDEN' })).status, 200)
    const sourceRefs = [{ sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 }]
    const lesson = (await s(`/nodes/${node.id}/resources`, 'POST', { body: 'A cell has a membrane and cytoplasm.', sourceRefs })).data
    assert.equal((await s(`/resources/${lesson.id}`, 'PATCH', { revision: 1, body: 'This should conflict.' })).status, 409)
    const editedLesson = await s(`/resources/${lesson.id}`, 'PATCH', { revision: 0, body: 'A cell has a membrane and cytoplasm.' })
    assert.equal(editedLesson.data.revision, 1)
    assert.equal((await s(`/resources/${lesson.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    const questions = []
    for (let n = 1; n <= 5; n++) {
      const result = await s(`/books/${book.id}/questions`, 'POST', { nodeId: node.id, type: 'MCQ', prompt: `Demo question ${n}?`, options: [`Correct ${n}`, `Wrong A ${n}`, `Wrong B ${n}`, `Wrong C ${n}`], correctOptionId: 'o1', explanation: 'Source explains the correct fact.', sourceRefs })
      assert.equal(result.status, 201)
      if (n === 1) {
        assert.equal((await s(`/questions/${result.data.id}`, 'PATCH', { revision: 1, prompt: 'Stale revision?' })).status, 409)
        const edited = await s(`/questions/${result.data.id}`, 'PATCH', { revision: 0, explanation: 'The source describes the cell boundary.', options: [`Correct ${n}`, `Wrong A ${n}`, `Wrong B ${n}`, `Wrong C ${n}`], correctOptionId: 'o1' })
        assert.equal(edited.data.revision, 1)
      }
      questions.push(result.data)
      assert.equal((await s(`/questions/${result.data.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    }
    assert.equal((await s(`/books/${book.id}/publish`, 'POST', {})).status, 200)
    const publicBook = (await call('/api/learning/public/books')).data.items[0]
    assert.equal(publicBook.id, book.id)
    assert.equal(publicBook.subject, subject.name)
    assert.equal(publicBook.lessonCount, 1)
    assert.equal(publicBook.weekCount, 2)
    const publicStructure = await call(`/api/learning/public/books/${book.id}/structure`)
    assert.deepEqual(publicStructure.data.nodes.map(row => row.id), [node.id])
    assert.deepEqual(publicStructure.data.weeks.map(row => row.title), ['Cell biology', 'Energy and life'])
    assert.equal(publicStructure.data.nodes[0].weekNumber, 1)
    const publicLesson = await call(`/api/learning/public/nodes/${node.id}/content`)
    assert.equal(publicLesson.data.resources[0].body, lesson.body)
    assert.equal(publicLesson.data.resources[0].sourcePages[0].pageStart, 1)
    assert.equal(JSON.stringify(publicLesson.data).includes(upload.data.sourceId), false)
    assert.equal((await call(`/api/learning/sources/${upload.data.sourceId}/file`)).status, 401)
    assert.deepEqual((await s(`/books/${book.id}/versions`)).data.map(row => row.status), ['PUBLISHED'])
    assert.equal((await s('/enrollments', 'POST', { bookId: book.id, studentId: student.id })).status, 201)
    const provisioned = await s(`/students/${student.id}/account`, 'POST', { password: 'ada-password-123' })
    assert.equal(provisioned.status, 200, JSON.stringify(provisioned.data))
    assert.equal((await s(`/students/${outsider.id}/account`, 'POST', { password: 'other-password-123' })).status, 200)
    const learnerLogin = await call('/api/learning/auth/login', 'POST', { email: student.email, password: 'ada-password-123' })
    assert.equal(learnerLogin.status, 200)
    const learner = (route, method, body) => call(`/api/learning${route}`, method, body, learnerLogin.data.token)
    const otherLogin = await call('/api/learning/auth/login', 'POST', { email: outsider.email, password: 'other-password-123' })
    assert.equal((await call(`/api/learning/books/${book.id}/structure`, 'GET', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await call(`/api/learning/sources/${upload.data.sourceId}/file`, 'GET', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await learner(`/nodes/${node.id}/content`)).data.resources[0].body, lesson.body)
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'What surrounds a cell?' })).data.sources[0].sourceId, upload.data.sourceId)
    assert.equal((await call('/api/learning/tutor', 'POST', { nodeId: node.id, question: 'What surrounds a cell?' }, otherLogin.data.token)).status, 404)
    const blueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Cells diagnostic', purpose: 'DIAGNOSTIC', questionCount: 5 })).data
    const start = await learner('/practice/start', 'POST', { blueprintId: blueprint.id, idempotencyKey: 'start-1' })
    assert.equal(start.status, 201)
    assert.equal(JSON.stringify(start.data).includes('correctOptionId'), false)
    assert.equal(JSON.stringify(start.data).includes('explanation'), false)
    const attemptId = start.data.id
    let revision = 0
    for (const [index, item] of start.data.items.entries()) {
      const answer = await learner(`/practice/${attemptId}/answers`, 'PATCH', { itemId: item.id, optionId: index === 0 ? 'o2' : 'o1', revision })
      assert.equal(answer.status, 200)
      revision = answer.data.revision
    }
    assert.equal((await learner(`/practice/${attemptId}/answers`, 'PATCH', { itemId: start.data.items[0].id, optionId: 'o1', revision: 0 })).status, 409)
    const submitted = await learner(`/practice/${attemptId}/submit`, 'POST', { revision, idempotencyKey: 'submit-1' })
    assert.equal(submitted.data.status, 'GRADED')
    assert.equal(submitted.data.score, 80)
    assert.equal((await learner(`/practice/${attemptId}/submit`, 'POST', { revision, idempotencyKey: 'submit-1' })).data.score, 80)
    const mastery = (await learner('/mastery')).data.nodes.find(row => row.nodeId === node.id)
    assert.equal(mastery.status, 'PROFICIENT')
    assert.equal(mastery.evidenceCount, 5)
    assert.equal((await learner('/progress', 'POST', { nodeId: node.id, markRead: true, eventId: 'read-once' })).status, 200)
    assert.equal((await learner('/progress')).data.readNodes, 1)
    const plan = (await learner('/study-plan')).data
    assert.equal(plan.tasks.length, 1)
    const completedPlan = await learner(`/study-plan/tasks/${encodeURIComponent(plan.tasks[0].id)}/complete`, 'POST', {})
    assert.equal(completedPlan.data.tasks[0].status, 'COMPLETED')
    const replanned = await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 30, timezone: 'Asia/Karachi', targetDate: null })
    assert.equal(replanned.data.tasks[0].status, 'COMPLETED')
    const initialReview = (await learner('/revision')).data.upcoming.find(row => row.nodeId === node.id)
    assert.ok(initialReview)
    const reviewBlueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Cells review', purpose: 'REVIEW', questionCount: 5 })).data
    const reviewAttempt = (await learner('/practice/start', 'POST', { blueprintId: reviewBlueprint.id, idempotencyKey: 'review-start' })).data
    let reviewRevision = 0
    for (const item of reviewAttempt.items) reviewRevision = (await learner(`/practice/${reviewAttempt.id}/answers`, 'PATCH', { itemId: item.id, optionId: 'o1', revision: reviewRevision })).data.revision
    assert.equal((await learner(`/practice/${reviewAttempt.id}/submit`, 'POST', { revision: reviewRevision })).data.score, 100)
    const advancedReview = (await learner('/revision')).data.upcoming.find(row => row.nodeId === node.id)
    assert.equal(advancedReview.intervalIndex, 1)
    assert.notEqual(advancedReview.dueDate, initialReview.dueDate)
    const note = (await learner('/notes', 'POST', { nodeId: node.id, body: 'My private study note', page: 1 })).data
    assert.equal((await learner('/notes')).data.length, 1)
    assert.equal((await call(`/api/learning/notes/${note.id}`, 'PATCH', { body: 'stolen' }, otherLogin.data.token)).status, 404)
    assert.equal((await call('/api/learning/notes', 'GET', undefined, otherLogin.data.token)).data.length, 0)
    const notesExport = await fetch(`${origin}/api/learning/notes/export`, { headers: { Authorization: `Bearer ${learnerLogin.data.token}` } })
    assert.equal(notesExport.status, 200)
    assert.match(await notesExport.text(), /My private study note/)
    const otherExport = await fetch(`${origin}/api/learning/notes/export`, { headers: { Authorization: `Bearer ${otherLogin.data.token}` } })
    assert.doesNotMatch(await otherExport.text(), /My private study note/)
    assert.equal((await learner('/bookmarks', 'POST', { nodeId: node.id, page: 1 })).status, 200)
    assert.equal((await learner('/bookmarks')).data.length, 1)
    assert.equal((await s('/analytics')).data.students.find(row => row.student.id === student.id).latestScore, 100)
    const scopedReport = await scoped(`/analytics?cohortId=${cohort.id}`)
    assert.equal(scopedReport.status, 200)
    assert.equal(scopedReport.data.students.find(row => row.student.id === student.id).recentAttemptCount, 2)
    const csvResponse = await fetch(`${origin}/api/learning/analytics/export?cohortId=${cohort.id}`, { headers: { Authorization: `Bearer ${reviewerLogin.data.token}` } })
    assert.equal(csvResponse.status, 200)
    assert.match(await csvResponse.text(), /Ada Learner/)
    const timedBlueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Timed check', purpose: 'PRACTICE', questionCount: 1, durationMinutes: 1 })).data
    const timed = (await learner('/practice/start', 'POST', { blueprintId: timedBlueprint.id, idempotencyKey: 'timed-start' })).data
    await updateLearning(db => { db.attempts.find(row => row.id === timed.id).deadlineAt = new Date(Date.now() - 1000).toISOString() })
    assert.equal((await learner(`/practice/${timed.id}`)).data.status, 'GRADED')
    assert.equal((await learner(`/practice/${timed.id}/result`)).data.score, 0)
    assert.equal((await learner(`/practice/${timed.id}/submit`, 'POST', { revision: 0 })).data.score, 0)
    const secondVersion = await s(`/books/${book.id}/versions`, 'POST', {})
    assert.equal(secondVersion.status, 201)
    assert.deepEqual(secondVersion.data.weekPlan.map(week => week.number), [1, 2])
    const draftTree = (await s(`/books/${book.id}/structure`)).data
    assert.equal(draftTree.nodes.length, 2)
    assert.equal(draftTree.nodes.find(row => row.nodeKey === 'cells').weekNumber, 1)
    assert.notEqual(draftTree.nodes[0].id, node.id)
    assert.equal((await learner(`/books/${book.id}/structure`)).data.version.number, 1)
    assert.equal((await learner(`/books/${book.id}/structure`)).data.book.draftVersionId, undefined)
    const draftContent = (await s(`/nodes/${draftTree.nodes[0].id}/content`)).data
    assert.equal((await s(`/resources/${draftContent.resources[0].id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    for (const question of (await s(`/books/${book.id}/questions`)).data) assert.equal((await s(`/questions/${question.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    const draftSources = (await s(`/books/${book.id}/sources`)).data
    const written = await s(`/books/${book.id}/questions`, 'POST', { nodeId: draftTree.nodes[0].id, type: 'WRITTEN', prompt: 'Explain the function of a cell membrane.', rubric: 'Award up to three points for explaining that the membrane separates and regulates the cell boundary.', explanation: 'The membrane is a cell boundary.', points: 3, sourceRefs: [{ sourceId: draftSources[0].id, pageStart: 1, pageEnd: 1 }] })
    assert.equal(written.status, 201)
    assert.equal((await s(`/questions/${written.data.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    const hiddenNode = (await s(`/books/${book.id}/nodes`, 'POST', { type: 'TOPIC', title: 'Hidden draft topic', nodeKey: 'hidden-topic', parentId: draftTree.nodes[0].id })).data
    assert.equal((await s(`/nodes/${hiddenNode.id}`, 'PATCH', { revision: 0, status: 'HIDDEN' })).status, 200)
    const card = await s('/flashcards', 'POST', { nodeId: draftTree.nodes[0].id, front: 'What surrounds a cell?', back: 'A membrane.', sourceRefs: [{ sourceId: draftSources[0].id, pageStart: 1, pageEnd: 1 }] })
    assert.equal(card.status, 201)
    assert.equal((await s(`/flashcards/${card.data.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    assert.equal((await s(`/books/${book.id}/publish`, 'POST', {})).status, 200)
    assert.equal((await call(`/api/learning/public/nodes/${node.id}/content`)).status, 404)
    assert.equal((await call(`/api/learning/public/nodes/${hiddenNode.id}/content`)).status, 404)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).data.nodes.length, 1)
    assert.deepEqual((await s(`/books/${book.id}/versions`)).data.map(row => row.status), ['PUBLISHED', 'ARCHIVED'])
    assert.equal((await learner(`/books/${book.id}/structure`)).data.version.number, 2)
    assert.equal((await learner(`/books/${book.id}/structure`)).data.nodes.length, 1)
    assert.equal((await learner(`/nodes/${hiddenNode.id}/content`)).status, 404)
    assert.equal((await learner('/notes')).data[0].archived, true)
    assert.equal((await learner(`/practice/${attemptId}/result`)).data.score, 80)
    assert.equal((await learner('/mastery')).data.nodes.find(row => row.nodeId === draftTree.nodes[0].id).status, 'NOT_ASSESSED')
    const writtenBlueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Written practice', purpose: 'PRACTICE', questionCount: 1, writtenCount: 1 })).data
    const writtenStart = (await learner('/practice/start', 'POST', { blueprintId: writtenBlueprint.id, idempotencyKey: 'written-start' })).data
    assert.equal(writtenStart.items[0].rubric, undefined)
    assert.equal((await learner(`/practice/${writtenStart.id}/answers`, 'PATCH', { itemId: writtenStart.items[0].id, text: 'The membrane separates the cell from its surroundings.', revision: 0 })).status, 200)
    assert.equal((await learner(`/practice/${writtenStart.id}/submit`, 'POST', { revision: 1 })).data.status, 'REVIEW_REQUIRED')
    const pending = (await s('/practice/pending')).data.find(row => row.id === writtenStart.id)
    assert.equal(pending.items[0].rubric, written.data.rubric)
    const reviewed = await s(`/practice/${writtenStart.id}/review`, 'POST', { revision: pending.revision, itemId: writtenStart.items[0].id, earned: 2, comment: 'Boundary explained; regulation omitted.' })
    assert.equal(reviewed.data.status, 'GRADED')
    assert.equal((await learner(`/practice/${writtenStart.id}/result`)).data.score, 2 / 3 * 100)
    const dueCards = (await learner(`/flashcards?bookId=${book.id}`)).data
    assert.equal(dueCards.length, 1)
    assert.equal(JSON.stringify(dueCards).includes('A membrane.'), false)
    assert.equal((await learner(`/flashcards/${card.data.id}/reveal`, 'POST', {})).data.back, 'A membrane.')
    assert.equal((await learner(`/flashcards/${card.data.id}/rate`, 'POST', { rating: 2 })).status, 200)
    assert.equal((await learner(`/flashcards?bookId=${book.id}`)).data.length, 0)
    assert.equal((await call(`/api/learning/flashcards/${card.data.id}/reveal`, 'POST', {}, otherLogin.data.token)).status, 404)
    assert.deepEqual(await listQuizzes(), [])
    assert.equal((await readLearning()).attempts.length, 4)
    const exam = await call('/api/quizzes', 'POST', { id: 'LEGACY01', title: 'Existing exam route', audience: { departments: ['Science'], sessions: ['2026'], semesters: ['1'] }, questions: [{ id: 'q1', type: 'mcq', prompt: 'Which option?', options: ['Yes', 'No'], correct: 'Yes', marks: 1 }] }, staff)
    assert.equal(exam.status, 201)
    assert.equal((await call('/api/quizzes/LEGACY01/launch', 'POST', {}, staff)).data.status, 'live')
    const publicExam = await call('/api/quizzes/LEGACY01?mode=student')
    assert.equal(publicExam.status, 200)
    assert.equal(publicExam.data.questions[0].correct, undefined)
    assert.equal((await call('/api/quizzes/LEGACY01/student-lookup?rollNumber=a-1')).data.found, true)
    const code = '123456'
    const challenge = await createVerificationChallenge({ quizId: exam.data.id, studentId: student.id, codeHash: createHash('sha256').update(code).digest('hex'), expiresAt: Date.now() + 600000 })
    assert.equal((await call('/api/quizzes/LEGACY01/student-verification/verify', 'POST', { token: challenge.token, code })).status, 200)
    const claim = await call('/api/quizzes/LEGACY01/attempts/claim', 'POST', { verificationToken: challenge.token })
    assert.equal(claim.status, 201)
    assert.equal((await call('/api/quizzes/LEGACY01/attempts/claim', 'POST', { verificationToken: challenge.token })).status, 409)
    const examSubmission = await call('/api/quizzes/LEGACY01/attempts', 'POST', { id: claim.data.id, answers: { q1: 'Yes' } })
    assert.equal(examSubmission.status, 201)
    assert.equal(examSubmission.data.score, 100)
    assert.equal(examSubmission.data.emailSent, false)
    assert.equal((await call('/api/quizzes/LEGACY01/attempts', 'GET', undefined, staff)).data.length, 1)
    const liveResult = await call(`/api/quizzes/LEGACY01/attempts/${claim.data.id}/result?token=${claim.data.resultToken}`)
    assert.equal(liveResult.data.answersReleased, false)
    assert.equal(liveResult.data.questionKey, undefined)
    assert.equal((await call('/api/quizzes/LEGACY01/end', 'POST', {}, staff)).data.status, 'ended')
    const releasedResult = await call(`/api/quizzes/LEGACY01/attempts/${claim.data.id}/result?token=${claim.data.resultToken}`)
    assert.equal(releasedResult.status, 200)
    assert.equal(releasedResult.data.answersReleased, true)
    assert.equal(releasedResult.data.questionKey[0].correct, 'Yes')
    assert.equal((await listQuizzes()).length, 1)
    const cohortEnrollment = await s('/enrollments/cohort', 'POST', { bookId: book.id })
    assert.equal(cohortEnrollment.data.added, 1)
    assert.equal((await call(`/api/learning/books/${book.id}/structure`, 'GET', undefined, otherLogin.data.token)).status, 200)
    const enrollments = (await s(`/enrollments?bookId=${book.id}`)).data
    assert.equal(enrollments.length, 2)
    const otherEnrollment = enrollments.find(row => row.studentId === outsider.id)
    assert.equal((await s(`/enrollments/${otherEnrollment.id}`, 'DELETE')).status, 204)
    assert.equal((await call(`/api/learning/books/${book.id}/structure`, 'GET', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await s(`/assignments/${assignment.data.id}`, 'DELETE')).status, 204)
    assert.equal((await scoped(`/books/${book.id}/structure`)).status, 404)
    assert.equal((await s(`/books/${book.id}`, 'PATCH', { revision: 1, archived: true })).status, 200)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).status, 404)
    assert.equal((await learner(`/books/${book.id}/structure`)).status, 404)
    assert.equal((await s(`/subjects/${subject.id}`, 'PATCH', { revision: 1, active: false })).status, 200)
    assert.equal((await s(`/cohorts/${cohort.id}`, 'PATCH', { revision: 1, active: false })).status, 200)
    assert.equal((await s(`/programs/${program.id}`, 'PATCH', { revision: 1, active: false })).status, 200)
    assert.equal((await s(`/books/${book.id}`, 'PATCH', { revision: 2, archived: false })).status, 409)
    assert.equal((await s(`/programs/${program.id}`, 'PATCH', { revision: 2, active: true })).status, 200)
    assert.equal((await s(`/cohorts/${cohort.id}`, 'PATCH', { revision: 2, active: true })).status, 200)
    assert.equal((await s(`/subjects/${subject.id}`, 'PATCH', { revision: 2, active: true })).status, 200)
    assert.equal((await s(`/books/${book.id}`, 'PATCH', { revision: 2, archived: false })).status, 200)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).status, 200)
    const disabledApp = await createApiApp({ SECRET_KEY: 'test-only-learning-secret', LEARNING_ENABLED: 'false', NODE_ENV: 'test' })
    const disabledServer = disabledApp.listen(0)
    await new Promise(resolve => disabledServer.once('listening', resolve))
    try {
      const disabledOrigin = `http://127.0.0.1:${disabledServer.address().port}`
      assert.equal((await fetch(`${disabledOrigin}/api/health`).then(response => response.json())).learningEnabled, false)
      assert.equal((await fetch(`${disabledOrigin}/api/learning/books`, { headers: { Authorization: `Bearer ${staff}` } })).status, 404)
      assert.equal((await fetch(`${disabledOrigin}/api/learning/public/books`)).status, 404)
      assert.equal((await fetch(`${disabledOrigin}/api/quizzes/LEGACY01?mode=student`)).status, 200)
    } finally { await new Promise(resolve => disabledServer.close(resolve)) }
  } finally {
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    process.chdir(previous)
    await rm(dir, { recursive: true, force: true })
  }
})
