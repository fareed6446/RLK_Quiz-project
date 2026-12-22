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
  let invalidLessonNext = false
  let lastTutorPrompt = ''
  globalThis.fetch = (url, options) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return originalFetch(url, options)
    if (failNextGeneration) { failNextGeneration = false; return Promise.resolve(Response.json({ error: 'temporary test failure' }, { status: 400 })) }
    const prompt = JSON.parse(options.body).contents[0].parts[0].text
    if (prompt.startsWith("Answer the learner's question")) lastTutorPrompt = prompt
    const output = prompt.startsWith('Create two to six concise lessonClaims')
      ? { lessonClaims: [{ kind: 'SUMMARY', text: 'A cell has a membrane and cytoplasm.', evidence: 'A cell has a membrane and cytoplasm.' }], questions: [{ prompt: 'Generated but ungrounded?', options: ['A', 'B', 'C', 'D'], correct: 'A', explanation: 'An ungrounded answer.', evidence: 'This quote is not in the source.' }], flashcards: [{ front: 'What surrounds a cell?', back: 'A membrane.', evidence: 'A cell has a membrane' }] }
      : prompt.includes('unsupported tutor claim') ? { answer: 'A fabricated fact.', evidence: 'A fabricated source quotation.' } : { answer: 'The approved lesson says that a cell has a membrane.', evidence: 'A cell has a membrane' }
    if (invalidLessonNext) { invalidLessonNext = false; output.lessonClaims[0].evidence = 'Unsupported quotation outside source.' }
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
    const malformed = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })
    assert.equal(malformed.status, 400)
    assert.match(malformed.headers.get('x-request-id'), /^[0-9a-f-]{36}$/)
    assert.equal((await malformed.json()).message, 'Invalid request body.')
    const login = await call('/api/auth/login', 'POST', { email: admin.email, password: 'strong-password-123' })
    assert.equal(login.status, 200)
    const staffLearningLogin = await call('/api/learning/auth/login', 'POST', { email: admin.email, password: 'strong-password-123' })
    assert.equal(staffLearningLogin.status, 200)
    assert.equal(staffLearningLogin.data.role, 'staff')
    assert.equal((await call('/api/learning/programs', 'GET', undefined, staffLearningLogin.data.token)).status, 200)
    assert.equal((await call('/api/quizzes', 'GET', undefined, staffLearningLogin.data.token)).status, 200)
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
    await updateLearning(db => {
      const job = db.jobs.find(row => row.id === unusedUpload.data.jobId)
      job.status = 'RUNNING'; job.leaseOwner = 'crashed-worker'; job.leaseUntil = new Date(Date.now() - 1000).toISOString()
      const source = db.sources.find(row => row.id === unusedUpload.data.sourceId)
      source.status = 'QUEUED'; source.pages = []
    })
    await createApiApp({ SECRET_KEY: 'test-only-learning-secret', LEARNING_ENABLED: 'true', NODE_ENV: 'test', GEMINI_API_KEY: 'test-key' })
    for (let n = 0; n < 30; n++) {
      unusedJob = (await s(`/jobs/${unusedUpload.data.jobId}`)).data
      if (unusedJob.status === 'SUCCEEDED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(unusedJob.status, 'SUCCEEDED')
    await updateLearning(db => {
      db.jobs.find(row => row.id === unusedUpload.data.jobId).status = 'NEEDS_REVIEW'
      db.sources.find(row => row.id === unusedUpload.data.sourceId).status = 'NEEDS_REVIEW'
    })
    const reviewedRetry = await s(`/jobs/${unusedUpload.data.jobId}/retry`, 'POST', {})
    assert.equal(reviewedRetry.status, 202)
    let reviewedRetryJob
    for (let n = 0; n < 30; n++) {
      reviewedRetryJob = (await s(`/jobs/${reviewedRetry.data.jobId}`)).data
      if (reviewedRetryJob.status === 'SUCCEEDED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(reviewedRetryJob.status, 'SUCCEEDED')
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
    for (let n = 0; n < 30; n++) {
      brokenJob = (await s(`/jobs/${extractionRetry.data.jobId}`)).data
      if (brokenJob.status === 'FAILED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(brokenJob.status, 'FAILED')
    assert.equal((await s(`/sources/${brokenUpload.data.sourceId}`, 'DELETE')).status, 204)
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
    assert.equal((await s(`/nodes/${node.id}`, 'PATCH', { revision: 0, sortOrder: 99 })).status, 400)
    assert.equal((await s(`/nodes/${node.id}`, 'PATCH', { revision: 0, sourceRefs: [{ sourceId: 'missing', pageStart: 1, pageEnd: 1 }] })).status, 400)
    const outlineUpload = await s(`/books/${book.id}/sources?fileName=outline.txt`, 'POST', Buffer.from('Chapter 1 Introduction to cells\n1.1 Cell membranes\n1.1.1 Membrane transport\nChapter 2 Energy in cells\nAdditional original study text for extraction. '.repeat(2)))
    assert.equal(outlineUpload.status, 202)
    let outlineJob
    for (let n = 0; n < 30; n++) {
      outlineJob = (await s(`/jobs/${outlineUpload.data.jobId}`)).data
      if (outlineJob.status === 'SUCCEEDED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(outlineJob.status, 'SUCCEEDED')
    const outline = await s(`/books/${book.id}/sources/${outlineUpload.data.sourceId}/outline`)
    assert.equal(outline.status, 200)
    assert.equal(outline.data.suggestions.length, 4)
    const applied = await s(`/books/${book.id}/sources/${outlineUpload.data.sourceId}/outline`, 'POST', { revision: outline.data.versionRevision, selection: outline.data.suggestions.map(row => row.key) })
    assert.equal(applied.status, 201)
    assert.equal(applied.data.added.length, 4)
    const chapter = applied.data.added.find(row => row.title === 'Introduction to cells')
    const topic = applied.data.added.find(row => row.type === 'TOPIC')
    const subtopic = applied.data.added.find(row => row.type === 'SUBTOPIC')
    assert.equal(topic.parentId, chapter.id)
    assert.equal(subtopic.parentId, topic.id)
    assert.equal((await s(`/nodes/${chapter.id}/split`, 'POST', { revision: 0, title: 'Bad split', nodeKey: 'bad-split', childIds: [node.id] })).status, 400)
    assert.equal((await s(`/nodes/${chapter.id}/merge`, 'POST', { revision: 0, targetRevision: 0, targetNodeId: node.id })).status, 400)
    const split = await s(`/nodes/${chapter.id}/split`, 'POST', { revision: 0, title: 'Cell foundations', nodeKey: 'cell-foundations', childIds: [topic.id] })
    assert.equal(split.status, 201)
    assert.equal((await s(`/books/${book.id}/structure`)).data.nodes.find(row => row.id === topic.id).parentId, split.data.id)
    assert.equal((await s(`/nodes/${split.data.id}/merge`, 'POST', { revision: 0, targetRevision: 1, targetNodeId: chapter.id })).status, 200)
    assert.equal((await s(`/books/${book.id}/structure`)).data.nodes.find(row => row.id === topic.id).parentId, chapter.id)
    assert.equal((await s(`/sources/${outlineUpload.data.sourceId}`, 'DELETE')).status, 409)
    for (const suggested of [...applied.data.added].reverse()) assert.equal((await s(`/nodes/${suggested.id}`, 'DELETE')).status, 204)
    assert.equal((await s(`/sources/${outlineUpload.data.sourceId}`, 'DELETE')).status, 204)
    const generation = await s(`/books/${book.id}/generate`, 'POST', { nodeId: node.id, sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 })
    assert.equal(generation.status, 202)
    let generationJob
    for (let n = 0; n < 30; n++) {
      generationJob = (await s(`/jobs/${generation.data.jobId}`)).data
      if (generationJob.status === 'NEEDS_REVIEW') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(generationJob.status, 'NEEDS_REVIEW')
    await updateLearning(db => {
      const job = db.jobs.find(row => row.id === generation.data.jobId)
      job.status = 'RUNNING'; job.leaseOwner = 'crashed-worker'; job.leaseUntil = new Date(Date.now() - 1000).toISOString()
      db.resources = db.resources.filter(row => row.aiJobId !== job.id)
      db.questions = db.questions.filter(row => row.aiJobId !== job.id)
      db.flashcards = db.flashcards.filter(row => row.aiJobId !== job.id)
    })
    await createApiApp({ SECRET_KEY: 'test-only-learning-secret', LEARNING_ENABLED: 'true', NODE_ENV: 'test', GEMINI_API_KEY: 'test-key' })
    for (let n = 0; n < 30; n++) {
      generationJob = (await s(`/jobs/${generation.data.jobId}`)).data
      if (generationJob.status === 'NEEDS_REVIEW') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(generationJob.status, 'NEEDS_REVIEW')
    assert.equal((await s(`/nodes/${node.id}/content`)).data.resources.filter(row => row.aiJobId === generation.data.jobId).length, 1)
    const repeatedGeneration = await s(`/books/${book.id}/generate`, 'POST', { nodeId: node.id, sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 })
    assert.equal(repeatedGeneration.data.jobId, generation.data.jobId)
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
    invalidLessonNext = true
    const unsupported = await s(`/books/${book.id}/generate`, 'POST', { nodeId: retryNode.id, sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 })
    assert.equal(unsupported.status, 202)
    let unsupportedJob
    for (let n = 0; n < 30; n++) {
      unsupportedJob = (await s(`/jobs/${unsupported.data.jobId}`)).data
      if (unsupportedJob.status === 'FAILED') break
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.equal(unsupportedJob.status, 'FAILED')
    assert.equal((await readLearning()).resources.some(row => row.aiJobId === unsupported.data.jobId), false)
    const sourceRefs = [{ sourceId: upload.data.sourceId, pageStart: 1, pageEnd: 1 }]
    const manualBody = 'A cell has a membrane and cytoplasm.\n\nPhotosynthesis uses light and produces sugar.'
    const lesson = (await s(`/nodes/${node.id}/resources`, 'POST', { body: manualBody, sourceRefs })).data
    assert.equal((await s(`/resources/${lesson.id}`, 'PATCH', { revision: 1, body: 'This should conflict.' })).status, 409)
    const editedLesson = await s(`/resources/${lesson.id}`, 'PATCH', { revision: 0, body: manualBody })
    assert.equal(editedLesson.data.revision, 1)
    const splitLesson = await s(`/resources/${lesson.id}/split`, 'POST', { revision: 1, splitAfterParagraph: 1 })
    assert.equal(splitLesson.status, 201)
    assert.equal(splitLesson.data.first.body, 'A cell has a membrane and cytoplasm.')
    assert.equal(splitLesson.data.second.body, 'Photosynthesis uses light and produces sugar.')
    assert.equal((await s(`/resources/${lesson.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    const generatedResource = (await s(`/nodes/${node.id}/content`)).data.resources.find(row => row.aiJobId === generation.data.jobId)
    assert.equal(generatedResource.claimEvidence[0].kind, 'SUMMARY')
    assert.equal((await s(`/resources/${generatedResource.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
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
    await updateLearning(db => { db.versions.find(row => row.id === book.draftVersionId).autoChapterTests = true })
    assert.equal((await s(`/books/${book.id}/publish`, 'POST', {})).status, 409)
    assert.equal((await s(`/resources/${splitLesson.data.second.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    assert.equal((await s(`/books/${book.id}/publish`, 'POST', {})).status, 200)
    const generatedAssessments = (await s('/blueprints')).data.filter(row => row.origin === 'BOOK_PIPELINE')
    assert.deepEqual(generatedAssessments.map(row => row.assessmentKind).sort(), ['BOOK_ASSESSMENT', 'CHAPTER_TEST', 'PRACTICE_QUIZ', 'SUBJECT_ASSESSMENT'])
    assert.ok(generatedAssessments.every(row => row.active && row.questionCount <= 5))
    assert.ok(generatedAssessments.filter(row => ['BOOK_ASSESSMENT', 'SUBJECT_ASSESSMENT'].includes(row.assessmentKind)).every(row => row.nodeId === null && row.questionIds.length === 5))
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
    assert.equal(publicLesson.data.resources.some(resource => resource.body === splitLesson.data.first.body), true)
    assert.equal(publicLesson.data.resources.some(resource => resource.body === splitLesson.data.second.body), true)
    assert.equal(publicLesson.data.resources.some(resource => resource.sections?.[0]?.kind === 'SUMMARY'), true)
    assert.equal(JSON.stringify(publicLesson.data).includes('claimEvidence'), false)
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
    assert.equal(learnerLogin.data.role, 'learner')
    assert.equal((await call('/api/auth/me', 'GET', undefined, learnerLogin.data.token)).status, 401)
    const learner = (route, method, body) => call(`/api/learning${route}`, method, body, learnerLogin.data.token)
    const otherLogin = await call('/api/learning/auth/login', 'POST', { email: outsider.email, password: 'other-password-123' })
    assert.equal((await call(`/api/learning/books/${book.id}/structure`, 'GET', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await call(`/api/learning/sources/${upload.data.sourceId}/file`, 'GET', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await learner(`/nodes/${node.id}/content`)).data.resources.some(resource => resource.body === splitLesson.data.second.body), true)
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'What surrounds a cell?' })).data.sources[0].sourceId, upload.data.sourceId)
    assert.equal(lastTutorPrompt.includes('Photosynthesis uses light and produces sugar.'), true)
    assert.equal((await call('/api/learning/tutor', 'POST', { nodeId: node.id, question: 'What surrounds a cell?' }, otherLogin.data.token)).status, 404)
    const unsupportedTutor = await learner('/tutor', 'POST', { nodeId: node.id, question: 'unsupported tutor claim' })
    assert.equal(unsupportedTutor.data.sources.length, 0)
    assert.equal(unsupportedTutor.data.answer, 'The approved material does not provide enough evidence to answer this.')
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'Email me at learner@example.test or call +1 415 555 1234' })).status, 200)
    assert.equal(lastTutorPrompt.includes('learner@example.test'), false)
    assert.equal(lastTutorPrompt.includes('415 555 1234'), false)
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'Explain cells again.' })).status, 200)
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'One more source question.' })).status, 200)
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'Burst limit question.' })).status, 429)
    assert.equal((await readLearning()).audit.filter(row => row.actorId === student.id && row.action === 'TUTOR_REQUEST').length, 5)
    await updateLearning(db => { for (const row of db.audit.filter(item => item.actorId === student.id && item.action === 'TUTOR_REQUEST')) row.at = new Date(Date.now() - 120000).toISOString() })
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'After burst window.' })).status, 200)
    await updateLearning(db => { for (let n = 0; n < 14; n++) db.audit.push({ id: `test-tutor-${n}`, actorId: student.id, action: 'TUTOR_REQUEST', targetId: db.audit.find(row => row.actorId === student.id && row.action === 'TUTOR_REQUEST').targetId, at: new Date(Date.now() - 120000).toISOString() }) })
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'Daily limit question.' })).status, 429)
    assert.equal((await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 45, timezone: 'America/Los_Angeles', targetDate: null })).status, 200)
    assert.equal((await learner('/tutor', 'POST', { nodeId: node.id, question: 'Changed timezone question.' })).status, 429)
    const restartedApp = await createApiApp({ SECRET_KEY: 'test-only-learning-secret', LEARNING_ENABLED: 'true', NODE_ENV: 'test', GEMINI_API_KEY: 'test-key' })
    const restartedServer = restartedApp.listen(0)
    await new Promise(resolve => restartedServer.once('listening', resolve))
    try {
      const restartedResponse = await fetch(`http://127.0.0.1:${restartedServer.address().port}/api/learning/tutor`, { method: 'POST', headers: { Authorization: `Bearer ${learnerLogin.data.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ nodeId: node.id, question: 'Restarted server question.' }) })
      assert.equal(restartedResponse.status, 429)
    } finally { await new Promise(resolve => restartedServer.close(resolve)) }
    assert.equal((await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 45, timezone: 'Asia/Karachi', targetDate: null })).status, 200)
    assert.equal((await s('/blueprints', 'POST', { bookId: book.id, title: 'Bad mix', questionCount: 5, difficultyMix: { EASY: 5 } })).status, 409)
    assert.equal((await s('/blueprints', 'POST', { bookId: book.id, title: 'Bad scope', nodeId: 'outside-book', questionCount: 1 })).status, 400)
    const blueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Cells diagnostic', purpose: 'DIAGNOSTIC', questionCount: 5 })).data
    assert.equal((await s(`/blueprints/${blueprint.id}`, 'PATCH', { revision: 12, title: 'Stale' })).status, 409)
    const configured = await s(`/blueprints/${blueprint.id}`, 'PATCH', { revision: 0, difficultyMix: { EASY: 0, MEDIUM: 5, HARD: 0 }, attemptCap: 1, feedbackPolicy: 'AFTER_GRADE' })
    assert.equal(configured.status, 200)
    assert.equal(configured.data.revision, 1)
    assert.equal((await s(`/blueprints/${blueprint.id}`, 'PATCH', { revision: 1, active: false })).status, 200)
    assert.equal((await learner('/blueprints')).data.some(row => row.id === blueprint.id), false)
    assert.equal((await learner('/practice/start', 'POST', { blueprintId: blueprint.id, idempotencyKey: 'paused-start' })).status, 409)
    assert.equal((await s(`/blueprints/${blueprint.id}`, 'PATCH', { revision: 2, active: true })).status, 200)
    const [start, duplicateStart] = await Promise.all([learner('/practice/start', 'POST', { blueprintId: blueprint.id, idempotencyKey: 'start-1' }), learner('/practice/start', 'POST', { blueprintId: blueprint.id, idempotencyKey: 'start-1' })])
    assert.deepEqual([start.status, duplicateStart.status].sort(), [200, 201])
    assert.equal(start.data.id, duplicateStart.data.id)
    assert.equal((await s(`/blueprints/${blueprint.id}`, 'PATCH', { revision: 3, questionCount: 1 })).status, 409)
    const concurrentResume = await Promise.all(['second-start', 'third-start'].map(idempotencyKey => learner('/practice/start', 'POST', { blueprintId: blueprint.id, idempotencyKey })))
    assert.deepEqual(concurrentResume.map(row => row.data.id), [start.data.id, start.data.id])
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
    const firstCoverage = (await learner('/progress')).data
    assert.equal(firstCoverage.readNodes, 1)
    assert.equal(firstCoverage.coveragePercent, 100)
    assert.equal(firstCoverage.books[0].weeks[0].readNodes, 1)
    const plan = (await learner('/study-plan')).data
    assert.equal(plan.tasks.length, 1)
    assert.equal(plan.tasks[0].scheduledDate, plan.today)
    assert.equal((await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 5, timezone: 'Asia/Karachi', targetDate: plan.today })).data.unmetByTargetMinutes, 10)
    assert.equal((await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 30, timezone: 'Asia/Karachi', targetDate: '2020-01-01' })).status, 400)
    assert.equal((await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 30, timezone: 'Asia/Karachi', targetDate: '2027-02-30' })).status, 400)
    const pacificPlan = await learner('/study-plan/preferences', 'PATCH', { dailyMinutes: 30, timezone: 'America/Los_Angeles', targetDate: null })
    assert.equal(pacificPlan.data.today, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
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
    assert.equal((await call(`/api/learning/notes/${note.id}`, 'DELETE', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await call('/api/learning/notes', 'GET', undefined, otherLogin.data.token)).data.length, 0)
    const notesExport = await fetch(`${origin}/api/learning/notes/export`, { headers: { Authorization: `Bearer ${learnerLogin.data.token}` } })
    assert.equal(notesExport.status, 200)
    assert.match(await notesExport.text(), /My private study note/)
    const otherExport = await fetch(`${origin}/api/learning/notes/export`, { headers: { Authorization: `Bearer ${otherLogin.data.token}` } })
    assert.doesNotMatch(await otherExport.text(), /My private study note/)
    const bookmark = await learner('/bookmarks', 'POST', { nodeId: node.id, page: 1 })
    assert.equal(bookmark.status, 200)
    assert.equal((await learner('/bookmarks')).data.length, 1)
    assert.equal((await call(`/api/learning/bookmarks/${bookmark.data.id}`, 'DELETE', undefined, otherLogin.data.token)).status, 404)
    assert.equal((await s('/analytics')).data.students.find(row => row.student.id === student.id).latestScore, 100)
    const scopedReport = await scoped(`/analytics?cohortId=${cohort.id}`)
    assert.equal(scopedReport.status, 200)
    assert.equal(scopedReport.data.students.find(row => row.student.id === student.id).recentAttemptCount, 2)
    assert.equal(scopedReport.data.students.find(row => row.student.id === student.id).coveragePercent, 100)
    const trend = await scoped(`/analytics/trends?days=7&cohortId=${cohort.id}`)
    assert.equal(trend.status, 200)
    assert.equal(trend.data.series.reduce((sum, day) => sum + day.attempts, 0), 2)
    assert.equal(trend.data.series.find(day => day.attempts > 0).accuracyPercent, 90)
    assert.equal((await scoped('/analytics/trends?days=1')).status, 400)
    assert.equal((await scoped('/analytics/trends?cohortId=unknown')).status, 404)
    assert.equal((await learner('/analytics/trends')).status, 403)
    const comparison = await scoped('/analytics/comparison')
    assert.equal(comparison.status, 200)
    assert.equal(comparison.data.cohorts.length, 1)
    assert.equal(comparison.data.cohorts[0].cohortId, cohort.id)
    assert.equal(comparison.data.cohorts[0].coveragePercent, 100)
    assert.equal(comparison.data.cohorts[0].meanLearnerAccuracy, 90)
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
    const mappedNode = draftTree.nodes.find(row => row.nodeKey === 'cells')
    assert.equal((await s(`/books/${book.id}/versions/${node.versionId}/structure`)).data.nodes.some(row => row.id === node.id), true)
    const mapping = { fromNodeId: node.id, toNodeId: mappedNode.id, carryRead: true, carryMastery: true }
    const currentDraft = (await s(`/books/${book.id}/versions`)).data.find(row => row.id === secondVersion.data.id)
    assert.equal((await s(`/books/${book.id}/versions/${currentDraft.id}/progress-map`, 'PUT', { revision: currentDraft.revision + 1, mappings: [mapping] })).status, 409)
    assert.equal((await s(`/books/${book.id}/versions/${currentDraft.id}/progress-map`, 'PUT', { revision: currentDraft.revision, mappings: [mapping, mapping] })).status, 400)
    assert.equal((await s(`/books/${book.id}/versions/${currentDraft.id}/progress-map`, 'PUT', { revision: currentDraft.revision, mappings: [{ ...mapping, fromNodeId: 'foreign-node' }] })).status, 400)
    const mapped = await s(`/books/${book.id}/versions/${currentDraft.id}/progress-map`, 'PUT', { revision: currentDraft.revision, mappings: [mapping] })
    assert.equal(mapped.status, 200)
    assert.deepEqual(mapped.data.progressCarryMap, [mapping])
    assert.equal((await s(`/nodes/${mappedNode.id}`, 'PATCH', { revision: mappedNode.revision, sourceRefs: [{ sourceId: draftSources[0].id, pageStart: 1, pageEnd: 1 }] })).status, 200)
    const planRevision = (await s(`/books/${book.id}/structure`)).data.version.revision
    const planned = await s(`/books/${book.id}/curriculum`, 'POST', { revision: planRevision, config: { weeklyMinutes: 360 } })
    assert.equal(planned.status, 201)
    assert.equal(planned.data.weeks.length, 2)
    assert.equal(planned.data.coverage.percent, 100)
    assert.equal((await s(`/books/${book.id}/curriculum`, 'PATCH', { revision: 0, nodeId: mappedNode.id, toWeek: 11 })).status, 422)
    assert.equal((await learner(`/books/${book.id}/curriculum`)).status, 404)
    assert.equal((await s(`/books/${book.id}/curriculum/review`, 'POST', { revision: 1 })).status, 409)
    assert.equal((await s(`/books/${book.id}/curriculum/review`, 'POST', { revision: 0 })).data.status, 'APPROVED')
    assert.equal((await s(`/books/${book.id}/publish`, 'POST', {})).status, 200)
    assert.equal((await call(`/api/learning/public/nodes/${node.id}/content`)).status, 404)
    assert.equal((await call(`/api/learning/public/nodes/${hiddenNode.id}/content`)).status, 404)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).data.nodes.length, 1)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).data.weeks.length, 2)
    assert.deepEqual((await s(`/books/${book.id}/versions`)).data.map(row => row.status), ['PUBLISHED', 'ARCHIVED'])
    assert.equal((await learner(`/books/${book.id}/structure`)).data.version.number, 2)
    assert.equal((await learner(`/books/${book.id}/structure`)).data.nodes.length, 1)
    assert.equal((await learner(`/nodes/${hiddenNode.id}/content`)).status, 404)
    assert.equal((await learner('/notes')).data[0].archived, true)
    assert.equal((await learner('/bookmarks')).data[0].archived, true)
    assert.equal((await learner(`/notes/${note.id}`, 'PATCH', { body: 'My archived private study note' })).status, 200)
    assert.equal((await learner(`/practice/${attemptId}/result`)).data.score, 80)
    assert.equal((await learner('/progress')).data.readNodes, 1)
    assert.equal((await learner('/progress')).data.books[0].weeks[0].coveragePercent, 100)
    assert.equal((await learner('/progress')).data.requiredNodes, 1)
    const carriedMastery = (await learner('/mastery')).data.nodes.find(row => row.nodeId === mappedNode.id)
    assert.equal(carriedMastery.evidenceCount, 5)
    assert.equal(carriedMastery.status, 'PROFICIENT')
    assert.equal((await readLearning()).progress.find(row => row.studentId === student.id && row.nodeId === mappedNode.id).carriedFrom !== undefined, true)
    await updateLearning(db => { for (const attempt of db.attempts.filter(row => row.studentId === student.id)) attempt.submittedAt = new Date(Date.now() - 31 * 86400000).toISOString() })
    assert.equal((await app.locals.refreshLearningEvidence()).refreshedStudents, 1)
    assert.equal((await learner('/mastery')).data.nodes.find(row => row.nodeId === mappedNode.id).status, 'NOT_ASSESSED')
    assert.equal((await readLearning()).tasks.find(row => row.studentId === student.id && row.nodeId === mappedNode.id).type, 'PRACTICE')
    const writtenBlueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Written practice', purpose: 'PRACTICE', questionCount: 1, writtenCount: 1, feedbackPolicy: 'AFTER_GRADE' })).data
    const writtenStart = (await learner('/practice/start', 'POST', { blueprintId: writtenBlueprint.id, idempotencyKey: 'written-start' })).data
    assert.equal(writtenStart.items[0].rubric, undefined)
    assert.equal((await learner(`/practice/${writtenStart.id}/answers`, 'PATCH', { itemId: writtenStart.items[0].id, text: 'The membrane separates the cell from its surroundings.', revision: 0 })).status, 200)
    assert.equal((await learner(`/practice/${writtenStart.id}/submit`, 'POST', { revision: 1 })).data.status, 'REVIEW_REQUIRED')
    const withheld = (await learner(`/practice/${writtenStart.id}/result`)).data
    assert.equal(withheld.feedbackReleased, false)
    assert.equal(withheld.items[0].explanation, null)
    const pending = (await s('/practice/pending')).data.find(row => row.id === writtenStart.id)
    assert.equal(pending.items[0].rubric, written.data.rubric)
    const reviewed = await s(`/practice/${writtenStart.id}/review`, 'POST', { revision: pending.revision, itemId: writtenStart.items[0].id, earned: 2, comment: 'Boundary explained; regulation omitted.' })
    assert.equal(reviewed.data.status, 'GRADED')
    assert.equal((await s(`/practice/${writtenStart.id}/review`, 'POST', { revision: pending.revision, itemId: writtenStart.items[0].id, earned: 3, comment: 'Stale grade.' })).status, 409)
    assert.equal((await learner(`/practice/${writtenStart.id}/result`)).data.score, 2 / 3 * 100)
    const gradedItem = (await readLearning()).attempts.find(row => row.id === writtenStart.id).items[0]
    assert.equal(gradedItem.gradedBy, admin.id)
    assert.ok(gradedItem.gradedAt)
    const privateBlueprint = (await s('/blueprints', 'POST', { bookId: book.id, title: 'Private answers', questionCount: 1, feedbackPolicy: 'NEVER' })).data
    const privateAttempt = (await learner('/practice/start', 'POST', { blueprintId: privateBlueprint.id, idempotencyKey: 'private-start' })).data
    assert.equal((await learner(`/practice/${privateAttempt.id}/submit`, 'POST', { revision: 0 })).status, 200)
    const privateResult = (await learner(`/practice/${privateAttempt.id}/result`)).data
    assert.equal(privateResult.feedbackReleased, false)
    assert.equal(privateResult.items[0].correctOptionId, null)
    assert.equal(privateResult.items[0].explanation, null)
    const strictBlueprint = (await s('/blueprints', 'POST', { bookId: book.id, nodeId: draftTree.nodes[0].id, title: 'Prerequisite check', questionCount: 1, strictPrerequisites: true })).data
    await updateLearning(db => { db.nodes.find(row => row.id === draftTree.nodes[0].id).prerequisiteKeys = ['unmet-topic'] })
    assert.equal((await learner('/practice/start', 'POST', { blueprintId: strictBlueprint.id, idempotencyKey: 'prerequisite-start' })).status, 409)
    await updateLearning(db => { db.nodes.find(row => row.id === draftTree.nodes[0].id).prerequisiteKeys = [] })
    const dueCards = (await learner(`/flashcards?bookId=${book.id}`)).data
    assert.equal(dueCards.length, 1)
    assert.equal(JSON.stringify(dueCards).includes('A membrane.'), false)
    assert.equal((await learner(`/flashcards/${card.data.id}/reveal`, 'POST', {})).data.back, 'A membrane.')
    assert.equal((await learner(`/flashcards/${card.data.id}/rate`, 'POST', { rating: 2 })).status, 200)
    assert.equal((await learner(`/flashcards?bookId=${book.id}`)).data.length, 0)
    assert.equal((await call(`/api/learning/flashcards/${card.data.id}/reveal`, 'POST', {}, otherLogin.data.token)).status, 404)
    assert.deepEqual(await listQuizzes(), [])
    assert.equal((await readLearning()).attempts.length, 5)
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
    const learnerEnrollment = enrollments.find(row => row.studentId === student.id)
    assert.equal((await s(`/enrollments/${learnerEnrollment.id}`, 'DELETE')).status, 204)
    assert.equal((await learner('/notes')).data.length, 0)
    assert.equal((await learner('/bookmarks')).data.length, 0)
    assert.equal((await learner(`/notes/${note.id}`, 'PATCH', { body: 'Unavailable while unenrolled' })).status, 404)
    assert.equal((await learner(`/notes/${note.id}`, 'DELETE')).status, 404)
    assert.equal((await learner(`/bookmarks/${bookmark.data.id}`, 'DELETE')).status, 404)
    assert.equal((await s('/enrollments', 'POST', { bookId: book.id, studentId: student.id })).status, 201)
    assert.equal((await learner('/notes')).data[0].body, 'My archived private study note')
    assert.equal((await learner(`/bookmarks/${bookmark.data.id}`, 'DELETE')).status, 204)
    const currentNote = (await learner('/notes', 'POST', { nodeId: mappedNode.id, body: 'Current version note' })).data
    const currentBookmark = (await learner('/bookmarks', 'POST', { nodeId: mappedNode.id, page: 1 })).data
    assert.equal((await learner('/notes')).data.find(row => row.id === currentNote.id).archived, false)
    assert.equal((await learner('/bookmarks')).data.find(row => row.id === currentBookmark.id).archived, false)
    assert.equal((await s(`/assignments/${assignment.data.id}`, 'DELETE')).status, 204)
    assert.equal((await scoped(`/books/${book.id}/structure`)).status, 404)
    assert.equal((await scoped('/analytics/comparison')).data.cohorts.length, 0)
    assert.equal((await scoped('/analytics/trends?days=7')).data.series.reduce((sum, day) => sum + day.attempts, 0), 0)
    assert.equal((await s(`/books/${book.id}`, 'PATCH', { revision: 1, archived: true })).status, 200)
    assert.equal((await learner('/notes')).data.find(row => row.id === currentNote.id).archived, true)
    assert.equal((await learner('/bookmarks')).data.find(row => row.id === currentBookmark.id).archived, true)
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
    assert.equal((await learner('/notes')).data.find(row => row.id === currentNote.id).archived, false)
    assert.equal((await learner('/bookmarks')).data.find(row => row.id === currentBookmark.id).archived, false)
    assert.equal((await call(`/api/learning/public/books/${book.id}/structure`)).status, 200)
    assert.equal((await learner('/auth/change-password', 'POST', { currentPassword: 'wrong', newPassword: 'new-password-123' })).status, 400)
    const changedPassword = await learner('/auth/change-password', 'POST', { currentPassword: 'ada-password-123', newPassword: 'new-password-123' })
    assert.equal(changedPassword.status, 200)
    assert.equal((await learner('/auth/me')).status, 401)
    assert.equal((await call('/api/learning/auth/login', 'POST', { email: student.email, password: 'ada-password-123' })).status, 401)
    assert.equal((await call('/api/learning/auth/me', 'GET', undefined, changedPassword.data.token)).status, 200)
    assert.equal((await call('/api/learning/auth/logout', 'POST', {}, changedPassword.data.token)).status, 200)
    assert.equal((await call('/api/learning/auth/me', 'GET', undefined, changedPassword.data.token)).status, 401)
    assert.equal((await call('/api/learning/auth/logout', 'POST', {}, staff)).status, 403)
    const freshLearner = await call('/api/learning/auth/login', 'POST', { email: student.email, password: 'new-password-123' })
    assert.equal(freshLearner.status, 200)
    assert.equal((await call('/api/learning/auth/me', 'GET', undefined, freshLearner.data.token)).status, 200)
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
    assert.equal((await call('/api/auth/logout', 'POST', {}, staff)).status, 200)
    assert.equal((await call('/api/auth/me', 'GET', undefined, staff)).status, 401)
    assert.equal((await call('/api/learning/books', 'GET', undefined, staff)).status, 401)
    for (let attempt = 0; attempt < 10; attempt++) assert.equal((await call('/api/auth/login', 'POST', { email: 'unknown@example.test', password: 'wrong' })).status, 401)
    assert.equal((await call('/api/auth/login', 'POST', { email: 'unknown@example.test', password: 'wrong' })).status, 429)
  } finally {
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    process.chdir(previous)
    await rm(dir, { recursive: true, force: true })
  }
})
