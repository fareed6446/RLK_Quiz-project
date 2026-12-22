import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

test('book batch drafts grounded cards and questions, then publishes runnable chapter assessments', async () => {
  const previous = process.cwd(), directory = await mkdtemp(path.join(os.tmpdir(), 'rlkg-book-batch-'))
  process.chdir(directory)
  const { addAdmin, updateLearning, readLearning, listQuizzes } = await import('../server/store.js')
  const { hashPassword } = await import('../server/auth.js')
  const { createApiApp } = await import('../server/app.js')
  await addAdmin({ name: 'Faculty', email: 'faculty@example.test', ...hashPassword('test-password-123') })
  const evidence = 'A cell has a membrane and cytoplasm.'
  await updateLearning(db => {
    db.programs.push({ id: 'program', name: 'Science', code: 'SCI', active: true })
    db.cohorts.push({ id: 'cohort', programId: 'program', name: 'Year 1', code: 'Y1', department: 'Science', session: '2026', semester: '1', active: true })
    db.subjects.push({ id: 'subject', cohortId: 'cohort', name: 'Biology', code: 'BIO', active: true })
    db.books.push({ id: 'book', subjectId: 'subject', title: 'Cell Biology', rightsStatus: 'AUTHORIZED', draftVersionId: 'version', activeVersionId: null, archived: false })
    db.versions.push({ id: 'version', bookId: 'book', number: 1, status: 'DRAFT', revision: 0, weekPlan: [] })
    db.sources.push({ id: 'source', versionId: 'version', status: 'SUCCEEDED', mediaType: 'application/pdf', hash: 'hash', pages: [{ pageNumber: 1, text: `${evidence} The membrane regulates what enters and leaves the cell. ${evidence}` }] })
    db.nodes.push({ id: 'chapter', versionId: 'version', parentId: null, type: 'CHAPTER', title: 'Chapter 1: Cells', nodeKey: 'chapter-1', status: 'DRAFT', revision: 0, sourceRefs: [{ sourceId: 'source', pageStart: 1, pageEnd: 1 }], estimatedMinutes: 60, prerequisiteKeys: [], sortOrder: 1 })
  })
  const originalFetch = globalThis.fetch
  globalThis.fetch = (url, options) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return originalFetch(url, options)
    const questions = Array.from({ length: 3 }, (_, index) => ({ prompt: `What is cell fact ${index + 1}?`, options: [`Correct ${index}`, `Wrong A ${index}`, `Wrong B ${index}`, `Wrong C ${index}`], correct: `Correct ${index}`, explanation: evidence, evidence }))
    return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lessonClaims: [{ kind: 'KEY_CONCEPT', text: evidence, evidence }, { kind: 'EXAMPLE', text: 'The membrane regulates what enters and leaves the cell.', evidence: 'The membrane regulates what enters and leaves the cell.' }], questions, flashcards: [{ front: 'What surrounds a cell?', back: 'A membrane.', evidence }] }) }] } }] }))
  }
  const app = await createApiApp({ SECRET_KEY: 'test-only-book-batch-secret', GEMINI_API_KEY: 'test-key', LEARNING_ENABLED: 'true', NODE_ENV: 'test' })
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  async function call(route, method = 'GET', body, token) {
    const response = await fetch(origin + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: response.status, data: await response.json().catch(() => null) }
  }
  try {
    const login = await call('/api/auth/login', 'POST', { email: 'faculty@example.test', password: 'test-password-123' })
    const token = login.data.token, staff = (route, method, body) => call('/api/learning' + route, method, body, token)
    const queued = await staff('/books/book/generation', 'POST', { sourceId: 'source' })
    assert.equal(queued.status, 202)
    assert.equal(queued.data.added, 1)
    let summary
    for (let attempt = 0; attempt < 50; attempt++) {
      summary = (await staff('/books/book/generation')).data
      if (summary.needsReview || summary.failed) break
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    assert.equal(summary.needsReview, 1)
    assert.equal(summary.questionDrafts, 3)
    assert.equal(summary.flashcardDrafts, 1)
    assert.equal(summary.readiness.ready, false)
    assert.equal((await staff('/books/book/publish', 'POST', {})).status, 409)
    assert.equal((await staff('/books/book/generation', 'POST', { sourceId: 'source' })).data.added, 0)
    const draft = await readLearning()
    for (const row of draft.resources.filter(item => item.nodeId === 'chapter')) assert.equal((await staff(`/resources/${row.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    assert.equal((await staff('/books/book/publish', 'POST', {})).status, 409)
    for (const row of draft.questions.filter(item => item.nodeId === 'chapter')) assert.equal((await staff(`/questions/${row.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    for (const row of draft.flashcards.filter(item => item.nodeId === 'chapter')) assert.equal((await staff(`/flashcards/${row.id}/review`, 'POST', { decision: 'APPROVE' })).status, 200)
    assert.equal((await staff('/books/book/generation')).data.readiness.ready, true)
    assert.equal((await staff('/books/book/publish', 'POST', {})).status, 200)
    const blueprints = (await staff('/blueprints')).data.filter(row => row.origin === 'BOOK_PIPELINE')
    assert.deepEqual(blueprints.map(row => row.assessmentKind).sort(), ['BOOK_ASSESSMENT', 'CHAPTER_TEST', 'PRACTICE_QUIZ', 'SUBJECT_ASSESSMENT'])
    assert.ok(blueprints.every(row => row.active && row.questionCount === 3))
    assert.deepEqual(await listQuizzes(), [])
  } finally {
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    process.chdir(previous)
    await rm(directory, { recursive: true, force: true })
  }
})
