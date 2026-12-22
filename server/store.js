import { randomBytes, randomUUID } from 'node:crypto'
import path from 'node:path'
import { createSqliteStore } from './sqlite-store.js'

const databasePath = path.resolve(process.env.DATABASE_PATH || 'server/data/quizora.db')
const initial = {
  quizzes: [],
  attempts: [],
  documents: [],
  jobs: [],
  admins: [],
  students: [],
  verificationChallenges: [],
  authSecret: '',
  settings: { geminiApiKey: '', geminiModel: '' },
  learning: null,
}

export const emptyLearning = () => ({
  departments: [], programs: [], cohorts: [], subjects: [], books: [], versions: [], curricula: [], nodes: [],
  teachingAssignments: [],
  sources: [], resources: [], questions: [], blueprints: [], enrollments: [],
  accounts: [], attempts: [], progress: [], preferences: [], tasks: [],
  reviews: [], flashcards: [], flashcardProgress: [], notes: [], bookmarks: [],
  jobs: [], audit: [],
})

export async function readLearning() {
  return database.readLearning()
}

export function updateLearning(fn) {
  return serializedUpdate(data => {
    data.learning = { ...emptyLearning(), ...(data.learning || {}) }
    return fn(data.learning, data)
  })
}

let writeChain = Promise.resolve()
const database = createSqliteStore(databasePath, initial, emptyLearning)
const readDatabase = () => database.read()

function serializedUpdate(fn) {
  const next = writeChain.then(() => database.update(fn))
  writeChain = next.catch(() => {})
  return next
}

export async function listQuizzes() {
  return database.listLegacy('quizzes')
}

export async function getQuiz(id) {
  return database.getLegacy('quizzes', id)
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
  return database.listLegacy('students')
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
  const attempt = await database.getLegacy('attempts', attemptId)
  return attempt?.quizId === quizId ? attempt : null
}

// Has this roll number or email already started / submitted this quiz?
export async function hasAttempted(quizId, { rollNumber = '', email = '' }) {
  const roll = String(rollNumber).trim().toLowerCase()
  const mail = String(email).trim().toLowerCase()
  return database.hasLegacyAttempt(quizId, roll, mail)
}

export async function listAllAttempts() {
  return database.listLegacy('attempts')
}

export async function listAttempts(quizId) {
  return database.listLegacy('attempts', 'quiz_id=?', [quizId])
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
  return database.getLegacy('documents', id)
}

export async function listDocuments() {
  return database.listLegacy('documents')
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
  return database.getLegacy('jobs', id)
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
  return database.listLegacy('admins')
}

export async function findAdminByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase()
  return (await database.listLegacy('admins', 'email=?', [normalized]))[0] || null
}

export async function findAdminById(id) {
  return database.getLegacy('admins', id)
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
      role: ['department', 'hod', 'teacher'].includes(role) ? role : 'main',
      scope: ['department', 'hod', 'teacher'].includes(role) ? scope : null,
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

export function revokeAdminSessions(id) {
  return serializedUpdate(data => {
    const admin = (data.admins || []).find(row => row.id === id)
    if (!admin) return false
    admin.tokenVersion = (admin.tokenVersion || 0) + 1
    admin.updatedAt = new Date().toISOString()
    return true
  })
}

// Changes name / role / scopes / active, or password (passwordHash + salt).
// A password change or deactivation bumps tokenVersion, which signs the admin out everywhere.
export function updateAdmin(id, patch) {
  return serializedUpdate(data => {
    const admin = (data.admins || []).find(a => a.id === id)
    if (!admin) return null
    if (typeof patch.name === 'string' && patch.name.trim()) admin.name = patch.name.trim()
    if (patch.role) admin.role = ['department', 'hod', 'teacher'].includes(patch.role) ? patch.role : 'main'
    if (patch.scope && typeof patch.scope === 'object') {
      admin.scope = admin.role !== 'main' ? patch.scope : null
      delete admin.scopes // older "scope lines" format
    }
    if (admin.role === 'main') {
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
