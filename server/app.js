import cors from 'cors'
import express from 'express'
import Busboy from 'busboy'
import { createHash, randomInt } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import {
  addAdmin,
  claimAttempt,
  completeAttempt,
  deleteQuiz,
  findAdminByEmail,
  findAdminById,
  findAttempt,
  hasAttempted,
  listAdmins,
  updateAdmin,
  getDocument,
  getJob,
  getQuiz,
  getSettings,
  importStudents,
  listAllAttempts,
  listAttempts,
  listDocuments,
  listStudents,
  saveStudent,
  createVerificationChallenge,
  verifyVerificationChallenge,
  listQuizzes,
  saveQuiz,
  saveSettings,
  setStudentActive,
  updateAttempt, updateStudent, deleteStudent, saveAttemptProgress, findStudent, studentFieldOptions } from './store.js'
import { parseStudentFile } from './studentImport.js'
import { createResultPdf } from './pdf/serverPdf.js'
import { logEvent } from './log.js'
import { createQueue } from './queue.js'
import { createAuthService, hashPassword, publicAdmin, verifyPassword } from './auth.js'
import {
  adminScope,
  audienceIsEmpty,
  audienceWithinScope,
  canAccessQuiz,
  isMainAdmin,
  normalizeScopeInput,
  studentInScope,
  studentMatchesAudience,
} from './scope.js'
import { sendAttemptResultEmail, sendStudentVerificationEmail } from './email.js'
import { createGeminiService, evaluateQuizAttempt } from './pipeline/gemini.js'
import { createDocumentJob, runQuestionPipeline } from './pipeline/processor.js'

// What a student may see of their attempt. Correct answers, explanations and model answers
// are released only after the exam session has ended, so they can't be passed to classmates mid-exam.
function studentResultView(quiz, attempt) {
  const released = quiz.status === 'ended'
  const { resultToken, questionStartedAt, currentIndex, resumeCount, progressSavedAt, ...rest } = attempt
  const answers = attempt.answers || {}
  const grades = new Map((attempt.writtenGrading || []).map(item => [item.questionId, item]))
  // Marks per question (shows right / wrong without revealing the correct option while the exam is live).
  const questionMarks = (quiz.questions || []).map(q => {
    const max = Number(q.marks) || (q.type === 'written' ? 3 : 1)
    if (q.type === 'mcq') {
      const isCorrect = answers[q.id] != null && answers[q.id] === q.correct
      return { id: q.id, max, earned: isCorrect ? max : 0, isCorrect }
    }
    if (attempt.gradingStatus === 'pending') return { id: q.id, max, earned: null, pending: true }
    const similarity = grades.get(q.id)?.similarity ?? 0
    return { id: q.id, max, earned: Math.round(((similarity / 100) * max) * 10) / 10, similarity }
  })
  const view = {
    ...rest,
    quizTitle: quiz.title || '',
    quizStatus: quiz.status,
    answersReleased: released,
    questionMarks,
  }
  if (released) {
    view.questionKey = (quiz.questions || []).map(q => ({
      id: q.id,
      correct: q.correct,
      explanation: q.explanation,
      referenceAnswer: q.referenceAnswer,
      keyConcepts: q.keyConcepts,
    }))
  } else {
    view.writtenGrading = (attempt.writtenGrading || []).map(({ referenceAnswer, missingConcepts, ...grade }) => grade)
  }
  return view
}

function sanitizeQuizForStudent(quiz) {
  // The question pool, selections and blueprint are admin-only: never send them to students.
  const { pool, poolSelected, poolStatus, blueprint, ...publicQuiz } = quiz
  return {
    ...publicQuiz,
    audience: quiz.audience || {},
    questions: (quiz.questions || []).map(
      ({ correct, explanation, referenceAnswer, keyConcepts, guidanceHint, ...rest }) => rest,
    ),
  }
}

// Ignores capital letters and extra spaces: "computer  science " matches "Computer Science".
// A launched quiz must name at least one department, session and semester.
function normalizeAudienceForLaunch(audience = {}) {
  const has = (plural, single) => (Array.isArray(audience[plural]) ? audience[plural].length > 0 : Boolean(String(audience[single] || '').trim()))
  return has('departments', 'department') && has('sessions', 'session') && has('semesters', 'semester')
}

function audienceMatches(quiz, student) {
  return studentMatchesAudience(quiz.audience, student)
}

// "ali.khan@gmail.com" -> "al***@gmail.com"
function maskEmail(email) {
  const [user = '', domain = ''] = String(email || '').split('@')
  if (!domain) return '***'
  return `${user.slice(0, Math.min(2, user.length))}***@${domain}`
}

// Shown before the student has proved they own the email (lookup / code request).
function maskedStudent(student) {
  return { ...publicStudent(student), email: maskEmail(student.email) }
}

// Code-email limits per 10 minutes. The per-roll and per-email limits stop abuse of one student;
// the per-address limit is high because a whole campus shares one public address on Wi-Fi.
const CODE_WINDOW_MS = 10 * 60 * 1000
const CODE_LIMIT_PER_ROLL = Number(process.env.CODE_LIMIT_PER_ROLL) || 3
const CODE_LIMIT_PER_EMAIL = Number(process.env.CODE_LIMIT_PER_EMAIL) || 3
const CODE_LIMIT_PER_IP = Number(process.env.CODE_LIMIT_PER_IP) || 2000
const codeRequests = new Map()
function allowCodeRequest(key, limit) {
  const now = Date.now()
  const recent = (codeRequests.get(key) || []).filter(time => now - time < CODE_WINDOW_MS)
  if (recent.length >= limit) {
    codeRequests.set(key, recent)
    return Math.ceil((CODE_WINDOW_MS - (now - recent[0])) / 60000)
  }
  recent.push(now)
  codeRequests.set(key, recent)
  if (codeRequests.size > 5000) {
    for (const [mapKey, times] of codeRequests) {
      if (!times.some(time => now - time < CODE_WINDOW_MS)) codeRequests.delete(mapKey)
    }
  }
  return 0
}

function publicStudent(student) {
  return {
    id: student.id,
    rollNumber: student.rollNumber,
    name: student.name,
    email: student.email,
    section: student.section || '',
    department: student.department,
    session: student.session,
    semester: student.semester,
  }
}

function hashVerificationCode(code) {
  return createHash('sha256').update(String(code)).digest('hex')
}

function shuffledQuestionIds(questions = []) {
  const ids = questions.map(question => question.id)
  for (let index = ids.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1)
    ;[ids[index], ids[swapIndex]] = [ids[swapIndex], ids[index]]
  }
  return ids
}

// Per student: a random order of each MCQ's options (as indices). Grading compares answer text, so it is unaffected.
function shuffledOptionOrders(questions = []) {
  const orders = {}
  for (const question of questions) {
    if (question.type !== 'mcq' || !Array.isArray(question.options)) continue
    const order = question.options.map((_, index) => index)
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(index + 1)
      ;[order[index], order[swapIndex]] = [order[swapIndex], order[index]]
    }
    orders[question.id] = order
  }
  return orders
}

