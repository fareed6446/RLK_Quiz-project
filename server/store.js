import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

const dataDirectory = path.resolve('server/data')
const databasePath = path.join(dataDirectory, 'quizora.json')
const initial = { quizzes: [], attempts: [], documents: [], jobs: [] }
async function readDatabase() { await mkdir(dataDirectory, { recursive: true }); try { return { ...structuredClone(initial), ...JSON.parse(await readFile(databasePath, 'utf8')) } } catch { return structuredClone(initial) } }
async function writeDatabase(data) { await mkdir(dataDirectory, { recursive: true }); const temporary = `${databasePath}.tmp`; await writeFile(temporary, JSON.stringify(data, null, 2), 'utf8'); await rename(temporary, databasePath) }
export async function listQuizzes() { return (await readDatabase()).quizzes }
export async function getQuiz(id) { return (await readDatabase()).quizzes.find(quiz => quiz.id === id) || null }
export async function saveQuiz(input) { const data = await readDatabase(); const index = data.quizzes.findIndex(quiz => quiz.id === input.id); const quiz = { ...input, id: input.id || randomUUID(), updatedAt: new Date().toISOString() }; if (index < 0) data.quizzes.unshift({ ...quiz, createdAt: quiz.createdAt || quiz.updatedAt }); else data.quizzes[index] = { ...data.quizzes[index], ...quiz }; await writeDatabase(data); return index < 0 ? data.quizzes[0] : data.quizzes[index] }
export async function addAttempt(quizId, attempt) { const data = await readDatabase(); const saved = { ...attempt, id: attempt.id || randomUUID(), quizId, completedAt: attempt.completedAt || new Date().toISOString() }; data.attempts.unshift(saved); await writeDatabase(data); return saved }
export async function listAttempts(quizId) { return (await readDatabase()).attempts.filter(attempt => attempt.quizId === quizId) }
export async function updateAttempt(quizId, attemptId, patch) { const data = await readDatabase(); const index = data.attempts.findIndex(attempt => attempt.quizId === quizId && attempt.id === attemptId); if (index < 0) return null; data.attempts[index] = { ...data.attempts[index], ...patch, updatedAt: new Date().toISOString() }; await writeDatabase(data); return data.attempts[index] }
export async function getDocument(id) { return (await readDatabase()).documents.find(document => document.id === id) || null }
export async function listDocuments() { return (await readDatabase()).documents }
export async function saveDocument(input) { const data = await readDatabase(); const index = data.documents.findIndex(document => document.id === input.id); const document = { ...input, updatedAt: new Date().toISOString() }; if (index < 0) data.documents.unshift(document); else data.documents[index] = { ...data.documents[index], ...document }; await writeDatabase(data); return document }
export async function getJob(id) { return (await readDatabase()).jobs.find(job => job.id === id) || null }
export async function saveJob(input) { const data = await readDatabase(); const index = data.jobs.findIndex(job => job.id === input.id); const job = { ...input, updatedAt: new Date().toISOString() }; if (index < 0) data.jobs.unshift(job); else data.jobs[index] = { ...data.jobs[index], ...job }; await writeDatabase(data); return job }
