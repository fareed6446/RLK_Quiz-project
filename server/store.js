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

export function addAdmin({ name, email, passwordHash, salt }) {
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
      role: 'admin',
      createdAt: new Date().toISOString(),
    }
    data.admins = [admin, ...admins]
    return admin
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