function parseUpload(request, uploadDirectory) {
  return new Promise((resolve, reject) => {
    const parser = Busboy({ headers: request.headers, limits: { fileSize: 30 * 1024 * 1024, fieldSize: 50 * 1024 * 1024 } })
    const files = []
    let extractedText = ''
    let clientTopics = null
    let streamError
    let pending = 0
    let parserClosed = false

    const finish = () => {
      if (!parserClosed || pending > 0) return
      if (streamError) {
        files.forEach(item => unlink(item.path).catch(() => {}))
        reject(streamError)
      } else if (files.length) {
        resolve({ files, file: files[0], extractedText, clientTopics })
      } else {
        reject(new Error('No study material was uploaded.'))
      }
    }

    parser.on('field', (fieldName, value) => {
      if (fieldName === 'extractedText') extractedText = String(value || '')
      if (fieldName === 'topics') {
        try {
          clientTopics = JSON.parse(value)
        } catch {
          clientTopics = null
        }
      }
    })

    parser.on('file', (fieldName, stream, info) => {
      pending += 1
      const safeName = `${Date.now()}-${info.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`
      const destination = path.join(uploadDirectory, safeName)
      const output = createWriteStream(destination)
      let size = 0
      stream.on('data', chunk => { size += chunk.length })
      stream.on('limit', () => {
        streamError = new Error('Uploaded file exceeds the 30 MB limit.')
        stream.unpipe(output)
        output.destroy()
      })
      stream.pipe(output)
      output.on('close', () => {
        const file = { path: destination, originalname: info.filename, mimetype: info.mimeType, size }
        files.push(file)
        pending -= 1
        finish()
      })
    })

    parser.on('error', reject)
    parser.on('close', () => { parserClosed = true; finish() })
    request.pipe(parser)
  })
}

