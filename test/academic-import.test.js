import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { academicTemplateWorkbook } from '../src/lib/exportExcel.js'
import { parseAcademicFile } from '../server/academicImport.js'

const columns = 'Department Code,Program Code,Program Name,Cohort Code,Cohort Name,Session,Semester,Section,Subject Code,Subject Name,Teacher Email'
const row = (department, subject, teacher = '') => `${department},BIO,Biology,BIO-Y1,Biology Year 1,2026-2027,1,A,${subject},Biology Basics,${teacher}`

test('downloadable Excel example contains the import columns and sample mapping', async () => {
  const bytes = Buffer.from(await academicTemplateWorkbook().arrayBuffer())
  const parsed = parseAcademicFile(bytes, 'mapping.xlsx')
  assert.equal(parsed[0]['Department Code'], 'SCI')
  assert.equal(parsed[0]['Subject Code'], 'BIO101')
  assert.equal(parsed[0]['Teacher Email'], 'teacher@example.com')
})

test('HOD spreadsheet import previews, applies atomically, respects scope, and is idempotent', async () => {
  const previous = process.cwd()
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rlkg-academic-import-'))
  process.chdir(directory)
  const { addAdmin, readLearning } = await import('../server/store.js')
  const { hashPassword } = await import('../server/auth.js')
  const { createApiApp } = await import('../server/app.js')
  const password = 'test-password-123'
  const scope = code => ({ departments: [code], sessions: [], semesters: [], sections: [] })
  const main = await addAdmin({ name: 'Main', email: 'main@sample.test', ...hashPassword(password) })
  const hod = await addAdmin({ name: 'HOD', email: 'hod@sample.test', role: 'hod', scope: scope('SCI'), ...hashPassword(password) })
  const teacher = await addAdmin({ name: 'Teacher', email: 'teacher@sample.test', role: 'teacher', scope: scope('SCI'), ...hashPassword(password) })
  const app = await createApiApp({ SECRET_KEY: 'academic-import-secret', LEARNING_ENABLED: 'true', NODE_ENV: 'test' })
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const call = async (route, method = 'GET', body, token = '') => {
    const raw = Buffer.isBuffer(body)
    const response = await fetch(`${origin}/api/learning${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }) }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) })
    return { status: response.status, data: await response.json().catch(() => null) }
  }
  try {
    const token = async email => (await call('/auth/login', 'POST', { email, password })).data.token
    const mainToken = await token(main.email), hodToken = await token(hod.email), teacherToken = await token(teacher.email)
    const dept = await call('/departments', 'POST', { name: 'Science', code: 'SCI' }, mainToken)
    assert.equal(dept.status, 201)
    assert.equal((await call('/departments', 'POST', { name: 'Arts', code: 'ART' }, mainToken)).status, 201)
    assert.equal((await call(`/departments/${dept.data.id}`, 'PATCH', { revision: 0, hodAdminId: hod.id }, mainToken)).status, 200)
    const upload = (mode, content, auth = hodToken) => call(`/academic-import/${mode}?fileName=mapping.csv`, 'POST', Buffer.from(`${columns}\n${content}`), auth)
    const valid = row('SCI', 'BIO101', 'teacher@sample.test')
    const preview = await upload('preview', valid)
    assert.equal(preview.status, 200)
    assert.equal(preview.data.valid, true)
    assert.deepEqual(preview.data.counts, { programs: 1, cohorts: 1, subjects: 1, assignments: 1 })
    assert.equal((await readLearning()).programs.length, 0)
    assert.equal((await upload('preview', valid, teacherToken)).status, 403)
    assert.equal((await upload('preview', row('ART', 'BIO101'))).data.valid, false)
    const invalid = await upload('apply', `${valid}\n${row('ART', 'BIO102')}`)
    assert.equal(invalid.status, 400)
    assert.equal((await readLearning()).programs.length, 0)
    const applied = await upload('apply', valid)
    assert.equal(applied.status, 200)
    assert.deepEqual(applied.data.counts, preview.data.counts)
    const db = await readLearning()
    assert.equal(db.programs.length, 1)
    assert.equal(db.cohorts.length, 1)
    assert.equal(db.subjects.length, 1)
    assert.equal(db.teachingAssignments.length, 1)
    const again = await upload('apply', valid)
    assert.deepEqual(again.data.counts, { programs: 0, cohorts: 0, subjects: 0, assignments: 0 })
    assert.equal((await readLearning()).subjects.length, 1)
  } finally {
    await new Promise(resolve => server.close(resolve))
    process.chdir(previous)
    await rm(directory, { recursive: true, force: true })
  }
})
