import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { jsPDF } from 'jspdf'

test('one-step PDF intake creates a program-wide book and queues reviewable materials', async () => {
  const previous = process.cwd(), directory = await mkdtemp(path.join(os.tmpdir(), 'rlkg-book-intake-'))
  process.chdir(directory)
  const { addAdmin, updateLearning, readLearning, listQuizzes } = await import('../server/store.js')
  const { hashPassword } = await import('../server/auth.js')
  const { createApiApp } = await import('../server/app.js')
  await addAdmin({ name: 'Faculty', email: 'faculty@example.test', ...hashPassword('test-password-123') })
  await updateLearning(db => { db.programs.push({ id: 'program', name: 'Science', code: 'SCI', active: true }) })
  const evidence = 'A cell has a membrane and cytoplasm.'
  const pdf = new jsPDF()
  pdf.setProperties({ title: 'Cell Biology' })
  pdf.text('Cell Biology', 20, 20)
  pdf.text('CHAPTER', 20, 30)
  pdf.text('1', 20, 40)
  for (let index = 0; index < 8; index++) pdf.text(`${evidence} The membrane regulates what enters and leaves the cell.`, 20, 55 + index * 12)
  const bytes = Buffer.from(pdf.output('arraybuffer'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = (url, options) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return originalFetch(url, options)
    const questions = Array.from({ length: 3 }, (_, index) => ({ prompt: `What is cell fact ${index + 1}?`, options: [`Correct ${index}`, `Wrong A ${index}`, `Wrong B ${index}`, `Wrong C ${index}`], correct: `Correct ${index}`, explanation: evidence, evidence }))
    return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lessonClaims: [{ kind: 'OBJECTIVE', text: 'Identify the membrane as a cell structure.', evidence }, { kind: 'KEY_CONCEPT', text: evidence, evidence }, { kind: 'EXAMPLE', text: 'The membrane regulates what enters and leaves the cell.', evidence: 'The membrane regulates what enters and leaves the cell.' }], questions, flashcards: [{ front: 'What surrounds a cell?', back: 'A membrane.', evidence }] }) }] } }] }))
  }
  const app = await createApiApp({ SECRET_KEY: 'test-only-book-intake-secret', GEMINI_API_KEY: 'test-key', LEARNING_ENABLED: 'true', NODE_ENV: 'test' })
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  try {
    const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'faculty@example.test', password: 'test-password-123' }) }).then(row => row.json())
    const upload = await fetch(`${origin}/api/learning/books/intake?${new URLSearchParams({ programId: 'program', fileName: 'cells.pdf', rightsStatus: 'AUTHORIZED' })}`, { method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/octet-stream' }, body: bytes })
    assert.equal(upload.status, 202)
    const { bookId } = await upload.json()
    let status
    for (let attempt = 0; attempt < 100; attempt++) {
      const response = await fetch(`${origin}/api/learning/books/${bookId}/intake`, { headers: { Authorization: `Bearer ${login.token}` } })
      assert.equal(response.status, 200)
      status = await response.json()
      if (['READY_FOR_REVIEW', 'NEEDS_ATTENTION'].includes(status.status)) break
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.equal(status.status, 'READY_FOR_REVIEW', status.error || JSON.stringify(status))
    assert.equal(status.progress, 100)
    assert.equal(status.chapters, 1)
    assert.equal(status.completedChunks, status.totalChunks)
    await updateLearning(db => {
      const completedJob = db.jobs.find(row => row.stage === 'GENERATE' && row.status === 'NEEDS_REVIEW')
      db.jobs.push({ ...completedJob, id: 'old-failed-generation', status: 'FAILED', errorMessage: 'Old connection error' })
    })
    const retriedStatus = await fetch(`${origin}/api/learning/books/${bookId}/intake`, { headers: { Authorization: `Bearer ${login.token}` } }).then(row => row.json())
    assert.equal(retriedStatus.status, 'READY_FOR_REVIEW')
    assert.equal(retriedStatus.error, null)
    const listed = await fetch(`${origin}/api/learning/books`, { headers: { Authorization: `Bearer ${login.token}` } }).then(row => row.json())
    assert.ok(listed.items.find(row => row.id === bookId)?.intakeJobId)
    const db = await readLearning(), book = db.books.find(row => row.id === bookId), version = db.versions.find(row => row.id === book.draftVersionId)
    assert.equal(book.title, 'Cell Biology')
    assert.equal(db.cohorts.find(row => row.id === db.subjects.find(item => item.id === book.subjectId).cohortId).programId, 'program')
    assert.equal(version.status, 'DRAFT')
    assert.equal(db.curricula.find(row => row.id === version.curriculumId).weeks.length, 2)
    const chapterIds = new Set(db.nodes.filter(row => row.versionId === version.id).map(row => row.id))
    assert.ok(db.resources.some(row => chapterIds.has(row.nodeId) && row.status === 'DRAFT'))
    assert.ok(status.questionDrafts >= 3 && status.flashcardDrafts >= 1)
    const summaryBefore = await fetch(`${origin}/api/learning/books/${bookId}/review-summary`, { headers: { Authorization: `Bearer ${login.token}` } }).then(row => row.json())
    assert.equal(summaryBefore.totals.draftLessons, 1)
    assert.equal(summaryBefore.totals.approvedLessons, 0)
    const resource = db.resources.find(row => chapterIds.has(row.nodeId))
    const reviewed = await fetch(`${origin}/api/learning/resources/${resource.id}/review`, { method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'APPROVE' }) })
    assert.equal(reviewed.status, 200)
    const summaryAfter = await fetch(`${origin}/api/learning/books/${bookId}/review-summary`, { headers: { Authorization: `Bearer ${login.token}` } }).then(row => row.json())
    assert.equal(summaryAfter.totals.approvedLessons, 1)
    assert.equal((await readLearning()).versions.find(row => row.id === version.id).revision, version.revision)
    const prematurePublish = await fetch(`${origin}/api/learning/books/${bookId}/publish`, { method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' }, body: '{}' })
    assert.equal(prematurePublish.status, 409)
    const invalidCard = db.flashcards.find(row => chapterIds.has(row.nodeId))
    await updateLearning(data => { data.flashcards.find(row => row.id === invalidCard.id).evidence = 'This evidence is not present in the PDF.' })
    const batch = await fetch(`${origin}/api/learning/books/${bookId}/review-batch`, { method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'BOOK' }) })
    assert.equal(batch.status, 200)
    const batchResult = await batch.json()
    assert.ok(batchResult.approved.questions >= 3)
    assert.ok(batchResult.skipped.some(row => row.id === invalidCard.id))
    const reviewedDb = await readLearning()
    assert.equal(reviewedDb.flashcards.find(row => row.id === invalidCard.id).status, 'DRAFT')
    assert.equal(reviewedDb.versions.find(row => row.id === version.id).revision, version.revision)
    const retry = await fetch(`${origin}/api/learning/books/${bookId}/review-batch`, { method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'CHAPTER', nodeId: [...chapterIds][0] }) })
    assert.equal(retry.status, 200)
    assert.equal((await retry.json()).approved.questions, 0)
    assert.deepEqual(await listQuizzes(), [])
  } finally {
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    process.chdir(previous)
    await rm(directory, { recursive: true, force: true })
  }
})
