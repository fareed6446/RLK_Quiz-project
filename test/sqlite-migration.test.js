import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'

test('legacy JSON migrates once into indexed SQLite tables and remains a backup', async () => {
  const previous = process.cwd()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quizora-sqlite-migration-'))
  process.chdir(dir)
  const dataDir = path.join(dir, 'server', 'data')
  const jsonPath = path.join(dataDir, 'quizora.json')
  const dbPath = path.join(dataDir, 'quizora.db')
  const source = {
    quizzes: [{ id: 'EXAM-1', title: 'Existing exam', status: 'live' }],
    attempts: [{ id: 'ATT-1', quizId: 'EXAM-1', rollNumber: 'S-1', email: 'learner@example.test', status: 'submitted' }],
    documents: [], jobs: [],
    admins: [{ id: 'ADMIN-1', email: 'admin@example.test', name: 'Existing admin' }],
    students: [{ id: 'STUDENT-1', rollNumber: 'S-1', email: 'learner@example.test', name: 'Learner' }],
    verificationChallenges: [{ token: 'CODE-1', quizId: 'EXAM-1', studentId: 'STUDENT-1', expiresAt: Date.now() + 60000 }],
    authSecret: 'existing-secret', settings: { geminiModel: 'existing-model' },
    academicValues: { departments: ['Science'] },
    learning: { programs: [{ id: 'PROG-1', name: 'Existing program' }], preferences: [{ studentId: 'STUDENT-1', dailyMinutes: 30 }] },
  }
  await mkdir(dataDir, { recursive: true })
  await writeFile(jsonPath, JSON.stringify(source), 'utf8')
  const original = await readFile(jsonPath, 'utf8')
  const store = await import('../server/store.js')
  try {
    assert.equal((await store.getQuiz('EXAM-1')).title, 'Existing exam')
    assert.equal((await store.findAdminByEmail('ADMIN@example.test')).id, 'ADMIN-1')
    assert.equal(await store.hasAttempted('EXAM-1', { rollNumber: 's-1' }), true)
    assert.equal((await store.listAttempts('EXAM-1')).length, 1)
    assert.equal((await store.readLearning()).preferences[0].dailyMinutes, 30)
    assert.equal(await store.getOrCreateAuthSecret(), 'existing-secret')
    await store.saveStudent({ name: 'New Learner', email: 'new@example.test', rollNumber: 'n-1', department: 'Science', session: '2026', semester: '1' })
    assert.equal(await readFile(jsonPath, 'utf8'), original)
    assert.equal((await readFile(dbPath)).subarray(0, 16).toString(), 'SQLite format 3\0')
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM legacy_students').get().count, 2)
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM learning_programs').get().count, 1)
      assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_legacy_attempts_quiz_id_roll_number'").get())
      assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_learning_notes_student_id_version_id'").get())
      const plan = db.prepare('EXPLAIN QUERY PLAN SELECT 1 FROM legacy_attempts WHERE quiz_id=? AND roll_number=?').all('EXAM-1', 's-1')
      assert.match(plan.map(row => row.detail).join(' '), /idx_legacy_attempts_quiz_id_roll_number/)
    } finally { db.close() }
  } finally {
    process.chdir(previous)
    await rm(dir, { recursive: true, force: true })
  }
})
