import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import Busboy from 'busboy'
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { addAttempt, getDocument, getJob, getQuiz, listAttempts, listDocuments, listQuizzes, saveQuiz, updateAttempt } from './store.js'
import { createGeminiService } from './pipeline/gemini.js'
import { createDocumentJob } from './pipeline/processor.js'

const app = express()
const port = Number(process.env.PORT || 3001)
const uploadDirectory = path.resolve('server/uploads')
await mkdir(uploadDirectory, { recursive: true })
const geminiService = createGeminiService(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL)
function parseUpload(request) { return new Promise((resolve, reject) => { const parser = Busboy({ headers: request.headers, limits: { fileSize: 30 * 1024 * 1024 } }); let file; let streamError; let pending = 0; let parserClosed = false; const finish = () => { if (!parserClosed || pending > 0) return; streamError ? reject(streamError) : file ? resolve(file) : reject(new Error('No study material was uploaded.')) }; parser.on('file', (fieldName, stream, info) => { pending += 1; const safeName = `${Date.now()}-${info.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`; const destination = path.join(uploadDirectory, safeName); const output = createWriteStream(destination); let size = 0; stream.on('data', chunk => { size += chunk.length }); stream.on('limit', () => { streamError = new Error('Uploaded file exceeds the 30 MB limit.') }); stream.pipe(output); output.on('close', () => { file = { path: destination, originalname: info.filename, mimetype: info.mimeType, size }; pending -= 1; finish() }); }); parser.on('error', reject); parser.on('close', () => { parserClosed = true; finish() }); request.pipe(parser) }) }
app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(',') || true }))
const jsonParser = express.json({ limit: '8mb' })
app.use((request, response, next) => request.headers['content-type']?.startsWith('application/json') ? jsonParser(request, response, next) : next())
app.use('/uploads', express.static(uploadDirectory))
app.get('/api/health', (_, response) => response.json({ ok: true, service: 'quizora-api' }))
app.get('/api/documents', async (_, response) => response.json(await listDocuments()))
app.get('/api/documents/:documentId', async (request, response) => { const document = await getDocument(request.params.documentId); if (!document) return response.status(404).json({ message: 'Document not found.' }); response.json(document) })
app.get('/api/jobs/:jobId', async (request, response) => { const job = await getJob(request.params.jobId); if (!job) return response.status(404).json({ message: 'Processing job not found.' }); response.json(job) })
app.get('/api/quizzes', async (_, response) => response.json(await listQuizzes()))
app.get('/api/quizzes/:quizId', async (request, response) => { const quiz = await getQuiz(request.params.quizId); if (!quiz) return response.status(404).json({ message: 'Quiz not found.' }); response.json(quiz) })
app.put('/api/quizzes/:quizId', async (request, response) => { if (request.params.quizId !== request.body.id) return response.status(400).json({ message: 'Quiz ID mismatch.' }); response.json(await saveQuiz(request.body)) })
app.post('/api/quizzes', async (request, response) => response.status(201).json(await saveQuiz(request.body)))
app.post('/api/quizzes/:quizId/material', async (request, response) => { const file = await parseUpload(request); const result = await createDocumentJob({ file, geminiService }); response.status(202).json({ quizId: request.params.quizId, ...result }) })
app.get('/api/quizzes/:quizId/attempts', async (request, response) => response.json(await listAttempts(request.params.quizId)))
app.post('/api/quizzes/:quizId/attempts', async (request, response) => { const quiz = await getQuiz(request.params.quizId); if (!quiz) return response.status(404).json({ message: 'Quiz not found.' }); if (quiz.status !== 'live') return response.status(409).json({ message: 'This quiz is not accepting attempts.' }); const attempt = request.body; const mcqs = (quiz.questions || []).filter(question => question.type === 'mcq'); const written = (quiz.questions || []).filter(question => question.type === 'written'); const correct = mcqs.filter(question => attempt.answers?.[question.id] === question.correct).length; let writtenGrading = []; try { writtenGrading = await geminiService.gradeWrittenAnswers(quiz.questions || [], attempt.answers || {}) } catch (error) { writtenGrading = written.filter(question => attempt.answers?.[question.id]?.trim()).map(question => ({ questionId: question.id, similarity: 0, feedback: `AI grading unavailable: ${error.message}` })) } const writtenScore = writtenGrading.length ? Math.round(writtenGrading.reduce((sum, item) => sum + item.similarity, 0) / writtenGrading.length) : null; const score = Math.round(((correct + writtenGrading.reduce((sum, item) => sum + item.similarity / 100, 0)) / Math.max(mcqs.length + written.length, 1)) * 100); const feedback = `MCQs: ${correct}/${mcqs.length} correct${writtenGrading.length ? ` · Written: ${writtenScore}% conceptual match` : ''}`; response.status(201).json(await addAttempt(request.params.quizId, { ...attempt, score, writtenScore, writtenGrading, feedback, status: 'graded' })) })
app.put('/api/quizzes/:quizId/attempts/:attemptId', async (request, response) => { const updated = await updateAttempt(request.params.quizId, request.params.attemptId, request.body); if (!updated) return response.status(404).json({ message: 'Attempt not found.' }); response.json(updated) })
app.use((error, _, response, __) => { console.error(error); response.status(500).json({ message: 'Unexpected server error.' }) })
app.listen(port, () => console.log(`Quizora API listening on http://localhost:${port}`))
