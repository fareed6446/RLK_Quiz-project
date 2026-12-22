import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { jsPDF } from 'jspdf'

test('admin assigns HOD, HOD owns programs, and teachers upload only within their department', async () => {
  const previous = process.cwd(), directory = await mkdtemp(path.join(os.tmpdir(), 'rlkg-departments-'))
  process.chdir(directory)
  const { addAdmin, readLearning } = await import('../server/store.js')
  const { hashPassword } = await import('../server/auth.js')
  const { createApiApp } = await import('../server/app.js')
  const password = 'test-password-123'
  const main = await addAdmin({ name: 'Main', email: 'main@example.test', ...hashPassword(password) })
  const scope = code => ({ departments: [code], sessions: [], semesters: [], sections: [] })
  const hod = await addAdmin({ name: 'HOD', email: 'hod@example.test', role: 'hod', scope: scope('SCI'), ...hashPassword(password) })
  const teacher = await addAdmin({ name: 'Teacher', email: 'teacher@example.test', role: 'teacher', scope: scope('SCI'), ...hashPassword(password) })
  const outsider = await addAdmin({ name: 'Other Teacher', email: 'other@example.test', role: 'teacher', scope: scope('ART'), ...hashPassword(password) })
  const app = await createApiApp({ SECRET_KEY: 'test-department-secret', LEARNING_ENABLED: 'true', NODE_ENV: 'test' })
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const call = async (route, method = 'GET', body, token = '') => {
    const response = await fetch(`${origin}/api/learning${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }) }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) })
    return { status: response.status, data: await response.json().catch(() => null) }
  }
  try {
    const login = async email => (await call('/auth/login', 'POST', { email, password })).data.token
    const [mainToken, hodToken, teacherToken, outsiderToken] = await Promise.all([login(main.email), login(hod.email), login(teacher.email), login(outsider.email)])
    const createStaff = async role => {
      const response = await fetch(`${origin}/api/admins`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mainToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'New Faculty', email: `new-${role}@example.test`, password, role, scope: scope('SCI') }),
      })
      return { status: response.status, data: await response.json() }
    }
    assert.equal((await createStaff('unexpected-role')).status, 400)
    const newTeacher = await createStaff('teacher')
    assert.equal(newTeacher.status, 201)
    assert.equal(newTeacher.data.role, 'teacher')
    assert.deepEqual(newTeacher.data.scope.departments, ['SCI'])
    const science = await call('/departments', 'POST', { name: 'Science', code: 'SCI' }, mainToken)
    const arts = await call('/departments', 'POST', { name: 'Arts', code: 'ART' }, mainToken)
    assert.equal(science.status, 201)
    assert.equal(arts.status, 201)
    assert.equal((await call('/departments', 'POST', { name: 'Duplicate', code: 'SCI' }, mainToken)).status, 409)
    assert.equal((await call('/departments', 'POST', { name: 'Other', code: 'OTH' }, hodToken)).status, 403)
    assert.equal((await call(`/departments/${science.data.id}`, 'PATCH', { revision: 0, hodAdminId: teacher.id }, mainToken)).status, 400)
    assert.equal((await call(`/departments/${science.data.id}`, 'PATCH', { revision: 0, hodAdminId: hod.id }, mainToken)).status, 200)
    assert.deepEqual((await call('/departments', 'GET', undefined, hodToken)).data.map(row => row.id), [science.data.id])
    assert.deepEqual((await call('/departments', 'GET', undefined, teacherToken)).data.map(row => row.id), [science.data.id])
    const program = await call('/programs', 'POST', { departmentId: science.data.id, name: 'Biology', code: 'BIO' }, hodToken)
    assert.equal(program.status, 201)
    assert.equal((await call('/programs', 'POST', { departmentId: arts.data.id, name: 'Wrong', code: 'WRONG' }, hodToken)).status, 403)
    assert.equal((await call('/programs', 'POST', { departmentId: science.data.id, name: 'Wrong', code: 'WRONG' }, teacherToken)).status, 403)
    assert.deepEqual((await call('/programs', 'GET', undefined, teacherToken)).data.map(row => row.id), [program.data.id])
    assert.deepEqual((await call('/programs', 'GET', undefined, outsiderToken)).data, [])
    const pdf = new jsPDF()
    pdf.text('Chapter 1', 20, 20)
    pdf.text('A cell has a membrane and cytoplasm.', 20, 35)
    const bytes = Buffer.from(pdf.output('arraybuffer'))
    const uploadPath = id => `/books/intake?${new URLSearchParams({ programId: id, title: 'Biology Reader', fileName: 'biology.pdf', rightsStatus: 'AUTHORIZED' })}`
    assert.equal((await call(uploadPath(program.data.id), 'POST', bytes, hodToken)).status, 403)
    assert.equal((await call(uploadPath(program.data.id), 'POST', bytes, outsiderToken)).status, 403)
    const uploaded = await call(uploadPath(program.data.id), 'POST', bytes, teacherToken)
    assert.equal(uploaded.status, 202)
    assert.equal((await call(`/books/${uploaded.data.bookId}/publish`, 'POST', {}, teacherToken)).status, 403)
    assert.equal((await call(`/books/${uploaded.data.bookId}/unpublish`, 'POST', {}, hodToken)).status, 403)
    assert.equal((await call('/books', 'GET', undefined, teacherToken)).data.items.some(row => row.id === uploaded.data.bookId), true)
    assert.equal((await call('/books', 'GET', undefined, hodToken)).data.items.some(row => row.id === uploaded.data.bookId), true)
    assert.equal((await call('/books', 'GET', undefined, outsiderToken)).data.items.length, 0)
    const db = await readLearning()
    assert.equal(db.books.find(row => row.id === uploaded.data.bookId).createdBy, teacher.id)
  } finally {
    await new Promise(resolve => server.close(resolve))
    process.chdir(previous)
    await rm(directory, { recursive: true, force: true })
  }
})
