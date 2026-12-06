import cors from 'cors'
import express from 'express'
import Busboy from 'busboy'
import { createHash, randomInt } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import {
  claimAttempt,
  completeAttempt,
  getDocument,
  getJob,
  getQuiz,
  getSettings,
  importStudents,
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
  updateAttempt,
} from './store.js'
import { parseStudentFile } from './studentImport.js'
import { createAuthService } from './auth.js'
import { sendAttemptResultEmail, sendStudentVerificationEmail } from './email.js'
import { createGeminiService, evaluateQuizAttempt } from './pipeline/gemini.js'
import { createDocumentJob, runQuestionPipeline } from './pipeline/processor.js'

function sanitizeQuizForStudent(quiz) {
  return {
    ...quiz,
    audience: quiz.audience || {},
    questions: (quiz.questions || []).map(
      ({ correct, explanation, referenceAnswer, keyConcepts, guidanceHint, ...rest }) => rest,
    ),
  }
}

// Ignores capital letters and extra spaces: "computer  science " matches "Computer Science".
function sameText(a, b) {
  const clean = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
  return clean(a) === clean(b)
}

function audienceMatches(quiz, student) {
  const audience = quiz.audience || {}
  return (!audience.department || sameText(audience.department, student.department))
    && (!audience.session || sameText(audience.session, student.session))
    && (!audience.semester || sameText(audience.semester, student.semester))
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

// At most 3 code emails per roll number, and 20 per IP address, in 10 minutes.
const CODE_WINDOW_MS = 10 * 60 * 1000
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

  app.put('/api/settings/ai', requireAdmin, async (request, response) => {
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

  app.post('/api/settings/test-ai', requireAdmin, async (request, response) => {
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

  app.get('/api/students', requireAdmin, async (_, response) => response.json(await listStudents()))

  app.post('/api/students', requireAdmin, async (request, response) => {
    try {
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
        const result = await importStudents(records)
        response.json({ ...result, skipped, students: await listStudents() })
      } catch (error) {
        response.status(400).json({ message: error.message })
      }
    },
  )

  app.patch('/api/students/:studentId', requireAdmin, async (request, response) => {
    if (typeof request.body?.active !== 'boolean') return response.status(400).json({ message: 'active must be true or false.' })
    const student = await setStudentActive(request.params.studentId, request.body.active)
    if (!student) return response.status(404).json({ message: 'Student not found.' })
    response.json(student)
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

  app.get('/api/quizzes', requireAdmin, async (_, response) => response.json(await listQuizzes()))

  app.get('/api/quizzes/:quizId', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (request.query.mode === 'student') {
      return response.json(sanitizeQuizForStudent(quiz))
    }
    const user = await authService.authenticateHeaders(request.headers)
    if (!user) return response.status(401).json({ message: 'Admin authentication required.' })
    response.json(quiz)
  })

  app.put('/api/quizzes/:quizId', requireAdmin, async (request, response) => {
    if (request.params.quizId !== request.body.id) return response.status(400).json({ message: 'Quiz ID mismatch.' })
    response.json(await saveQuiz(request.body))
  })

  app.post('/api/quizzes/:quizId/end', requireAdmin, async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    const ended = await saveQuiz({ ...quiz, status: 'ended', endedAt: new Date().toISOString() })
    response.json(ended)
  })

  app.post('/api/quizzes', requireAdmin, async (request, response) =>
    response.status(201).json(await saveQuiz(request.body)),
  )

  app.post('/api/quizzes/:quizId/material', requireAdmin, async (request, response) => {
    const { service: geminiService } = await getActiveGemini()
    const { file, files, extractedText, clientTopics } = await parseUpload(request, uploadDirectory)
    const result = await createDocumentJob({ file, files, geminiService, clientText: extractedText, clientTopics })
    response.status(202).json({ quizId: request.params.quizId, ...result })
  })

  app.get('/api/quizzes/:quizId/attempts', requireAdmin, async (request, response) =>
    response.json(await listAttempts(request.params.quizId)),
  )

  app.get('/api/quizzes/:quizId/student-lookup', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting students.' })
    const rollNumber = String(request.query.rollNumber || '').trim().toLowerCase()
    const student = (await listStudents()).find(item => item.active !== false && item.rollNumber.toLowerCase() === rollNumber)
    if (!student || !audienceMatches(quiz, student)) {
      return response.status(404).json({ message: 'No eligible student was found for this roll number and quiz audience.' })
    }
    response.json({ student: maskedStudent(student) })
  })

  app.post('/api/quizzes/:quizId/student-verification/request', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting students.' })
    const rollNumber = String(request.body?.rollNumber || '').trim().toLowerCase()
    const student = (await listStudents()).find(item => item.active !== false && item.rollNumber.toLowerCase() === rollNumber)
    if (!student || !audienceMatches(quiz, student)) {
      return response.status(404).json({ message: 'No eligible student was found for this roll number and quiz audience.' })
    }
    const waitMinutes = allowCodeRequest(`roll:${rollNumber}`, 3) || allowCodeRequest(`ip:${request.ip}`, 20)
    if (waitMinutes) {
      return response.status(429).json({ message: `Too many code requests. Please wait ${waitMinutes} minute${waitMinutes === 1 ? '' : 's'} and try again.` })
    }
    const code = String(randomInt(100000, 1000000))
    const challenge = await createVerificationChallenge({
      quizId: quiz.id,
      studentId: student.id,
      codeHash: hashVerificationCode(code),
      expiresAt: Date.now() + 10 * 60 * 1000,
    })
    try {
      const delivery = await sendStudentVerificationEmail({ student, quiz, code, env })
      if (!delivery.sent) return response.status(503).json({ message: 'Email verification is not configured on the server.' })
    } catch (error) {
      console.error(`Could not send student verification email to ${student.email}:`, error.message)
      return response.status(502).json({ message: 'Could not send the verification email. Try again.' })
    }
    response.json({ token: challenge.token, student: maskedStudent(student), expiresInSeconds: 600 })
  })

  app.post('/api/quizzes/:quizId/student-verification/verify', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    const result = await verifyVerificationChallenge(request.body?.token, hashVerificationCode(request.body?.code || ''))
    if (!result.ok) return response.status(400).json({ message: result.reason })
    if (!audienceMatches(quiz, result.student)) return response.status(403).json({ message: 'Student is not eligible for this quiz.' })
    response.json({ verificationToken: request.body.token, student: publicStudent(result.student) })
  })

  app.post('/api/quizzes/:quizId/attempts/claim', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (quiz.status === 'ended') {
      return response.status(409).json({ message: 'This quiz session has ended and is no longer accepting attempts.' })
    }
    if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting attempts.' })

    const questionOrder = shuffledQuestionIds(quiz.questions || [])
    const claimed = await claimAttempt(request.params.quizId, {
      verificationToken: request.body?.verificationToken,
      questionOrder,
      startedAt: request.body?.startedAt,
    })
    if (claimed.conflict) {
      return response.status(409).json({ message: claimed.reason || 'This student has already started or submitted this quiz and cannot open it again.' })
    }
    response.status(201).json({ ...claimed.attempt, questionOrder })
  })

  app.post('/api/quizzes/:quizId/attempts', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (quiz.status === 'ended') {
      return response.status(409).json({ message: 'This quiz session has ended and is no longer accepting submissions.' })
    }
    if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting attempts.' })

    const attempt = request.body
    if (!attempt.id) return response.status(400).json({ message: 'A claimed attempt is required before submitting.' })

    let evaluation = {}
    if (attempt.status !== 'terminated') {
      const { service: geminiService } = await getActiveGemini()
      evaluation = await evaluateQuizAttempt({
        questions: quiz.questions || [],
        answers: attempt.answers || {},
        geminiService,
      })
    }
    const completed = await completeAttempt(request.params.quizId, attempt.id, { ...attempt, ...evaluation })
    if (!completed) return response.status(404).json({ message: 'Quiz attempt was not found. Start the quiz again.' })
    if (completed.conflict) return response.status(409).json({ message: 'This quiz attempt has already ended and cannot be submitted again.' })
    const saved = completed.attempt
    const questionKey = (quiz.questions || []).map(q => ({
      id: q.id,
      correct: q.correct,
      explanation: q.explanation,
      referenceAnswer: q.referenceAnswer,
      keyConcepts: q.keyConcepts,
    }))
    let emailSent = false
    try {
      emailSent = (await sendAttemptResultEmail({ attempt: saved, quiz, env })).sent
    } catch (error) {
      console.error(`Could not email result to ${saved.email}:`, error.message)
    }
    response.status(201).json({ ...saved, questionKey, emailSent })
  })

  app.put('/api/quizzes/:quizId/attempts/:attemptId', requireAdmin, async (request, response) => {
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