export async function createApiApp(env = process.env) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  const uploadDirectory = path.resolve(env.STORAGE_PATH || 'server/uploads')
  await mkdir(uploadDirectory, { recursive: true })

  const authService = createAuthService(env.SECRET_KEY)
  const envDefaultKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY || ''
  const envDefaultModel = env.GEMINI_MODEL || 'gemini-3.8-flash'

  function maskKey(key) {
    const k = String(key || '').trim()
    if (!k) return ''
    if (k.length <= 10) return '••••••••'
    return `${k.slice(0, 6)}••••••${k.slice(-4)}`
  }

  async function getActiveGemini() {
    const stored = await getSettings()
    const apiKey = String(stored.geminiApiKey || envDefaultKey || '').trim()
    const model = String(stored.geminiModel || envDefaultModel).trim() || envDefaultModel
    return {
      service: createGeminiService(apiKey, model),
      apiKey,
      model,
      source: stored.geminiApiKey ? 'custom' : envDefaultKey ? 'env' : 'none',
      hasEnvFallback: Boolean(envDefaultKey),
      updatedAt: stored.updatedAt || null,
    }
  }

  async function requireAdmin(request, response, next) {
    const user = await authService.authenticateHeaders(request.headers)
    if (!user) {
      return response.status(401).json({ message: 'Admin authentication required.' })
    }
    request.admin = user
    next()
  }

  function requireMain(request, response, next) {
    if (!isMainAdmin(request.admin)) {
      return response.status(403).json({ message: 'Only the main administrator can do this.' })
    }
    next()
  }

  // Loads the quiz and checks the signed-in admin may work with it (scope rules in scope.js).
  async function loadAccessibleQuiz(request, response) {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) {
      response.status(404).json({ message: 'Quiz not found.' })
      return null
    }
    if (!canAccessQuiz(request.admin, quiz)) {
      response.status(403).json({ message: 'This quiz is outside your assigned departments.' })
      return null
    }
    return quiz
  }

  function quizSummary(quiz, attempts) {
    const quizAttempts = attempts.filter(attempt => attempt.quizId === quiz.id)
    return {
      id: quiz.id,
      title: quiz.title || '',
      materialName: quiz.materialName || '',
      status: quiz.status || 'draft',
      audience: quiz.audience || {},
      openForAll: Boolean(quiz.openForAll),
      questionCount: (quiz.questions || []).length,
      attemptCount: quizAttempts.length,
      completedCount: quizAttempts.filter(attempt => attempt.status === 'completed' || attempt.status === 'graded').length,
      createdBy: quiz.createdBy || null,
      createdByName: quiz.createdByName || '',
      createdAt: quiz.createdAt,
      updatedAt: quiz.updatedAt,
      launchedAt: quiz.launchedAt || null,
      endedAt: quiz.endedAt || null,
    }
  }

  const allowedOrigins = String(env.CLIENT_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean)
  const corsOrigin = allowedOrigins.length ? allowedOrigins : env.NODE_ENV === 'production' ? false : true
  app.use(cors({ origin: corsOrigin }))
  app.use((_, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'SAMEORIGIN')
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    next()
  })
  const jsonParser = express.json({ limit: '50mb' })
  app.use((request, response, next) =>
    request.headers['content-type']?.startsWith('application/json') ? jsonParser(request, response, next) : next(),
  )

  app.get('/api/health', async (_, response) => {
    const active = await getActiveGemini()
    response.json({ ok: true, service: 'quizora-api', aiConfigured: active.service.configured, model: active.model })
  })

  // ── Admin Authentication ─────────────────────────────────────────────────
  app.get('/api/auth/status', async (request, response) => {
    response.json(await authService.getStatus(request.headers))
  })

  // Admin sign-up is disabled. Accounts are created on the server: node server/create-admin.js

  app.post('/api/auth/login', async (request, response) => {
    try {
      const result = await authService.login(request.body || {})
      response.json(result)
    } catch (error) {
      response.status(error.status || 401).json({ message: error.message })
    }
  })

  app.get('/api/auth/me', requireAdmin, (request, response) => {
    response.json({ user: request.admin })
  })

  app.post('/api/auth/logout', (_, response) => {
    response.json({ ok: true })
  })

  // ── Admin Settings ───────────────────────────────────────────────────────
  // ── Admin accounts (main admin only) ───────────────────────────
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  const MIN_PASSWORD = 8

  function readAdminInput(body, { requirePassword }) {
    const name = String(body?.name || '').trim()
    const email = String(body?.email || '').trim().toLowerCase()
    const password = String(body?.password || '')
    const role = body?.role === 'department' ? 'department' : 'main'
    const scope = normalizeScopeInput(body?.scope)
    if (body?.name !== undefined && name.length < 2) throw new Error('Please enter the full name.')
    if (body?.email !== undefined && !EMAIL_PATTERN.test(email)) throw new Error('Please enter a valid email address.')
    if (requirePassword && password.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`)
    if (role === 'department' && !scope.departments.length) throw new Error('A department admin needs at least one department in their scope.')
    return { name, email, password, role, scope: role === 'department' ? scope : null }
  }

  app.get('/api/admins', requireAdmin, requireMain, async (_, response) => {
    response.json((await listAdmins()).map(publicAdmin))
  })

  app.post('/api/admins', requireAdmin, requireMain, async (request, response) => {
    try {
      const input = readAdminInput(request.body, { requirePassword: true })
      if (await findAdminByEmail(input.email)) throw new Error('An admin account with this email already exists.')
      const admin = await addAdmin({ ...input, ...hashPassword(input.password), createdBy: request.admin.id })
      response.status(201).json(publicAdmin(admin))
    } catch (error) {
      response.status(400).json({ message: error.message })
    }
  })

  app.patch('/api/admins/:adminId', requireAdmin, requireMain, async (request, response) => {
    try {
      const target = await findAdminById(request.params.adminId)
      if (!target) return response.status(404).json({ message: 'Admin not found.' })
      const body = request.body || {}
      const role = body.role ? (body.role === 'department' ? 'department' : 'main') : target.role === 'department' ? 'department' : 'main'
      const scope = body.scope !== undefined ? normalizeScopeInput(body.scope) : adminScope(target)
      if (role === 'department' && !scope.departments.length) throw new Error('A department admin needs at least one department in their scope.')
      if (body.name !== undefined && String(body.name).trim().length < 2) throw new Error('Please enter the full name.')
      const isSelf = target.id === request.admin.id
      if (isSelf && (role === 'department' || body.active === false)) {
        throw new Error('You cannot remove your own main-admin access or deactivate yourself.')
      }
      const losingMain = target.role !== 'department' && (role === 'department' || body.active === false)
      if (losingMain) {
        const activeMains = (await listAdmins()).filter(a => a.role !== 'department' && a.active !== false)
        if (activeMains.length <= 1) throw new Error('At least one active main administrator must remain.')
      }
      const updated = await updateAdmin(target.id, {
        name: body.name,
        role,
        scope,
        active: typeof body.active === 'boolean' ? body.active : undefined,
      })
      response.json(publicAdmin(updated))
    } catch (error) {
      response.status(400).json({ message: error.message })
    }
  })

  app.post('/api/admins/:adminId/reset-password', requireAdmin, requireMain, async (request, response) => {
    const password = String(request.body?.password || '')
    if (password.length < MIN_PASSWORD) return response.status(400).json({ message: `Password must be at least ${MIN_PASSWORD} characters.` })
    const updated = await updateAdmin(request.params.adminId, hashPassword(password))
    if (!updated) return response.status(404).json({ message: 'Admin not found.' })
    response.json({ reset: true })
  })

  // Any admin: change own password (signs out other sessions; returns a fresh token).
  app.post('/api/auth/change-password', requireAdmin, async (request, response) => {
    const currentPassword = String(request.body?.currentPassword || '')
    const newPassword = String(request.body?.newPassword || '')
    const admin = await findAdminById(request.admin.id)
    if (!admin || !verifyPassword(currentPassword, admin.salt, admin.passwordHash)) {
      return response.status(400).json({ message: 'Current password is incorrect.' })
    }
    if (newPassword.length < MIN_PASSWORD) return response.status(400).json({ message: `New password must be at least ${MIN_PASSWORD} characters.` })
    await updateAdmin(admin.id, hashPassword(newPassword))
    response.json(await authService.login({ email: admin.email, password: newPassword }))
  })

  app.get('/api/settings', requireAdmin, async (_, response) => {
    const active = await getActiveGemini()
    response.json({
      ai: {
        configured: active.service.configured,
        source: active.source,
        maskedKey: maskKey(active.apiKey),
        model: active.model,
        envDefaultModel,
        hasEnvFallback: active.hasEnvFallback,
        updatedAt: active.updatedAt,
      },
    })
  })

  app.put('/api/settings/ai', requireAdmin, requireMain, async (request, response) => {
    const { apiKey, model, clearKey } = request.body || {}
    const patch = {}
    if (clearKey) {
      patch.geminiApiKey = ''
    } else if (typeof apiKey === 'string' && apiKey.trim()) {
      patch.geminiApiKey = apiKey.trim()
    }
    if (typeof model === 'string') {
      patch.geminiModel = model.trim()
    }
    await saveSettings(patch)
    const active = await getActiveGemini()
    response.json({
      ai: {
        configured: active.service.configured,
        source: active.source,
        maskedKey: maskKey(active.apiKey),
        model: active.model,
        envDefaultModel,
        hasEnvFallback: active.hasEnvFallback,
        updatedAt: active.updatedAt,
      },
    })
  })

  app.post('/api/settings/test-ai', requireAdmin, requireMain, async (request, response) => {
    const active = await getActiveGemini()
    const keyToTest = String(request.body?.apiKey || '').trim() || active.apiKey
    const modelToTest = String(request.body?.model || '').trim() || active.model
    if (!keyToTest) {
      return response.status(400).json({ ok: false, message: 'No API key provided or configured.' })
    }
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelToTest}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': keyToTest },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with OK' }] }] }),
        },
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        const msg = body?.error?.message || `Gemini returned HTTP ${res.status}`
        return response.status(200).json({ ok: false, status: res.status, message: msg })
      }
      response.json({ ok: true, model: modelToTest, message: `Connected to ${modelToTest} successfully.` })
    } catch (error) {
      response.status(200).json({ ok: false, message: error.message || 'Could not reach Gemini API.' })
    }
  })

  // ── Protected Admin Routes ───────────────────────────────────────────────
  app.use('/uploads', requireAdmin, express.static(uploadDirectory))

  app.get('/api/documents', requireAdmin, async (_, response) => response.json(await listDocuments()))
  app.get('/api/documents/:documentId', requireAdmin, async (request, response) => {
    const document = await getDocument(request.params.documentId)
    if (!document) return response.status(404).json({ message: 'Document not found.' })
    response.json(document)
  })
  app.get('/api/jobs/:jobId', requireAdmin, async (request, response) => {
    const job = await getJob(request.params.jobId)
    if (!job) return response.status(404).json({ message: 'Processing job not found.' })
    response.json(job)
  })

  const scopedStudents = async admin => (await listStudents()).filter(student => studentInScope(admin, student))

  app.get('/api/students', requireAdmin, async (request, response) => response.json(await scopedStudents(request.admin)))

  app.post('/api/students', requireAdmin, async (request, response) => {
    try {
      if (!studentInScope(request.admin, request.body || {})) {
        return response.status(403).json({ message: 'This student is outside your assigned departments.' })
      }
      const existing = (await listStudents()).find(item => item.rollNumber === String(request.body?.rollNumber || '').trim().toLowerCase())
      if (existing && !studentInScope(request.admin, existing)) {
        return response.status(403).json({ message: 'This roll number belongs to a student outside your assigned departments.' })
      }
      response.status(201).json(await saveStudent(request.body || {}))
    } catch (error) {
      response.status(400).json({ message: error.message })
    }
  })

  // Upload an Excel (.xlsx) or CSV file. Body = raw file bytes, ?fileName=students.xlsx
  app.post(
    '/api/students/import',
    requireAdmin,
    express.raw({ type: () => true, limit: '5mb' }),
    async (request, response) => {
      try {
        const fileName = String(request.query.fileName || '')
        if (!request.body?.length) return response.status(400).json({ message: 'Please choose a file to upload.' })
        const { records, skipped } = parseStudentFile(request.body, fileName)
        const existing = new Map((await listStudents()).map(student => [student.rollNumber, student]))
        const allowed = []
        for (const record of records) {
          const current = existing.get(record.rollNumber.toLowerCase())
          if (!studentInScope(request.admin, record)) {
            skipped.push({ row: record.row, rollNumber: record.rollNumber, reason: 'Outside your assigned departments' })
          } else if (current && !studentInScope(request.admin, current)) {
            skipped.push({ row: record.row, rollNumber: record.rollNumber, reason: 'Roll number belongs to a student outside your assigned departments' })
          } else {
            allowed.push(record)
          }
        }
        skipped.sort((a, b) => a.row - b.row)
        const result = await importStudents(allowed)
        const students = await scopedStudents(request.admin)
        response.json({ ...result, total: students.length, skipped, students })
      } catch (error) {
        response.status(400).json({ message: error.message })
      }
    },
  )

  app.patch('/api/students/:studentId', requireAdmin, async (request, response) => {
    if (typeof request.body?.active !== 'boolean') return response.status(400).json({ message: 'active must be true or false.' })
    const target = (await listStudents()).find(item => item.id === request.params.studentId)
    if (!target) return response.status(404).json({ message: 'Student not found.' })
    if (!studentInScope(request.admin, target)) {
      return response.status(403).json({ message: 'This student is outside your assigned departments.' })
    }
    const student = await setStudentActive(request.params.studentId, request.body.active)
    response.json(student)
  })

  app.put('/api/students/:studentId', requireAdmin, async (request, response) => {
    const target = (await listStudents()).find(item => item.id === request.params.studentId)
    if (!target) return response.status(404).json({ message: 'Student not found.' })
    if (!studentInScope(request.admin, target) || !studentInScope(request.admin, request.body || {})) {
      return response.status(403).json({ message: 'This student is outside your assigned departments.' })
    }
    try {
      response.json(await updateStudent(request.params.studentId, request.body || {}))
    } catch (error) {
      response.status(400).json({ message: error.message })
    }
  })

  app.delete('/api/students/:studentId', requireAdmin, async (request, response) => {
    const target = (await listStudents()).find(item => item.id === request.params.studentId)
    if (!target) return response.status(404).json({ message: 'Student not found.' })
    if (!studentInScope(request.admin, target)) {
      return response.status(403).json({ message: 'This student is outside your assigned departments.' })
    }
    await deleteStudent(request.params.studentId)
    response.json({ deleted: true })
  })

  app.post('/api/suggest-topics', requireAdmin, async (request, response) => {
    const { service: geminiService } = await getActiveGemini()
    if (!geminiService.configured) return response.status(503).json({ message: 'Gemini is not configured.' })
    try {
      const { subject, existingTopics, count } = request.body || {}
      response.json({ topics: await geminiService.suggestRelatedTopics({ subject, existingTopics, count }) })
    } catch (error) {
      response.status(502).json({ message: error.message || 'Could not suggest related topics.' })
    }
  })

  // One batch of the question pool: one subtopic, one type, N questions per level.
  app.post('/api/generate-pool', requireAdmin, async (request, response) => {
    const { service: geminiService } = await getActiveGemini()
    if (!geminiService.configured) {
      return response.status(503).json({ message: 'Gemini is not configured. Add an API key in Settings and try again.' })
    }
    try {
      const { title, topic, subtopic, type, perLevel, excerpt } = request.body || {}
      if (!String(topic || '').trim()) return response.status(400).json({ message: 'Topic is required.' })
      response.json(await geminiService.generatePoolQuestions({ title, topic, subtopic, type: type === 'written' ? 'written' : 'mcq', perLevel, excerpt }))
    } catch (error) {
      response.status(502).json({ message: error.message || 'Question generation failed.' })
    }
  })

  app.post('/api/analyze-document', requireAdmin, async (request, response) => {
    const { service: geminiService } = await getActiveGemini()
    if (!geminiService.configured) {
      return response.status(503).json({
        message: 'Gemini is not configured. Add an API key in Admin Settings and try again.',
      })
    }
    try {
      const { fileName, text } = request.body || {}
      const topics = await geminiService.extractTopics(text, fileName)
      response.json({ topics })
    } catch (error) {
      response.status(502).json({ message: error.message || 'Gemini analysis failed.' })
    }
  })

  app.post('/api/generate-quiz', requireAdmin, async (request, response) => {
    const { service: geminiService } = await getActiveGemini()
    if (!geminiService.configured) {
      return response.status(503).json({
        message: 'Gemini is not configured. Add an API key in Admin Settings and try again.',
      })
    }
    try {
      const { documentId, title, topics, text, questionPlan, level, levelMix, mcqMarks, writtenMarks } = request.body || {}
      const questions = await runQuestionPipeline({
        documentId,
        title,
        topics,
        text,
        questionPlan,
        level,
        levelMix,
        mcqMarks,
        writtenMarks,
        geminiService,
      })
      response.json({ questions })
    } catch (error) {
      response.status(502).json({ message: error.message || 'AI quiz generation failed.' })
    }
  })

  app.post('/api/grade-answers', async (request, response) => {
    const { service: geminiService } = await getActiveGemini()
    try {
      const { questions = [], answers = {} } = request.body || {}
      const evaluation = await evaluateQuizAttempt({ questions, answers, geminiService })
      response.json(evaluation)
    } catch (error) {
      response.status(502).json({ message: error.message || 'Grading failed.' })
    }
  })

  app.get('/api/quizzes', requireAdmin, async (request, response) => {
    const [quizzes, attempts] = await Promise.all([listQuizzes(), listAllAttempts()])
    response.json(quizzes.filter(quiz => canAccessQuiz(request.admin, quiz)).map(quiz => quizSummary(quiz, attempts)))
  })

  app.get('/api/quizzes/:quizId', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (request.query.mode === 'student') {
      return response.json(sanitizeQuizForStudent(quiz))
    }
    const user = await authService.authenticateHeaders(request.headers)
    if (!user) return response.status(401).json({ message: 'Admin authentication required.' })
    if (!canAccessQuiz(user, quiz)) return response.status(403).json({ message: 'This quiz is outside your assigned departments.' })
    response.json(quiz)
  })

  // Saves content (title, topics, questions, audience…). Status changes go through
  // /launch, /end and /reopen so an open browser tab can never undo another admin's action.
  async function saveQuizContent(request, response) {
    const input = request.body || {}
    const quizId = request.params.quizId || input.id
    if (!quizId) return response.status(400).json({ message: 'Quiz ID is required.' })
    if (request.params.quizId && input.id && request.params.quizId !== input.id) {
      return response.status(400).json({ message: 'Quiz ID mismatch.' })
    }
    const existing = await getQuiz(quizId)
    if (existing && !canAccessQuiz(request.admin, existing)) {
      return response.status(403).json({ message: 'This quiz is outside your assigned departments.' })
    }
    if (!audienceIsEmpty(input.audience) && !audienceWithinScope(request.admin, input.audience)) {
      return response.status(403).json({ message: 'The selected audience includes students outside your assigned departments.' })
    }
    const { status, launchedAt, endedAt, createdBy, createdByName, ...content } = input
    // Only a main admin may open an exam to everyone (it admits students outside any department scope).
    if (!isMainAdmin(request.admin)) content.openForAll = Boolean(existing?.openForAll)
    else content.openForAll = Boolean(content.openForAll)
    const quiz = existing
      ? { ...content, id: quizId }
      : {
          ...content,
          id: quizId,
          status: 'draft',
          createdBy: request.admin.id,
          createdByName: request.admin.name,
          createdAt: new Date().toISOString(),
        }
    response.json(await saveQuiz(quiz))
  }

  app.put('/api/quizzes/:quizId', requireAdmin, saveQuizContent)
  app.post('/api/quizzes', requireAdmin, async (request, response) => {
    response.status(201)
    return saveQuizContent(request, response)
  })

  app.post('/api/quizzes/:quizId/launch', requireAdmin, async (request, response) => {
    const quiz = await loadAccessibleQuiz(request, response)
    if (!quiz) return
    if (!(quiz.questions || []).length) return response.status(400).json({ message: 'Add questions before launching this quiz.' })
    if (!quiz.openForAll && (audienceIsEmpty(quiz.audience) || !normalizeAudienceForLaunch(quiz.audience))) {
      return response.status(400).json({ message: 'Select the student audience (department, session and semester) before launching.' })
    }
    if (!quiz.openForAll && !audienceWithinScope(request.admin, quiz.audience)) {
      return response.status(403).json({ message: 'The selected audience includes students outside your assigned departments.' })
    }
    if (quiz.openForAll && !isMainAdmin(request.admin)) {
      return response.status(403).json({ message: 'Only the main administrator can launch an exam that is open for all.' })
    }
    const now = new Date().toISOString()
    response.json(await saveQuiz({ ...quiz, status: 'live', launchedAt: quiz.launchedAt || now, endedAt: null }))
  })

  app.post('/api/quizzes/:quizId/end', requireAdmin, async (request, response) => {
    const quiz = await loadAccessibleQuiz(request, response)
    if (!quiz) return
    response.json(await saveQuiz({ ...quiz, status: 'ended', endedAt: new Date().toISOString() }))
  })

  app.post('/api/quizzes/:quizId/reopen', requireAdmin, async (request, response) => {
    const quiz = await loadAccessibleQuiz(request, response)
    if (!quiz) return
    if (!audienceWithinScope(request.admin, quiz.audience)) {
      return response.status(403).json({ message: 'The selected audience includes students outside your assigned departments.' })
    }
    response.json(await saveQuiz({ ...quiz, status: 'live', endedAt: null, launchedAt: quiz.launchedAt || new Date().toISOString() }))
  })

  // A live quiz cannot be deleted. Deleting removes the quiz and all its student results.
  app.delete('/api/quizzes/:quizId', requireAdmin, async (request, response) => {
    const quiz = await loadAccessibleQuiz(request, response)
    if (!quiz) return
    if (quiz.status === 'live') return response.status(400).json({ message: 'End the live session before deleting this quiz.' })
    response.json(await deleteQuiz(quiz.id))
  })

  app.post('/api/quizzes/:quizId/material', requireAdmin, async (request, response) => {
    const existingQuiz = await getQuiz(request.params.quizId)
    if (existingQuiz && !canAccessQuiz(request.admin, existingQuiz)) {
      return response.status(403).json({ message: 'This quiz is outside your assigned departments.' })
    }
    const { service: geminiService } = await getActiveGemini()
    const { file, files, extractedText, clientTopics } = await parseUpload(request, uploadDirectory)
    // The browser already extracted topics per document; don't spend Gemini quota re-analysing the combined text.
    const hasClientTopics = Array.isArray(clientTopics) ? clientTopics.length > 0 : Boolean(clientTopics)
    const result = await createDocumentJob({ file, files, geminiService: hasClientTopics ? null : geminiService, clientText: extractedText, clientTopics })
    response.status(202).json({ quizId: request.params.quizId, ...result })
  })

  app.get('/api/quizzes/:quizId/attempts', requireAdmin, async (request, response) => {
    const quiz = await loadAccessibleQuiz(request, response)
    if (!quiz) return
    response.json(await listAttempts(quiz.id))
  })

  // ── Student join ───────────────────────────────────────────────
  // Registered students are found by roll number (details auto-filled and locked; code goes to the
  // registered email). On an "Open for all" exam, unknown roll numbers fill in their own details.
  const ROLL_PATTERN = /^[A-Za-z]\d{2}-[A-Za-z]{2,12}-\d{3,8}$/
  const STUDENT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  const SEMESTERS = ['1', '2', '3', '4', '5', '6', '7', '8']

  async function joinOptions() {
    return { ...(await studentFieldOptions()), semesters: SEMESTERS }
  }

  async function loadLiveQuiz(request, response) {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) {
      response.status(404).json({ message: 'Exam not found.' })
      return null
    }
    if (quiz.status !== 'live') {
      response.status(409).json({ message: 'This exam is not accepting students right now.' })
      return null
    }
    return quiz
  }

  const ALREADY_TAKEN = 'This roll number or email has already taken this exam. Each student can attempt it only once.'

  // Checks a registered student. Returns an error message, or '' if they may continue.
  async function registeredStudentProblem(quiz, student) {
    if (student.active === false) return 'This student record is deactivated. Contact your department.'
    if (!quiz.openForAll && !audienceMatches(quiz, student)) return 'You are not in the audience for this exam.'
    if (await hasAttempted(quiz.id, { rollNumber: student.rollNumber, email: student.email })) return ALREADY_TAKEN
    return ''
  }

  function lockedProfile(student) {
    return {
      rollNumber: student.rollNumber,
      name: student.name,
      email: maskEmail(student.email),
      department: student.department,
      semester: student.semester,
      session: student.session,
      section: student.section || '',
    }
  }

  app.get('/api/quizzes/:quizId/student-lookup', async (request, response) => {
    const quiz = await loadLiveQuiz(request, response)
    if (!quiz) return
    const rollNumber = String(request.query.rollNumber || '').trim().toLowerCase()
    if (!rollNumber) return response.status(400).json({ message: 'Enter your roll number.' })
    const student = await findStudent(item => item.rollNumber.toLowerCase() === rollNumber)
    if (student) {
      const problem = await registeredStudentProblem(quiz, student)
      if (problem) return response.status(problem === ALREADY_TAKEN ? 409 : 403).json({ message: problem })
      return response.json({ found: true, student: lockedProfile(student) })
    }
    if (!quiz.openForAll) {
      return response.status(404).json({ message: "This roll number isn't registered for this exam. Contact your department." })
    }
    if (await hasAttempted(quiz.id, { rollNumber })) return response.status(409).json({ message: ALREADY_TAKEN })
    response.json({ found: false, openForAll: true, options: await joinOptions() })
  })

  app.post('/api/quizzes/:quizId/student-verification/request', async (request, response) => {
    const quiz = await loadLiveQuiz(request, response)
    if (!quiz) return
    const body = request.body || {}
    const rollNumber = String(body.rollNumber || '').trim().toLowerCase()
    if (!rollNumber) return response.status(400).json({ message: 'Enter your roll number.' })
    const existing = await findStudent(item => item.rollNumber.toLowerCase() === rollNumber)

    let recipient
    let pendingStudent = null
    if (existing) {
      const problem = await registeredStudentProblem(quiz, existing)
      if (problem) return response.status(problem === ALREADY_TAKEN ? 409 : 403).json({ message: problem })
      recipient = existing
    } else {
      if (!quiz.openForAll) {
        return response.status(404).json({ message: "This roll number isn't registered for this exam. Contact your department." })
      }
      const options = await joinOptions()
      const clean = value => String(value || '').trim().replace(/\s+/g, ' ')
      const pick = (list, value) => list.find(item => item.toLowerCase() === clean(value).toLowerCase())
      const details = {
        rollNumber,
        name: clean(body.name),
        email: clean(body.email).toLowerCase(),
        department: options.departments.length ? pick(options.departments, body.department) : clean(body.department),
        semester: pick(SEMESTERS, body.semester),
        session: clean(body.session),
        section: clean(body.section).slice(0, 20),
      }
      // Session = Fall / Spring + year (any year from 2000 to next year), e.g. "Fall 2026".
      const sessionMatch = details.session.match(/^(fall|spring)\s+(\d{4})$/i)
      const maxYear = new Date().getFullYear() + 1
      details.session = sessionMatch && Number(sessionMatch[2]) >= 2000 && Number(sessionMatch[2]) <= maxYear
        ? `${sessionMatch[1][0].toUpperCase()}${sessionMatch[1].slice(1).toLowerCase()} ${sessionMatch[2]}`
        : ''
      if (!ROLL_PATTERN.test(String(body.rollNumber || '').trim())) {
        return response.status(400).json({ message: 'Roll number format is not valid. Example: S25-DPT-300003' })
      }
      if (details.name.length < 3) return response.status(400).json({ message: 'Enter your full name.' })
      if (!STUDENT_EMAIL_PATTERN.test(details.email)) return response.status(400).json({ message: 'Enter a valid email address.' })
      if (!details.department) return response.status(400).json({ message: 'Choose your department from the list.' })
      if (!details.semester) return response.status(400).json({ message: 'Choose your semester (1 to 8).' })
      if (!details.session) return response.status(400).json({ message: 'Choose your session: Fall or Spring, and the year.' })
      if (await findStudent(item => String(item.email || '').toLowerCase() === details.email)) {
        return response.status(409).json({ message: 'This email is already registered to another student. Use your own roll number.' })
      }
      if (await hasAttempted(quiz.id, { rollNumber, email: details.email })) return response.status(409).json({ message: ALREADY_TAKEN })
      details.rollNumber = String(body.rollNumber).trim().toLowerCase()
      pendingStudent = details
      recipient = details
    }

    const limitChecks = [
      ['roll', `roll:${rollNumber}`, CODE_LIMIT_PER_ROLL],
      ['email', `email:${String(recipient.email || '').toLowerCase()}`, CODE_LIMIT_PER_EMAIL],
      ['ip', `ip:${request.ip}`, CODE_LIMIT_PER_IP],
    ]
    let waitMinutes = 0
    for (const [kind, key, limit] of limitChecks) {
      waitMinutes = allowCodeRequest(key, limit)
      if (waitMinutes) {
        logEvent('CODE_REFUSED', { quiz: quiz.id, roll: rollNumber, reason: `${kind} limit (${limit}/10min)`, ip: request.ip })
        break
      }
    }
    if (waitMinutes) {
      return response.status(429).json({ message: `Too many code requests. Please wait ${waitMinutes} minute${waitMinutes === 1 ? '' : 's'} and try again.` })
    }
    const code = String(randomInt(100000, 1000000))
    const challenge = await createVerificationChallenge({
      quizId: quiz.id,
      studentId: existing?.id || null,
      pendingStudent,
      codeHash: hashVerificationCode(code),
      expiresAt: Date.now() + 10 * 60 * 1000,
    })
    try {
      const delivery = await sendStudentVerificationEmail({ student: recipient, quiz, code, env })
      if (!delivery.sent) return response.status(503).json({ message: 'Email verification is not configured on the server.' })
    } catch (error) {
      logEvent('CODE_EMAIL_FAILED', { quiz: quiz.id, roll: rollNumber, email: recipient.email, error: error.message })
      return response.status(502).json({ message: 'Could not send the verification email. Check the address and try again.' })
    }
    logEvent('CODE_SENT', { quiz: quiz.id, roll: rollNumber, email: recipient.email, ip: request.ip })
    response.json({ token: challenge.token, student: lockedProfile(recipient), expiresInSeconds: 600 })
  })

  app.post('/api/quizzes/:quizId/student-verification/verify', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Exam not found.' })
    const result = await verifyVerificationChallenge(request.body?.token, hashVerificationCode(request.body?.code || ''))
    if (!result.ok) return response.status(400).json({ message: result.reason })
    if (!quiz.openForAll && !audienceMatches(quiz, result.student)) return response.status(403).json({ message: 'You are not in the audience for this exam.' })
    response.json({ verificationToken: request.body.token, student: publicStudent(result.student) })
  })

  app.post('/api/quizzes/:quizId/attempts/claim', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (quiz.status === 'ended') {
      return response.status(409).json({ message: 'This quiz session has ended and is no longer accepting attempts.' })
    }
    if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting attempts.' })

    // Shuffle switches on the quiz (both default to on).
    const questionOrder = quiz.shuffleQuestions === false
      ? (quiz.questions || []).map(question => question.id)
      : shuffledQuestionIds(quiz.questions || [])
    const optionOrder = quiz.shuffleOptions === false ? {} : shuffledOptionOrders(quiz.questions || [])
    const claimed = await claimAttempt(request.params.quizId, {
      verificationToken: request.body?.verificationToken,
      questionOrder,
      optionOrder,
      startedAt: request.body?.startedAt,
    })
    if (claimed.conflict) {
      // The student proved who they are with the email code and has an unfinished attempt
      // (closed tab, phone died, other device): continue it instead of locking them out.
      if (claimed.attempt?.status === 'in_progress') {
        const resumed = await resumeAttempt(quiz, claimed.attempt, 'code')
        if (resumed.finished) return response.status(200).json({ finished: true, result: resumed.result, resultToken: claimed.attempt.resultToken })
        return response.status(200).json({
          ...resumed.attempt,
          resumed: true,
          index: resumed.index,
          remainingSeconds: resumed.remainingSeconds,
          reloadsLeft: resumed.reloadsLeft,
        })
      }
      return response.status(409).json({ message: claimed.reason || 'This student has already submitted this quiz and cannot open it again.' })
    }
    logEvent('EXAM_STARTED', { quiz: quiz.id, roll: claimed.attempt.rollNumber, ip: request.ip })
    response.status(201).json({ ...claimed.attempt, questionOrder, optionOrder })
  })

  // ---------------------------------------------------------------------------
  // Exam timing on the server. Each question has its own time; the server remembers which question the
  // student is on (currentIndex) and when it started (questionStartedAt). After a reload, questions whose
  // time fully ran out while the student was away are skipped, so reloading never gives extra time.
  // Must match getQuestionMinutes() in src/lib/storage.js.
  // ---------------------------------------------------------------------------
  function questionSeconds(quiz, question) {
    if (Number(question?.minutes) > 0) return Number(question.minutes) * 60
    if (question?.type === 'written') return Math.max(1, Number(quiz?.writtenMinutesPerQuestion ?? 3)) * 60
    return Math.max(1, Number(quiz?.minutesPerQuestion || 1)) * 60
  }

  function examMinutes(quiz) {
    return (quiz.questions || []).reduce((sum, q) => sum + questionSeconds(quiz, q) / 60, 0)
  }

  function attemptOrder(quiz, attempt) {
    const ids = new Set((quiz.questions || []).map(q => q.id))
    const order = (attempt.questionOrder || []).filter(id => ids.has(id))
    return order.length ? order : (quiz.questions || []).map(q => q.id)
  }

  function examPosition(quiz, attempt, now = Date.now()) {
    const order = attemptOrder(quiz, attempt)
    const byId = new Map((quiz.questions || []).map(q => [q.id, q]))
    let index = Math.max(0, Math.min(Number(attempt.currentIndex) || 0, order.length - 1))
    let startedAt = Number(attempt.questionStartedAt) || Date.parse(attempt.startedAt || '') || now
    for (;;) {
      const end = startedAt + questionSeconds(quiz, byId.get(order[index])) * 1000
      if (now < end) return { index, startedAt, remainingSeconds: Math.ceil((end - now) / 1000), finished: false, total: order.length }
      if (index >= order.length - 1) return { index, startedAt, remainingSeconds: 0, finished: true, total: order.length }
      index += 1
      startedAt = end
    }
  }

  // Only answers to this quiz's questions are kept, as text, with a size cap.
  function cleanAnswers(quiz, answers) {
    const ids = new Set((quiz.questions || []).map(q => q.id))
    const clean = {}
    for (const [id, value] of Object.entries(answers && typeof answers === 'object' ? answers : {})) {
      if (ids.has(id) && value != null) clean[id] = String(value).slice(0, 20000)
    }
    return clean
  }

  // Students who started before the admin pressed End session may still finish (exam time + 10 minutes).
  function lateFinishAllowed(quiz, attempt) {
    if (quiz.status === 'live') return true
    const startedAt = Date.parse(attempt?.startedAt || '')
    const endedAt = Date.parse(quiz.endedAt || '')
    return quiz.status === 'ended' && attempt?.status === 'in_progress' && startedAt <= endedAt
      && Date.now() <= startedAt + (examMinutes(quiz) + 10) * 60 * 1000
  }

  // ---------------------------------------------------------------------------
  // Marking and result emails go through queues (see server/queue.js).
  //  - MCQ-only exams are marked instantly.
  //  - Subjective answers go to the AI a few at a time (MARKING_CONCURRENCY). If marking takes longer than
  //    MARKING_WAIT_SECONDS, the student sees MCQ marks now and the full result arrives by email
  //    (and on the result screen) when marking finishes.
  //  - Result emails (with the PDF) are sent in the background, so nobody waits for the mail server.
  // ---------------------------------------------------------------------------
  const markingQueue = createQueue(Number(env.MARKING_CONCURRENCY) || 4)
  const emailQueue = createQueue(Number(env.SMTP_MAX_CONNECTIONS) || 5)
  const MARKING_WAIT_MS = (Number(env.MARKING_WAIT_SECONDS) || 20) * 1000
  const MAX_RESUMES = Number(env.MAX_EXAM_RELOADS) || 3

  function markAnswers(quiz, answers) {
    const questions = quiz.questions || []
    if (!questions.some(q => q.type === 'written')) {
      return evaluateQuizAttempt({ questions, answers, geminiService: null })
    }
    return markingQueue.run(async () => {
      const { service } = await getActiveGemini()
      return evaluateQuizAttempt({ questions, answers, geminiService: service })
    })
  }

  // Provisional marks while subjective answers are still being marked: MCQs only.
  function mcqOnlyMarks(quiz, answers) {
    const questions = quiz.questions || []
    const mcqs = questions.filter(q => q.type === 'mcq')
    const totalMarks = questions.reduce((sum, q) => sum + (Number(q.marks) || (q.type === 'written' ? 3 : 1)), 0)
    const earned = mcqs.reduce((sum, q) => sum + (answers[q.id] != null && answers[q.id] === q.correct ? Number(q.marks) || 1 : 0), 0)
    const mcqCorrect = mcqs.filter(q => answers[q.id] != null && answers[q.id] === q.correct).length
    return {
      score: null,
      earnedMarks: earned,
      totalMarks,
      mcqCorrect,
      mcqTotal: mcqs.length,
      writtenScore: null,
      writtenGrading: [],
      feedback: mcqs.length ? `MCQs: ${mcqCorrect}/${mcqs.length} correct · subjective answers are being marked` : 'Subjective answers are being marked',
    }
  }

  function queueResultEmail(quizId, attemptId) {
    emailQueue
      .run(async () => {
        const quiz = await getQuiz(quizId)
        const attempt = quiz && (await findAttempt(quizId, attemptId))
        if (!attempt) return
        let pdf = null
        try {
          pdf = await createResultPdf({ quiz, attempt })
        } catch (error) {
          logEvent('RESULT_PDF_FAILED', { quiz: quizId, roll: attempt.rollNumber, error: error.message })
        }
        try {
          const { sent } = await sendAttemptResultEmail({ attempt, quiz, env, pdf })
          await updateAttempt(quizId, attemptId, { resultEmailSent: sent })
          if (sent) logEvent('RESULT_EMAIL_SENT', { quiz: quizId, roll: attempt.rollNumber })
        } catch (error) {
          logEvent('RESULT_EMAIL_FAILED', { quiz: quizId, roll: attempt.rollNumber, email: attempt.email, error: error.message })
        }
      })
      .catch(() => {})
  }

  async function applyLateMarking(quizId, attemptId, evaluation) {
    const { status, ...marks } = evaluation
    await updateAttempt(quizId, attemptId, { ...marks, gradingStatus: 'done' })
    logEvent('MARKING_DONE', { quiz: quizId, attempt: attemptId, score: `${marks.score ?? 0}%` })
    queueResultEmail(quizId, attemptId)
  }

  function markInBackground(quiz, attemptId, answers, running = null) {
    ;(running || markAnswers(quiz, answers))
      .then(evaluation => applyLateMarking(quiz.id, attemptId, evaluation))
      .catch(error => logEvent('MARKING_FAILED', { quiz: quiz.id, attempt: attemptId, error: error.message }))
  }

  // Ends an attempt (submitted, ended early, or time ran out) and starts marking + the result email.
  async function finishAttempt(quiz, attemptId, { answers, status = 'submitted', terminationReason = '', completedAt }) {
    const clean = cleanAnswers(quiz, answers)
    const marking = markAnswers(quiz, clean)
    const evaluation = await Promise.race([marking, new Promise(resolve => setTimeout(() => resolve(null), MARKING_WAIT_MS))])
    const marks = evaluation ? { ...evaluation, gradingStatus: 'done' } : { ...mcqOnlyMarks(quiz, clean), gradingStatus: 'pending' }
    const completed = await completeAttempt(quiz.id, attemptId, {
      ...marks,
      answers: clean,
      completedAt: completedAt || new Date().toISOString(),
      securityViolation: status === 'terminated',
      terminationReason: status === 'terminated' ? String(terminationReason || '').slice(0, 300) : '',
      status,
    })
    if (!completed || completed.conflict) return completed
    const saved = completed.attempt
    logEvent(status === 'terminated' ? 'EXAM_ENDED_EARLY' : 'EXAM_SUBMITTED', {
      quiz: quiz.id,
      roll: saved.rollNumber,
      score: saved.gradingStatus === 'pending' ? 'marking' : `${saved.score ?? 0}%`,
      reason: status === 'terminated' ? saved.terminationReason : '',
    })
    if (saved.gradingStatus === 'pending') markInBackground(quiz, saved.id, clean, marking)
    else queueResultEmail(quiz.id, saved.id)
    return completed
  }

  // Every minute: exams whose time has fully run out (student closed the page, phone died, network lost)
  // are finished with the answers saved so far, so every student who started gets a marked result.
  setInterval(async () => {
    try {
      const quizzes = new Map((await listQuizzes()).map(quiz => [quiz.id, quiz]))
      for (const attempt of await listAllAttempts()) {
        if (attempt.status !== 'in_progress') continue
        const quiz = quizzes.get(attempt.quizId)
        if (!quiz) continue
        const position = examPosition(quiz, attempt, Date.now() - 2 * 60 * 1000)
        if (position.finished || !lateFinishAllowed(quiz, attempt)) {
          logEvent('EXAM_AUTO_FINISHED', { quiz: quiz.id, roll: attempt.rollNumber })
          await finishAttempt(quiz, attempt.id, { answers: attempt.answers || {}, status: 'submitted' })
        }
      }
    } catch (error) {
      console.error('Auto-finish check failed:', error.message)
    }
  }, 60 * 1000).unref()

  // After a restart, finish any marking that was still waiting.
  for (const attempt of await listAllAttempts()) {
    if (attempt.gradingStatus !== 'pending') continue
    const quiz = await getQuiz(attempt.quizId)
    if (quiz) markInBackground(quiz, attempt.id, attempt.answers || {})
  }

  async function loadOwnAttempt(request, response) {
    const quiz = await getQuiz(request.params.quizId)
    const attempt = quiz && (await findAttempt(quiz.id, request.params.attemptId))
    const token = String(request.body?.token || request.query.token || '')
    if (!attempt || !attempt.resultToken || attempt.resultToken !== token) {
      response.status(404).json({ message: 'This exam attempt was not found.' })
      return null
    }
    return { quiz, attempt }
  }

  // Student submits (or the anti-cheating check ends) the exam.
  app.post('/api/quizzes/:quizId/attempts', async (request, response) => {
    const body = request.body || {}
    if (!body.id) return response.status(400).json({ message: 'A claimed attempt is required before submitting.' })
    request.params.attemptId = String(body.id)
    const found = await loadOwnAttempt(request, response)
    if (!found) return
    const { quiz, attempt } = found
    if (attempt.status !== 'in_progress') {
      // Already finished (e.g. a double click or a retry after a slow network): just return the result.
      return response.status(200).json(studentResultView(quiz, attempt))
    }
    if (!lateFinishAllowed(quiz, attempt)) {
      return response.status(409).json({ message: 'This exam session has ended and is no longer accepting submissions.' })
    }
    const completed = await finishAttempt(quiz, attempt.id, {
      answers: body.answers,
      status: body.status === 'terminated' ? 'terminated' : 'submitted',
      terminationReason: body.terminationReason,
      completedAt: body.completedAt,
    })
    if (!completed) return response.status(404).json({ message: 'Quiz attempt was not found. Start the quiz again.' })
    response.status(201).json(studentResultView(quiz, completed.attempt))
  })

  // Saves answers and the current question while the exam is running (called on "Save & next").
  async function saveProgressHandler(request, response) {
    const found = await loadOwnAttempt(request, response)
    if (!found) return
    const { quiz, attempt } = found
    if (attempt.status !== 'in_progress') return response.status(409).json({ message: 'This exam has already finished.', finished: true })
    const position = examPosition(quiz, attempt)
    let { index, startedAt } = position
    const requested = Number(request.body?.index)
    // Students can only move forward; going back to an earlier question is ignored.
    if (Number.isInteger(requested) && requested > index && requested < position.total) {
      index = requested
      startedAt = Date.now()
    }
    await saveAttemptProgress(quiz.id, attempt.id, {
      answers: cleanAnswers(quiz, request.body?.answers),
      currentIndex: index,
      questionStartedAt: startedAt,
    })
    const now = examPosition(quiz, { ...attempt, currentIndex: index, questionStartedAt: startedAt })
    response.json({ index: now.index, remainingSeconds: now.remainingSeconds })
  }
  app.put('/api/quizzes/:quizId/attempts/:attemptId/progress', saveProgressHandler)
  // Same, sent by the browser with navigator.sendBeacon (always POST) while the page is closing / reloading.
  app.post('/api/quizzes/:quizId/attempts/:attemptId/progress', saveProgressHandler)

  // Continue an unfinished attempt (after a reload, a closed tab, or on another device), clock still running.
  // Returns { finished: true, result } if time ran out / the session ended / too many reloads,
  // otherwise { finished: false, attempt, index, remainingSeconds, reloadsLeft }.
  async function resumeAttempt(quiz, attempt, how) {
    const finishWith = async (status, reason) => {
      const done = await finishAttempt(quiz, attempt.id, { answers: attempt.answers || {}, status, terminationReason: reason })
      const latest = done?.attempt || (await findAttempt(quiz.id, attempt.id))
      return { finished: true, result: studentResultView(quiz, latest) }
    }
    if (attempt.status !== 'in_progress') return { finished: true, result: studentResultView(quiz, attempt) }
    if (!lateFinishAllowed(quiz, attempt)) return finishWith('submitted')
    const position = examPosition(quiz, attempt)
    if (position.finished) return finishWith('submitted')
    const resumeCount = (Number(attempt.resumeCount) || 0) + 1
    if (resumeCount > MAX_RESUMES) {
      logEvent('EXAM_RELOAD_LIMIT', { quiz: quiz.id, roll: attempt.rollNumber })
      return finishWith('terminated', `The exam page was reloaded or closed more than ${MAX_RESUMES} times`)
    }
    await saveAttemptProgress(quiz.id, attempt.id, { currentIndex: position.index, questionStartedAt: position.startedAt, resumeCount })
    logEvent('EXAM_RESUMED', { quiz: quiz.id, roll: attempt.rollNumber, question: position.index + 1, reload: resumeCount, via: how })
    return {
      finished: false,
      attempt: { ...attempt, questionOrder: attemptOrder(quiz, attempt) },
      index: position.index,
      remainingSeconds: position.remainingSeconds,
      reloadsLeft: MAX_RESUMES - resumeCount,
    }
  }

  // After a reload in the same tab (the browser kept the attempt id + token).
  app.post('/api/quizzes/:quizId/attempts/:attemptId/resume', async (request, response) => {
    const found = await loadOwnAttempt(request, response)
    if (!found) return
    const resumed = await resumeAttempt(found.quiz, found.attempt, 'reload')
    if (!resumed.finished) {
      const { resultToken, ...attempt } = resumed.attempt
      resumed.attempt = attempt
    }
    response.json(resumed)
  })

  // A student re-opens their own result (token from when they started). Answers appear once the exam has ended.
  app.get('/api/quizzes/:quizId/attempts/:attemptId/result', async (request, response) => {
    const found = await loadOwnAttempt(request, response)
    if (!found) return
    response.json(studentResultView(found.quiz, found.attempt))
  })

  app.put('/api/quizzes/:quizId/attempts/:attemptId', requireAdmin, async (request, response) => {
    if (!(await loadAccessibleQuiz(request, response))) return
    const updated = await updateAttempt(request.params.quizId, request.params.attemptId, request.body)
    if (!updated) return response.status(404).json({ message: 'Attempt not found.' })
    response.json(updated)
  })

  app.use((error, _, response, __) => {
    console.error(error)
    response.status(500).json({ message: error.message || 'Unexpected server error.' })
  })

  return app
}
