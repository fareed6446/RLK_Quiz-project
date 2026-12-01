import cors from 'cors'
import express from 'express'
import Busboy from 'busboy'
import { createWriteStream } from 'node:fs'
import { mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import {
  addAttempt,
  getDocument,
  getJob,
  getQuiz,
  listAttempts,
  listDocuments,
  listQuizzes,
  saveQuiz,
  updateAttempt,
} from './store.js'
import { createAuthService } from './auth.js'
import { createGeminiService, evaluateQuizAttempt } from './pipeline/gemini.js'
import { createDocumentJob, runQuestionPipeline } from './pipeline/processor.js'

function sanitizeQuizForStudent(quiz) {
  return {
    ...quiz,
    questions: (quiz.questions || []).map(
      ({ correct, explanation, referenceAnswer, keyConcepts, guidanceHint, ...rest }) => rest,
    ),
  }
}

function parseUpload(request, uploadDirectory) {
  return new Promise((resolve, reject) => {
    const parser = Busboy({ headers: request.headers, limits: { fileSize: 30 * 1024 * 1024, fieldSize: 256 * 1024 } })
    let file
    let extractedText = ''
    let streamError
    let pending = 0
    let parserClosed = false

    const finish = () => {
      if (!parserClosed || pending > 0) return
      if (streamError) {
        if (file?.path) unlink(file.path).catch(() => {})
        reject(streamError)
      } else if (file) {
        resolve({ file, extractedText })
      } else {
        reject(new Error('No study material was uploaded.'))
      }
    }

    parser.on('field', (fieldName, value) => {
      if (fieldName === 'extractedText') extractedText = String(value || '')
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
        file = { path: destination, originalname: info.filename, mimetype: info.mimeType, size }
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
  const uploadDirectory = path.resolve(env.STORAGE_PATH || 'server/uploads')
  await mkdir(uploadDirectory, { recursive: true })

  const authService = createAuthService(env.SECRET_KEY)
  const geminiService = createGeminiService(
    env.GEMINI_API_KEY || env.GOOGLE_API_KEY,
    env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  )

  async function requireAdmin(request, response, next) {
    const user = await authService.authenticateHeaders(request.headers)
    if (!user) {
      return response.status(401).json({ message: 'Admin authentication required.' })
    }
    request.admin = user
    next()
  }

  app.use(cors({ origin: env.CLIENT_ORIGIN?.split(',') || true }))
  const jsonParser = express.json({ limit: '8mb' })
  app.use((request, response, next) =>
    request.headers['content-type']?.startsWith('application/json') ? jsonParser(request, response, next) : next(),
  )

  app.get('/api/health', (_, response) =>
    response.json({ ok: true, service: 'quizora-api', aiConfigured: geminiService.configured }),
  )

  // ── Admin Authentication ─────────────────────────────────────────────────
  app.get('/api/auth/status', async (request, response) => {
    response.json(await authService.getStatus(request.headers))
  })

  app.post('/api/auth/setup', async (request, response) => {
    try {
      const result = await authService.setup(request.body || {}, request.headers)
      response.status(201).json(result)
    } catch (error) {
      response.status(error.status || 400).json({ message: error.message })
    }
  })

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

  app.post('/api/analyze-document', requireAdmin, async (request, response) => {
    if (!geminiService.configured) {
      return response.status(503).json({
        message: 'Gemini is not configured. Add GEMINI_API_KEY to .env and restart the server.',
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
    if (!geminiService.configured) {
      return response.status(503).json({
        message: 'Gemini is not configured. Add GEMINI_API_KEY to .env and restart the server.',
      })
    }
    try {
      const { documentId, title, topics, text, questionPlan, level } = request.body || {}
      const questions = await runQuestionPipeline({
        documentId,
        title,
        topics,
        text,
        questionPlan,
        level,
        geminiService,
      })
      response.json({ questions })
    } catch (error) {
      response.status(502).json({ message: error.message || 'AI quiz generation failed.' })
    }
  })

  app.post('/api/grade-answers', async (request, response) => {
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
    const { file, extractedText } = await parseUpload(request, uploadDirectory)
    const result = await createDocumentJob({ file, geminiService, clientText: extractedText })
    response.status(202).json({ quizId: request.params.quizId, ...result })
  })

  app.get('/api/quizzes/:quizId/attempts', requireAdmin, async (request, response) =>
    response.json(await listAttempts(request.params.quizId)),
  )

  app.post('/api/quizzes/:quizId/attempts', async (request, response) => {
    const quiz = await getQuiz(request.params.quizId)
    if (!quiz) return response.status(404).json({ message: 'Quiz not found.' })
    if (quiz.status === 'ended') {
      return response.status(409).json({ message: 'This quiz session has ended and is no longer accepting submissions.' })
    }
    if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting attempts.' })

    const attempt = request.body
    const evaluation = await evaluateQuizAttempt({
      questions: quiz.questions || [],
      answers: attempt.answers || {},
      geminiService,
    })
    const saved = await addAttempt(request.params.quizId, { ...attempt, ...evaluation })
    const questionKey = (quiz.questions || []).map(q => ({
      id: q.id,
      correct: q.correct,
      explanation: q.explanation,
      referenceAnswer: q.referenceAnswer,
      keyConcepts: q.keyConcepts,
    }))
    response.status(201).json({ ...saved, questionKey })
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
