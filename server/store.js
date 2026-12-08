import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import path from 'node:path'

const dataDirectory = path.resolve('server/data')
const databasePath = path.join(dataDirectory, 'quizora.json')
const initial = {
  quizzes: [],
  attempts: [],
  documents: [],
  jobs: [],
  admins: [],
  students: [],
  academicValues: { departments: [], sessions: [], semesters: [], sections: [] },
  verificationChallenges: [],
  authSecret: '',
  settings: { geminiApiKey: '', geminiModel: '' },
}

let writeChain = Promise.resolve()

async function readDatabase() {
  await mkdir(dataDirectory, { recursive: true })
  try {
    return { ...structuredClone(initial), ...JSON.parse(await readFile(databasePath, 'utf8')) }
  } catch {
    return structuredClone(initial)
  }
}

async function writeDatabase(data) {
  await mkdir(dataDirectory, { recursive: true })
  const payload = JSON.stringify(data, null, 2)
  const temporary = `${databasePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, payload, 'utf8')
    const delays = [25, 50, 100, 150]
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        await rename(temporary, databasePath)
        return
      } catch (error) {
        const retryable = error?.code === 'EPERM' || error?.code === 'EBUSY' || error?.code === 'EACCES'
        if (!retryable || attempt === delays.length) {
          if (retryable) {
            await writeFile(databasePath, payload, 'utf8')
            return
          }
          throw error
        }
        await new Promise(resolve => setTimeout(resolve, delays[attempt]))
      }
    }
  } finally {
    await unlink(temporary).catch(() => {})
  }
}

function serializedUpdate(fn) {
  const next = writeChain.then(async () => {
    const data = await readDatabase()
    const result = await fn(data)
    await writeDatabase(data)
    return result
  })
  writeChain = next.catch(() => {})
  return next
}

export async function listQuizzes() {
  return (await readDatabase()).quizzes
}

export async function getQuiz(id) {
  return (await readDatabase()).quizzes.find(quiz => quiz.id === id) || null
}

export function saveQuiz(input) {
  return serializedUpdate(data => {
    const index = data.quizzes.findIndex(quiz => quiz.id === input.id)
    const quiz = { ...input, id: input.id || randomUUID(), updatedAt: new Date().toISOString() }
    if (index < 0) {
      data.quizzes.unshift({ ...quiz, createdAt: quiz.createdAt || quiz.updatedAt })
      return data.quizzes[0]
    }
    data.quizzes[index] = { ...data.quizzes[index], ...quiz }
    return data.quizzes[index]
  })
}

// Deletes the quiz together with its attempts (results) and pending email codes.
export function deleteQuiz(id) {
  return serializedUpdate(data => {
    const before = data.quizzes.length
    data.quizzes = data.quizzes.filter(quiz => quiz.id !== id)
    const attemptsBefore = (data.attempts || []).length
    data.attempts = (data.attempts || []).filter(attempt => attempt.quizId !== id)
    data.verificationChallenges = (data.verificationChallenges || []).filter(challenge => challenge.quizId !== id)
    return { deleted: data.quizzes.length < before, attemptsRemoved: attemptsBefore - data.attempts.length }
  })
}

export function addAttempt(quizId, attempt) {
  return serializedUpdate(data => {
    const saved = {
      ...attempt,
      id: attempt.id || randomUUID(),
      quizId,
      completedAt: attempt.completedAt || new Date().toISOString(),
    }
    data.attempts.unshift(saved)
    return saved
  })
}

export function claimAttempt(quizId, attempt) {
  return serializedUpdate(data => {
    data.students = data.students || []
    data.verificationChallenges = data.verificationChallenges || []
    const token = String(attempt.verificationToken || '')
    const challengeIndex = data.verificationChallenges.findIndex(item => item.token === token)
    const challenge = challengeIndex >= 0 ? data.verificationChallenges[challengeIndex] : null
    if (!challenge || challenge.quizId !== quizId || !challenge.verifiedAt || challenge.claimedAt || Date.now() > challenge.expiresAt) {
      return { conflict: true, reason: 'Student verification is required before starting this quiz.' }
    }
    const student = data.students.find(item => item.id === challenge.studentId && item.active !== false)
    if (!student) return { conflict: true, reason: 'Student record is no longer active.' }

    const email = String(student.email || '').trim().toLowerCase()
    const roll = String(student.rollNumber || '').trim().toLowerCase()
    const existing = data.attempts.find(
      item => item.quizId === quizId
        && (item.studentId === student.id
          || String(item.email || '').trim().toLowerCase() === email
          || String(item.rollNumber || '').trim().toLowerCase() === roll),
    )
    if (existing) return { conflict: true, attempt: existing }

    const startedAt = attempt.startedAt || new Date().toISOString()
    data.verificationChallenges[challengeIndex].claimedAt = Date.now()
    const saved = {
      ...student,
      id: attempt.id || randomUUID(),
      quizId,
      studentId: student.id,
      rollNumber: student.rollNumber,
      email,
      answers: attempt.answers || {},
      questionOrder: Array.isArray(attempt.questionOrder) ? attempt.questionOrder : [],
      optionOrder: attempt.optionOrder && typeof attempt.optionOrder === 'object' ? attempt.optionOrder : {},
      status: 'in_progress',
      startedAt,
      completedAt: null,
      // Lets this student re-open their own result later (e.g. once answers are released).
      resultToken: randomUUID(),
    }
    data.attempts.unshift(saved)
    return { conflict: false, attempt: saved }
  })
}

export async function listStudents() {
  return (await readDatabase()).students || []
}

const ACADEMIC_FIELDS = ['departments', 'sessions', 'semesters', 'sections']
const STUDENT_FIELDS = { departments: 'department', sessions: 'session', semesters: 'semester', sections: 'section' }

function cleanAcademicValue(value) {
  return String(value || '').trim().replace(/\s+/g, ' ')
}

function academicValuesFromStudents(students, field) {
  const studentField = STUDENT_FIELDS[field]
  return [...new Set(students.map(student => cleanAcademicValue(student[studentField])).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export async function listAcademicValues() {
  const data = await readDatabase()
  const students = data.students || []
  const saved = data.academicValues || {}
  return Object.fromEntries(ACADEMIC_FIELDS.map(field => [
    field,
    [...new Set([...(saved[field] || []), ...academicValuesFromStudents(students, field)])]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  ]))
}

export function updateAcademicValue(field, from, to) {
  return serializedUpdate(data => {
    if (!ACADEMIC_FIELDS.includes(field)) throw new Error('Invalid academic field.')
    const oldValue = cleanAcademicValue(from)
    const newValue = cleanAcademicValue(to)
    if (!oldValue || !newValue) throw new Error('Both the current and new values are required.')
    const studentField = STUDENT_FIELDS[field]
    const studentsUsingValue = (data.students || []).filter(student => cleanAcademicValue(student[studentField]).toLowerCase() === oldValue.toLowerCase())
    for (const student of studentsUsingValue) student[studentField] = newValue
    const replaceInAudience = audience => {
      if (!audience || !Array.isArray(audience[field])) return
      audience[field] = audience[field].map(value => cleanAcademicValue(value).toLowerCase() === oldValue.toLowerCase() ? newValue : value)
    }
    for (const quiz of data.quizzes || []) replaceInAudience(quiz.audience)
    for (const admin of data.admins || []) replaceInAudience(admin.scope)
    data.academicValues = data.academicValues || {}
    data.academicValues[field] = [...new Set([...(data.academicValues[field] || []).filter(value => value.toLowerCase() !== oldValue.toLowerCase()), newValue])]
    return { value: newValue, updatedStudents: studentsUsingValue.length }
  })
}

export function deleteAcademicValue(field, value) {
  return serializedUpdate(data => {
    if (!ACADEMIC_FIELDS.includes(field)) throw new Error('Invalid academic field.')
    const cleanValue = cleanAcademicValue(value)
    const studentField = STUDENT_FIELDS[field]
    const inUse = (data.students || []).some(student => cleanAcademicValue(student[studentField]).toLowerCase() === cleanValue.toLowerCase())
    if (inUse) {
      const error = new Error('This value is still used by one or more students. Update those students before deleting it.')
      error.status = 409
      throw error
    }
    data.academicValues = data.academicValues || {}
    data.academicValues[field] = (data.academicValues[field] || []).filter(item => item.toLowerCase() !== cleanValue.toLowerCase())
    return { deleted: true }
  })
}

function cleanStudent(input) {
  return {
    rollNumber: String(input.rollNumber || '').trim().toLowerCase(),
    name: String(input.name || '').trim(),
    email: String(input.email || '').trim().toLowerCase(),
    section: String(input.section || '').trim(),
    department: String(input.department || '').trim(),
    session: String(input.session || '').trim(),
    semester: String(input.semester || '').trim(),
  }
}

// Adds a student, or updates the existing student with the same roll number.
function upsertStudent(data, input) {
  const clean = cleanStudent(input)
  if (!clean.rollNumber || !clean.email || !clean.name || !clean.department || !clean.session || !clean.semester) {
    throw new Error('Roll number, name, email, department, session, and semester are required.')
  }
  const now = new Date().toISOString()
  const index = data.students.findIndex(item => item.rollNumber === clean.rollNumber)
  if (index < 0) {
    const student = { id: randomUUID(), ...clean, active: input.active !== false, createdAt: now, updatedAt: now }
    data.students.unshift(student)
    return { student, created: true }
  }
  const current = data.students[index]
  const student = {
    ...current,
    ...clean,
    active: input.active === undefined ? current.active !== false : input.active !== false,
    updatedAt: now,
  }
  data.students[index] = student
  return { student, created: false }
}

export function saveStudent(input) {
  return serializedUpdate(data => {
    data.students = data.students || []
    return upsertStudent(data, input).student
  })
}

// Bulk import in one write. Existing roll numbers are updated (their Active status is kept).
export function importStudents(records) {
  return serializedUpdate(data => {
    data.students = data.students || []
    let added = 0
    let updated = 0
    for (const record of records) {
      const { created } = upsertStudent(data, { ...record, active: undefined })
      if (created) added += 1
      else updated += 1
    }
    return { added, updated, total: data.students.length }
  })
}

export function setStudentActive(id, active) {
  return serializedUpdate(data => {
    const student = (data.students || []).find(item => item.id === id)
    if (!student) return null
    student.active = Boolean(active)
    student.updatedAt = new Date().toISOString()
    return student
  })
}

// Edits one student's details by id. Roll number and email must stay unique.
export function updateStudent(id, input) {
  return serializedUpdate(data => {
    const students = data.students || []
    const index = students.findIndex(item => item.id === id)
    if (index < 0) return null
    const clean = cleanStudent(input)
    if (!clean.rollNumber || !clean.email || !clean.name || !clean.department || !clean.session || !clean.semester) {
      throw new Error('Roll number, name, email, department, session, and semester are required.')
    }
    if (students.some(item => item.id !== id && item.rollNumber === clean.rollNumber)) {
      throw new Error('Another student already has this roll number.')
    }
    if (students.some(item => item.id !== id && String(item.email || '').toLowerCase() === clean.email)) {
      throw new Error('Another student already uses this email.')
    }
    const current = students[index]
    const { walkIn, joinedViaQuizId, ...rest } = current
    const student = { ...rest, ...clean, updatedAt: new Date().toISOString() }
    students[index] = student
    return student
  })
}

// Removes a student from the directory. Their past exam results are kept.
export function deleteStudent(id) {
  return serializedUpdate(data => {
    const before = (data.students || []).length
    data.students = (data.students || []).filter(item => item.id !== id)
    return data.students.length < before
  })
}

export function createVerificationChallenge(input) {
  return serializedUpdate(data => {
    const token = randomUUID()
    const challenge = {
      token,
      quizId: input.quizId,
      studentId: input.studentId || null,
      // Walk-in (open-for-all) students: details are saved to the directory only after the code is verified.
      pendingStudent: input.pendingStudent || null,
      codeHash: input.codeHash,
      expiresAt: input.expiresAt,
      attempts: 0,
      createdAt: new Date().toISOString(),
    }
    data.verificationChallenges = (data.verificationChallenges || [])
      .filter(item => item.expiresAt > Date.now() && !item.claimedAt)
      .concat(challenge)
    return challenge
  })
}

export function verifyVerificationChallenge(token, codeHash) {
  return serializedUpdate(data => {
    data.verificationChallenges = data.verificationChallenges || []
    const index = data.verificationChallenges.findIndex(item => item.token === token)
    if (index < 0) return { ok: false, reason: 'Verification code expired or is invalid.' }
    const challenge = data.verificationChallenges[index]
    if (challenge.claimedAt || Date.now() > challenge.expiresAt || challenge.attempts >= 5) {
      return { ok: false, reason: 'Verification code expired or is invalid.' }
    }
    challenge.attempts += 1
    if (challenge.codeHash !== codeHash) return { ok: false, reason: 'Incorrect verification code.' }
    if (challenge.pendingStudent && !challenge.studentId) {
      data.students = data.students || []
      const pending = challenge.pendingStudent
      const existing = data.students.find(item => item.rollNumber === pending.rollNumber)
      const emailOwner = data.students.find(item => String(item.email || '').toLowerCase() === pending.email && item.rollNumber !== pending.rollNumber)
      if (emailOwner) return { ok: false, reason: 'This email is already registered to another student.' }
      if (existing && String(existing.email || '').toLowerCase() !== pending.email) {
        return { ok: false, reason: 'This roll number has just been registered with a different email. Enter your roll number again.' }
      }
      if (existing) {
        challenge.studentId = existing.id
      } else {
        const now = new Date().toISOString()
        const student = { id: randomUUID(), ...pending, active: true, walkIn: true, joinedViaQuizId: challenge.quizId, createdAt: now, updatedAt: now }
        data.students.unshift(student)
        challenge.studentId = student.id
      }
    }
    challenge.verifiedAt = Date.now()
    const student = data.students.find(item => item.id === challenge.studentId && item.active !== false)
    return student ? { ok: true, student } : { ok: false, reason: 'Student record is no longer active.' }
  })
}

export function completeAttempt(quizId, attemptId, patch) {
  return serializedUpdate(data => {
    const index = data.attempts.findIndex(item => item.quizId === quizId && item.id === attemptId)
    if (index < 0) return null

    const current = data.attempts[index]
    if (current.status && current.status !== 'in_progress') {
      return { conflict: true, attempt: current }
    }

    const status = patch.status === 'terminated' ? 'terminated' : 'submitted'
    const saved = {
      ...current,
      ...patch,
      id: current.id,
      quizId,
      // Identity fields always come from the server record, never from the submitted copy.
      email: current.email,
      rollNumber: current.rollNumber,
      studentId: current.studentId,
      name: current.name,
      department: current.department,
      session: current.session,
      semester: current.semester,
      section: current.section,
      resultToken: current.resultToken,
      questionOrder: current.questionOrder,
      optionOrder: current.optionOrder,
      startedAt: current.startedAt,
      status,
      completedAt: patch.completedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    data.attempts[index] = saved
    return { conflict: false, attempt: saved }
  })
}

export async function findAttempt(quizId, attemptId) {
  return ((await readDatabase()).attempts || []).find(item => item.quizId === quizId && item.id === attemptId) || null
}

// Has this roll number or email already started / submitted this quiz?
export async function hasAttempted(quizId, { rollNumber = '', email = '' }) {
  const roll = String(rollNumber).trim().toLowerCase()
  const mail = String(email).trim().toLowerCase()
  return ((await readDatabase()).attempts || []).some(
    item => item.quizId === quizId
      && ((roll && String(item.rollNumber || '').toLowerCase() === roll) || (mail && String(item.email || '').toLowerCase() === mail)),
  )
}

export async function listAllAttempts() {
  return (await readDatabase()).attempts || []
}

export async function listAttempts(quizId) {
  return (await readDatabase()).attempts.filter(attempt => attempt.quizId === quizId)
}

export function updateAttempt(quizId, attemptId, patch) {
  return serializedUpdate(data => {
    const index = data.attempts.findIndex(attempt => attempt.quizId === quizId && attempt.id === attemptId)
    if (index < 0) return null
    data.attempts[index] = { ...data.attempts[index], ...patch, updatedAt: new Date().toISOString() }
    return data.attempts[index]
  })
}

export async function getDocument(id) {
  return (await readDatabase()).documents.find(document => document.id === id) || null
}

export async function listDocuments() {
  return (await readDatabase()).documents
}

export function saveDocument(input) {
  return serializedUpdate(data => {
    const index = data.documents.findIndex(document => document.id === input.id)
    const document = { ...input, updatedAt: new Date().toISOString() }
    if (index < 0) data.documents.unshift(document)
    else data.documents[index] = { ...data.documents[index], ...document }
    return document
  })
}

export async function getJob(id) {
  return (await readDatabase()).jobs.find(job => job.id === id) || null
}

export function saveJob(input) {
  return serializedUpdate(data => {
    const index = data.jobs.findIndex(job => job.id === input.id)
    const job = { ...input, updatedAt: new Date().toISOString() }
    if (index < 0) data.jobs.unshift(job)
    else data.jobs[index] = { ...data.jobs[index], ...job }
    return job
  })
}

export async function listAdmins() {
  return (await readDatabase()).admins || []
}

export async function findAdminByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase()
  return ((await readDatabase()).admins || []).find(a => a.email.toLowerCase() === normalized) || null
}

export async function findAdminById(id) {
  return ((await readDatabase()).admins || []).find(a => a.id === id) || null
}

export function addAdmin({ name, email, passwordHash, salt, role = 'main', scope = null, createdBy = null }) {
  return serializedUpdate(data => {
    const admins = data.admins || []
    const normalized = String(email || '').trim().toLowerCase()
    if (admins.some(a => a.email.toLowerCase() === normalized)) {
      throw new Error('An admin account with this email already exists.')
    }
    const admin = {
      id: randomUUID(),
      name: String(name || '').trim(),
      email: normalized,
      passwordHash,
      salt,
      role: role === 'department' ? 'department' : 'main',
      scope: role === 'department' ? scope : null,
      active: true,
      createdBy,
      createdAt: new Date().toISOString(),
    }
    data.admins = [admin, ...admins]
    return admin
  })
}

export function updateAdminPassword(email, { passwordHash, salt }) {
  return serializedUpdate(data => {
    const normalized = String(email || '').trim().toLowerCase()
    const admin = (data.admins || []).find(a => a.email.toLowerCase() === normalized)
    if (!admin) throw new Error(`No admin account found for ${normalized}.`)
    admin.passwordHash = passwordHash
    admin.salt = salt
    admin.tokenVersion = (admin.tokenVersion || 0) + 1
    admin.updatedAt = new Date().toISOString()
    return admin
  })
}

// Changes name / role / scopes / active, or password (passwordHash + salt).
// A password change or deactivation bumps tokenVersion, which signs the admin out everywhere.
export function updateAdmin(id, patch) {
  return serializedUpdate(data => {
    const admin = (data.admins || []).find(a => a.id === id)
    if (!admin) return null
    if (typeof patch.name === 'string' && patch.name.trim()) admin.name = patch.name.trim()
    if (patch.role) admin.role = patch.role === 'department' ? 'department' : 'main'
    if (patch.scope && typeof patch.scope === 'object') {
      admin.scope = admin.role === 'department' ? patch.scope : null
      delete admin.scopes // older "scope lines" format
    }
    if (admin.role !== 'department') {
      admin.scope = null
      delete admin.scopes
    }
    if (typeof patch.active === 'boolean' && patch.active !== (admin.active !== false)) {
      admin.active = patch.active
      admin.tokenVersion = (admin.tokenVersion || 0) + 1
    }
    if (patch.passwordHash && patch.salt) {
      admin.passwordHash = patch.passwordHash
      admin.salt = patch.salt
      admin.tokenVersion = (admin.tokenVersion || 0) + 1
    }
    admin.updatedAt = new Date().toISOString()
    return admin
  })
}

export function removeAdmin(email) {
  return serializedUpdate(data => {
    const normalized = String(email || '').trim().toLowerCase()
    const before = (data.admins || []).length
    data.admins = (data.admins || []).filter(a => a.email.toLowerCase() !== normalized)
    if (data.admins.length === before) throw new Error(`No admin account found for ${normalized}.`)
    return true
  })
}

export function getOrCreateAuthSecret() {
  return serializedUpdate(data => {
    if (!data.authSecret) {
      data.authSecret = randomBytes(32).toString('hex')
    }
    return data.authSecret
  })
}

export async function getSettings() {
  return (await readDatabase()).settings || { geminiApiKey: '', geminiModel: '' }
}

export function saveSettings(patch) {
  return serializedUpdate(data => {
    const current = data.settings || { geminiApiKey: '', geminiModel: '' }
    data.settings = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    return data.settings
  })
}
