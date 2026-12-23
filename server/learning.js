import express from 'express'
import { createHmac, randomUUID, createHash, randomInt, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile, stat, unlink } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { readLearning, updateLearning, listStudents, listAdmins, getOrCreateAuthSecret } from './store.js'
import { hashPassword, verifyPassword, extractBearerToken } from './auth.js'
import { studentInScope, isMainAdmin, adminScope, clean as cleanScope } from './scope.js'
import { extractLearningDocument } from './learning-extractor.js'
import { suggestOutline, suggestBookSections, suggestPdfChapters } from './learning-outline.js'
import { planCurriculum, validateCurriculumPlan } from './learning-curriculum.js'
import { chapterPagesFor } from './learning-reading.js'
import { topicQuizPlans } from './learning-topic-quizzes.js'
import { bookAssessmentPlans } from './learning-assessments.js'
import { chapterGenerationChunks, chapterTestPlans, pdfBookReadiness } from './learning-batch.js'
import { extractBookTitle, titleFromFileName } from '../shared/bookTitle.js'
import { parseAcademicFile, planAcademicImport } from './academicImport.js'

const id = () => randomUUID()
const now = () => new Date().toISOString()
const clean = value => String(value ?? '').trim()
export const learningLocalDate = (timezone, at = new Date()) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at) }
  catch { throw http(400, 'Invalid timezone.') }
}
const learningAddDays = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
export function learningReviewQueue(rows, timezone, at = new Date()) {
  const today = learningLocalDate(timezone, at)
  return { today, due: rows.filter(row => row.dueDate <= today), upcoming: rows.filter(row => row.dueDate > today) }
}
export function scheduleLearningTasks(tasks, preferences, today) {
  let date = today, capacity = preferences.dailyMinutes
  const deadline = preferences.targetDate || learningAddDays(today, 365)
  for (const task of tasks) {
    task.scheduledDate = null
    if (task.status !== 'OPEN' || task.estimatedMinutes > preferences.dailyMinutes) continue
    if (capacity < task.estimatedMinutes) { date = learningAddDays(date, 1); capacity = preferences.dailyMinutes }
    if (date > deadline) continue
    task.scheduledDate = date; capacity -= task.estimatedMinutes
  }
  for (const task of tasks) task.scheduledToday = task.scheduledDate === today
  return { unmetMinutes: tasks.filter(task => task.status === 'OPEN' && !task.scheduledToday).reduce((sum, task) => sum + task.estimatedMinutes, 0), unmetByTargetMinutes: tasks.filter(task => task.status === 'OPEN' && !task.scheduledDate).reduce((sum, task) => sum + task.estimatedMinutes, 0) }
}
const http = (status, message) => Object.assign(new Error(message), { status })
const requireText = (value, label, max = 200) => {
  const text = clean(value)
  if (!text || text.length > max) throw http(400, `${label} is required (maximum ${max} characters).`)
  return text
}
const optionalText = (value, label, max = 200) => {
  const text = clean(value)
  if (text.length > max) throw http(400, `${label} must be at most ${max} characters.`)
  return text
}
const requireRevision = (row, input) => {
  if (!Number.isInteger(input?.revision) || input.revision !== (row.revision || 0)) throw http(409, 'Record changed. Reload before editing.')
}
const list = (db, name) => db[name] || []
const byId = (db, name, key) => list(db, name).find(row => row.id === key)
const visibleNode = (db, node) => {
  while (node) {
    if (node.status === 'HIDDEN') return false
    node = byId(db, 'nodes', node.parentId)
  }
  return true
}
const publicAccount = student => ({ id: student.id, name: student.name, email: student.email, rollNumber: student.rollNumber })
const safeQuestion = question => ({ id: question.id, nodeId: question.nodeId, type: question.type, prompt: question.prompt, options: question.options.map(option => ({ id: option.id, text: option.text })), points: question.points })
const published = (db, book) => !book?.archived && !book?.unpublished && book?.activeVersionId && byId(db, 'versions', book.activeVersionId)?.status === 'PUBLISHED'
const weeksFor = version => [...(version?.weekPlan || [])].sort((a, b) => a.number - b.number)
const publishedCurriculum = (db, version) => db.curricula.find(row => row.id === version?.curriculumId && row.status === 'PUBLISHED')
const learningStructure = (db, version, nodes) => {
  const curriculum = publishedCurriculum(db, version)
  if (!curriculum) return { weeks: weeksFor(version), nodes }
  const assignmentWeek = new Map(curriculum.weeks.flatMap(week => week.assignments.filter(row => row.kind === 'LEARN').map(row => [row.nodeId, week.number])))
  const descendantsWeek = node => {
    const direct = assignmentWeek.get(node.id)
    if (direct) return direct
    const childWeeks = nodes.filter(child => child.parentId === node.id).map(descendantsWeek).filter(Boolean)
    return childWeeks.length ? Math.min(...childWeeks) : null
  }
  return { weeks: curriculum.weeks.map(week => ({ number: week.number, title: week.kind === 'FINAL' ? 'Final assessment' : week.kind === 'REVISION' ? 'Cumulative revision' : `Month ${week.monthIndex}, Week ${week.number}`, description: `${week.usedMinutes} of ${week.budgetMinutes} minutes planned${week.kind === 'FINAL' ? ' (assessment time reserved)' : ''}`, kind: week.kind, monthIndex: week.monthIndex, assignments: week.assignments })), nodes: nodes.map(node => ({ ...node, weekNumber: descendantsWeek(node) })) }
}
const weekNumberFor = (version, value) => {
  if (value === null || value === '') return null
  const number = Number(value)
  if (!Number.isInteger(number) || !weeksFor(version).some(week => week.number === number)) throw http(400, 'Choose an existing week in this book version.')
  return number
}
const nodeRank = { CHAPTER: 1, TOPIC: 2, SUBTOPIC: 3, CONCEPT: 4, SECTION: 5 }
const validSourceRefs = (db, versionId, refs) => Array.isArray(refs) && refs.every(ref => {
  const source = byId(db, 'sources', ref?.sourceId)
  const start = Number(ref?.pageStart), end = Number(ref?.pageEnd)
  return source?.versionId === versionId && source.status === 'SUCCEEDED' && Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= source.pages.length && source.pages.slice(start - 1, end).every(page => clean(page.text).length > 0)
})
const evidenceText = value => clean(value).normalize('NFKC').toLocaleLowerCase('en').replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
const evidenceInExcerpt = (excerpt, evidence) => evidenceText(evidence).length >= 8 && evidenceText(excerpt).includes(evidenceText(evidence))
const evidenceInRefs = (db, refs, evidence) => evidenceText(evidence).length >= 8 && (refs || []).some(ref => evidenceInExcerpt(byId(db, 'sources', ref.sourceId)?.pages.slice(Number(ref.pageStart) - 1, Number(ref.pageEnd)).map(page => page.text).join(' ') || '', evidence))
const claimsInRefs = (db, resource) => Array.isArray(resource.claimEvidence) && resource.claimEvidence.length > 0 && resource.body === resource.claimEvidence.map(item => item.text).join('\n\n') && resource.claimEvidence.every(item => clean(item.text).length >= 10 && evidenceInRefs(db, resource.sourceRefs, item.evidence))
const descendants = (db, versionId, nodeId) => {
  const nodes = list(db, 'nodes').filter(node => node.versionId === versionId)
  if (!nodeId) return nodes
  const selected = new Set([nodeId])
  let changed = true
  while (changed) {
    changed = false
    for (const node of nodes) if (selected.has(node.parentId) && !selected.has(node.id)) { selected.add(node.id); changed = true }
  }
  return nodes.filter(node => selected.has(node.id))
}

export function masteryFor(db, studentId, nodeId, { days = 30, minEvidence = 5 } = {}) {
  const since = Date.now() - days * 86400000
  const target = byId(db, 'nodes', nodeId)
  const tree = target ? descendants(db, target.versionId, nodeId).filter(node => visibleNode(db, node)) : []
  const nodeIds = new Set(tree.length ? tree.map(node => node.id) : [nodeId])
  const carry = (byId(db, 'versions', target?.versionId)?.progressCarryMap || []).filter(row => row.carryMastery && nodeIds.has(row.toNodeId))
  const carriedQuestions = new Map(carry.map(row => [row.fromNodeId, { toNodeId: row.toNodeId, ids: new Set(db.questions.filter(question => question.nodeId === row.toNodeId && question.status === 'APPROVED').map(question => question.logicalQuestionId)) }]))
  const latest = new Map()
  for (const attempt of list(db, 'attempts')) {
    if (attempt.studentId !== studentId || attempt.status !== 'GRADED' || Date.parse(attempt.submittedAt) < since) continue
    for (const item of attempt.items) {
      const mapped = carriedQuestions.get(item.nodeId)
      const evidenceNodeId = nodeIds.has(item.nodeId) ? item.nodeId : mapped?.ids.has(item.logicalQuestionId) ? mapped.toNodeId : null
      if (!evidenceNodeId) continue
      const key = item.logicalQuestionId
      if (!latest.has(key) || Date.parse(latest.get(key).at) <= Date.parse(attempt.submittedAt)) {
        latest.set(key, { earned: item.earned || 0, possible: item.points, at: attempt.submittedAt, nodeId: evidenceNodeId })
      }
    }
  }
  const evidence = [...latest.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 20)
  const possible = evidence.reduce((sum, item) => sum + item.possible, 0)
  const earned = evidence.reduce((sum, item) => sum + item.earned, 0)
  const score = possible ? 100 * earned / possible : null
  const leaves = tree.filter(node => !tree.some(child => child.parentId === node.id))
  const coveredLeaves = leaves.filter(node => evidence.some(item => item.nodeId === node.id)).length
  const status = !evidence.length ? 'NOT_ASSESSED' : evidence.length < minEvidence || (leaves.length > 0 && coveredLeaves < leaves.length) ? 'INSUFFICIENT' : score < 50 ? 'WEAK' : score < 80 ? 'DEVELOPING' : score < 90 ? 'PROFICIENT' : 'MASTERED'
  return { nodeId, score, evidenceCount: evidence.length, status, earnedPoints: earned, possiblePoints: possible, assessedLeafNodes: coveredLeaves, requiredLeafNodes: leaves.length, calculatedAt: now(), policyVersion: 1 }
}

const coverageFor = (db, studentId, books) => books.map(book => {
  const version = byId(db, 'versions', book.activeVersionId)
  const nodes = db.nodes.filter(node => node.versionId === version.id && visibleNode(db, node))
  const mastery = new Map(nodes.map(node => [node.id, masteryFor(db, studentId, node.id)]))
  const read = new Set(db.progress.filter(row => row.studentId === studentId && row.readAt).map(row => row.nodeId))
  const summary = members => ({ requiredNodes: members.length, readNodes: members.filter(node => read.has(node.id)).length, assessedNodes: members.filter(node => mastery.get(node.id).evidenceCount > 0).length, adequateEvidenceNodes: members.filter(node => !['NOT_ASSESSED', 'INSUFFICIENT'].includes(mastery.get(node.id).status)).length, weakNodes: members.filter(node => mastery.get(node.id).status === 'WEAK').length, coveragePercent: members.length ? Math.round(100 * members.filter(node => read.has(node.id)).length / members.length) : 0 })
  const assignedWeeks = new Map((publishedCurriculum(db, version)?.weeks || []).flatMap(week => week.assignments.filter(row => row.kind === 'LEARN').map(row => [row.nodeId, week.number])))
  const weekOf = node => {
    if (assignedWeeks.has(node.id)) return assignedWeeks.get(node.id)
    let root = node
    while (root.parentId) {
      const parent = byId(db, 'nodes', root.parentId)
      if (!parent) break
      root = parent
    }
    return root.weekNumber ?? null
  }
  const weeks = learningStructure(db, version, nodes).weeks.map(week => ({ number: week.number, title: week.title, ...summary(nodes.filter(node => weekOf(node) === week.number)) }))
  return { bookId: book.id, title: book.title, versionId: version.id, ...summary(nodes), weeks }
})

function signStudent(studentId, secret, tokenVersion) {
  const body = Buffer.from(JSON.stringify({ sub: studentId, role: 'learner', tv: tokenVersion, exp: Date.now() + 7 * 86400000 })).toString('base64url')
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}
function readStudentToken(token, secret) {
  const [body, signature] = String(token || '').split('.')
  if (!body || !signature) return null
  const expected = createHmac('sha256', secret).update(body).digest('base64url')
  const actualBytes = Buffer.from(signature), expectedBytes = Buffer.from(expected)
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) return null
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString())
    return parsed.role === 'learner' && parsed.exp > Date.now() ? parsed : null
  } catch { return null }
}

export function createLearningRouter({ authService, env, getActiveGemini }) {
  const router = express.Router()
  const enabled = env.LEARNING_ENABLED !== 'false'
  const loginAttempts = new Map()
  router.use((request, response, next) => enabled ? next() : response.status(404).json({ message: 'Learning is disabled.' }))
  const publicNodes = (db, book) => db.nodes.filter(node => node.versionId === book.activeVersionId && visibleNode(db, node) && db.resources.some(resource => resource.nodeId === node.id && resource.status === 'APPROVED'))

  // Public reading exposes only reviewed material from the active published
  // version. Enrollment, source files, answer keys, and personal data stay gated.
  router.get('/public/books', async (_request, response) => {
    const db = await readLearning()
    const items = db.books.filter(book => published(db, book)).map(book => ({ id: book.id, title: book.title, author: book.author || '', subject: byId(db, 'subjects', book.subjectId)?.name || '', lessonCount: publicNodes(db, book).length, weekCount: learningStructure(db, byId(db, 'versions', book.activeVersionId), publicNodes(db, book)).weeks.length })).sort((a, b) => a.title.localeCompare(b.title))
    response.json({ items, total: items.length })
  })
  router.get('/public/books/:bookId/structure', async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    if (!published(db, book)) throw http(404, 'Published book not found.')
    const nodes = publicNodes(db, book).sort((a, b) => a.sortOrder - b.sortOrder)
    const structure = learningStructure(db, byId(db, 'versions', book.activeVersionId), nodes)
    const subject = byId(db, 'subjects', book.subjectId), cohort = byId(db, 'cohorts', subject?.cohortId), program = byId(db, 'programs', cohort?.programId)
    const nodeIds = new Set(nodes.map(node => node.id))
    response.json({ book: { id: book.id, title: book.title, author: book.author || '' }, academic: { program: program?.name, cohort: cohort?.name, subject: subject?.name }, weeks: structure.weeks,
      nodes: structure.nodes.map(node => ({ id: node.id, parentId: node.parentId, weekNumber: node.weekNumber ?? null, title: node.title, type: node.type, sortOrder: node.sortOrder, objectives: node.objectives || [], estimatedMinutes: node.estimatedMinutes })),
      resources: db.resources.filter(row => nodeIds.has(row.nodeId) && row.status === 'APPROVED').map(row => ({ nodeId: row.nodeId, status: row.status, claimEvidence: (row.claimEvidence || []).map(item => ({ kind: item.kind })) })),
      questions: db.questions.filter(row => nodeIds.has(row.nodeId) && row.status === 'APPROVED').map(row => ({ nodeId: row.nodeId, status: row.status })),
      cards: db.flashcards.filter(row => nodeIds.has(row.nodeId) && row.status === 'APPROVED').map(row => ({ nodeId: row.nodeId, status: row.status })),
      blueprints: db.blueprints.filter(row => row.bookId === book.id && row.versionId === book.activeVersionId && row.active && (!row.nodeId || nodeIds.has(row.nodeId))).map(row => ({ nodeId: row.nodeId, active: true, assessmentKind: row.assessmentKind || null, ...(row.assessmentKind === 'TOPIC_QUIZ' ? { topicTitle: row.topicTitle, pageNumber: row.pageNumber } : {}) })) })
  })
  router.get('/public/nodes/:nodeId/content', async (request, response) => {
    const db = await readLearning(), node = byId(db, 'nodes', request.params.nodeId), version = byId(db, 'versions', node?.versionId), book = byId(db, 'books', version?.bookId)
    if (!published(db, book) || version.id !== book.activeVersionId || !visibleNode(db, node)) throw http(404, 'Published lesson not found.')
    const resources = db.resources.filter(resource => resource.nodeId === node.id && resource.status === 'APPROVED').map(resource => ({ id: resource.id, kind: resource.kind, body: resource.body, sections: (resource.claimEvidence || []).map(item => ({ kind: item.kind, text: item.text })), sourcePages: (resource.sourceRefs || []).map(ref => ({ pageStart: ref.pageStart, pageEnd: ref.pageEnd })) }))
    if (!resources.length) throw http(404, 'Published lesson not found.')
    const topicQuizzes = db.blueprints.filter(row => row.bookId === book.id && row.versionId === version.id && row.nodeId === node.id && row.assessmentKind === 'TOPIC_QUIZ' && row.active).map(row => ({ id: row.id, pageNumber: row.pageNumber, topicTitle: row.topicTitle, questionCount: row.questionIds.length }))
    const flashcards = db.flashcards.filter(row => row.nodeId === node.id && row.versionId === version.id && row.status === 'APPROVED').map(row => ({ id: row.id, front: row.front, back: row.back, evidence: row.evidence || '', sourcePages: (row.sourceRefs || []).map(ref => ({ pageStart: ref.pageStart, pageEnd: ref.pageEnd })) }))
    response.json({ node: { id: node.id, title: node.title, objectives: node.objectives || [] }, resources, chapterPages: chapterPagesFor(db, book, node), topicQuizzes, flashcards })
  })

  router.get('/public/topic-quizzes/:quizId', async (request, response) => {
    const db = await readLearning(), quiz = byId(db, 'blueprints', request.params.quizId), book = byId(db, 'books', quiz?.bookId)
    if (!published(db, book) || quiz?.versionId !== book.activeVersionId || !quiz.active || quiz.assessmentKind !== 'TOPIC_QUIZ') throw http(404, 'Topic quiz not found.')
    const questions = quiz.questionIds.map(questionId => byId(db, 'questions', questionId)).filter(row => row?.versionId === quiz.versionId && row.status === 'APPROVED' && row.type === 'MCQ')
    response.json({ id: quiz.id, title: quiz.title, topicTitle: quiz.topicTitle, questions: questions.map(safeQuestion) })
  })
  router.post('/public/topic-quizzes/:quizId/submit', async (request, response) => {
    const db = await readLearning(), quiz = byId(db, 'blueprints', request.params.quizId), book = byId(db, 'books', quiz?.bookId)
    if (!published(db, book) || quiz?.versionId !== book.activeVersionId || !quiz.active || quiz.assessmentKind !== 'TOPIC_QUIZ') throw http(404, 'Topic quiz not found.')
    const answers = request.body?.answers
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw http(400, 'Submit answers for this quiz.')
    const questions = quiz.questionIds.map(questionId => byId(db, 'questions', questionId)).filter(row => row?.versionId === quiz.versionId && row.status === 'APPROVED' && row.type === 'MCQ')
    const results = questions.map(question => ({ id: question.id, correct: answers[question.id] === question.correctOptionId, correctOptionId: question.correctOptionId, explanation: question.explanation || '' }))
    response.json({ total: results.length, correct: results.filter(row => row.correct).length, results })
  })

  router.post('/auth/login', async (request, response) => {
    const email = clean(request.body?.email).toLowerCase()
    const password = String(request.body?.password || '')
    if (!email || !password) throw http(400, 'Email and password are required.')
    const rateKey = `${request.ip}:${email}`
    const recent = (loginAttempts.get(rateKey) || []).filter(at => Date.now() - at < 600000)
    if (recent.length >= 10) throw http(429, 'Too many sign-in attempts. Try again later.')
    try {
      const staffLogin = await authService.login({ email, password })
      loginAttempts.delete(rateKey)
      return response.json({ ...staffLogin, role: 'staff' })
    } catch (error) {
      if (error.status !== 401) throw error
    }
    const account = (await readLearning()).accounts.find(row => row.email === email)
    const student = (await listStudents()).find(row => row.id === account?.studentId && row.active !== false)
    if (!student || !account?.active || !verifyPassword(password, account.salt, account.passwordHash)) {
      recent.push(Date.now())
      if (loginAttempts.size > 10000) loginAttempts.clear()
      loginAttempts.set(rateKey, recent)
      throw http(401, 'Invalid email or password.')
    }
    loginAttempts.delete(rateKey)
    const secret = env.SECRET_KEY && env.SECRET_KEY !== 'replace-for-production' ? env.SECRET_KEY : await getOrCreateAuthSecret()
    response.json({ token: signStudent(student.id, secret, account.tokenVersion || 0), user: publicAccount(student), role: 'learner' })
  })

  router.use(async (request, response, next) => {
    const admin = await authService.authenticateHeaders(request.headers)
    if (admin) { request.learningActor = { type: 'staff', admin }; return next() }
    const secret = env.SECRET_KEY && env.SECRET_KEY !== 'replace-for-production' ? env.SECRET_KEY : await getOrCreateAuthSecret()
    const token = readStudentToken(extractBearerToken(request.headers), secret)
    if (token) {
      const db = await readLearning()
      const account = db.accounts.find(row => row.studentId === token.sub && row.active && (row.tokenVersion || 0) === token.tv)
      const student = (await listStudents()).find(row => row.id === token.sub && row.active !== false)
      if (account && student) { request.learningActor = { type: 'student', student }; return next() }
    }
    response.status(401).json({ message: 'Learning sign-in required.' })
  })
  const staff = (request, _response, next) => request.learningActor.type === 'staff' ? next() : next(http(403, 'Staff access required.'))
  const mainOnly = (request, _response, next) => isMainAdmin(request.learningActor.admin) ? next() : next(http(403, 'Main administrator access required.'))
  const learner = (request, _response, next) => request.learningActor.type === 'student' ? next() : next(http(403, 'Learner access required.'))
  const studentsInScope = async admin => {
    const students = (await listStudents()).filter(student => studentInScope(admin, student))
    if (isMainAdmin(admin)) return students
    const db = await readLearning()
    const cohortIds = new Set(db.teachingAssignments.filter(row => row.adminId === admin.id && row.active).map(row => byId(db, 'subjects', row.subjectId)?.cohortId))
    const cohorts = db.cohorts.filter(row => cohortIds.has(row.id))
    return students.filter(student => cohorts.some(cohort => cohort.department.toLowerCase() === student.department.toLowerCase() && cohort.session.toLowerCase() === student.session.toLowerCase() && cohort.semester.toLowerCase() === student.semester.toLowerCase() && (!cohort.section || cohort.section.toLowerCase() === student.section.toLowerCase())))
  }
  const cohortInScope = (admin, cohort) => isMainAdmin(admin) || studentInScope(admin, { department: cohort.department, session: cohort.session, semester: cohort.semester, section: cohort.section })
  const departmentInScope = (admin, department) => Boolean(department && adminScope(admin).departments.some(value => cleanScope(value) === cleanScope(department.code)))
  const canUseProgram = (db, admin, program) => {
    if (!program) return false
    if (isMainAdmin(admin)) return true
    const department = byId(db, 'departments', program.departmentId)
    if (!department?.active || !departmentInScope(admin, department)) return false
    return admin.role === 'hod' ? department.hodAdminId === admin.id : admin.role === 'teacher'
  }
  const canUploadProgram = (db, admin, program) => isMainAdmin(admin) || admin.role === 'teacher' && canUseProgram(db, admin, program)
  const canManageProgram = (db, admin, program) => isMainAdmin(admin) || admin.role === 'hod' && canUseProgram(db, admin, program)
  const inCohort = (cohort, student) => cohort.department.toLowerCase() === student.department.toLowerCase() && cohort.session.toLowerCase() === student.session.toLowerCase() && cohort.semester.toLowerCase() === student.semester.toLowerCase() && (!cohort.section || cohort.section.toLowerCase() === student.section.toLowerCase())
  const checkBook = (db, request, book, draft = false) => {
    if (!book) throw http(404, 'Book not found.')
    const subject = byId(db, 'subjects', book.subjectId)
    const cohort = byId(db, 'cohorts', subject?.cohortId)
    if (!cohort) throw http(404, 'Book not found.')
    if (request.learningActor.type === 'staff') {
      const program = byId(db, 'programs', cohort.programId)
      if (program?.departmentId && canUseProgram(db, request.learningActor.admin, program)) return { subject, cohort }
      if (!cohortInScope(request.learningActor.admin, cohort)) throw http(404, 'Book not found.')
      if (!isMainAdmin(request.learningActor.admin) && !db.teachingAssignments.some(row => row.adminId === request.learningActor.admin.id && row.subjectId === subject.id && row.active)) throw http(404, 'Book not found.')
    } else {
      const enrollment = list(db, 'enrollments').find(row => row.bookId === book.id && row.studentId === request.learningActor.student.id && row.active)
      if (!enrollment || !published(db, book) || draft) throw http(404, 'Book not found.')
    }
    return { subject, cohort }
  }
  const bookView = (request, book) => request.learningActor.type === 'staff' ? book : (({ draftVersionId, ...publicBook }) => publicBook)(book)
  const activeVersion = (db, request, book) => {
    const versionId = request.learningActor.type === 'student' ? book.activeVersionId : book.draftVersionId || book.activeVersionId
    return byId(db, 'versions', versionId)
  }
  const audit = (db, request, action, targetId) => db.audit.push({ id: id(), actorId: request.learningActor.admin?.id || request.learningActor.student?.id, action, targetId, at: now() })

  router.get('/auth/me', (request, response) => response.json(request.learningActor.type === 'staff' ? request.learningActor.admin : publicAccount(request.learningActor.student)))
  router.post('/auth/logout', learner, async (request, response) => {
    await updateLearning(db => {
      const account = db.accounts.find(row => row.studentId === request.learningActor.student.id && row.active)
      if (!account) throw http(401, 'Learning sign-in required.')
      account.tokenVersion = (account.tokenVersion || 0) + 1
      account.updatedAt = now()
      audit(db, request, 'LEARNER_SIGNED_OUT', account.studentId)
    })
    response.json({ ok: true })
  })
  router.post('/auth/change-password', learner, async (request, response) => {
    const currentPassword = String(request.body?.currentPassword || '')
    const newPassword = String(request.body?.newPassword || '')
    if (newPassword.length < 12) throw http(400, 'New password must contain at least 12 characters.')
    const result = await updateLearning(db => {
      const account = db.accounts.find(row => row.studentId === request.learningActor.student.id && row.active)
      if (!account || !verifyPassword(currentPassword, account.salt, account.passwordHash)) throw http(400, 'Current password is incorrect.')
      if (currentPassword === newPassword) throw http(400, 'Choose a different new password.')
      Object.assign(account, hashPassword(newPassword), { tokenVersion: (account.tokenVersion || 0) + 1, updatedAt: now() })
      audit(db, request, 'LEARNER_PASSWORD_CHANGED', account.studentId)
      return { studentId: account.studentId, tokenVersion: account.tokenVersion }
    })
    const secret = env.SECRET_KEY && env.SECRET_KEY !== 'replace-for-production' ? env.SECRET_KEY : await getOrCreateAuthSecret()
    response.json({ token: signStudent(result.studentId, secret, result.tokenVersion) })
  })
  router.get('/students', staff, async (request, response) => response.json((await studentsInScope(request.learningActor.admin)).map(publicAccount)))
  router.post('/students/:studentId/account', staff, async (request, response) => {
    const student = (await studentsInScope(request.learningActor.admin)).find(row => row.id === request.params.studentId)
    if (!student) throw http(404, 'Student not found.')
    const password = requireText(request.body?.password, 'Password', 200)
    if (password.length < 12) throw http(400, 'Password must contain at least 12 characters.')
    const credentials = hashPassword(password)
    const account = await updateLearning(db => {
      const old = db.accounts.find(row => row.studentId === student.id)
      const row = { studentId: student.id, email: student.email.toLowerCase(), ...credentials, active: true, tokenVersion: (old?.tokenVersion || 0) + 1, updatedAt: now() }
      if (old) Object.assign(old, row)
      else db.accounts.push(row)
      audit(db, request, 'LEARNER_ACCOUNT_PROVISIONED', student.id)
      return { studentId: student.id, email: row.email }
    })
    response.json(account)
  })

  router.get('/departments', staff, async (request, response) => {
    const db = await readLearning()
    response.json(db.departments.filter(row => isMainAdmin(request.learningActor.admin) || departmentInScope(request.learningActor.admin, row) && (request.learningActor.admin.role !== 'hod' || row.hodAdminId === request.learningActor.admin.id)))
  })
  router.post('/departments', staff, mainOnly, async (request, response) => {
    const row = await updateLearning(db => {
      const name = requireText(request.body?.name, 'Department name')
      const code = requireText(request.body?.code, 'Department code', 30).toUpperCase()
      if (db.departments.some(item => item.code === code || cleanScope(item.name) === cleanScope(name))) throw http(409, 'Department already exists.')
      const department = { id: id(), name, code, hodAdminId: null, active: true, revision: 0, createdAt: now(), updatedAt: now() }
      db.departments.push(department); audit(db, request, 'DEPARTMENT_CREATED', department.id)
      return department
    })
    response.status(201).json(row)
  })
  router.patch('/departments/:departmentId', staff, mainOnly, async (request, response) => {
    const admins = await listAdmins()
    const row = await updateLearning(db => {
      const department = byId(db, 'departments', request.params.departmentId)
      if (!department) throw http(404, 'Department not found.')
      requireRevision(department, request.body)
      if (request.body?.name !== undefined) department.name = requireText(request.body.name, 'Department name')
      if (request.body?.hodAdminId !== undefined) {
        const hod = admins.find(admin => admin.id === request.body.hodAdminId && admin.role === 'hod' && admin.active !== false)
        if (request.body.hodAdminId && (!hod || !departmentInScope(hod, department))) throw http(400, 'Choose an active HOD assigned to this department.')
        department.hodAdminId = request.body.hodAdminId || null
      }
      if (request.body?.active !== undefined) {
        if (typeof request.body.active !== 'boolean') throw http(400, 'Active must be true or false.')
        if (!request.body.active && db.programs.some(item => item.departmentId === department.id && item.active)) throw http(409, 'Archive department programs first.')
        department.active = request.body.active
      }
      department.revision++; department.updatedAt = now(); audit(db, request, 'DEPARTMENT_UPDATED', department.id)
      return department
    })
    response.json(row)
  })

  router.get('/programs', staff, async (request, response) => {
    const db = await readLearning()
    if (isMainAdmin(request.learningActor.admin)) return response.json(db.programs)
    const subjectIds = new Set(db.teachingAssignments.filter(row => row.adminId === request.learningActor.admin.id && row.active).map(row => row.subjectId))
    const programIds = new Set(db.subjects.filter(row => subjectIds.has(row.id)).map(row => byId(db, 'cohorts', row.cohortId)).filter(row => row && cohortInScope(request.learningActor.admin, row)).map(row => row.programId))
    response.json(db.programs.filter(row => programIds.has(row.id) || row.departmentId && canUseProgram(db, request.learningActor.admin, row)))
  })
  router.post('/academic-import/:mode', staff, express.raw({ type: 'application/octet-stream', limit: '2mb' }), async (request, response) => {
    const actor = request.learningActor.admin
    if (!isMainAdmin(actor) && actor.role !== 'hod') throw http(403, 'HOD access required.')
    if (!['preview', 'apply'].includes(request.params.mode)) throw http(404, 'Import action not found.')
    if (!Buffer.isBuffer(request.body)) throw http(400, 'Choose an Excel or CSV file.')
    let rows
    try { rows = parseAcademicFile(request.body, clean(request.query.fileName)) }
    catch (error) { throw http(error.status || 400, error.message) }
    const admins = await listAdmins()
    if (request.params.mode === 'preview') {
      const plan = planAcademicImport(await readLearning(), admins, actor, rows)
      return response.json({ valid: plan.valid, errors: plan.errors, rows: plan.rows, counts: plan.counts })
    }
    const result = await updateLearning(db => {
      const plan = planAcademicImport(db, admins, actor, rows)
      if (!plan.valid) throw http(400, `Import has ${plan.errors.length} invalid row(s). Preview the file again.`)
      const timestamp = now()
      for (const [collection, entries] of Object.entries(plan.create)) {
        for (const entry of entries) {
          const existing = collection === 'assignments' && db.teachingAssignments.find(item => item.adminId === entry.adminId && item.subjectId === entry.subjectId)
          if (existing) { Object.assign(existing, entry, { id: existing.id, assignedAt: timestamp }); audit(db, request, 'TEACHER_ASSIGNED', existing.id); continue }
          const record = { ...entry, ...(collection === 'assignments' ? { assignedAt: timestamp } : { createdAt: timestamp, updatedAt: timestamp }) }
          const target = collection === 'assignments' ? db.teachingAssignments : db[collection]
          target.push(record)
          audit(db, request, { programs: 'PROGRAM_CREATED', cohorts: 'COHORT_CREATED', subjects: 'SUBJECT_CREATED', assignments: 'TEACHER_ASSIGNED' }[collection], record.id)
        }
      }
      return { counts: plan.counts, rows: plan.rows.length }
    })
    response.json(result)
  })
  router.post('/programs', staff, async (request, response) => {
    const name = requireText(request.body?.name, 'Program name')
    const code = requireText(request.body?.code, 'Program code', 30).toUpperCase()
    const row = await updateLearning(db => {
      if (db.programs.some(item => item.code === code)) throw http(409, 'Program code already exists.')
      const department = byId(db, 'departments', request.body?.departmentId)
      if (!isMainAdmin(request.learningActor.admin) && request.learningActor.admin.role !== 'hod') throw http(403, 'HOD access required.')
      if (request.learningActor.admin.role === 'hod' && (!department?.active || department.hodAdminId !== request.learningActor.admin.id || !departmentInScope(request.learningActor.admin, department))) throw http(403, 'This department is not assigned to you.')
      if (request.body?.departmentId && !department?.active) throw http(400, 'Choose an active department.')
      const program = { id: id(), departmentId: department?.id || null, name, code, active: true, revision: 0, createdAt: now(), updatedAt: now() }
      db.programs.push(program); audit(db, request, 'PROGRAM_CREATED', program.id); return program
    })
    response.status(201).json(row)
  })
  router.patch('/programs/:programId', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const program = byId(db, 'programs', request.params.programId)
      if (!program) throw http(404, 'Program not found.')
      if (!canManageProgram(db, request.learningActor.admin, program)) throw http(404, 'Program not found.')
      requireRevision(program, request.body)
      if (request.body?.departmentId !== undefined) {
        if (!isMainAdmin(request.learningActor.admin)) throw http(403, 'Only the main admin can reassign a program.')
        const department = byId(db, 'departments', request.body.departmentId)
        if (!department?.active) throw http(400, 'Choose an active department.')
        program.departmentId = department.id
      }
      if (request.body?.name !== undefined) program.name = requireText(request.body.name, 'Program name')
      if (request.body?.code !== undefined) {
        const code = requireText(request.body.code, 'Program code', 30).toUpperCase()
        if (db.programs.some(item => item.id !== program.id && item.code === code)) throw http(409, 'Program code already exists.')
        program.code = code
      }
      if (request.body?.active !== undefined) {
        if (typeof request.body.active !== 'boolean') throw http(400, 'Active must be true or false.')
        if (!request.body.active && db.cohorts.some(item => item.programId === program.id && item.active !== false)) throw http(409, 'Archive active cohorts before archiving this program.')
        program.active = request.body.active
      }
      program.revision = (program.revision || 0) + 1; program.updatedAt = now(); audit(db, request, 'PROGRAM_UPDATED', program.id)
      return program
    })
    response.json(row)
  })
  router.get('/cohorts', staff, async (request, response) => {
    const db = await readLearning()
    const assigned = new Set(db.teachingAssignments.filter(row => row.adminId === request.learningActor.admin.id && row.active).map(row => byId(db, 'subjects', row.subjectId)?.cohortId))
    response.json(db.cohorts.filter(row => row.programId && byId(db, 'programs', row.programId)?.departmentId && canUseProgram(db, request.learningActor.admin, byId(db, 'programs', row.programId)) || cohortInScope(request.learningActor.admin, row) && (isMainAdmin(request.learningActor.admin) || assigned.has(row.id))))
  })
  router.post('/cohorts', staff, mainOnly, async (request, response) => {
    const input = request.body || {}
    const row = await updateLearning(db => {
      if (!byId(db, 'programs', input.programId)?.active) throw http(400, 'Choose an active program.')
      const cohort = { id: id(), programId: input.programId, name: requireText(input.name, 'Cohort name'), code: requireText(input.code, 'Cohort code', 30).toUpperCase(), department: requireText(input.department, 'Department'), session: requireText(input.session, 'Session'), semester: requireText(input.semester, 'Semester'), section: clean(input.section), active: true, revision: 0, createdAt: now(), updatedAt: now() }
      if (!cohortInScope(request.learningActor.admin, cohort)) throw http(403, 'Cohort outside your scope.')
      if (db.cohorts.some(item => item.code === cohort.code)) throw http(409, 'Cohort code already exists.')
      db.cohorts.push(cohort); audit(db, request, 'COHORT_CREATED', cohort.id); return cohort
    })
    response.status(201).json(row)
  })
  router.patch('/cohorts/:cohortId', staff, mainOnly, async (request, response) => {
    const row = await updateLearning(db => {
      const cohort = byId(db, 'cohorts', request.params.cohortId)
      if (!cohort || !cohortInScope(request.learningActor.admin, cohort)) throw http(404, 'Cohort not found.')
      requireRevision(cohort, request.body)
      if (request.body?.name !== undefined) cohort.name = requireText(request.body.name, 'Cohort name')
      if (request.body?.code !== undefined) {
        const code = requireText(request.body.code, 'Cohort code', 30).toUpperCase()
        if (db.cohorts.some(item => item.id !== cohort.id && item.code === code)) throw http(409, 'Cohort code already exists.')
        cohort.code = code
      }
      if (['programId', 'department', 'session', 'semester', 'section'].some(key => request.body?.[key] !== undefined)) {
        if (db.books.some(book => byId(db, 'subjects', book.subjectId)?.cohortId === cohort.id) || db.teachingAssignments.some(assignment => assignment.active && byId(db, 'subjects', assignment.subjectId)?.cohortId === cohort.id)) throw http(409, 'Cohort scope cannot change after books or reviewer assignments exist.')
        if (request.body.programId !== undefined) {
          if (!byId(db, 'programs', request.body.programId)?.active) throw http(400, 'Choose an active program.')
          cohort.programId = request.body.programId
        }
        for (const key of ['department', 'session', 'semester']) if (request.body[key] !== undefined) cohort[key] = requireText(request.body[key], key, 100)
        if (request.body.section !== undefined) cohort.section = optionalText(request.body.section, 'Section', 100)
      }
      if (request.body?.active !== undefined) {
        if (typeof request.body.active !== 'boolean') throw http(400, 'Active must be true or false.')
        if (request.body.active && !byId(db, 'programs', cohort.programId)?.active) throw http(409, 'Restore the program first.')
        if (!request.body.active && db.subjects.some(item => item.cohortId === cohort.id && item.active !== false)) throw http(409, 'Archive active subjects before archiving this cohort.')
        cohort.active = request.body.active
      }
      cohort.revision = (cohort.revision || 0) + 1; cohort.updatedAt = now(); audit(db, request, 'COHORT_UPDATED', cohort.id)
      return cohort
    })
    response.json(row)
  })
  router.get('/subjects', staff, async (request, response) => {
    const db = await readLearning()
    response.json(db.subjects.filter(row => {
      const cohort = byId(db, 'cohorts', row.cohortId), program = byId(db, 'programs', cohort?.programId)
      return program?.departmentId && canUseProgram(db, request.learningActor.admin, program) || cohortInScope(request.learningActor.admin, cohort || {}) && (isMainAdmin(request.learningActor.admin) || db.teachingAssignments.some(assignment => assignment.adminId === request.learningActor.admin.id && assignment.subjectId === row.id && assignment.active))
    }))
  })
  router.post('/subjects', staff, mainOnly, async (request, response) => {
    const input = request.body || {}
    const row = await updateLearning(db => {
      const cohort = byId(db, 'cohorts', input.cohortId)
      if (!cohort?.active || !cohortInScope(request.learningActor.admin, cohort)) throw http(404, 'Active cohort not found.')
      const subject = { id: id(), cohortId: cohort.id, name: requireText(input.name, 'Subject name'), code: requireText(input.code, 'Subject code', 30).toUpperCase(), active: true, revision: 0, createdAt: now(), updatedAt: now() }
      if (db.subjects.some(item => item.cohortId === cohort.id && item.code === subject.code)) throw http(409, 'Subject code already exists.')
      db.subjects.push(subject); audit(db, request, 'SUBJECT_CREATED', subject.id); return subject
    })
    response.status(201).json(row)
  })
  router.patch('/subjects/:subjectId', staff, mainOnly, async (request, response) => {
    const row = await updateLearning(db => {
      const subject = byId(db, 'subjects', request.params.subjectId), cohort = byId(db, 'cohorts', subject?.cohortId)
      if (!cohort || !cohortInScope(request.learningActor.admin, cohort)) throw http(404, 'Subject not found.')
      requireRevision(subject, request.body)
      if (request.body?.name !== undefined) subject.name = requireText(request.body.name, 'Subject name')
      if (request.body?.code !== undefined) {
        const code = requireText(request.body.code, 'Subject code', 30).toUpperCase()
        if (db.subjects.some(item => item.id !== subject.id && item.cohortId === cohort.id && item.code === code)) throw http(409, 'Subject code already exists.')
        subject.code = code
      }
      if (request.body?.active !== undefined) {
        if (typeof request.body.active !== 'boolean') throw http(400, 'Active must be true or false.')
        if (request.body.active && !cohort.active) throw http(409, 'Restore the cohort first.')
        if (!request.body.active && db.books.some(item => item.subjectId === subject.id && !item.archived)) throw http(409, 'Archive books before archiving this subject.')
        subject.active = request.body.active
      }
      subject.revision = (subject.revision || 0) + 1; subject.updatedAt = now(); audit(db, request, 'SUBJECT_UPDATED', subject.id)
      return subject
    })
    response.json(row)
  })
  router.get('/reviewers', staff, mainOnly, async (_request, response) => response.json((await listAdmins()).filter(row => row.role === 'department' && row.active !== false).map(row => ({ id: row.id, name: row.name, email: row.email }))))
  router.get('/assignments', staff, async (request, response) => {
    const db = await readLearning()
    response.json(db.teachingAssignments.filter(row => isMainAdmin(request.learningActor.admin) || row.adminId === request.learningActor.admin.id))
  })
  router.post('/assignments', staff, mainOnly, async (request, response) => {
    const reviewer = (await listAdmins()).find(row => row.id === request.body?.adminId && row.role === 'department' && row.active !== false)
    if (!reviewer) throw http(404, 'Reviewer not found.')
    const row = await updateLearning(db => {
      const subject = byId(db, 'subjects', request.body?.subjectId), cohort = byId(db, 'cohorts', subject?.cohortId)
      if (!cohort || !cohortInScope(reviewer, cohort)) throw http(400, 'Subject is outside reviewer scope.')
      const old = db.teachingAssignments.find(item => item.adminId === reviewer.id && item.subjectId === subject.id)
      if (old?.active) throw http(409, 'Reviewer is already assigned.')
      const assignment = { id: old?.id || id(), adminId: reviewer.id, subjectId: subject.id, active: true, assignedBy: request.learningActor.admin.id, assignedAt: now() }
      if (old) Object.assign(old, assignment); else db.teachingAssignments.push(assignment)
      audit(db, request, 'REVIEWER_ASSIGNED', assignment.id); return assignment
    })
    response.status(201).json(row)
  })
  router.delete('/assignments/:assignmentId', staff, mainOnly, async (request, response) => {
    await updateLearning(db => {
      const assignment = byId(db, 'teachingAssignments', request.params.assignmentId)
      if (!assignment) throw http(404, 'Assignment not found.')
      assignment.active = false; assignment.updatedAt = now(); audit(db, request, 'REVIEWER_UNASSIGNED', assignment.id)
    })
    response.status(204).end()
  })
  router.get('/books', async (request, response) => {
    const db = await readLearning()
    const search = clean(request.query.search).toLowerCase()
    const all = db.books.filter(book => {
      try { checkBook(db, request, book); return !search || book.title.toLowerCase().includes(search) } catch { return false }
    })
    const page = Math.max(1, Number(request.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 20))
    response.json({ items: all.slice((page - 1) * limit, page * limit).map(book => bookView(request, book)), total: all.length, page })
  })
  router.post('/books', staff, async (request, response) => {
    const input = request.body || {}
    const row = await updateLearning(db => {
      const subject = byId(db, 'subjects', input.subjectId)
      const cohort = byId(db, 'cohorts', subject?.cohortId)
      if (!cohort || !subject?.active || !cohort.active || !byId(db, 'programs', cohort.programId)?.active || !cohortInScope(request.learningActor.admin, cohort)) throw http(404, 'Active subject not found.')
      if (!isMainAdmin(request.learningActor.admin) && !db.teachingAssignments.some(row => row.adminId === request.learningActor.admin.id && row.subjectId === subject.id && row.active)) throw http(404, 'Subject not found.')
      if (input.rightsStatus !== 'AUTHORIZED') throw http(400, 'Authorized content rights must be confirmed.')
      const book = { id: id(), subjectId: subject.id, title: requireText(input.title, 'Book title'), author: clean(input.author), edition: clean(input.edition), rightsStatus: 'AUTHORIZED', activeVersionId: null, draftVersionId: null, archived: false, revision: 0, createdAt: now(), updatedAt: now() }
      const version = { id: id(), bookId: book.id, number: 1, status: 'DRAFT', revision: 0, weekPlan: [], createdAt: now(), updatedAt: now() }
      book.draftVersionId = version.id
      db.books.push(book); db.versions.push(version); audit(db, request, 'BOOK_CREATED', book.id)
      return book
    })
    response.status(201).json(row)
  })
  // A program-wide PDF intake keeps the admin form small while preserving the
  // existing program -> cohort -> subject -> book data model.
  router.post('/books/intake', staff, express.raw({ type: 'application/octet-stream', limit: '30mb' }), async (request, response) => {
    const programId = requireText(request.query.programId, 'Program ID', 100)
    const originalName = requireText(request.query.fileName, 'File name', 255)
    if (request.query.rightsStatus !== 'AUTHORIZED') throw http(400, 'Authorized content rights must be confirmed.')
    if (path.extname(originalName).toLowerCase() !== '.pdf' || !Buffer.isBuffer(request.body) || !request.body.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw http(400, 'Upload a valid PDF book.')
    if (request.body.length > 30 * 1024 * 1024) throw http(413, 'PDF exceeds 30 MB.')
    let suggestedTitle = titleFromFileName(originalName)
    if (!clean(request.query.title)) {
      let task
      try {
        const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
        task = getDocument({ data: new Uint8Array(request.body) })
        suggestedTitle = (await extractBookTitle(await task.promise, originalName)).title || suggestedTitle
      } catch { /* The extraction pipeline will report unreadable PDFs separately. */ }
      finally { if (task) await task.destroy().catch(() => {}) }
    }
    const title = requireText(clean(request.query.title) || suggestedTitle, 'Book name')
    const existing = await readLearning()
    if (!canUploadProgram(existing, request.learningActor.admin, byId(existing, 'programs', programId))) throw http(403, 'Choose a program in your assigned department.')
    const sourceId = id(), bookId = id(), filePath = path.resolve('server/data/learning-sources', `${sourceId}.pdf`)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, request.body)
    const result = await updateLearning(db => {
      const program = byId(db, 'programs', programId)
      if (!program?.active) throw http(404, 'Active program not found.')
      if (!canUploadProgram(db, request.learningActor.admin, program)) throw http(403, 'Choose a program in your assigned department.')
      const cohortCode = `PROGRAM-${program.id.slice(0, 20).toUpperCase()}`
      let cohort = db.cohorts.find(row => row.programId === program.id && row.code === cohortCode)
      if (!cohort) {
        cohort = { id: id(), programId: program.id, name: 'Program-wide learning', code: cohortCode, department: byId(db, 'departments', program.departmentId)?.code || 'Program-wide', session: 'Open', semester: 'All', section: '', active: true, revision: 0, createdAt: now(), updatedAt: now() }
        db.cohorts.push(cohort)
      }
      if (!cohort.active) throw http(409, 'Restore the program-wide learning cohort before uploading.')
      const subject = { id: id(), cohortId: cohort.id, name: title, code: `BOOK-${bookId.slice(0, 20).toUpperCase()}`, active: true, revision: 0, createdAt: now(), updatedAt: now() }
      const version = { id: id(), bookId, number: 1, status: 'DRAFT', revision: 0, weekPlan: [], createdAt: now(), updatedAt: now() }
      const book = { id: bookId, subjectId: subject.id, title, author: '', edition: '', rightsStatus: 'AUTHORIZED', createdBy: request.learningActor.admin.id, activeVersionId: null, draftVersionId: version.id, archived: false, revision: 0, createdAt: now(), updatedAt: now() }
      const source = { id: sourceId, versionId: version.id, originalName, mediaType: 'application/pdf', hash: createHash('sha256').update(request.body).digest('hex'), size: request.body.length, filePath, autoGenerate: false, status: 'QUEUED', pages: [], createdAt: now(), updatedAt: now() }
      const extractJob = { id: id(), sourceId, versionId: version.id, status: 'QUEUED', stage: 'EXTRACT', progress: 0, retryCount: 0, createdAt: now(), updatedAt: now() }
      const intakeJob = { id: id(), sourceId, versionId: version.id, status: 'QUEUED', stage: 'INTAKE', progress: 0, retryCount: 0, createdAt: now(), updatedAt: now() }
      book.intakeJobId = intakeJob.id
      db.subjects.push(subject); db.versions.push(version); db.books.push(book); db.sources.push(source); db.jobs.push(extractJob, intakeJob)
      audit(db, request, 'BOOK_INTAKE_CREATED', book.id)
      return { bookId, sourceId, extractJobId: extractJob.id, intakeJobId: intakeJob.id }
    }).catch(async error => { await unlink(filePath).catch(() => {}); throw error })
    setImmediate(() => runExtraction(result.extractJobId).catch(error => console.error('Book intake extraction failed:', error.message)))
    response.status(202).json(result)
  })
  router.patch('/books/:bookId', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      requireRevision(book, request.body)
      if (request.body?.title !== undefined) book.title = requireText(request.body.title, 'Book title')
      if (request.body?.author !== undefined) book.author = optionalText(request.body.author, 'Author')
      if (request.body?.edition !== undefined) book.edition = optionalText(request.body.edition, 'Edition', 100)
      if (request.body?.archived !== undefined) {
        if (!isMainAdmin(request.learningActor.admin)) throw http(403, 'Main administrator access required to archive books.')
        if (typeof request.body.archived !== 'boolean') throw http(400, 'Archived must be true or false.')
        if (!request.body.archived) {
          const subject = byId(db, 'subjects', book.subjectId), cohort = byId(db, 'cohorts', subject?.cohortId)
          if (!subject?.active || !cohort?.active || !byId(db, 'programs', cohort.programId)?.active) throw http(409, 'Restore the subject, cohort and program first.')
        }
        book.archived = request.body.archived
      }
      book.revision = (book.revision || 0) + 1; book.updatedAt = now(); audit(db, request, 'BOOK_UPDATED', book.id)
      return book
    })
    response.json(row)
  })
  router.get('/books/:bookId/structure', async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = activeVersion(db, request, book)
    const nodes = db.nodes.filter(node => node.versionId === version.id && (request.learningActor.type === 'staff' || visibleNode(db, node))).sort((a, b) => a.sortOrder - b.sortOrder)
    response.json({ book: bookView(request, book), version, ...learningStructure(db, version, nodes) })
  })
  router.get('/books/:bookId/curriculum', async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = activeVersion(db, request, book)
    const curriculum = db.curricula.find(row => row.id === version.curriculumId)
    if (!curriculum || request.learningActor.type === 'student' && curriculum.status !== 'PUBLISHED') throw http(404, 'Curriculum not found.')
    response.json(curriculum)
  })
  router.post('/books/:bookId/curriculum', staff, async (request, response) => {
    const curriculum = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'Create a book draft before planning its curriculum.')
      requireRevision(version, request.body)
      const nodes = db.nodes.filter(node => node.versionId === version.id && visibleNode(db, node))
      let proposal
      try { proposal = planCurriculum(nodes, request.body?.config || {}) }
      catch (error) { throw http(422, error.message) }
      const previous = db.curricula.find(row => row.id === version.curriculumId)
      const row = { ...proposal, id: id(), bookId: book.id, versionId: version.id, sourceRevision: version.revision, revision: 0, status: 'DRAFT', createdAt: now(), updatedAt: now() }
      if (previous?.status === 'PUBLISHED') throw http(409, 'Published curricula cannot be replaced.')
      if (previous) db.curricula.splice(db.curricula.indexOf(previous), 1)
      db.curricula.push(row); version.curriculumId = row.id; audit(db, request, 'CURRICULUM_PLANNED', row.id)
      return row
    })
    response.status(201).json(curriculum)
  })
  router.patch('/books/:bookId/curriculum', staff, async (request, response) => {
    const curriculum = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      const row = db.curricula.find(item => item.id === version?.curriculumId)
      if (!row || row.status === 'PUBLISHED') throw http(404, 'Editable curriculum not found.')
      requireRevision(row, request.body)
      if (row.sourceRevision !== version.revision) throw http(409, 'Book structure changed. Regenerate the curriculum.')
      const nodeId = request.body?.nodeId, toWeek = Number(request.body?.toWeek)
      const target = row.weeks.find(week => week.number === toWeek && week.kind === 'LEARN')
      if (!target) throw http(422, 'Choose a learning week from this curriculum.')
      const current = row.weeks.find(week => week.assignments.some(item => item.kind === 'LEARN' && item.nodeId === nodeId))
      if (!current) throw http(404, 'Learning assignment not found.')
      const assignment = current.assignments.find(item => item.kind === 'LEARN' && item.nodeId === nodeId)
      current.assignments = current.assignments.filter(item => item !== assignment)
      current.usedMinutes -= assignment.minutes
      target.assignments.push(assignment); target.usedMinutes += assignment.minutes
      try { row.coverage = validateCurriculumPlan(row, db.nodes.filter(node => node.versionId === version.id)) }
      catch (error) { throw http(422, error.message) }
      row.status = 'DRAFT'; row.revision++; row.updatedAt = now(); audit(db, request, 'CURRICULUM_EDITED', row.id)
      return row
    })
    response.json(curriculum)
  })
  router.post('/books/:bookId/curriculum/review', staff, async (request, response) => {
    const curriculum = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      const row = db.curricula.find(item => item.id === version?.curriculumId)
      if (!row || row.status !== 'DRAFT') throw http(404, 'Draft curriculum not found.')
      requireRevision(row, request.body)
      if (row.sourceRevision !== version.revision) throw http(409, 'Book structure changed. Regenerate the curriculum.')
      try { row.coverage = validateCurriculumPlan(row, db.nodes.filter(node => node.versionId === version.id)) }
      catch (error) { throw http(422, error.message) }
      if (row.unscheduled.length) throw http(422, 'Resolve unscheduled content before approval.')
      row.status = 'APPROVED'; row.reviewedBy = request.learningActor.admin.id; row.reviewedAt = now(); row.revision++; row.updatedAt = now(); audit(db, request, 'CURRICULUM_APPROVED', row.id)
      return row
    })
    response.json(curriculum)
  })
  router.post('/books/:bookId/weeks', staff, async (request, response) => {
    const week = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'Create a draft version before changing weeks.')
      if (Number(request.body?.revision) !== version.revision) throw http(409, 'Book version changed. Reload before editing weeks.')
      const number = Number(request.body?.number)
      if (!Number.isInteger(number) || number < 1 || number > 52) throw http(400, 'Week number must be between 1 and 52.')
      version.weekPlan ||= []
      if (version.weekPlan.some(item => item.number === number)) throw http(409, 'This week already exists.')
      const row = { number, title: requireText(request.body?.title, 'Week title', 100), description: clean(request.body?.description).slice(0, 500) }
      version.weekPlan.push(row)
      version.weekPlan.sort((a, b) => a.number - b.number)
      version.revision++; version.updatedAt = now(); audit(db, request, 'WEEK_CREATED', version.id)
      return row
    })
    response.status(201).json(week)
  })
  router.patch('/books/:bookId/weeks/:weekNumber', staff, async (request, response) => {
    const week = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'Published weeks are immutable. Create a new draft.')
      if (Number(request.body?.revision) !== version.revision) throw http(409, 'Book version changed. Reload before editing weeks.')
      const row = version.weekPlan?.find(item => item.number === Number(request.params.weekNumber))
      if (!row) throw http(404, 'Week not found.')
      if (request.body?.title !== undefined) row.title = requireText(request.body.title, 'Week title', 100)
      if (request.body?.description !== undefined) row.description = clean(request.body.description).slice(0, 500)
      version.revision++; version.updatedAt = now(); audit(db, request, 'WEEK_UPDATED', version.id)
      return row
    })
    response.json(week)
  })
  router.delete('/books/:bookId/weeks/:weekNumber', staff, async (request, response) => {
    await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'Published weeks are immutable. Create a new draft.')
      if (Number(request.body?.revision) !== version.revision) throw http(409, 'Book version changed. Reload before editing weeks.')
      const number = Number(request.params.weekNumber)
      if (!version.weekPlan?.some(item => item.number === number)) throw http(404, 'Week not found.')
      if (db.nodes.some(node => node.versionId === version.id && node.weekNumber === number)) throw http(409, 'Move this week’s chapters or topics before removing it.')
      version.weekPlan = version.weekPlan.filter(item => item.number !== number)
      version.revision++; version.updatedAt = now(); audit(db, request, 'WEEK_DELETED', version.id)
    })
    response.status(204).end()
  })
  router.get('/books/:bookId/versions', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    response.json(db.versions.filter(version => version.bookId === book.id).sort((a, b) => b.number - a.number))
  })
  router.get('/books/:bookId/versions/:versionId/structure', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = byId(db, 'versions', request.params.versionId)
    if (!version || version.bookId !== book.id) throw http(404, 'Version not found.')
    response.json({ version, nodes: db.nodes.filter(node => node.versionId === version.id).sort((a, b) => a.sortOrder - b.sortOrder) })
  })
  router.post('/books/:bookId/versions', staff, async (request, response) => {
    const version = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      if (book.draftVersionId) throw http(409, 'A draft version already exists.')
      const previous = byId(db, 'versions', book.activeVersionId)
      const next = { id: id(), bookId: book.id, number: (previous?.number || 0) + 1, status: 'DRAFT', revision: 0, weekPlan: structuredClone(previous?.weekPlan || []), createdAt: now(), updatedAt: now() }
      db.versions.push(next)
      const sourceMap = new Map()
      for (const old of db.sources.filter(source => source.versionId === previous?.id)) sourceMap.set(old.id, id())
      for (const old of db.sources.filter(source => source.versionId === previous?.id)) db.sources.push({ ...structuredClone(old), id: sourceMap.get(old.id), versionId: next.id, createdAt: now(), updatedAt: now() })
      const mapRefs = refs => (refs || []).map(ref => ({ ...ref, sourceId: sourceMap.get(ref.sourceId) || ref.sourceId }))
      const remap = new Map()
      for (const old of db.nodes.filter(node => node.versionId === previous?.id)) remap.set(old.id, id())
      for (const old of db.nodes.filter(node => node.versionId === previous?.id)) db.nodes.push({ ...structuredClone(old), id: remap.get(old.id), versionId: next.id, parentId: remap.get(old.parentId) || null, sourceRefs: mapRefs(old.sourceRefs), status: old.status === 'HIDDEN' ? 'HIDDEN' : 'DRAFT', revision: 0 })
      for (const old of db.resources.filter(item => remap.has(item.nodeId) && item.status === 'APPROVED')) db.resources.push({ ...structuredClone(old), id: id(), nodeId: remap.get(old.nodeId), sourceRefs: mapRefs(old.sourceRefs), status: 'DRAFT', reviewedBy: null, reviewedAt: null })
      for (const old of db.questions.filter(item => remap.has(item.nodeId) && item.status === 'APPROVED')) db.questions.push({ ...structuredClone(old), id: id(), nodeId: remap.get(old.nodeId), versionId: next.id, sourceRefs: mapRefs(old.sourceRefs), status: 'DRAFT', reviewedBy: null, reviewedAt: null })
      for (const old of db.flashcards.filter(item => remap.has(item.nodeId) && item.status === 'APPROVED')) db.flashcards.push({ ...structuredClone(old), id: id(), nodeId: remap.get(old.nodeId), versionId: next.id, sourceRefs: mapRefs(old.sourceRefs), status: 'DRAFT', reviewedBy: null, reviewedAt: null })
      book.draftVersionId = next.id; audit(db, request, 'VERSION_CREATED', next.id); return next
    })
    response.status(201).json(version)
  })
  router.put('/books/:bookId/versions/:versionId/progress-map', staff, async (request, response) => {
    const version = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const draft = byId(db, 'versions', request.params.versionId)
      if (!draft || draft.id !== book.draftVersionId) throw http(404, 'Draft version not found.')
      requireRevision(draft, request.body)
      const previous = db.versions.filter(row => row.bookId === book.id && row.number < draft.number).sort((a, b) => b.number - a.number)[0]
      if (!previous) throw http(409, 'There is no earlier version to map.')
      const input = request.body?.mappings
      if (!Array.isArray(input)) throw http(400, 'Provide a list of progress mappings.')
      const from = new Set(), to = new Set()
      const mappings = input.map(row => {
        if (!row || typeof row !== 'object') throw http(400, 'Each progress mapping needs two topics and carry choices.')
        const oldNode = byId(db, 'nodes', row.fromNodeId), newNode = byId(db, 'nodes', row.toNodeId)
        if (oldNode?.versionId !== previous.id || newNode?.versionId !== draft.id || !visibleNode(db, newNode)) throw http(400, 'Mapping nodes must belong to adjacent book versions.')
        if (from.has(oldNode.id) || to.has(newNode.id)) throw http(400, 'Each topic can have only one progress mapping.')
        if (typeof row.carryRead !== 'boolean' || typeof row.carryMastery !== 'boolean') throw http(400, 'Choose whether to carry reading and mastery.')
        from.add(oldNode.id); to.add(newNode.id)
        return { fromNodeId: oldNode.id, toNodeId: newNode.id, carryRead: row.carryRead, carryMastery: row.carryMastery }
      })
      draft.progressCarryMap = mappings; draft.revision++; draft.updatedAt = now()
      audit(db, request, 'PROGRESS_MAP_APPROVED', draft.id)
      return draft
    })
    response.json(version)
  })
  router.post('/books/:bookId/nodes', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'Create a draft version first.')
      const input = request.body || {}
      const parent = input.parentId ? byId(db, 'nodes', input.parentId) : null
      if (input.parentId && parent?.versionId !== version.id) throw http(400, 'Parent must be in the same draft.')
      const type = clean(input.type).toUpperCase()
      if (!['CHAPTER', 'TOPIC', 'SUBTOPIC', 'CONCEPT', 'SECTION'].includes(type)) throw http(400, 'Invalid node type.')
      if (parent && nodeRank[type] <= nodeRank[parent.type] && type !== 'SECTION') throw http(400, 'Child type must follow parent type.')
      const nodeKey = requireText(input.nodeKey, 'Stable node key', 100)
      if (db.nodes.some(node => node.versionId === version.id && node.nodeKey === nodeKey)) throw http(409, 'Node key already exists.')
      const siblings = db.nodes.filter(node => node.versionId === version.id && node.parentId === (parent?.id || null))
      const weekNumber = input.weekNumber === undefined ? null : weekNumberFor(version, input.weekNumber)
      if (parent && weekNumber !== null) throw http(400, 'Assign the root chapter or topic to a week; children inherit it.')
      const sourceRefs = input.sourceRefs === undefined ? [] : input.sourceRefs
      if (!validSourceRefs(db, version.id, sourceRefs)) throw http(400, 'Choose readable source pages in this draft.')
      const estimatedMinutes = input.estimatedMinutes === undefined ? 15 : Number(input.estimatedMinutes)
      if (!Number.isInteger(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 600) throw http(400, 'Estimated minutes must be between 1 and 600.')
      const node = { id: id(), versionId: version.id, parentId: parent?.id || null, weekNumber, nodeKey, type, title: requireText(input.title, 'Node title'), sortOrder: siblings.length + 1, objectives: Array.isArray(input.objectives) ? input.objectives.map(clean).filter(Boolean) : [], estimatedMinutes, sourceRefs, prerequisiteKeys: Array.isArray(input.prerequisiteKeys) ? input.prerequisiteKeys : [], status: 'DRAFT', revision: 0, createdAt: now(), updatedAt: now() }
      db.nodes.push(node); version.revision += 1; version.updatedAt = now(); audit(db, request, 'NODE_CREATED', node.id); return node
    })
    response.status(201).json(row)
  })
  router.patch('/nodes/:nodeId', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const node = byId(db, 'nodes', request.params.nodeId)
      const version = byId(db, 'versions', node?.versionId)
      const book = byId(db, 'books', version?.bookId)
      checkBook(db, request, book)
      if (version.status !== 'DRAFT') throw http(409, 'Published nodes are immutable.')
      if (Number(request.body?.revision) !== node.revision) throw http(409, 'Node revision changed. Reload before editing.')
      if (request.body.title !== undefined) node.title = requireText(request.body.title, 'Node title')
      if (request.body.objectives !== undefined) node.objectives = Array.isArray(request.body.objectives) ? request.body.objectives.map(clean).filter(Boolean) : []
      if (request.body.sourceRefs !== undefined) {
        if (!validSourceRefs(db, version.id, request.body.sourceRefs)) throw http(400, 'Choose readable source pages in this draft.')
        node.sourceRefs = request.body.sourceRefs
      }
      if (request.body.estimatedMinutes !== undefined) {
        const minutes = Number(request.body.estimatedMinutes)
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) throw http(400, 'Estimated minutes must be between 1 and 600.')
        node.estimatedMinutes = minutes
      }
      if (request.body.prerequisiteKeys !== undefined) node.prerequisiteKeys = Array.isArray(request.body.prerequisiteKeys) ? request.body.prerequisiteKeys : []
      if (request.body.status !== undefined) {
        if (!['DRAFT', 'HIDDEN'].includes(request.body.status)) throw http(400, 'Invalid draft node status.')
        node.status = request.body.status
      }
      if (request.body.parentId !== undefined) {
        const parent = request.body.parentId ? byId(db, 'nodes', request.body.parentId) : null
        if (request.body.parentId && parent?.versionId !== version.id) throw http(400, 'Invalid parent.')
        if (parent && nodeRank[node.type] <= nodeRank[parent.type] && node.type !== 'SECTION') throw http(400, 'Child type must follow parent type.')
        let ancestor = parent
        while (ancestor) { if (ancestor.id === node.id) throw http(400, 'Node cycle.'); ancestor = byId(db, 'nodes', ancestor.parentId) }
        const previousParentId = node.parentId
        node.parentId = parent?.id || null
        if (previousParentId !== node.parentId) db.nodes.filter(item => item.versionId === version.id && item.parentId === previousParentId).sort((a, b) => a.sortOrder - b.sortOrder).forEach((item, index) => { item.sortOrder = index + 1 })
      }
      const weekNumber = request.body.weekNumber === undefined ? (node.weekNumber ?? null) : weekNumberFor(version, request.body.weekNumber)
      if (node.parentId && weekNumber !== null) throw http(400, 'Assign the root chapter or topic to a week; children inherit it.')
      node.weekNumber = weekNumber
      if (request.body.sortOrder !== undefined || request.body.parentId !== undefined) {
        const siblings = db.nodes.filter(item => item.versionId === version.id && item.parentId === node.parentId && item.id !== node.id).sort((a, b) => a.sortOrder - b.sortOrder)
        const order = request.body.sortOrder === undefined ? siblings.length + 1 : Number(request.body.sortOrder)
        if (!Number.isInteger(order) || order < 1 || order > siblings.length + 1) throw http(400, 'Sibling order is out of range.')
        const target = order - 1
        siblings.splice(target, 0, node)
        siblings.forEach((item, index) => { item.sortOrder = index + 1 })
      }
      node.revision += 1; node.updatedAt = now(); version.revision += 1; version.updatedAt = now(); audit(db, request, 'NODE_UPDATED', node.id); return node
    })
    response.json(row)
  })
  router.post('/nodes/:nodeId/split', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const node = byId(db, 'nodes', request.params.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT') throw http(409, 'Published nodes are immutable.')
      if (Number(request.body?.revision) !== node.revision) throw http(409, 'Node changed. Reload before splitting.')
      const title = requireText(request.body?.title, 'New node title'), nodeKey = requireText(request.body?.nodeKey, 'New node key', 100)
      if (db.nodes.some(item => item.versionId === version.id && item.nodeKey === nodeKey)) throw http(409, 'Node key already exists.')
      const childIds = request.body?.childIds
      if (!Array.isArray(childIds) || !childIds.length || new Set(childIds).size !== childIds.length) throw http(400, 'Select child nodes to move into the new sibling.')
      const children = db.nodes.filter(item => item.versionId === version.id && item.parentId === node.id)
      if (childIds.some(childId => !children.some(child => child.id === childId))) throw http(400, 'Selected children must belong to this node.')
      const sibling = { id: id(), versionId: version.id, parentId: node.parentId, weekNumber: node.parentId ? null : node.weekNumber ?? null, nodeKey, type: node.type, title, sortOrder: node.sortOrder + 1, objectives: [], estimatedMinutes: 15, sourceRefs: [], prerequisiteKeys: [], status: 'DRAFT', revision: 0, createdAt: now(), updatedAt: now() }
      for (const item of db.nodes.filter(item => item.versionId === version.id && item.parentId === node.parentId && item.sortOrder > node.sortOrder)) item.sortOrder += 1
      db.nodes.push(sibling)
      const moving = children.filter(child => childIds.includes(child.id)).sort((a, b) => a.sortOrder - b.sortOrder)
      moving.forEach((child, index) => { child.parentId = sibling.id; child.sortOrder = index + 1; child.revision += 1; child.updatedAt = now() })
      children.filter(child => !childIds.includes(child.id)).sort((a, b) => a.sortOrder - b.sortOrder).forEach((child, index) => { child.sortOrder = index + 1 })
      node.revision += 1; node.updatedAt = now(); version.revision += 1; version.updatedAt = now(); audit(db, request, 'NODE_SPLIT', node.id)
      return sibling
    })
    response.status(201).json(row)
  })
  router.post('/nodes/:nodeId/merge', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const source = byId(db, 'nodes', request.params.nodeId), version = byId(db, 'versions', source?.versionId), target = byId(db, 'nodes', request.body?.targetNodeId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT') throw http(409, 'Published nodes are immutable.')
      if (!target || target.id === source.id || target.versionId !== version.id || target.parentId !== source.parentId || target.type !== source.type || (target.weekNumber ?? null) !== (source.weekNumber ?? null)) throw http(400, 'Merge requires a sibling of the same type and week.')
      if (Number(request.body?.revision) !== source.revision || Number(request.body?.targetRevision) !== target.revision) throw http(409, 'Node changed. Reload before merging.')
      if (db.nodes.some(item => item.versionId === version.id && (item.prerequisiteKeys || []).includes(source.nodeKey))) throw http(409, 'Resolve prerequisites to this node before merging.')
      const children = db.nodes.filter(item => item.versionId === version.id && item.parentId === source.id).sort((a, b) => a.sortOrder - b.sortOrder)
      const offset = db.nodes.filter(item => item.versionId === version.id && item.parentId === target.id).length
      children.forEach((child, index) => { child.parentId = target.id; child.sortOrder = offset + index + 1; child.revision += 1; child.updatedAt = now() })
      for (const collection of ['resources', 'questions', 'flashcards']) for (const item of db[collection].filter(item => item.nodeId === source.id)) item.nodeId = target.id
      target.objectives = [...new Set([...(target.objectives || []), ...(source.objectives || [])])]
      target.sourceRefs = [...new Map([...(target.sourceRefs || []), ...(source.sourceRefs || [])].map(ref => [JSON.stringify(ref), ref])).values()]
      target.estimatedMinutes = Math.min(600, target.estimatedMinutes + source.estimatedMinutes)
      target.revision += 1; target.updatedAt = now()
      db.nodes.splice(db.nodes.findIndex(item => item.id === source.id), 1)
      db.nodes.filter(item => item.versionId === version.id && item.parentId === source.parentId).sort((a, b) => a.sortOrder - b.sortOrder).forEach((item, index) => { item.sortOrder = index + 1 })
      version.revision += 1; version.updatedAt = now(); audit(db, request, 'NODE_MERGED', target.id)
      return target
    })
    response.json(row)
  })
  router.delete('/nodes/:nodeId', staff, async (request, response) => {
    await updateLearning(db => {
      const node = byId(db, 'nodes', request.params.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT') throw http(409, 'Published nodes cannot be deleted.')
      if (db.nodes.some(item => item.parentId === node.id) || db.resources.some(item => item.nodeId === node.id) || db.questions.some(item => item.nodeId === node.id)) throw http(409, 'Remove child nodes and draft resources first.')
      db.nodes.splice(db.nodes.findIndex(item => item.id === node.id), 1)
      db.nodes.filter(item => item.versionId === version.id && item.parentId === node.parentId).sort((a, b) => a.sortOrder - b.sortOrder).forEach((item, index) => { item.sortOrder = index + 1 })
      version.revision += 1; version.updatedAt = now()
      audit(db, request, 'NODE_DELETED', node.id)
    })
    response.status(204).end()
  })
  router.post('/enrollments', staff, async (request, response) => {
    const input = request.body || {}
    const students = await studentsInScope(request.learningActor.admin)
    const row = await updateLearning(db => {
      const book = byId(db, 'books', input.bookId)
      const { cohort } = checkBook(db, request, book)
      if (!published(db, book)) throw http(409, 'Publish the book before enrollment.')
      const student = students.find(item => item.id === input.studentId)
      if (!student) throw http(404, 'Student not found.')
      if (!inCohort(cohort, student)) throw http(400, 'Student is outside the book cohort.')
      const old = db.enrollments.find(item => item.bookId === book.id && item.studentId === student.id)
      if (old?.active) throw http(409, 'Student is already enrolled.')
      const enrollment = { id: old?.id || id(), studentId: student.id, bookId: book.id, active: true, assignedBy: request.learningActor.admin.id, assignedAt: now() }
      if (old) Object.assign(old, enrollment); else db.enrollments.push(enrollment)
      audit(db, request, 'ENROLLED', enrollment.id); return enrollment
    })
    response.status(201).json(row)
  })
  router.post('/enrollments/cohort', staff, async (request, response) => {
    const students = await studentsInScope(request.learningActor.admin)
    const result = await updateLearning(db => {
      const book = byId(db, 'books', request.body?.bookId)
      const { cohort } = checkBook(db, request, book)
      if (!published(db, book)) throw http(409, 'Publish the book before enrollment.')
      const eligible = students.filter(student => student.active !== false && inCohort(cohort, student))
      let added = 0
      for (const student of eligible) {
        const old = db.enrollments.find(item => item.bookId === book.id && item.studentId === student.id)
        if (old?.active) continue
        const row = { id: old?.id || id(), studentId: student.id, bookId: book.id, active: true, assignedBy: request.learningActor.admin.id, assignedAt: now() }
        if (old) Object.assign(old, row); else db.enrollments.push(row)
        added++
      }
      audit(db, request, 'COHORT_ENROLLED', book.id)
      return { eligible: eligible.length, added }
    })
    response.json(result)
  })
  router.get('/enrollments', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.query.bookId)
    checkBook(db, request, book)
    const students = await studentsInScope(request.learningActor.admin)
    response.json(db.enrollments.filter(row => row.bookId === book.id && row.active).map(row => ({ ...row, student: students.find(student => student.id === row.studentId) ? publicAccount(students.find(student => student.id === row.studentId)) : null })).filter(row => row.student))
  })
  router.delete('/enrollments/:enrollmentId', staff, async (request, response) => {
    await updateLearning(db => {
      const row = byId(db, 'enrollments', request.params.enrollmentId)
      const book = byId(db, 'books', row?.bookId)
      checkBook(db, request, book)
      row.active = false; row.updatedAt = now(); audit(db, request, 'UNENROLLED', row.id)
    })
    response.status(204).end()
  })

  const claimJob = async (jobId, stage) => {
    const owner = id()
    const claimed = await updateLearning(data => {
      const work = byId(data, 'jobs', jobId)
      if (!work || work.stage !== stage || !['QUEUED', 'RUNNING'].includes(work.status) || (work.status === 'RUNNING' && Date.parse(work.leaseUntil || 0) > Date.now())) return false
      work.status = 'RUNNING'; work.leaseOwner = owner; work.leaseUntil = new Date(Date.now() + 120000).toISOString(); work.progress = Math.max(10, work.progress || 0); work.updatedAt = now()
      return true
    })
    if (!claimed) return null
    const timer = setInterval(() => updateLearning(data => {
      const work = byId(data, 'jobs', jobId)
      if (work?.leaseOwner === owner && work.status === 'RUNNING') { work.leaseUntil = new Date(Date.now() + 120000).toISOString(); work.updatedAt = now() }
    }).catch(error => console.error('Learning job lease renewal failed:', error.message)), 30000)
    timer.unref()
    return { owner, stop: () => clearInterval(timer) }
  }
  const runIntake = async jobId => {
    const lease = await claimJob(jobId, 'INTAKE')
    if (!lease) return
    try {
      const db = await readLearning(), job = byId(db, 'jobs', jobId), source = byId(db, 'sources', job?.sourceId)
      if (source?.status !== 'SUCCEEDED') throw new Error(source?.warning || 'PDF extraction did not produce readable pages.')
      const version = byId(db, 'versions', job.versionId)
      if (version?.status !== 'DRAFT') throw new Error('The book draft is no longer available.')
      await updateLearning(data => {
        const work = byId(data, 'jobs', jobId), current = byId(data, 'versions', version.id), pdf = byId(data, 'sources', source.id)
        if (work?.leaseOwner !== lease.owner || current?.status !== 'DRAFT') return
        let chapters = data.nodes.filter(node => node.versionId === current.id && node.type === 'CHAPTER')
        if (!chapters.length) {
          const suggestions = suggestPdfChapters(pdf)
          if (!suggestions.length) throw new Error('No reliable chapter boundaries were found. Review the PDF and add chapters manually.')
          chapters = suggestions.map((item, index) => ({ id: id(), versionId: current.id, parentId: null, weekNumber: null, nodeKey: item.key, type: 'CHAPTER', title: item.title, sortOrder: index + 1, objectives: [], estimatedMinutes: Math.min(120, Math.max(30, (item.sourceRefs[0].pageEnd - item.sourceRefs[0].pageStart + 1) * 4)), sourceRefs: item.sourceRefs, prerequisiteKeys: [], status: 'DRAFT', revision: 0, createdAt: now(), updatedAt: now() }))
          data.nodes.push(...chapters)
          current.revision += 1; current.updatedAt = now()
        }
        if (!current.curriculumId) {
          const proposal = planCurriculum(chapters)
          if (proposal.unscheduled.length) throw new Error(`The curriculum could not place ${proposal.unscheduled.length} chapters. Review their estimated study time.`)
          current.weekPlan = proposal.weeks.map(week => ({ number: week.number, title: `Month ${week.monthIndex}, Week ${((week.number - 1) % 4) + 1}` }))
          for (const week of proposal.weeks) for (const assignment of week.assignments.filter(item => item.kind === 'LEARN')) byId(data, 'nodes', assignment.nodeId).weekNumber = week.number
          const curriculum = { ...proposal, id: id(), bookId: current.bookId, versionId: current.id, sourceRevision: current.revision, revision: 0, status: 'DRAFT', createdAt: now(), updatedAt: now() }
          data.curricula.push(curriculum); current.curriculumId = curriculum.id
        }
        work.progress = 45; work.updatedAt = now()
      })
      const result = await scheduleBookGeneration(version.id, source.id)
      await updateLearning(data => {
        const work = byId(data, 'jobs', jobId)
        if (work?.leaseOwner !== lease.owner) return
        work.status = 'NEEDS_REVIEW'; work.progress = 55; work.leaseOwner = null; work.leaseUntil = null; work.updatedAt = now()
        work.queuedChunks = result.totalChunks
      })
    } catch (error) {
      await updateLearning(data => {
        const work = byId(data, 'jobs', jobId)
        if (work?.leaseOwner !== lease.owner) return
        work.status = 'FAILED'; work.errorCode = 'INTAKE_FAILED'; work.errorMessage = String(error.message || 'Book preparation failed.').slice(0, 300); work.leaseOwner = null; work.leaseUntil = null; work.updatedAt = now()
      })
    } finally { lease.stop() }
  }
  const runExtraction = async jobId => {
    const lease = await claimJob(jobId, 'EXTRACT')
    if (!lease) return
    const current = await readLearning(), job = byId(current, 'jobs', jobId), source = byId(current, 'sources', job?.sourceId)
    try {
      if (!source) throw new Error('Source was removed.')
      const extraction = await extractLearningDocument(source.filePath, source.originalName, { langPath: env.LEARNING_OCR_LANG_PATH })
      const pages = extraction.pages.length ? extraction.pages.map(page => ({ pageNumber: page.pageNumber, text: page.text, source: page.source, confidence: page.confidence ?? null })) : extraction.elements.map(element => ({ pageNumber: element.index, text: element.text, source: 'native', confidence: null }))
      await updateLearning(data => {
        const item = byId(data, 'sources', source.id), work = byId(data, 'jobs', jobId)
        if (work?.leaseOwner !== lease.owner) return
        item.pages = pages; item.status = extraction.needsOcr || extraction.textLength < 80 ? 'NEEDS_REVIEW' : 'SUCCEEDED'
        item.warning = extraction.warning || (extraction.needsOcr ? `Unreadable pages: ${extraction.ocrPages.join(', ')}. Supply a readable source before publication.` : extraction.textLength < 80 ? 'Source text is too short for reliable learning content.' : null)
        item.updatedAt = now(); work.status = item.status; work.progress = 100; work.leaseOwner = null; work.leaseUntil = null; work.updatedAt = now()
      })
      const updated = await readLearning()
      if (byId(updated, 'sources', source.id)?.status === 'SUCCEEDED' && byId(updated, 'sources', source.id)?.autoGenerate) {
        try { await scheduleBookGeneration(source.versionId, source.id) }
        catch (error) { console.error('Learning automatic generation waiting:', error.message) }
      }
    } catch {
      await updateLearning(data => {
        const item = byId(data, 'sources', source?.id), work = byId(data, 'jobs', jobId)
        if (work?.leaseOwner !== lease.owner) return
        if (item) { item.status = 'FAILED'; item.warning = 'Extraction failed. Check that the document is readable.' }
        work.status = 'FAILED'; work.errorCode = 'EXTRACTION_FAILED'; work.leaseOwner = null; work.leaseUntil = null; work.updatedAt = now()
      })
    } finally {
      lease.stop()
      const db = await readLearning(), intake = db.jobs.find(row => row.stage === 'INTAKE' && row.sourceId === source?.id && row.status === 'QUEUED')
      if (intake) setImmediate(() => runIntake(intake.id).catch(error => console.error('Book intake failed:', error.message)))
    }
  }
  router.post('/books/:bookId/sources', staff, express.raw({ type: 'application/octet-stream', limit: '30mb' }), async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    if (!book.draftVersionId) throw http(409, 'A draft version is required.')
    const originalName = requireText(request.query.fileName, 'File name', 255)
    const ext = path.extname(originalName).toLowerCase()
    if (!['.pdf', '.docx', '.txt'].includes(ext)) throw http(400, 'Only PDF, DOCX and TXT sources are supported.')
    if (!Buffer.isBuffer(request.body) || !request.body.length) throw http(400, 'The source is empty.')
    if (request.body.length > 30 * 1024 * 1024) throw http(413, 'Source exceeds 30 MB.')
    if (ext === '.pdf' && !request.body.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw http(400, 'File is not a valid PDF.')
    if (ext === '.docx' && !request.body.subarray(0, 2).equals(Buffer.from('PK'))) throw http(400, 'File is not a valid DOCX archive.')
    const hash = createHash('sha256').update(request.body).digest('hex')
    // Legacy /uploads is static for admins; learning sources stay outside that directory.
    const sourceId = id(), filePath = path.resolve('server/data/learning-sources', `${sourceId}${ext}`)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, request.body)
    const source = await updateLearning(data => {
      if (byId(data, 'books', book.id)?.draftVersionId !== book.draftVersionId) throw http(409, 'Book draft changed during upload.')
      const old = data.sources.find(row => row.versionId === book.draftVersionId && row.hash === hash)
      if (old) throw http(409, 'This source is already attached to the draft.')
      const row = { id: sourceId, versionId: book.draftVersionId, originalName, mediaType: ext === '.pdf' ? 'application/pdf' : ext === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain', hash, size: request.body.length, filePath, autoGenerate: ext === '.pdf' || request.query.autoGenerate === 'true', status: 'QUEUED', pages: [], createdAt: now(), updatedAt: now() }
      data.sources.push(row); audit(data, request, 'SOURCE_UPLOADED', row.id); return row
    }).catch(async error => { await import('node:fs/promises').then(fs => fs.unlink(filePath)).catch(() => {}); throw error })
    const job = await updateLearning(data => {
      const row = { id: id(), sourceId, versionId: book.draftVersionId, status: 'QUEUED', stage: 'EXTRACT', progress: 0, retryCount: 0, createdAt: now(), updatedAt: now() }
      data.jobs.push(row); return row
    })
    setImmediate(() => runExtraction(job.id).catch(error => console.error('Learning extraction failed:', error.message)))
    response.status(202).json({ sourceId: source.id, jobId: job.id })
  })
  router.delete('/sources/:sourceId', staff, async (request, response) => {
    const file = await updateLearning(db => {
      const source = byId(db, 'sources', request.params.sourceId), version = byId(db, 'versions', source?.versionId), book = byId(db, 'books', version?.bookId)
      checkBook(db, request, book)
      if (version.status !== 'DRAFT' || book.draftVersionId !== version.id) throw http(409, 'Only draft sources can be removed.')
      if (db.jobs.some(job => job.sourceId === source.id && ['QUEUED', 'RUNNING'].includes(job.status))) throw http(409, 'Wait for source processing to finish.')
      const nodeIds = new Set(db.nodes.filter(node => node.versionId === version.id).map(node => node.id))
      const referenced = ['nodes', 'resources', 'questions', 'flashcards'].some(collection => db[collection].some(item => (item.versionId === version.id || nodeIds.has(item.nodeId)) && (item.sourceRefs || []).some(ref => ref.sourceId === source.id)))
      if (referenced) throw http(409, 'Remove references to this source before removing it.')
      db.sources.splice(db.sources.findIndex(item => item.id === source.id), 1)
      audit(db, request, 'SOURCE_REMOVED', source.id)
      return db.sources.some(item => item.filePath === source.filePath) ? null : source.filePath
    })
    if (file) {
      const sourceRoot = path.resolve('server/data/learning-sources') + path.sep
      if (path.resolve(file).startsWith(sourceRoot)) await unlink(file).catch(error => { if (error.code !== 'ENOENT') console.error('Learning source cleanup failed:', error.message) })
    }
    response.status(204).end()
  })
  router.get('/jobs/:jobId', staff, async (request, response) => {
    const db = await readLearning(), job = byId(db, 'jobs', request.params.jobId)
    const version = byId(db, 'versions', job?.versionId)
    checkBook(db, request, byId(db, 'books', version?.bookId))
    response.json({ id: job.id, status: job.status, stage: job.stage, progress: job.progress, retryCount: job.retryCount, errorCode: job.errorCode || null, updatedAt: job.updatedAt })
  })
  const runGeneration = async jobId => {
    const lease = await claimJob(jobId, 'GENERATE')
    if (!lease) { generationActive.delete(jobId); return }
    try {
      const db = await readLearning(), job = byId(db, 'jobs', jobId), node = byId(db, 'nodes', job?.nodeId), source = byId(db, 'sources', job?.sourceId), version = byId(db, 'versions', job?.versionId), book = byId(db, 'books', version?.bookId)
      if (!node || !source || source.status !== 'SUCCEEDED' || node.versionId !== version.id || source.versionId !== version.id || version.status !== 'DRAFT' || book.draftVersionId !== version.id) throw new Error('Draft input is no longer available.')
      const excerpt = source.pages.slice(job.pageStart - 1, job.pageEnd).map(page => page.text).join('\n').slice(0, 12000)
      if (excerpt.length < 80 || job.pageEnd > source.pages.length) throw new Error('Source text is no longer readable.')
      const active = await getActiveGemini()
      if (!active.service.configured || active.model !== job.model) throw new Error('Generation model configuration changed.')
      const output = await active.service.generateLearningMaterial({ title: node.title, excerpt })
      const claims = Array.isArray(output.lessonClaims) ? output.lessonClaims.map(item => ({ kind: clean(item.kind).toUpperCase(), text: clean(item.text), evidence: clean(item.evidence) })).slice(0, 6) : []
      const seenClaims = new Set()
      const validClaims = claims.filter(item => {
        const key = item.text.toLowerCase()
        if (!['OBJECTIVE', 'SUMMARY', 'EXPLANATION', 'KEY_CONCEPT', 'EXAMPLE', 'GLOSSARY'].includes(item.kind) || item.text.length < 10 || item.text.length > 1000 || !evidenceInExcerpt(excerpt, item.evidence) || seenClaims.has(key)) return false
        seenClaims.add(key)
        return true
      })
      const validQuestions = (Array.isArray(output.questions) ? output.questions : []).filter(item => {
        const options = Array.isArray(item.options) ? item.options.map(clean) : []
        return clean(item.prompt) && options.length === 4 && new Set(options.map(value => value.toLowerCase())).size === 4 && options.includes(clean(item.correct)) && evidenceInExcerpt(excerpt, item.evidence)
      }).slice(0, 5)
      const validCards = (Array.isArray(output.flashcards) ? output.flashcards : []).filter(item => clean(item.front) && clean(item.back) && evidenceInExcerpt(excerpt, item.evidence)).slice(0, 5)
      if (!validClaims.length) {
        console.error('Learning evidence validation:', JSON.stringify({ jobId, claims: claims.map(item => ({ kind: item.kind, textLength: item.text.length, evidenceLength: item.evidence.length, evidenceMatches: evidenceInExcerpt(excerpt, item.evidence) })) }))
        throw new Error('AI lesson claims lack source evidence.')
      }
      const lesson = validClaims.map(item => item.text).join('\n\n')
      await updateLearning(data => {
        const work = byId(data, 'jobs', jobId)
        if (work?.leaseOwner !== lease.owner) return
        if (byId(data, 'versions', version.id)?.status !== 'DRAFT') throw new Error('Generation draft is no longer active.')
        const refs = [{ sourceId: source.id, pageStart: job.pageStart, pageEnd: job.pageEnd }]
        data.resources.push({ id: id(), nodeId: node.id, kind: 'LESSON', body: lesson, claimEvidence: validClaims, sourceRefs: refs, status: 'DRAFT', origin: 'AI', aiJobId: jobId, revision: 0, createdAt: now(), updatedAt: now() })
        for (const item of validQuestions) {
          const options = item.options.map((value, index) => ({ id: `o${index + 1}`, text: clean(value) }))
          data.questions.push({ id: id(), logicalQuestionId: id(), versionId: version.id, nodeId: node.id, type: 'MCQ', prompt: clean(item.prompt), options, correctOptionId: options.find(option => option.text === clean(item.correct)).id, explanation: clean(item.explanation), evidence: clean(item.evidence), sourceRefs: refs, points: 1, difficulty: 'MEDIUM', status: 'DRAFT', visibility: 'PRACTICE', origin: 'AI', aiJobId: jobId, createdAt: now(), updatedAt: now() })
        }
        for (const item of validCards) data.flashcards.push({ id: id(), versionId: version.id, nodeId: node.id, front: clean(item.front), back: clean(item.back), evidence: clean(item.evidence), sourceRefs: refs, status: 'DRAFT', origin: 'AI', aiJobId: jobId, createdAt: now(), updatedAt: now() })
        work.status = 'NEEDS_REVIEW'; work.progress = 100; work.questionCount = validQuestions.length; work.cardCount = validCards.length; work.leaseOwner = null; work.leaseUntil = null; work.updatedAt = now()
      })
    } catch (error) {
      const networkBlocked = ['EACCES', 'EPERM'].includes(error.cause?.code || error.code)
      const transient = networkBlocked || error.name === 'TimeoutError' || ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(error.cause?.code || error.code) || /\(429\)|\(503\)|timeout/i.test(error.message || '')
      const errorMessage = networkBlocked ? 'Gemini HTTPS connection was refused. Check access to generativelanguage.googleapis.com:443, then retry the pipeline.' : String(error.message || 'Gemini generation failed.').slice(0, 300)
      console.error(`Learning generation ${jobId} failed:`, errorMessage)
      await updateLearning(data => {
        const work = byId(data, 'jobs', jobId)
        if (work?.leaseOwner !== lease.owner) return
        work.retryCount += 1
        work.status = transient && work.retryCount < 4 ? 'QUEUED' : 'FAILED'
        work.errorCode = networkBlocked ? 'GEMINI_NETWORK_BLOCKED' : transient ? 'GEMINI_TRANSIENT_FAILURE' : 'GENERATION_FAILED'
        work.errorMessage = errorMessage
        work.nextAttemptAt = work.status === 'QUEUED' ? new Date(Date.now() + work.retryCount * 30000).toISOString() : null
        work.leaseOwner = null; work.leaseUntil = null; work.updatedAt = now()
      })
    } finally { lease.stop(); generationActive.delete(jobId); setImmediate(() => pumpGeneration().catch(error => console.error('Learning generation queue failed:', error.message))) }
  }
  const generationActive = new Set()
  const pumpGeneration = async () => {
    const db = await readLearning()
    for (const job of db.jobs.filter(row => row.stage === 'GENERATE' && (row.status === 'QUEUED' && (!row.nextAttemptAt || Date.parse(row.nextAttemptAt) <= Date.now()) || row.status === 'RUNNING' && Date.parse(row.leaseUntil || 0) <= Date.now()))) {
      if (generationActive.size >= 2) break
      if (generationActive.has(job.id)) continue
      generationActive.add(job.id)
      setImmediate(() => runGeneration(job.id).catch(error => { generationActive.delete(job.id); console.error('Learning generation failed:', error.message) }))
    }
  }
  const scheduleBookGeneration = async (versionId, sourceId) => {
    const db = await readLearning(), version = byId(db, 'versions', versionId), book = byId(db, 'books', version?.bookId), source = byId(db, 'sources', sourceId)
    if (!book || version?.status !== 'DRAFT' || book.draftVersionId !== version.id || source?.versionId !== version.id || source.status !== 'SUCCEEDED' || source.mediaType !== 'application/pdf') throw http(409, 'A readable draft PDF is required for book generation.')
    const chunks = chapterGenerationChunks(db.nodes.filter(row => row.versionId === version.id), source)
    if (!chunks.length) throw http(409, 'Add source-linked chapter nodes before generating the book pack.')
    const active = await getActiveGemini()
    if (!active.service.configured) throw http(409, 'Configure Gemini before generating the book pack.')
    const result = await updateLearning(data => {
      const current = byId(data, 'versions', version.id)
      if (current?.status !== 'DRAFT') throw http(409, 'The book draft changed.')
      const batchId = id()
      let added = 0
      for (const chunk of chunks) {
        const node = byId(data, 'nodes', chunk.nodeId)
        if (data.jobs.some(row => row.versionId === version.id && row.nodeId === node.id && row.sourceId === source.id && row.pageStart === chunk.pageStart && row.pageEnd === chunk.pageEnd && ['QUEUED', 'RUNNING', 'NEEDS_REVIEW', 'SUCCEEDED'].includes(row.status))) continue
        const inputHash = createHash('sha256').update(`${version.id}:${node.id}:${node.revision}:${node.title}:${source.hash}:${chunk.pageStart}:${chunk.pageEnd}:${active.model}:6`).digest('hex')
        if (data.jobs.some(row => row.inputHash === inputHash && ['QUEUED', 'RUNNING', 'NEEDS_REVIEW', 'SUCCEEDED'].includes(row.status))) continue
        if (data.jobs.filter(row => row.inputHash === inputHash && row.status === 'FAILED' && !['GEMINI_NETWORK_BLOCKED', 'GEMINI_TRANSIENT_FAILURE'].includes(row.errorCode)).length >= 3) continue
        data.jobs.push({ id: id(), batchId, versionId: version.id, nodeId: node.id, sourceId: source.id, pageStart: chunk.pageStart, pageEnd: chunk.pageEnd, inputHash, status: 'QUEUED', stage: 'GENERATE', progress: 0, retryCount: 0, model: active.model, promptVersion: 6, createdAt: now(), updatedAt: now() })
        added++
      }
      current.autoChapterTests = true
      return { added, totalChunks: chunks.length, batchId }
    })
    setImmediate(() => pumpGeneration().catch(error => console.error('Learning generation queue failed:', error.message)))
    return result
  }
  router.get('/books/:bookId/generation', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = byId(db, 'versions', book.draftVersionId)
    const jobs = db.jobs.filter(row => row.versionId === version?.id && row.stage === 'GENERATE' && row.batchId)
    const source = db.sources.find(row => row.versionId === version?.id && row.status === 'SUCCEEDED' && row.mediaType === 'application/pdf')
    const chunks = source ? chapterGenerationChunks(db.nodes.filter(row => row.versionId === version.id), source) : []
    const chunkStatus = chunks.map(chunk => {
      const attempts = jobs.filter(row => row.nodeId === chunk.nodeId && row.sourceId === chunk.sourceId && row.pageStart === chunk.pageStart && row.pageEnd === chunk.pageEnd)
      return ['NEEDS_REVIEW', 'SUCCEEDED', 'RUNNING', 'QUEUED', 'FAILED'].find(status => attempts.some(row => row.status === status)) || null
    })
    const active = await getActiveGemini()
    response.json({ configured: active.service.configured, draftVersionId: version?.id || null, readiness: version ? pdfBookReadiness(db, version) : null, total: chunks.length, queued: chunkStatus.filter(status => status === 'QUEUED').length, running: chunkStatus.filter(status => status === 'RUNNING').length, needsReview: chunkStatus.filter(status => status === 'NEEDS_REVIEW' || status === 'SUCCEEDED').length, failed: chunkStatus.filter(status => status === 'FAILED').length, questionDrafts: db.questions.filter(row => row.versionId === version?.id && row.origin === 'AI').length, flashcardDrafts: db.flashcards.filter(row => row.versionId === version?.id && row.origin === 'AI').length })
  })
  router.get('/books/:bookId/review-summary', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = activeVersion(db, request, book)
    const curriculum = db.curricula.find(row => row.id === version.curriculumId)
    const chapters = db.nodes.filter(row => row.versionId === version.id && row.type === 'CHAPTER' && row.status !== 'HIDDEN').sort((a, b) => a.sortOrder - b.sortOrder)
    const rows = chapters.map(chapter => {
      const resources = db.resources.filter(row => row.nodeId === chapter.id)
      const questions = db.questions.filter(row => row.nodeId === chapter.id)
      const cards = db.flashcards.filter(row => row.nodeId === chapter.id)
      const count = (items, status) => items.filter(row => row.status === status).length
      return { id: chapter.id, title: chapter.title, weekNumber: chapter.weekNumber, draftLessons: count(resources, 'DRAFT'), approvedLessons: count(resources, 'APPROVED'), draftQuestions: count(questions, 'DRAFT'), approvedQuestions: count(questions, 'APPROVED'), draftCards: count(cards, 'DRAFT'), approvedCards: count(cards, 'APPROVED') }
    })
    const readiness = version.status === 'DRAFT' ? pdfBookReadiness(db, version) : { ready: true, blockers: [] }
    response.json({ version: { number: version.number, status: version.status }, curriculum: curriculum ? { status: curriculum.status, revision: curriculum.revision, coverage: curriculum.coverage } : null, chapters: rows, totals: { chapters: rows.length, draftLessons: rows.reduce((sum, row) => sum + row.draftLessons, 0), approvedLessons: rows.reduce((sum, row) => sum + row.approvedLessons, 0), draftQuestions: rows.reduce((sum, row) => sum + row.draftQuestions, 0), approvedQuestions: rows.reduce((sum, row) => sum + row.approvedQuestions, 0), draftCards: rows.reduce((sum, row) => sum + row.draftCards, 0), approvedCards: rows.reduce((sum, row) => sum + row.approvedCards, 0) }, readiness: { ready: readiness.ready, blockerCount: readiness.blockers.length, firstBlocker: readiness.blockers[0] || null } })
  })
  router.post('/books/:bookId/review-batch', staff, async (request, response) => {
    const result = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version || version.status !== 'DRAFT') throw http(409, 'Only draft books can be reviewed.')
      const scope = request.body?.scope
      if (!['CHAPTER', 'BOOK'].includes(scope)) throw http(400, 'Choose a chapter or the whole book.')
      const chapter = scope === 'CHAPTER' ? byId(db, 'nodes', request.body?.nodeId) : null
      if (scope === 'CHAPTER' && (chapter?.versionId !== version.id || chapter.type !== 'CHAPTER')) throw http(404, 'Chapter not found in this draft.')
      const nodeIds = new Set(descendants(db, version.id, chapter?.id).map(node => node.id))
      const selected = [
        ['lessons', db.resources.filter(row => nodeIds.has(row.nodeId) && row.status === 'DRAFT')],
        ['questions', db.questions.filter(row => row.versionId === version.id && nodeIds.has(row.nodeId) && row.status === 'DRAFT')],
        ['flashcards', db.flashcards.filter(row => row.versionId === version.id && nodeIds.has(row.nodeId) && row.status === 'DRAFT')],
      ]
      const approved = { lessons: 0, questions: 0, flashcards: 0 }, skipped = []
      const reviewedAt = now()
      for (const [kind, rows] of selected) for (const row of rows) {
        let reason = ''
        if (!row.sourceRefs?.length || !validSourceRefs(db, version.id, row.sourceRefs)) reason = 'Missing or unreadable PDF source pages'
        else if (row.origin === 'AI' && kind === 'lessons' && !(row.claimEvidence ? claimsInRefs(db, row) : evidenceInRefs(db, row.sourceRefs, row.evidence))) reason = 'Lesson claim does not match PDF evidence'
        else if (row.origin === 'AI' && kind !== 'lessons' && !evidenceInRefs(db, row.sourceRefs, row.evidence)) reason = 'Generated item does not match PDF evidence'
        if (reason) { skipped.push({ id: row.id, nodeId: row.nodeId, kind, reason }); continue }
        row.status = 'APPROVED'; row.reviewedBy = request.learningActor.admin.id; row.reviewedAt = reviewedAt; row.updatedAt = reviewedAt
        if (kind === 'lessons') {
          const node = byId(db, 'nodes', row.nodeId)
          if (row.claimEvidence?.length && !node.objectives?.length) {
            const objectives = row.claimEvidence.filter(item => item.kind === 'OBJECTIVE').map(item => item.text)
            if (objectives.length) { node.objectives = objectives; node.revision += 1; node.updatedAt = reviewedAt }
          }
        }
        approved[kind] += 1
      }
      audit(db, request, 'BOOK_CONTENT_BATCH_REVIEWED', scope === 'CHAPTER' ? chapter.id : book.id)
      return { approved, skipped, readiness: pdfBookReadiness(db, version) }
    })
    response.json(result)
  })
  router.get('/books/:bookId/intake', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const intake = byId(db, 'jobs', book.intakeJobId)
    if (!intake) throw http(404, 'This book was not created through the upload pipeline.')
    const version = byId(db, 'versions', intake.versionId)
    const source = byId(db, 'sources', intake.sourceId)
    const extract = db.jobs.find(row => row.sourceId === source?.id && row.stage === 'EXTRACT')
    const generation = db.jobs.filter(row => row.versionId === version.id && row.sourceId === source?.id && row.stage === 'GENERATE' && row.batchId)
    const chapters = db.nodes.filter(row => row.versionId === version.id && row.type === 'CHAPTER')
    let chunks = [], chunkError = null
    if (source?.status === 'SUCCEEDED') {
      try { chunks = chapterGenerationChunks(chapters, source) }
      catch (error) { chunkError = error.message }
    }
    const chunkStatuses = chunks.map(chunk => {
      const attempts = generation.filter(row => row.nodeId === chunk.nodeId && row.pageStart === chunk.pageStart && row.pageEnd === chunk.pageEnd)
      return ['NEEDS_REVIEW', 'SUCCEEDED', 'RUNNING', 'QUEUED', 'FAILED'].find(status => attempts.some(row => row.status === status)) || 'QUEUED'
    })
    const completed = chunkStatuses.filter(status => ['NEEDS_REVIEW', 'SUCCEEDED'].includes(status)).length
    const failed = chunkStatuses.filter(status => status === 'FAILED').length
    const status = version.status === 'PUBLISHED' ? 'PUBLISHED' : intake.status === 'FAILED' || source?.status === 'FAILED' || source?.status === 'NEEDS_REVIEW' || chunkError || failed && !chunkStatuses.some(item => ['QUEUED', 'RUNNING'].includes(item)) ? 'NEEDS_ATTENTION' : chunks.length && completed === chunks.length ? 'READY_FOR_REVIEW' : source?.status === 'SUCCEEDED' && chapters.length ? 'GENERATING' : source?.status === 'SUCCEEDED' ? 'PREPARING' : 'EXTRACTING'
    const progress = status === 'PUBLISHED' || status === 'READY_FOR_REVIEW' ? 100 : ['GENERATING', 'NEEDS_ATTENTION'].includes(status) && chunks.length ? Math.min(99, 50 + Math.round(49 * completed / chunks.length)) : status === 'PREPARING' ? 35 : Math.min(25, Math.round((extract?.progress || 0) / 4))
    const failedJob = chunks.flatMap((chunk, index) => chunkStatuses[index] === 'FAILED' ? generation.filter(row => row.nodeId === chunk.nodeId && row.pageStart === chunk.pageStart && row.pageEnd === chunk.pageEnd && row.status === 'FAILED' && row.errorMessage) : []).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0]
    const error = status === 'NEEDS_ATTENTION' ? intake.errorMessage || source?.warning || chunkError || failedJob?.errorMessage || (failed ? `${failed} chapter chunks failed generation. Retry the pipeline.` : null) : null
    response.json({ bookId: book.id, title: book.title, status, progress, sourceStatus: source?.status || null, chapters: chapters.length, totalChunks: chunks.length, completedChunks: completed, failedChunks: failed, questionDrafts: db.questions.filter(row => row.versionId === version.id && row.origin === 'AI').length, flashcardDrafts: db.flashcards.filter(row => row.versionId === version.id && row.origin === 'AI').length, error, updatedAt: intake.updatedAt })
  })
  router.post('/books/:bookId/intake/retry', staff, mainOnly, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = byId(db, 'versions', book.draftVersionId)
    const intake = db.jobs.find(row => row.versionId === version?.id && row.stage === 'INTAKE')
    const source = byId(db, 'sources', intake?.sourceId)
    if (!intake || source?.status !== 'SUCCEEDED') throw http(409, 'A readable draft PDF is required before retrying.')
    if (intake.status === 'FAILED') {
      await updateLearning(data => { const work = byId(data, 'jobs', intake.id); work.status = 'QUEUED'; work.errorCode = null; work.errorMessage = null; work.updatedAt = now() })
      setImmediate(() => runIntake(intake.id).catch(error => console.error('Book intake retry failed:', error.message)))
    } else {
      const result = await scheduleBookGeneration(version.id, source.id)
      if (!result.added) throw http(409, 'No chapter chunks can be retried. Review failed jobs or change the Gemini configuration.')
    }
    response.status(202).json({ bookId: book.id, status: 'QUEUED' })
  })
  router.post('/books/:bookId/generation', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = byId(db, 'versions', book.draftVersionId)
    const source = byId(db, 'sources', request.body?.sourceId) || db.sources.find(row => row.versionId === version?.id && row.status === 'SUCCEEDED' && row.mediaType === 'application/pdf')
    const result = await scheduleBookGeneration(version?.id, source?.id)
    response.status(202).json(result)
  })
  async function queueGeneration(request, response) {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = byId(db, 'versions', book.draftVersionId)
    if (!version) throw http(409, 'A draft version is required.')
    const node = byId(db, 'nodes', request.body?.nodeId), source = byId(db, 'sources', request.body?.sourceId)
    if (node?.versionId !== version.id || source?.versionId !== version.id || source.status !== 'SUCCEEDED') throw http(400, 'Choose a draft node and readable source.')
    const pageStart = Number(request.body?.pageStart) || 1, pageEnd = Number(request.body?.pageEnd) || pageStart
    if (pageStart < 1 || pageEnd < pageStart || pageEnd > source.pages.length) throw http(400, 'Invalid physical source pages.')
    const excerpt = source.pages.slice(pageStart - 1, pageEnd).map(page => page.text).join('\n').slice(0, 12000)
    if (excerpt.length < 80) throw http(409, 'Source text is too short for grounded generation.')
    const active = await getActiveGemini()
    if (!active.service.configured) throw http(409, 'Configure Gemini before generation.')
    const inputHash = createHash('sha256').update(`${version.id}:${node.id}:${node.revision}:${node.title}:${source.hash}:${pageStart}:${pageEnd}:${active.model}:6`).digest('hex')
    let created = false
    const job = await updateLearning(data => {
      const old = data.jobs.find(row => row.inputHash === inputHash && ['QUEUED', 'RUNNING', 'NEEDS_REVIEW', 'SUCCEEDED'].includes(row.status))
      if (old) return old
      if (data.jobs.filter(item => item.inputHash === inputHash && item.status === 'FAILED').length >= 3) throw http(409, 'Generation retry limit reached for this source and model.')
      const row = { id: id(), batchId: request.generationBatchId || null, versionId: version.id, nodeId: node.id, sourceId: source.id, pageStart, pageEnd, inputHash, status: 'QUEUED', stage: 'GENERATE', progress: 0, retryCount: 0, model: active.model, promptVersion: 6, createdAt: now(), updatedAt: now() }
      data.jobs.push(row); created = true; audit(data, request, 'GENERATION_QUEUED', row.id); return row
    })
    if (created) setImmediate(() => pumpGeneration().catch(error => console.error('Learning generation queue failed:', error.message)))
    response.status(202).json({ jobId: job.id, status: job.status })
  }
  router.post('/books/:bookId/generate', staff, queueGeneration)
  router.post('/jobs/:jobId/retry', staff, async (request, response) => {
    const db = await readLearning(), job = byId(db, 'jobs', request.params.jobId), version = byId(db, 'versions', job?.versionId)
    checkBook(db, request, byId(db, 'books', version?.bookId))
    if (job.status !== 'FAILED' && !(job.stage === 'EXTRACT' && job.status === 'NEEDS_REVIEW')) throw http(409, 'Only failed or unreadable extraction jobs can be retried.')
    if (version.status !== 'DRAFT') throw http(409, 'The draft version is no longer active.')
    if (job.stage === 'GENERATE') {
      request.params.bookId = version.bookId
      request.body = { nodeId: job.nodeId, sourceId: job.sourceId, pageStart: job.pageStart, pageEnd: job.pageEnd }
      request.generationBatchId = job.batchId || null
      return queueGeneration(request, response)
    }
    if (job.stage !== 'EXTRACT') throw http(409, 'Job cannot be retried.')
    if (!byId(db, 'sources', job.sourceId)) throw http(409, 'The source was removed from this draft.')
    const retried = await updateLearning(data => {
      const old = byId(data, 'jobs', job.id)
      if (old.retryCount >= 3) throw http(409, 'Extraction retry limit reached.')
      const next = { ...old, id: id(), status: 'QUEUED', progress: 0, retryCount: old.retryCount + 1, createdAt: now(), updatedAt: now() }
      data.jobs.push(next); audit(data, request, 'EXTRACTION_RETRIED', next.id); return next
    })
    setImmediate(() => runExtraction(retried.id).catch(error => console.error('Learning extraction retry failed:', error.message)))
    response.status(202).json({ jobId: retried.id, status: retried.status })
  })
  router.get('/books/:bookId/sources', async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = activeVersion(db, request, book)
    response.json(db.sources.filter(item => item.versionId === version.id).map(({ filePath, pages, hash, ...source }) => ({ ...source, pageCount: pages.length })))
  })
  router.get('/books/:bookId/sources/:sourceId/outline', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = byId(db, 'versions', book.draftVersionId), source = byId(db, 'sources', request.params.sourceId)
    if (!version || source?.versionId !== version.id || source.status !== 'SUCCEEDED') throw http(404, 'Readable draft source not found.')
    const chapters = db.nodes.filter(node => node.versionId === version.id && node.type === 'CHAPTER' && node.sourceRefs?.some(ref => ref.sourceId === source.id) && /^chapter-\d+$/.test(node.nodeKey))
    response.json({ sourceId: source.id, versionRevision: version.revision, suggestions: chapters.length ? suggestBookSections(source, chapters) : suggestPdfChapters(source).length ? suggestPdfChapters(source) : suggestOutline(source) })
  })
  router.post('/books/:bookId/sources/:sourceId/outline', staff, async (request, response) => {
    const added = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId), source = byId(db, 'sources', request.params.sourceId)
      if (!version || source?.versionId !== version.id || source.status !== 'SUCCEEDED') throw http(404, 'Readable draft source not found.')
      if (Number(request.body?.revision) !== version.revision) throw http(409, 'Draft structure changed. Reload suggestions before applying.')
      const selection = request.body?.selection
      if (!Array.isArray(selection) || !selection.length || selection.length > 500 || new Set(selection).size !== selection.length) throw http(400, 'Choose up to 500 unique outline headings.')
      const chapters = db.nodes.filter(node => node.versionId === version.id && node.type === 'CHAPTER' && node.sourceRefs?.some(ref => ref.sourceId === source.id) && /^chapter-\d+$/.test(node.nodeKey))
      const suggestions = chapters.length ? suggestBookSections(source, chapters) : suggestPdfChapters(source).length ? suggestPdfChapters(source) : suggestOutline(source), byKey = new Map(suggestions.map(item => [item.key, item]))
      if (selection.some(key => typeof key !== 'string' || !byKey.has(key))) throw http(400, 'Outline selection is invalid.')
      const selected = new Set(selection), existing = new Map(db.nodes.filter(node => node.versionId === version.id).map(node => [node.nodeKey, node]))
      const created = []
      for (const suggestion of suggestions.filter(item => selected.has(item.key)).sort((a, b) => nodeRank[a.type] - nodeRank[b.type])) {
        if (existing.has(suggestion.key)) continue
        const parent = suggestion.parentKey ? existing.get(suggestion.parentKey) : null
        if (suggestion.parentKey && !parent) throw http(400, 'Select the parent heading before its child topic.')
        const siblings = db.nodes.filter(node => node.versionId === version.id && node.parentId === (parent?.id || null))
        const node = { id: id(), versionId: version.id, parentId: parent?.id || null, weekNumber: null, nodeKey: suggestion.key, type: suggestion.type, title: suggestion.title, sortOrder: siblings.length + 1, objectives: [], estimatedMinutes: 15, sourceRefs: suggestion.sourceRefs, prerequisiteKeys: [], status: 'DRAFT', revision: 0, createdAt: now(), updatedAt: now() }
        db.nodes.push(node); existing.set(node.nodeKey, node); created.push(node)
      }
      if (created.length) { version.revision += 1; version.updatedAt = now(); audit(db, request, 'OUTLINE_APPLIED', version.id) }
      return created
    })
    if (added.length) {
      const db = await readLearning(), node = added[0], source = byId(db, 'sources', request.params.sourceId)
      if (source?.autoGenerate && db.nodes.some(row => row.versionId === node.versionId && row.type === 'CHAPTER')) {
        try { await scheduleBookGeneration(node.versionId, source.id) }
        catch (error) { console.error('Learning automatic generation waiting:', error.message) }
      }
    }
    response.status(201).json({ added })
  })
  router.get('/sources/:sourceId/file', async (request, response) => {
    const db = await readLearning(), source = byId(db, 'sources', request.params.sourceId)
    const version = byId(db, 'versions', source?.versionId), book = byId(db, 'books', version?.bookId)
    checkBook(db, request, book)
    if (request.learningActor.type === 'student' && version.id !== book.activeVersionId) throw http(404, 'Source not found.')
    const size = (await stat(source.filePath)).size
    const range = request.headers.range
    response.setHeader('Content-Type', source.mediaType)
    response.setHeader('Content-Disposition', `inline; filename="${source.originalName.replace(/["\\\r\n]/g, '_')}"`)
    response.setHeader('Accept-Ranges', 'bytes')
    response.setHeader('Cache-Control', 'private, no-store')
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range)
      if (!match) throw http(416, 'Invalid range.')
      const start = Number(match[1]), end = match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
      if (start >= size || end < start) throw http(416, 'Invalid range.')
      response.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 })
      return createReadStream(source.filePath, { start, end }).pipe(response)
    }
    response.setHeader('Content-Length', size)
    createReadStream(source.filePath).pipe(response)
  })
  router.post('/nodes/:nodeId/resources', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const node = byId(db, 'nodes', request.params.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT') throw http(409, 'Resources require a draft.')
      const body = requireText(request.body?.body, 'Lesson text', 50000)
      const sourceRefs = Array.isArray(request.body?.sourceRefs) ? request.body.sourceRefs : []
      if (!sourceRefs.length || !validSourceRefs(db, version.id, sourceRefs)) throw http(400, 'Valid source page references are required.')
      const resource = { id: id(), nodeId: node.id, kind: 'LESSON', body, sourceRefs, status: 'DRAFT', origin: 'STAFF', revision: 0, createdAt: now(), updatedAt: now() }
      db.resources.push(resource); audit(db, request, 'RESOURCE_CREATED', resource.id); return resource
    })
    response.status(201).json(row)
  })
  router.patch('/resources/:resourceId', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const resource = byId(db, 'resources', request.params.resourceId), node = byId(db, 'nodes', resource?.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT' || resource.status !== 'DRAFT') throw http(409, 'Only draft resources can be edited.')
      if (Number(request.body?.revision) !== resource.revision) throw http(409, 'Resource revision changed. Reload before editing.')
      if (request.body?.body !== undefined) {
        resource.body = requireText(request.body.body, 'Lesson text', 50000)
        if (resource.origin === 'AI') { resource.origin = 'STAFF_REVISED'; resource.claimEvidence = null }
      }
      if (request.body?.sourceRefs !== undefined) {
        const refs = request.body.sourceRefs
        if (!refs?.length || !validSourceRefs(db, version.id, refs)) throw http(400, 'Valid source page references are required.')
        resource.sourceRefs = refs
      }
      resource.revision += 1; resource.updatedAt = now(); audit(db, request, 'RESOURCE_EDITED', resource.id); return resource
    })
    response.json(row)
  })
  router.post('/resources/:resourceId/split', staff, async (request, response) => {
    const result = await updateLearning(db => {
      const resource = byId(db, 'resources', request.params.resourceId), node = byId(db, 'nodes', resource?.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT' || resource.status !== 'DRAFT') throw http(409, 'Only draft lessons can be split.')
      if (Number(request.body?.revision) !== resource.revision) throw http(409, 'Lesson changed. Reload before splitting.')
      const paragraphs = resource.body.split(/\n\s*\n/).map(clean).filter(Boolean)
      const splitAfter = Number(request.body?.splitAfterParagraph)
      if (!Number.isInteger(splitAfter) || splitAfter < 1 || splitAfter >= paragraphs.length) throw http(400, 'Choose a paragraph boundary inside the lesson.')
      if (resource.claimEvidence?.length && resource.claimEvidence.length !== paragraphs.length) throw http(409, 'Edit the lesson before splitting unsupported claim structure.')
      const groupId = resource.splitGroupId || id()
      const second = { ...structuredClone(resource), id: id(), body: paragraphs.slice(splitAfter).join('\n\n'), claimEvidence: resource.claimEvidence?.slice(splitAfter) || null, splitGroupId: groupId, revision: 0, reviewedBy: null, reviewedAt: null, createdAt: now(), updatedAt: now() }
      resource.body = paragraphs.slice(0, splitAfter).join('\n\n')
      if (resource.claimEvidence?.length) resource.claimEvidence = resource.claimEvidence.slice(0, splitAfter)
      resource.splitGroupId = groupId; resource.revision += 1; resource.updatedAt = now()
      db.resources.push(second); audit(db, request, 'LESSON_SPLIT', resource.id)
      return { first: resource, second }
    })
    response.status(201).json(result)
  })
  router.post('/resources/:resourceId/review', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const resource = byId(db, 'resources', request.params.resourceId), node = byId(db, 'nodes', resource?.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT' || resource.status !== 'DRAFT') throw http(409, 'Only draft resources can be reviewed.')
      if (request.body?.decision !== 'APPROVE' && request.body?.decision !== 'REJECT') throw http(400, 'Choose APPROVE or REJECT.')
      resource.status = request.body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'
      resource.reviewedBy = request.learningActor.admin.id; resource.reviewedAt = now(); resource.updatedAt = now()
      if (resource.status === 'APPROVED' && resource.claimEvidence?.length && !node.objectives?.length) {
        const objectives = resource.claimEvidence.filter(item => item.kind === 'OBJECTIVE').map(item => item.text)
        if (objectives.length) { node.objectives = objectives; node.revision += 1; node.updatedAt = now() }
      }
      audit(db, request, 'RESOURCE_REVIEWED', resource.id); return resource
    })
    response.json(row)
  })
  router.get('/nodes/:nodeId/content', async (request, response) => {
    const db = await readLearning(), node = byId(db, 'nodes', request.params.nodeId), version = byId(db, 'versions', node?.versionId), book = byId(db, 'books', version?.bookId)
    checkBook(db, request, book)
    if (request.learningActor.type === 'student' && (version.id !== book.activeVersionId || !visibleNode(db, node))) throw http(404, 'Lesson not found.')
    const resources = db.resources.filter(item => item.nodeId === node.id && (request.learningActor.type === 'staff' || item.status === 'APPROVED'))
    const topicQuizzes = db.blueprints.filter(row => row.bookId === book.id && row.versionId === version.id && row.nodeId === node.id && row.assessmentKind === 'TOPIC_QUIZ' && row.active).map(row => ({ id: row.id, pageNumber: row.pageNumber, topicTitle: row.topicTitle, questionCount: row.questionIds.length }))
    const flashcards = db.flashcards.filter(row => row.nodeId === node.id && row.versionId === version.id && row.status === 'APPROVED').map(row => ({ id: row.id, front: row.front, back: row.back, evidence: row.evidence || '', sourcePages: (row.sourceRefs || []).map(ref => ({ pageStart: ref.pageStart, pageEnd: ref.pageEnd })) }))
    response.json({ node, resources, chapterPages: chapterPagesFor(db, book, node), topicQuizzes, flashcards })
  })
  router.post('/books/:bookId/publish', staff, mainOnly, async (request, response) => {
    const row = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'No draft version to publish.')
      const readiness = pdfBookReadiness(db, version)
      if (!readiness.ready) throw http(409, `PDF learning pack incomplete: ${readiness.blockers[0]}`)
      const curriculum = db.curricula.find(row => row.id === version.curriculumId)
      if (version.curriculumId) {
        if (!curriculum || curriculum.status !== 'APPROVED' || curriculum.sourceRevision !== version.revision) throw http(409, 'Approve the current curriculum before publication.')
        try { validateCurriculumPlan(curriculum, db.nodes.filter(node => node.versionId === version.id)) }
        catch (error) { throw http(422, error.message) }
      }
      const nodes = db.nodes.filter(node => node.versionId === version.id && node.status !== 'HIDDEN')
      if (!nodes.length) throw http(409, 'Add at least one node before publication.')
      if (weeksFor(version).length) for (const node of nodes.filter(item => !item.parentId)) if (!weeksFor(version).some(week => week.number === node.weekNumber)) throw http(409, `Assign ${node.title} to a week before publication.`)
      if (!db.sources.some(source => source.versionId === version.id && source.status === 'SUCCEEDED')) throw http(409, 'A readable source is required.')
      for (const node of nodes) {
        if (node.sourceRefs?.length && !validSourceRefs(db, version.id, node.sourceRefs)) throw http(409, `Fix source pages for ${node.title}.`)
        if (!db.resources.some(resource => resource.nodeId === node.id && resource.status === 'APPROVED')) throw http(409, `Approve a lesson for ${node.title}.`)
        for (const resource of db.resources.filter(item => item.nodeId === node.id && item.status === 'APPROVED')) if (!resource.sourceRefs?.length || !validSourceRefs(db, version.id, resource.sourceRefs) || (resource.origin === 'AI' && !(resource.claimEvidence ? claimsInRefs(db, resource) : evidenceInRefs(db, resource.sourceRefs, resource.evidence)))) throw http(409, `Fix approved lesson sources for ${node.title}.`)
        for (const groupId of new Set(db.resources.filter(item => item.nodeId === node.id && item.splitGroupId).map(item => item.splitGroupId))) {
          const parts = db.resources.filter(item => item.nodeId === node.id && item.splitGroupId === groupId)
          if (parts.some(item => item.status === 'APPROVED') && parts.some(item => item.status !== 'APPROVED')) throw http(409, `Review every part of the split lesson for ${node.title}.`)
        }
        for (const question of db.questions.filter(item => item.nodeId === node.id && item.status === 'APPROVED')) if (!question.sourceRefs?.length || !validSourceRefs(db, version.id, question.sourceRefs) || (question.origin === 'AI' && !evidenceInRefs(db, question.sourceRefs, question.evidence))) throw http(409, `Fix approved question sources for ${node.title}.`)
        for (const card of db.flashcards.filter(item => item.nodeId === node.id && item.status === 'APPROVED')) if (!card.sourceRefs?.length || !validSourceRefs(db, version.id, card.sourceRefs) || (card.origin === 'AI' && !evidenceInRefs(db, card.sourceRefs, card.evidence))) throw http(409, `Fix approved flashcard sources for ${node.title}.`)
        for (const key of node.prerequisiteKeys) if (!nodes.some(other => other.nodeKey === key)) throw http(409, `Missing prerequisite ${key}.`)
      }
      const keyed = new Map(nodes.map(node => [node.nodeKey, node]))
      const visiting = new Set(), done = new Set()
      const walk = node => {
        if (done.has(node.nodeKey)) return
        if (visiting.has(node.nodeKey)) throw http(409, 'Prerequisite cycle detected.')
        visiting.add(node.nodeKey)
        for (const key of node.prerequisiteKeys) walk(keyed.get(key))
        visiting.delete(node.nodeKey); done.add(node.nodeKey)
      }
      nodes.forEach(walk)
      const previous = byId(db, 'versions', book.activeVersionId)
      if (version.progressCarryMap?.length) {
        if (!previous) throw http(409, 'Progress mapping requires a published previous version.')
        for (const mapping of version.progressCarryMap) {
          const oldNode = byId(db, 'nodes', mapping.fromNodeId), newNode = byId(db, 'nodes', mapping.toNodeId)
          if (oldNode?.versionId !== previous.id || newNode?.versionId !== version.id || !nodes.some(node => node.id === newNode.id)) throw http(409, 'Review progress mappings before publication.')
          if (!mapping.carryRead) continue
          for (const old of db.progress.filter(row => row.nodeId === oldNode.id && row.readAt)) {
            if (db.progress.some(row => row.studentId === old.studentId && row.nodeId === newNode.id)) continue
            db.progress.push({ id: id(), studentId: old.studentId, nodeId: newNode.id, versionId: version.id, readAt: old.readAt, activeSeconds: 0, lastPage: 1, eventIds: [], carriedFrom: old.id, createdAt: now(), updatedAt: now() })
          }
        }
      }
      if (previous) previous.status = 'ARCHIVED'
      version.status = 'PUBLISHED'; version.publishedAt = now(); version.publishedBy = request.learningActor.admin.id
      if (version.autoChapterTests || readiness.required) for (const plan of chapterTestPlans(db, book, version)) {
        if (!plan.approvedQuestions) continue
        for (const [kind, title, count] of [['PRACTICE_QUIZ', `${plan.title.replace(/ test$/, '')} practice quiz`, Math.min(5, plan.approvedQuestions)], ['CHAPTER_TEST', plan.title, Math.min(10, plan.approvedQuestions)]]) {
          if (kind === 'CHAPTER_TEST' && plan.approvedQuestions < 3 || db.blueprints.some(row => row.versionId === version.id && row.nodeId === plan.nodeId && row.assessmentKind === kind)) continue
          db.blueprints.push({ id: id(), bookId: book.id, versionId: version.id, nodeId: plan.nodeId, title, assessmentKind: kind, purpose: kind === 'CHAPTER_TEST' ? 'REVIEW' : 'PRACTICE', questionCount: count, mcqCount: count, writtenCount: 0, difficultyMix: null, durationMinutes: Math.max(15, count * 2), passingScore: 70, attemptCap: 0, feedbackPolicy: 'AFTER_SUBMIT', strictPrerequisites: false, active: true, origin: 'BOOK_PIPELINE', revision: 0, createdAt: now(), updatedAt: now() })
        }
      }
      if (readiness.required) for (const plan of topicQuizPlans(db, book, version)) {
        if (db.blueprints.some(row => row.versionId === version.id && row.assessmentKind === 'TOPIC_QUIZ' && row.nodeId === plan.nodeId && row.pageNumber === plan.pageNumber)) continue
        db.blueprints.push({ id: id(), bookId: book.id, versionId: version.id, nodeId: plan.nodeId, title: `${plan.topicTitle} quick quiz`, assessmentKind: 'TOPIC_QUIZ', purpose: 'PRACTICE', questionCount: plan.questionIds.length, mcqCount: plan.questionIds.length, writtenCount: 0, questionIds: plan.questionIds, pageNumber: plan.pageNumber, topicTitle: plan.topicTitle, active: true, origin: 'BOOK_PIPELINE', createdAt: now(), updatedAt: now() })
      }
      for (const plan of bookAssessmentPlans(db, book, version)) {
        if (db.blueprints.some(row => row.versionId === version.id && row.assessmentKind === plan.assessmentKind && row.active)) continue
        db.blueprints.push({ id: id(), ...plan, revision: 0, createdAt: now(), updatedAt: now() })
      }
      if (curriculum) { curriculum.status = 'PUBLISHED'; curriculum.publishedAt = now(); curriculum.updatedAt = now() }
      book.activeVersionId = version.id; book.draftVersionId = null; book.unpublished = false; book.updatedAt = now()
      audit(db, request, 'BOOK_PUBLISHED', book.id); return { book, version }
    })
    response.json(row)
  })
  router.post('/books/:bookId/unpublish', staff, mainOnly, async (request, response) => {
    const result = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.activeVersionId)
      if (!version) throw http(409, 'Book is not published.')
      if (book.unpublished) throw http(409, 'Book is already unpublished.')
      book.unpublished = true; book.updatedAt = now()
      audit(db, request, 'BOOK_UNPUBLISHED', book.id)
      return { bookId: book.id, status: 'UNPUBLISHED' }
    })
    response.json(result)
  })
  router.post('/books/:bookId/republish', staff, mainOnly, async (request, response) => {
    const result = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.activeVersionId)
      if (!book.unpublished || !version || version.status !== 'PUBLISHED' || book.archived) throw http(409, 'No unpublished version is ready to restore.')
      book.unpublished = false; book.updatedAt = now()
      audit(db, request, 'BOOK_REPUBLISHED', book.id)
      return { bookId: book.id, status: 'PUBLISHED' }
    })
    response.json(result)
  })

  router.get('/books/:bookId/questions', staff, async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.params.bookId)
    checkBook(db, request, book)
    const version = activeVersion(db, request, book)
    response.json(db.questions.filter(item => item.versionId === version.id))
  })
  router.post('/books/:bookId/questions', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const book = byId(db, 'books', request.params.bookId)
      checkBook(db, request, book)
      const version = byId(db, 'versions', book.draftVersionId)
      if (!version) throw http(409, 'A draft version is required.')
      const input = request.body || {}, node = byId(db, 'nodes', input.nodeId)
      if (node?.versionId !== version.id) throw http(400, 'Question node must belong to this draft.')
      const type = clean(input.type).toUpperCase()
      if (!['MCQ', 'WRITTEN'].includes(type)) throw http(400, 'Unsupported question type.')
      const options = type === 'MCQ' && Array.isArray(input.options) ? input.options.map((value, index) => ({ id: `o${index + 1}`, text: clean(value) })) : []
      if (type === 'MCQ' && (options.length !== 4 || new Set(options.map(option => option.text.toLowerCase())).size !== 4 || options.some(option => !option.text))) throw http(400, 'MCQs need four distinct, nonempty options.')
      const correctOptionId = type === 'MCQ' ? clean(input.correctOptionId) : null
      if (type === 'MCQ' && !options.some(option => option.id === correctOptionId)) throw http(400, 'Correct option is invalid.')
      const sourceRefs = Array.isArray(input.sourceRefs) ? input.sourceRefs : []
      if (!sourceRefs.length || !validSourceRefs(db, version.id, sourceRefs)) throw http(400, 'Approved source references are required.')
      const question = { id: id(), logicalQuestionId: id(), versionId: version.id, nodeId: node.id, type, prompt: requireText(input.prompt, 'Question', 1000), options, correctOptionId, rubric: type === 'WRITTEN' ? requireText(input.rubric, 'Rubric', 2000) : null, explanation: requireText(input.explanation, 'Explanation', 2000), sourceRefs, points: Math.max(1, Math.min(100, Number(input.points) || 1)), difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(input.difficulty) ? input.difficulty : 'MEDIUM', status: 'DRAFT', visibility: 'PRACTICE', origin: 'STAFF', createdAt: now(), updatedAt: now() }
      if (db.questions.some(item => item.versionId === version.id && item.prompt.toLowerCase() === question.prompt.toLowerCase())) throw http(409, 'Duplicate question prompt.')
      db.questions.push(question); audit(db, request, 'QUESTION_CREATED', question.id); return question
    })
    response.status(201).json(row)
  })
  router.patch('/questions/:questionId', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const question = byId(db, 'questions', request.params.questionId), version = byId(db, 'versions', question?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT' || question.status !== 'DRAFT') throw http(409, 'Only draft questions can be edited.')
      if (Number(request.body?.revision) !== Number(question.revision || 0)) throw http(409, 'Question revision changed. Reload before editing.')
      const input = request.body || {}
      if (input.prompt !== undefined) {
        const prompt = requireText(input.prompt, 'Question', 1000)
        if (db.questions.some(item => item.id !== question.id && item.versionId === version.id && item.prompt.toLowerCase() === prompt.toLowerCase())) throw http(409, 'Duplicate question prompt.')
        question.prompt = prompt
      }
      if (input.explanation !== undefined) question.explanation = requireText(input.explanation, 'Explanation', 2000)
      if (input.options !== undefined) {
        if (question.type !== 'MCQ' || !Array.isArray(input.options)) throw http(400, 'Options require an MCQ.')
        const options = input.options.map((value, index) => ({ id: `o${index + 1}`, text: clean(value) }))
        if (options.length !== 4 || options.some(option => !option.text) || new Set(options.map(option => option.text.toLowerCase())).size !== 4) throw http(400, 'MCQs need four distinct, nonempty options.')
        question.options = options
      }
      if (input.correctOptionId !== undefined) {
        if (question.type !== 'MCQ' || !question.options.some(option => option.id === input.correctOptionId)) throw http(400, 'Correct option is invalid.')
        question.correctOptionId = input.correctOptionId
      }
      if (input.difficulty !== undefined) {
        if (!['EASY', 'MEDIUM', 'HARD'].includes(input.difficulty)) throw http(400, 'Difficulty must be EASY, MEDIUM or HARD.')
        question.difficulty = input.difficulty
      }
      if (input.rubric !== undefined) {
        if (question.type !== 'WRITTEN') throw http(400, 'Rubric requires a written question.')
        question.rubric = requireText(input.rubric, 'Rubric', 2000)
      }
      if (input.sourceRefs !== undefined) {
        if (!input.sourceRefs?.length || !validSourceRefs(db, version.id, input.sourceRefs)) throw http(400, 'Valid source page references are required.')
        question.sourceRefs = input.sourceRefs
      }
      question.revision = (question.revision || 0) + 1; question.updatedAt = now()
      audit(db, request, 'QUESTION_EDITED', question.id); return question
    })
    response.json(row)
  })
  router.post('/questions/:questionId/review', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const question = byId(db, 'questions', request.params.questionId), version = byId(db, 'versions', question?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT' || question.status !== 'DRAFT') throw http(409, 'Only draft questions can be reviewed.')
      if (!['APPROVE', 'REJECT'].includes(request.body?.decision)) throw http(400, 'Choose APPROVE or REJECT.')
      question.status = request.body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'
      question.reviewedBy = request.learningActor.admin.id; question.reviewedAt = now(); question.updatedAt = now()
      audit(db, request, 'QUESTION_REVIEWED', question.id); return question
    })
    response.json(row)
  })
  router.get('/blueprints', async (request, response) => {
    const db = await readLearning()
    response.json(db.blueprints.filter(item => {
      try { checkBook(db, request, byId(db, 'books', item.bookId)); return request.learningActor.type === 'staff' || item.active && item.versionId === byId(db, 'books', item.bookId).activeVersionId && (!item.nodeId || visibleNode(db, byId(db, 'nodes', item.nodeId))) } catch { return false }
    }))
  })
  const blueprintConfig = (db, book, input) => {
      const version = byId(db, 'versions', book.activeVersionId)
      if (!version) throw http(409, 'Publish the book first.')
      const count = Number(input.questionCount)
      if (!Number.isInteger(count) || count < 1 || count > 100) throw http(400, 'Question count must be 1–100.')
      const writtenCount = Number(input.writtenCount || 0)
      if (!Number.isInteger(writtenCount) || writtenCount < 0 || writtenCount > count) throw http(400, 'Invalid written question count.')
      const mcqCount = count - writtenCount
      if (input.nodeId && !db.nodes.some(node => node.id === input.nodeId && node.versionId === version.id && visibleNode(db, node))) throw http(400, 'Choose a visible node in this book version.')
      const scopeIds = new Set(descendants(db, version.id, input.nodeId).map(node => node.id))
      const available = db.questions.filter(item => item.versionId === version.id && item.status === 'APPROVED' && scopeIds.has(item.nodeId) && visibleNode(db, byId(db, 'nodes', item.nodeId)))
      const purpose = ['DIAGNOSTIC', 'PRACTICE', 'REVIEW'].includes(input.purpose) ? input.purpose : 'PRACTICE'
      if (purpose === 'DIAGNOSTIC' && writtenCount) throw http(400, 'Diagnostic assessments use objective questions only.')
      if (available.filter(item => item.type === 'MCQ').length < mcqCount || available.filter(item => item.type === 'WRITTEN').length < writtenCount) throw http(409, 'Approved question pool is insufficient for the requested type counts.')
      let difficultyMix = null
      if (input.difficultyMix != null) {
        if (typeof input.difficultyMix !== 'object' || Array.isArray(input.difficultyMix)) throw http(400, 'Difficulty mix must contain EASY, MEDIUM and HARD counts.')
        difficultyMix = {}
        for (const level of ['EASY', 'MEDIUM', 'HARD']) {
          const amount = Number(input.difficultyMix[level] ?? 0)
          if (!Number.isInteger(amount) || amount < 0) throw http(400, 'Difficulty counts must be nonnegative integers.')
          difficultyMix[level] = amount
          if (available.filter(item => item.type === 'MCQ' && (item.difficulty || 'MEDIUM') === level).length < amount) throw http(409, `Approved ${level.toLowerCase()} question pool is insufficient.`)
        }
        if (Object.values(difficultyMix).reduce((sum, amount) => sum + amount, 0) !== mcqCount) throw http(400, 'Difficulty counts must equal the MCQ count.')
      }
      const durationMinutes = Number(input.durationMinutes ?? 0), attemptCap = Number(input.attemptCap ?? 0), passingScore = Number(input.passingScore ?? 70)
      if (!Number.isInteger(durationMinutes) || durationMinutes < 0 || durationMinutes > 1440) throw http(400, 'Duration must be 0–1440 minutes.')
      if (!Number.isInteger(attemptCap) || attemptCap < 0 || attemptCap > 100) throw http(400, 'Attempt cap must be 0–100.')
      if (purpose !== 'DIAGNOSTIC' && (!Number.isFinite(passingScore) || passingScore < 0 || passingScore > 100)) throw http(400, 'Passing score must be 0–100.')
      if (!['AFTER_SUBMIT', 'AFTER_GRADE', 'NEVER'].includes(input.feedbackPolicy ?? 'AFTER_SUBMIT')) throw http(400, 'Invalid feedback policy.')
      if (input.strictPrerequisites !== undefined && typeof input.strictPrerequisites !== 'boolean') throw http(400, 'Strict prerequisites must be true or false.')
      return { bookId: book.id, versionId: version.id, nodeId: input.nodeId || null, title: requireText(input.title, 'Assessment title'), purpose, questionCount: count, mcqCount, writtenCount, difficultyMix, durationMinutes, passingScore: purpose === 'DIAGNOSTIC' ? null : passingScore, attemptCap, feedbackPolicy: input.feedbackPolicy ?? 'AFTER_SUBMIT', strictPrerequisites: input.strictPrerequisites ?? false }
  }
  router.post('/blueprints', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const input = request.body || {}, book = byId(db, 'books', input.bookId)
      checkBook(db, request, book)
      const blueprint = { id: id(), ...blueprintConfig(db, book, input), active: true, revision: 0, createdAt: now(), updatedAt: now() }
      db.blueprints.push(blueprint); audit(db, request, 'BLUEPRINT_CREATED', blueprint.id); return blueprint
    })
    response.status(201).json(row)
  })
  router.patch('/blueprints/:blueprintId', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const blueprint = byId(db, 'blueprints', request.params.blueprintId)
      if (!blueprint) throw http(404, 'Assessment not found.')
      const book = byId(db, 'books', blueprint.bookId)
      checkBook(db, request, book)
      requireRevision(blueprint, request.body)
      if (request.body.active !== undefined && typeof request.body.active !== 'boolean') throw http(400, 'Active must be true or false.')
      const changes = Object.keys(request.body).filter(key => !['revision', 'active'].includes(key))
      if (changes.length) {
        if (db.attempts.some(attempt => attempt.blueprintId === blueprint.id)) throw http(409, 'This assessment has attempts. Create a new assessment to change its rules.')
        if (book.activeVersionId !== blueprint.versionId) throw http(409, 'Create an assessment for the current book version.')
        Object.assign(blueprint, blueprintConfig(db, book, { ...blueprint, ...request.body }))
      }
      if (request.body.active !== undefined) blueprint.active = request.body.active
      blueprint.revision = (blueprint.revision || 0) + 1; blueprint.updatedAt = now()
      audit(db, request, 'BLUEPRINT_UPDATED', blueprint.id)
      return blueprint
    })
    response.json(row)
  })
  const attemptView = attempt => ({ id: attempt.id, blueprintId: attempt.blueprintId, status: attempt.status, revision: attempt.revision, startedAt: attempt.startedAt, deadlineAt: attempt.deadlineAt, serverTime: now(), items: attempt.items.map(item => ({ ...safeQuestion(item), answer: item.answer || null, lockedAt: item.lockedAt || null })) })
  const ownerAttempt = (db, request, attemptId) => {
    const attempt = byId(db, 'attempts', attemptId)
    if (!attempt) throw http(404, 'Attempt not found.')
    const book = byId(db, 'books', attempt.bookId)
    if (request.learningActor.type === 'student') {
      if (attempt.studentId !== request.learningActor.student.id) throw http(404, 'Attempt not found.')
    } else checkBook(db, request, book)
    return attempt
  }
  router.get('/practice/pending', staff, async (request, response) => {
    const db = await readLearning(), scopedStudents = await studentsInScope(request.learningActor.admin)
    response.json(db.attempts.filter(attempt => attempt.status === 'REVIEW_REQUIRED' && scopedStudents.some(student => student.id === attempt.studentId) && (() => { try { checkBook(db, request, byId(db, 'books', attempt.bookId)); return true } catch { return false } })()).map(attempt => ({ id: attempt.id, student: publicAccount(scopedStudents.find(student => student.id === attempt.studentId)), revision: attempt.revision, submittedAt: attempt.submittedAt, items: attempt.items.filter(item => item.type === 'WRITTEN' && item.earned === null).map(item => ({ id: item.id, prompt: item.prompt, answer: item.answer, rubric: item.rubric, points: item.points, sourceRefs: item.sourceRefs })) })))
  })
  const finalizeAttempt = (db, attempt, request, expired = false) => {
    if (attempt.status !== 'IN_PROGRESS') return attempt
    attempt.submittedAt = now()
    if (expired) attempt.expiryReason = 'DEADLINE_AUTO_SUBMIT'
    let earned = 0, possible = 0, pending = false
    for (const item of attempt.items) {
      possible += item.points
      if (item.type === 'MCQ') { item.earned = item.answer === item.correctOptionId ? item.points : 0; earned += item.earned }
      else if (!clean(item.answer)) item.earned = 0
      else { item.earned = null; pending = true }
    }
    attempt.earnedPoints = earned; attempt.possiblePoints = possible
    attempt.status = pending ? 'REVIEW_REQUIRED' : 'GRADED'
    attempt.score = pending ? null : possible ? earned / possible * 100 : 0
    attempt.revision += 1
    if (!pending) advanceReview(db, attempt)
    audit(db, request, expired ? 'PRACTICE_AUTO_SUBMITTED' : 'PRACTICE_SUBMITTED', attempt.id)
    return attempt
  }
  router.post('/practice/start', learner, async (request, response) => {
    const row = await updateLearning(db => {
      const blueprint = byId(db, 'blueprints', request.body?.blueprintId), book = byId(db, 'books', blueprint?.bookId)
      checkBook(db, request, book)
      if (!blueprint.active || blueprint.versionId !== book.activeVersionId) throw http(409, 'Assessment is not available for this book version.')
      const studentId = request.learningActor.student.id, requestKey = requireText(request.body?.idempotencyKey, 'Idempotency key', 100)
      const existing = db.attempts.find(item => item.studentId === studentId && item.startKey === requestKey)
      if (existing) {
        if (existing.blueprintId !== blueprint.id) throw http(409, 'Idempotency key belongs to another assessment.')
        return { attempt: existing, created: false }
      }
      const prior = db.attempts.filter(item => item.studentId === studentId && item.blueprintId === blueprint.id)
      for (const item of prior) if (item.status === 'IN_PROGRESS' && item.deadlineAt && Date.now() >= Date.parse(item.deadlineAt)) finalizeAttempt(db, item, request, true)
      const inProgress = prior.find(item => item.status === 'IN_PROGRESS')
      if (inProgress) return { attempt: inProgress, created: false }
      if (blueprint.attemptCap && prior.length >= blueprint.attemptCap) throw http(409, 'Attempt limit reached.')
      const scopeIds = new Set(descendants(db, blueprint.versionId, blueprint.nodeId).map(node => node.id))
      if (blueprint.strictPrerequisites) {
        const required = new Set([...scopeIds].flatMap(nodeId => byId(db, 'nodes', nodeId)?.prerequisiteKeys || []))
        for (const key of required) {
          const prerequisite = db.nodes.find(node => node.versionId === blueprint.versionId && node.nodeKey === key)
          if (!prerequisite || !['PROFICIENT', 'MASTERED'].includes(masteryFor(db, studentId, prerequisite.id).status)) throw http(409, `Complete prerequisite ${key} before starting.`)
        }
      }
      const candidates = db.questions.filter(item => item.versionId === blueprint.versionId && item.status === 'APPROVED' && scopeIds.has(item.nodeId) && visibleNode(db, byId(db, 'nodes', item.nodeId)) && (!blueprint.questionIds || blueprint.questionIds.includes(item.id)))
      if (candidates.filter(item => item.type === 'MCQ').length < blueprint.mcqCount || candidates.filter(item => item.type === 'WRITTEN').length < blueprint.writtenCount) throw http(409, 'Approved question pool is no longer sufficient.')
      const select = (type, count, difficulty = null) => {
        const pool = candidates.filter(item => item.type === type && (!difficulty || (item.difficulty || 'MEDIUM') === difficulty))
        for (let index = pool.length - 1; index > 0; index--) { const swap = randomInt(index + 1); [pool[index], pool[swap]] = [pool[swap], pool[index]] }
        if (blueprint.purpose === 'DIAGNOSTIC' && type === 'MCQ') {
          const groups = new Map()
          for (const question of pool) {
            let root = byId(db, 'nodes', question.nodeId)
            while (root?.parentId && scopeIds.has(root.parentId)) root = byId(db, 'nodes', root.parentId)
            const key = root?.id || question.nodeId
            if (!groups.has(key)) groups.set(key, [])
            groups.get(key).push(question)
          }
          const balanced = []
          while (balanced.length < count && [...groups.values()].some(group => group.length)) {
            for (const group of groups.values()) {
              if (group.length && balanced.length < count) balanced.push(group.pop())
            }
          }
          return balanced
        }
        return pool.slice(0, count)
      }
      const objective = blueprint.difficultyMix ? ['EASY', 'MEDIUM', 'HARD'].flatMap(level => select('MCQ', blueprint.difficultyMix[level], level)) : select('MCQ', blueprint.mcqCount)
      if (objective.length !== blueprint.mcqCount) throw http(409, 'Approved difficulty pool is no longer sufficient.')
      const ordered = [...objective, ...select('WRITTEN', blueprint.writtenCount)]
      for (let index = ordered.length - 1; index > 0; index--) { const swap = randomInt(index + 1); [ordered[index], ordered[swap]] = [ordered[swap], ordered[index]] }
      const items = ordered.slice(0, blueprint.questionCount).map(question => {
        const options = question.options.map(option => ({ ...option }))
        for (let index = options.length - 1; index > 0; index--) { const swap = randomInt(index + 1); [options[index], options[swap]] = [options[swap], options[index]] }
        return { ...structuredClone(question), options, answer: null, earned: null, lockedAt: null }
      })
      const startedAt = now()
      const attempt = { id: id(), studentId, bookId: book.id, versionId: blueprint.versionId, blueprintId: blueprint.id, purpose: blueprint.purpose, feedbackPolicy: blueprint.feedbackPolicy || 'AFTER_SUBMIT', status: 'IN_PROGRESS', startKey: requestKey, revision: 0, items, startedAt, deadlineAt: blueprint.durationMinutes ? new Date(Date.now() + blueprint.durationMinutes * 60000).toISOString() : null, submittedAt: null }
      db.attempts.push(attempt); return { attempt, created: true }
    })
    response.status(row.created ? 201 : 200).json(attemptView(row.attempt))
  })
  router.get('/practice', learner, async (request, response) => {
    const rows = await updateLearning(db => {
      const studentId = request.learningActor.student.id
      for (const item of db.attempts.filter(row => row.studentId === studentId && row.status === 'IN_PROGRESS' && row.deadlineAt && Date.now() >= Date.parse(row.deadlineAt))) finalizeAttempt(db, item, request, true)
      return db.attempts.filter(item => item.studentId === studentId).map(item => ({ id: item.id, blueprintId: item.blueprintId, bookId: item.bookId, status: item.status, startedAt: item.startedAt, submittedAt: item.submittedAt, score: item.score ?? null })).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 100)
    })
    response.json(rows)
  })
  router.get('/practice/:attemptId', async (request, response) => {
    let db = await readLearning(), attempt = ownerAttempt(db, request, request.params.attemptId)
    if (attempt.status === 'IN_PROGRESS' && attempt.deadlineAt && Date.now() >= Date.parse(attempt.deadlineAt)) {
      attempt = await updateLearning(data => finalizeAttempt(data, ownerAttempt(data, request, attempt.id), request, true))
    }
    response.json(attemptView(attempt))
  })
  router.patch('/practice/:attemptId/answers', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const attempt = ownerAttempt(db, request, request.params.attemptId)
      if (attempt.status !== 'IN_PROGRESS' || (attempt.deadlineAt && Date.now() >= Date.parse(attempt.deadlineAt))) throw http(409, 'Attempt is closed or expired.')
      if (Number(request.body?.revision) !== attempt.revision) throw http(409, 'Answers changed. Reload the attempt.')
      const item = attempt.items.find(row => row.id === request.body?.itemId)
      if (!item || item.lockedAt) throw http(409, 'Question is locked or unavailable.')
      if (item.type === 'MCQ') {
        if (request.body?.optionId !== null && !item.options.some(option => option.id === request.body?.optionId)) throw http(400, 'Invalid option.')
        item.answer = request.body?.optionId || null
      } else item.answer = clean(request.body?.text).slice(0, 5000)
      attempt.revision += 1; return { revision: attempt.revision, saved: true }
    })
    response.json(result)
  })
  router.post('/practice/:attemptId/submit', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const attempt = ownerAttempt(db, request, request.params.attemptId)
      if (attempt.status !== 'IN_PROGRESS') return attempt
      if (Number(request.body?.revision) !== attempt.revision) throw http(409, 'Answers changed. Reload before submission.')
      attempt.submitKey = clean(request.body?.idempotencyKey) || id()
      return finalizeAttempt(db, attempt, request, Boolean(attempt.deadlineAt && Date.now() >= Date.parse(attempt.deadlineAt)))
    })
    response.json({ id: result.id, status: result.status, score: result.score, earnedPoints: result.earnedPoints, possiblePoints: result.possiblePoints })
  })
  router.get('/practice/:attemptId/result', async (request, response) => {
    const db = await readLearning(), attempt = ownerAttempt(db, request, request.params.attemptId)
    if (attempt.status === 'IN_PROGRESS') throw http(409, 'Submit before viewing results.')
    const release = item => attempt.feedbackPolicy !== 'NEVER' && (attempt.status === 'GRADED' || attempt.feedbackPolicy === 'AFTER_SUBMIT' && item.type === 'MCQ')
    response.json({ id: attempt.id, status: attempt.status, score: attempt.score, earnedPoints: attempt.earnedPoints, possiblePoints: attempt.possiblePoints, feedbackReleased: attempt.items.some(release), items: attempt.items.map(item => ({ id: item.id, nodeId: item.nodeId, prompt: item.prompt, answer: item.answer, earned: release(item) ? item.earned : null, points: item.points, correctOptionId: release(item) && item.type === 'MCQ' ? item.correctOptionId : null, explanation: release(item) ? item.explanation : null, sourceRefs: release(item) ? item.sourceRefs : [] })) })
  })
  router.post('/practice/:attemptId/review', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const attempt = ownerAttempt(db, request, request.params.attemptId)
      if (attempt.status !== 'REVIEW_REQUIRED' || Number(request.body?.revision) !== attempt.revision) throw http(409, 'Review revision or status changed.')
      const item = attempt.items.find(entry => entry.id === request.body?.itemId && entry.type === 'WRITTEN' && entry.earned === null)
      if (!item) throw http(404, 'Pending written item not found.')
      const points = Number(request.body?.earned)
      if (!Number.isFinite(points) || points < 0 || points > item.points) throw http(400, 'Grade is outside rubric point bounds.')
      item.earned = points; item.gradeComment = requireText(request.body?.comment, 'Review comment', 1000)
      item.gradedBy = request.learningActor.admin.id; item.gradedAt = now()
      attempt.earnedPoints += points; attempt.revision += 1
      if (attempt.items.every(entry => entry.earned !== null)) { attempt.status = 'GRADED'; attempt.score = attempt.earnedPoints / attempt.possiblePoints * 100; advanceReview(db, attempt) }
      audit(db, request, 'WRITTEN_GRADE_REVIEWED', attempt.id)
      return { id: attempt.id, status: attempt.status, score: attempt.score, revision: attempt.revision }
    })
    response.json(row)
  })

  router.post('/progress', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const node = byId(db, 'nodes', request.body?.nodeId), version = byId(db, 'versions', node?.versionId), book = byId(db, 'books', version?.bookId)
      checkBook(db, request, book)
      if (node.versionId !== book.activeVersionId || !visibleNode(db, node)) throw http(404, 'Lesson not found.')
      const studentId = request.learningActor.student.id
      const eventId = requireText(request.body?.eventId, 'Event ID', 100)
      const existing = db.progress.find(row => row.studentId === studentId && row.nodeId === node.id)
      if (existing?.eventIds?.includes(eventId)) return existing
      const row = existing || { id: id(), studentId, nodeId: node.id, versionId: version.id, readAt: null, activeSeconds: 0, eventIds: [], createdAt: now() }
      row.eventIds.push(eventId); row.eventIds = row.eventIds.slice(-100)
      row.lastPage = Number.isInteger(Number(request.body?.page)) ? Math.max(1, Number(request.body.page)) : row.lastPage || 1
      row.activeSeconds += Math.min(300, Math.max(0, Number(request.body?.activeSeconds) || 0))
      if (request.body?.markRead === true) row.readAt = now()
      row.updatedAt = now()
      if (!existing) db.progress.push(row)
      return row
    })
    response.json(result)
  })
  router.get('/mastery', learner, async (request, response) => {
    const db = await readLearning(), studentId = request.learningActor.student.id
    const activeBooks = db.enrollments.filter(row => row.studentId === studentId && row.active).map(row => byId(db, 'books', row.bookId)).filter(book => published(db, book))
    const versionIds = new Set(activeBooks.map(book => book.activeVersionId))
    response.json({ nodes: db.nodes.filter(node => versionIds.has(node.versionId) && visibleNode(db, node)).map(node => masteryFor(db, studentId, node.id)) })
  })
  router.get('/progress', learner, async (request, response) => {
    const db = await readLearning(), studentId = request.learningActor.student.id
    const activeBooks = db.enrollments.filter(row => row.studentId === studentId && row.active).map(row => byId(db, 'books', row.bookId)).filter(book => published(db, book))
    const versionIds = new Set(activeBooks.map(book => book.activeVersionId))
    const nodes = db.nodes.filter(node => versionIds.has(node.versionId) && visibleNode(db, node))
    const read = db.progress.filter(row => row.studentId === studentId && row.readAt && nodes.some(node => node.id === row.nodeId))
    const graded = db.attempts.filter(row => row.studentId === studentId && row.status === 'GRADED')
    const mastery = nodes.map(node => masteryFor(db, studentId, node.id))
    response.json({ requiredNodes: nodes.length, readNodes: read.length, assessedNodes: mastery.filter(row => row.evidenceCount > 0).length, adequateEvidenceNodes: mastery.filter(row => !['NOT_ASSESSED', 'INSUFFICIENT'].includes(row.status)).length, weakNodes: mastery.filter(row => row.status === 'WEAK').length, coveragePercent: nodes.length ? Math.round(100 * read.length / nodes.length) : 0, books: coverageFor(db, studentId, activeBooks), activeSeconds: db.progress.filter(row => row.studentId === studentId).reduce((sum, row) => sum + row.activeSeconds, 0), gradedAttempts: graded.length, latestScore: graded.at(-1)?.score ?? null, mastery })
  })
  const localDate = learningLocalDate
  const getPreferences = (db, studentId) => db.preferences.find(row => row.studentId === studentId) || { studentId, dailyMinutes: 45, timezone: 'Asia/Karachi', targetDate: null }
  const addDays = learningAddDays
  const advanceReview = (db, attempt) => {
    if (attempt.status !== 'GRADED') return
    const today = localDate(getPreferences(db, attempt.studentId).timezone)
    const intervals = [1, 3, 7, 14, 30]
    for (const nodeId of new Set(attempt.items.map(item => item.nodeId))) {
      const relevant = attempt.items.filter(item => item.nodeId === nodeId)
      const points = relevant.reduce((sum, item) => sum + item.points, 0)
      const score = points ? relevant.reduce((sum, item) => sum + item.earned, 0) / points * 100 : 0
      const old = db.reviews.find(row => row.studentId === attempt.studentId && row.nodeId === nodeId && row.versionId === attempt.versionId)
      if (!old) db.reviews.push({ id: id(), studentId: attempt.studentId, nodeId, versionId: attempt.versionId, intervalIndex: 0, dueDate: addDays(today, 1), lastScore: score, lastAttemptId: attempt.id, updatedAt: now() })
      else if (attempt.purpose === 'REVIEW' && old.lastAttemptId !== attempt.id) {
        old.intervalIndex = score >= 80 ? Math.min(intervals.length - 1, old.intervalIndex + 1) : score < 50 ? 0 : old.intervalIndex
        old.dueDate = addDays(today, intervals[old.intervalIndex]); old.lastScore = score; old.lastAttemptId = attempt.id; old.updatedAt = now()
      }
    }
  }
  const makePlan = (db, studentId) => {
    const preferences = getPreferences(db, studentId), today = localDate(preferences.timezone)
    const books = db.enrollments.filter(row => row.studentId === studentId && row.active).map(row => byId(db, 'books', row.bookId)).filter(book => published(db, book))
    const versionIds = new Set(books.map(book => book.activeVersionId))
    const nodes = db.nodes.filter(node => versionIds.has(node.versionId) && visibleNode(db, node)).sort((a, b) => a.sortOrder - b.sortOrder)
    const blockingKeys = new Set(nodes.flatMap(node => node.prerequisiteKeys || []))
    const tasks = nodes.map(node => {
      const mastery = masteryFor(db, studentId, node.id)
      const reading = db.progress.find(row => row.studentId === studentId && row.nodeId === node.id)
      const review = db.reviews.find(row => row.studentId === studentId && row.nodeId === node.id)
      const due = review && review.dueDate <= today
      const type = due ? 'REVISION' : !reading?.readAt ? 'READ' : ['NOT_ASSESSED', 'INSUFFICIENT', 'WEAK', 'DEVELOPING'].includes(mastery.status) ? 'PRACTICE' : 'QUICK_REVIEW'
      const blocker = blockingKeys.has(node.nodeKey) && !['PROFICIENT', 'MASTERED'].includes(mastery.status)
      const priority = blocker ? 0 : due ? 1 : mastery.status === 'WEAK' ? 2 : mastery.status === 'NOT_ASSESSED' ? 3 : mastery.status === 'INSUFFICIENT' ? 4 : mastery.status === 'DEVELOPING' ? 5 : 6
      const taskId = `${studentId}:${node.id}:${type}`, previous = db.tasks.find(row => row.id === taskId)
      const evidenceChanged = previous && (previous.masteryStatus !== mastery.status || previous.evidenceCount !== mastery.evidenceCount)
      return { id: taskId, studentId, nodeId: node.id, bookId: byId(db, 'versions', node.versionId)?.bookId, title: node.title, type, priority, estimatedMinutes: type === 'READ' ? node.estimatedMinutes : 10, reason: blocker ? 'Required by a later topic' : due ? `Review due ${review.dueDate}` : mastery.status === 'NOT_ASSESSED' ? 'No assessment evidence yet' : mastery.status === 'INSUFFICIENT' ? 'More distinct questions needed' : `${mastery.status.toLowerCase().replace('_', ' ')} topic`, dueDate: review?.dueDate || null, score: mastery.score, masteryStatus: mastery.status, evidenceCount: mastery.evidenceCount, status: previous?.status === 'COMPLETED' && !evidenceChanged ? 'COMPLETED' : previous?.snoozedUntil > today ? 'SNOOZED' : 'OPEN', completedAt: evidenceChanged ? null : previous?.completedAt || null, snoozedUntil: previous?.snoozedUntil || null }
    }).sort((a, b) => a.priority - b.priority || String(a.dueDate || '').localeCompare(String(b.dueDate || '')) || (a.score ?? -1) - (b.score ?? -1) || a.title.localeCompare(b.title))
    return { preferences, today, tasks, ...scheduleLearningTasks(tasks, preferences, today) }
  }
  const syncPlan = (db, studentId) => {
    const plan = makePlan(db, studentId)
    for (const task of plan.tasks) {
      const old = db.tasks.find(row => row.id === task.id)
      if (old) Object.assign(old, task, { updatedAt: now() })
      else db.tasks.push({ ...task, createdAt: now(), updatedAt: now() })
    }
    return plan
  }
  router.refreshEvidence = async () => updateLearning(db => {
    const students = new Set(db.enrollments.filter(row => row.active).map(row => row.studentId))
    for (const studentId of students) syncPlan(db, studentId)
    return { refreshedStudents: students.size, refreshedAt: now() }
  })
  router.get('/study-plan', learner, async (request, response) => response.json(await updateLearning(db => syncPlan(db, request.learningActor.student.id))))
  router.patch('/study-plan/preferences', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const studentId = request.learningActor.student.id
      const dailyMinutes = Number(request.body?.dailyMinutes)
      if (!Number.isInteger(dailyMinutes) || dailyMinutes < 5 || dailyMinutes > 480) throw http(400, 'Daily minutes must be 5–480.')
      const timezone = requireText(request.body?.timezone, 'Timezone', 80)
      localDate(timezone)
      const targetDate = request.body?.targetDate || null
      const today = localDate(timezone)
      if (targetDate && (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || Number.isNaN(Date.parse(`${targetDate}T12:00:00Z`)) || new Date(`${targetDate}T12:00:00Z`).toISOString().slice(0, 10) !== targetDate || targetDate < today || targetDate > addDays(today, 730))) throw http(400, 'Target date must be within the next two years in your timezone.')
      const old = db.preferences.find(row => row.studentId === studentId)
      const row = { studentId, dailyMinutes, timezone, targetDate, updatedAt: now() }
      if (old) Object.assign(old, row); else db.preferences.push(row)
      return syncPlan(db, studentId)
    })
    response.json(result)
  })
  router.post('/study-plan/tasks/:taskId/complete', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const studentId = request.learningActor.student.id
      syncPlan(db, studentId)
      const task = db.tasks.find(row => row.id === request.params.taskId && row.studentId === studentId)
      if (!task) throw http(404, 'Task not found.')
      if (task.status !== 'OPEN') throw http(409, 'Task is not open.')
      task.status = 'COMPLETED'; task.completedAt = now(); task.updatedAt = now()
      return syncPlan(db, studentId)
    })
    response.json(result)
  })
  router.post('/study-plan/tasks/:taskId/snooze', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const studentId = request.learningActor.student.id
      syncPlan(db, studentId)
      const task = db.tasks.find(row => row.id === request.params.taskId && row.studentId === studentId)
      if (!task) throw http(404, 'Task not found.')
      if (task.type === 'REVISION' || task.priority === 0) throw http(409, 'Required prerequisites and due revisions cannot be snoozed.')
      const today = localDate(getPreferences(db, studentId).timezone)
      const date = clean(request.body?.until)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= today) throw http(400, 'Choose a future local date.')
      task.snoozedUntil = date; task.status = 'SNOOZED'; task.updatedAt = now()
      return syncPlan(db, studentId)
    })
    response.json(result)
  })
  router.get('/revision', learner, async (request, response) => {
    const db = await readLearning(), studentId = request.learningActor.student.id
    const rows = db.reviews.filter(row => row.studentId === studentId && db.enrollments.some(enrollment => enrollment.studentId === studentId && enrollment.active && byId(db, 'books', enrollment.bookId)?.activeVersionId === row.versionId))
    response.json(learningReviewQueue(rows, getPreferences(db, studentId).timezone))
  })
  const analyticsRows = async request => {
    const db = await readLearning(), scoped = await studentsInScope(request.learningActor.admin)
    const cohort = request.query.cohortId ? byId(db, 'cohorts', request.query.cohortId) : null
    if (request.query.cohortId && (!cohort || !cohortInScope(request.learningActor.admin, cohort))) throw http(404, 'Cohort not found.')
    return scoped.filter(student => !cohort || inCohort(cohort, student)).map(student => {
      const enrollments = db.enrollments.filter(row => row.studentId === student.id && row.active && (() => { try { const book = byId(db, 'books', row.bookId); const access = checkBook(db, request, book); return !cohort || access.cohort.id === cohort.id } catch { return false } })())
      const bookIds = new Set(enrollments.map(row => row.bookId))
      const versions = new Set(enrollments.map(row => byId(db, 'books', row.bookId)?.activeVersionId).filter(Boolean))
      const nodes = db.nodes.filter(row => versions.has(row.versionId) && visibleNode(db, row))
      const mastery = nodes.map(node => masteryFor(db, student.id, node.id))
      const graded = db.attempts.filter(row => row.studentId === student.id && bookIds.has(row.bookId) && row.status === 'GRADED')
      const pending = db.attempts.filter(row => row.studentId === student.id && bookIds.has(row.bookId) && row.status === 'REVIEW_REQUIRED')
      const recent = graded.filter(row => Date.parse(row.submittedAt) >= Date.now() - 30 * 86400000)
      const possible = recent.reduce((sum, row) => sum + row.possiblePoints, 0)
      const readNodes = db.progress.filter(row => row.studentId === student.id && row.readAt && nodes.some(node => node.id === row.nodeId)).length
      const cohortId = db.cohorts.find(cohort => inCohort(cohort, student) && enrollments.some(enrollment => byId(db, 'subjects', byId(db, 'books', enrollment.bookId)?.subjectId)?.cohortId === cohort.id))?.id || null
      return { student: publicAccount(student), cohortId, enrolledBooks: enrollments.length, requiredNodes: nodes.length, readNodes, coveragePercent: nodes.length ? Math.round(100 * readNodes / nodes.length) : 0, books: coverageFor(db, student.id, [...bookIds].map(id => byId(db, 'books', id)).filter(book => published(db, book))), assessedNodes: mastery.filter(row => row.evidenceCount > 0).length, adequateEvidenceNodes: mastery.filter(row => !['NOT_ASSESSED', 'INSUFFICIENT'].includes(row.status)).length, weakNodes: mastery.filter(row => row.status === 'WEAK').length, gradedAttempts: graded.length, pendingGrades: pending.length, latestScore: graded.at(-1)?.score ?? null, recentAccuracy: possible ? 100 * recent.reduce((sum, row) => sum + row.earnedPoints, 0) / possible : null, recentAttemptCount: recent.length }
    })
  }
  router.get('/analytics', staff, async (request, response) => {
    const rows = await analyticsRows(request)
    response.json({ students: rows })
  })
  router.get('/analytics/trends', staff, async (request, response) => {
    const days = Number(request.query.days || 14)
    if (!Number.isInteger(days) || days < 7 || days > 180) throw http(400, 'Trend range must be 7–180 days.')
    const rows = await analyticsRows(request), db = await readLearning()
    const allowed = new Map(rows.map(row => [row.student.id, new Set(row.books.map(book => book.bookId))]))
    const today = now().slice(0, 10), startDate = learningAddDays(today, 1 - days)
    const points = new Map()
    for (const attempt of db.attempts) {
      if (attempt.status !== 'GRADED' || !allowed.get(attempt.studentId)?.has(attempt.bookId)) continue
      const day = attempt.submittedAt?.slice(0, 10)
      if (!day || day < startDate || day > today) continue
      const row = points.get(day) || { date: day, attempts: 0, earnedPoints: 0, possiblePoints: 0 }
      row.attempts++; row.earnedPoints += attempt.earnedPoints || 0; row.possiblePoints += attempt.possiblePoints || 0
      points.set(day, row)
    }
    response.json({ days, series: Array.from({ length: days }, (_, index) => {
      const date = learningAddDays(startDate, index), row = points.get(date) || { date, attempts: 0, earnedPoints: 0, possiblePoints: 0 }
      return { ...row, accuracyPercent: row.possiblePoints ? Math.round(1000 * row.earnedPoints / row.possiblePoints) / 10 : null }
    }) })
  })
  router.get('/analytics/comparison', staff, async (request, response) => {
    const rows = await analyticsRows(request), db = await readLearning(), groups = new Map()
    for (const row of rows.filter(item => item.cohortId)) {
      const group = groups.get(row.cohortId) || { cohortId: row.cohortId, cohortName: byId(db, 'cohorts', row.cohortId)?.name || 'Cohort', learners: 0, readNodes: 0, requiredNodes: 0, assessedNodes: 0, weakNodes: 0, gradedAttempts: 0, accuracyTotal: 0, accuracyLearners: 0 }
      group.learners++; group.readNodes += row.readNodes; group.requiredNodes += row.requiredNodes; group.assessedNodes += row.assessedNodes; group.weakNodes += row.weakNodes; group.gradedAttempts += row.gradedAttempts
      if (row.recentAccuracy !== null) { group.accuracyTotal += row.recentAccuracy; group.accuracyLearners++ }
      groups.set(row.cohortId, group)
    }
    response.json({ cohorts: [...groups.values()].map(group => ({ cohortId: group.cohortId, cohortName: group.cohortName, learners: group.learners, readNodes: group.readNodes, requiredNodes: group.requiredNodes, coveragePercent: group.requiredNodes ? Math.round(100 * group.readNodes / group.requiredNodes) : 0, assessedNodes: group.assessedNodes, weakNodes: group.weakNodes, gradedAttempts: group.gradedAttempts, meanLearnerAccuracy: group.accuracyLearners ? Math.round(10 * group.accuracyTotal / group.accuracyLearners) / 10 : null })).sort((a, b) => a.cohortName.localeCompare(b.cohortName)) })
  })
  router.get('/analytics/export', staff, async (request, response) => {
    const rows = await analyticsRows(request)
    const csv = value => {
      const text = String(value ?? '')
      const safe = /^[=+@-]/.test(text) ? `'${text}` : text
      return `"${safe.replace(/"/g, '""')}"`
    }
    const columns = ['Student', 'Roll number', 'Enrolled books', 'Read nodes', 'Required nodes', 'Coverage %', 'Assessed nodes', 'Adequate evidence nodes', 'Weak nodes', 'Graded attempts', 'Pending grades', 'Recent accuracy %', 'Recent attempt count']
    const lines = [columns.map(csv).join(','), ...rows.map(row => [row.student.name, row.student.rollNumber, row.enrolledBooks, row.readNodes, row.requiredNodes, row.coveragePercent, row.assessedNodes, row.adequateEvidenceNodes, row.weakNodes, row.gradedAttempts, row.pendingGrades, row.recentAccuracy ?? '', row.recentAttemptCount].map(csv).join(','))]
    response.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="learning-analytics.csv"', 'Cache-Control': 'private, no-store' })
    response.send(`\uFEFF${lines.join('\r\n')}\r\n`)
  })
  router.get('/flashcards', async (request, response) => {
    const db = await readLearning(), book = byId(db, 'books', request.query.bookId)
    checkBook(db, request, book)
    const versionId = request.learningActor.type === 'student' ? book.activeVersionId : activeVersion(db, request, book)?.id
    const cards = db.flashcards.filter(row => row.versionId === versionId && (request.learningActor.type === 'staff' || row.status === 'APPROVED' && visibleNode(db, byId(db, 'nodes', row.nodeId))))
    if (request.learningActor.type === 'staff') return response.json(cards)
    const studentId = request.learningActor.student.id, today = localDate(getPreferences(db, studentId).timezone)
    response.json(cards.map(({ back, evidence, ...card }) => ({ ...card, dueDate: db.flashcardProgress.find(row => row.studentId === studentId && row.cardId === card.id)?.dueDate || today })).filter(card => card.dueDate <= today))
  })
  router.post('/flashcards', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const node = byId(db, 'nodes', request.body?.nodeId), version = byId(db, 'versions', node?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT') throw http(409, 'Flashcards require a draft.')
      const sourceRefs = Array.isArray(request.body?.sourceRefs) ? request.body.sourceRefs : []
      if (!sourceRefs.length || !validSourceRefs(db, version.id, sourceRefs)) throw http(400, 'Source reference required.')
      const card = { id: id(), versionId: version.id, nodeId: node.id, front: requireText(request.body?.front, 'Front', 500), back: requireText(request.body?.back, 'Back', 1000), sourceRefs, status: 'DRAFT', origin: 'STAFF', createdAt: now(), updatedAt: now() }
      db.flashcards.push(card); audit(db, request, 'FLASHCARD_CREATED', card.id); return card
    })
    response.status(201).json(row)
  })
  router.post('/flashcards/:cardId/review', staff, async (request, response) => {
    const row = await updateLearning(db => {
      const card = byId(db, 'flashcards', request.params.cardId), version = byId(db, 'versions', card?.versionId)
      checkBook(db, request, byId(db, 'books', version?.bookId))
      if (version.status !== 'DRAFT' || card.status !== 'DRAFT') throw http(409, 'Only draft cards can be reviewed.')
      if (!['APPROVE', 'REJECT'].includes(request.body?.decision)) throw http(400, 'Choose APPROVE or REJECT.')
      card.status = request.body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'; card.reviewedBy = request.learningActor.admin.id; card.reviewedAt = now(); card.updatedAt = now()
      audit(db, request, 'FLASHCARD_REVIEWED', card.id); return card
    })
    response.json(row)
  })
  router.post('/flashcards/:cardId/reveal', learner, async (request, response) => {
    const db = await readLearning(), card = byId(db, 'flashcards', request.params.cardId), version = byId(db, 'versions', card?.versionId), book = byId(db, 'books', version?.bookId)
    checkBook(db, request, book)
    if (card.status !== 'APPROVED' || version.id !== book.activeVersionId || !visibleNode(db, byId(db, 'nodes', card.nodeId))) throw http(404, 'Flashcard not found.')
    response.json({ id: card.id, back: card.back, sourceRefs: card.sourceRefs })
  })
  router.post('/flashcards/:cardId/rate', learner, async (request, response) => {
    const result = await updateLearning(db => {
      const card = byId(db, 'flashcards', request.params.cardId), version = byId(db, 'versions', card?.versionId), book = byId(db, 'books', version?.bookId)
      checkBook(db, request, book)
      if (card.status !== 'APPROVED' || version.id !== book.activeVersionId || !visibleNode(db, byId(db, 'nodes', card.nodeId))) throw http(404, 'Flashcard not found.')
      const rating = Number(request.body?.rating)
      if (![0, 1, 2].includes(rating)) throw http(400, 'Rating must be 0, 1 or 2.')
      const studentId = request.learningActor.student.id, today = localDate(getPreferences(db, studentId).timezone)
      const old = db.flashcardProgress.find(row => row.studentId === studentId && row.cardId === card.id)
      const intervals = [1, 3, 7, 14, 30]
      const index = rating === 0 ? 0 : rating === 1 ? old?.intervalIndex || 0 : Math.min(4, (old?.intervalIndex ?? -1) + 1)
      const row = { id: old?.id || id(), studentId, cardId: card.id, intervalIndex: index, dueDate: addDays(today, intervals[index]), lastRating: rating, updatedAt: now() }
      if (old) Object.assign(old, row); else db.flashcardProgress.push(row)
      return row
    })
    response.json(result)
  })
  router.get('/notes', learner, async (request, response) => {
    const db = await readLearning(), studentId = request.learningActor.student.id
    response.json(db.notes.filter(row => row.studentId === studentId && db.enrollments.some(enrollment => enrollment.studentId === studentId && enrollment.active && enrollment.bookId === byId(db, 'versions', row.versionId)?.bookId)).map(row => { const book = byId(db, 'books', byId(db, 'versions', row.versionId)?.bookId); return { ...row, archived: Boolean(book?.archived || book?.activeVersionId !== row.versionId) } }))
  })
  router.get('/notes/export', learner, async (request, response) => {
    const db = await readLearning(), studentId = request.learningActor.student.id
    const notes = db.notes.filter(row => row.studentId === studentId && db.enrollments.some(enrollment => enrollment.studentId === studentId && enrollment.active && enrollment.bookId === byId(db, 'versions', row.versionId)?.bookId))
    const body = notes.map(row => {
      const node = byId(db, 'nodes', row.nodeId), version = byId(db, 'versions', row.versionId), book = byId(db, 'books', version?.bookId)
      return `${book?.title || 'Book'} — ${node?.title || 'Lesson'} (version ${version?.number || '?'}, page ${row.page})\n${row.body}\n`
    }).join('\n')
    response.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="learning-notes.txt"', 'Cache-Control': 'private, no-store' }).send(body)
  })
  router.post('/notes', learner, async (request, response) => {
    const row = await updateLearning(db => {
      const node = byId(db, 'nodes', request.body?.nodeId), version = byId(db, 'versions', node?.versionId), book = byId(db, 'books', version?.bookId)
      checkBook(db, request, book)
      if (version.id !== book.activeVersionId || !visibleNode(db, node)) throw http(404, 'Lesson not found.')
      const note = { id: id(), studentId: request.learningActor.student.id, nodeId: node.id, versionId: version.id, body: requireText(request.body?.body, 'Note', 5000), page: Math.max(1, Number(request.body?.page) || 1), createdAt: now(), updatedAt: now() }
      db.notes.push(note); return note
    })
    response.status(201).json(row)
  })
  router.patch('/notes/:noteId', learner, async (request, response) => {
    const row = await updateLearning(db => {
      const note = byId(db, 'notes', request.params.noteId)
      if (!note || note.studentId !== request.learningActor.student.id) throw http(404, 'Note not found.')
      if (!db.enrollments.some(enrollment => enrollment.studentId === note.studentId && enrollment.active && enrollment.bookId === byId(db, 'versions', note.versionId)?.bookId)) throw http(404, 'Note not found.')
      note.body = requireText(request.body?.body, 'Note', 5000); note.updatedAt = now(); return note
    })
    response.json(row)
  })
  router.delete('/notes/:noteId', learner, async (request, response) => {
    await updateLearning(db => {
      const index = db.notes.findIndex(row => row.id === request.params.noteId && row.studentId === request.learningActor.student.id)
      if (index < 0) throw http(404, 'Note not found.')
      const note = db.notes[index]
      if (!db.enrollments.some(enrollment => enrollment.studentId === note.studentId && enrollment.active && enrollment.bookId === byId(db, 'versions', note.versionId)?.bookId)) throw http(404, 'Note not found.')
      db.notes.splice(index, 1)
    })
    response.status(204).end()
  })
  router.get('/bookmarks', learner, async (request, response) => {
    const db = await readLearning(), studentId = request.learningActor.student.id
    response.json(db.bookmarks.filter(row => row.studentId === studentId && db.enrollments.some(enrollment => enrollment.studentId === studentId && enrollment.active && enrollment.bookId === byId(db, 'versions', row.versionId)?.bookId)).map(row => { const book = byId(db, 'books', byId(db, 'versions', row.versionId)?.bookId); return { ...row, archived: Boolean(book?.archived || book?.activeVersionId !== row.versionId) } }))
  })
  router.post('/bookmarks', learner, async (request, response) => {
    const row = await updateLearning(db => {
      const node = byId(db, 'nodes', request.body?.nodeId), version = byId(db, 'versions', node?.versionId), book = byId(db, 'books', version?.bookId)
      checkBook(db, request, book)
      if (version.id !== book.activeVersionId || !visibleNode(db, node)) throw http(404, 'Lesson not found.')
      const studentId = request.learningActor.student.id
      const old = db.bookmarks.find(item => item.studentId === studentId && item.nodeId === node.id)
      const bookmark = { id: old?.id || id(), studentId, nodeId: node.id, versionId: version.id, page: Math.max(1, Number(request.body?.page) || 1), updatedAt: now() }
      if (old) Object.assign(old, bookmark); else db.bookmarks.push(bookmark)
      return bookmark
    })
    response.json(row)
  })
  router.delete('/bookmarks/:bookmarkId', learner, async (request, response) => {
    await updateLearning(db => {
      const index = db.bookmarks.findIndex(row => row.id === request.params.bookmarkId && row.studentId === request.learningActor.student.id)
      if (index < 0) throw http(404, 'Bookmark not found.')
      const mark = db.bookmarks[index]
      if (!db.enrollments.some(enrollment => enrollment.studentId === mark.studentId && enrollment.active && enrollment.bookId === byId(db, 'versions', mark.versionId)?.bookId)) throw http(404, 'Bookmark not found.')
      db.bookmarks.splice(index, 1)
    })
    response.status(204).end()
  })
  router.post('/tutor', learner, async (request, response) => {
    const db = await readLearning(), node = byId(db, 'nodes', request.body?.nodeId), version = byId(db, 'versions', node?.versionId), book = byId(db, 'books', version?.bookId)
    checkBook(db, request, book)
    if (version.id !== book.activeVersionId || !visibleNode(db, node)) throw http(404, 'Lesson not found.')
    const question = requireText(request.body?.question, 'Question', 500).replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted email]').replace(/\b(?:\+?\d[\d\s().-]{8,}\d)\b/g, '[redacted number]')
    const resources = db.resources.filter(row => row.nodeId === node.id && row.status === 'APPROVED')
    if (!resources.length) throw http(404, 'Approved lesson not found.')
    const excerpt = resources.map(row => row.body).join('\n\n').slice(0, 12000)
    const active = await getActiveGemini()
    if (!active.service.configured) throw http(503, 'Tutor is unavailable until Gemini is configured.')
    await updateLearning(data => {
      const studentId = request.learningActor.student.id, timestamp = now(), today = localDate(getPreferences(data, studentId).timezone)
      const calls = data.audit.filter(row => row.actorId === studentId && row.action === 'TUTOR_REQUEST')
      if (calls.filter(row => row.targetId === today).length >= 20 || calls.filter(row => Date.parse(row.at) > Date.now() - 86400000).length >= 20) throw http(429, 'Daily tutor limit reached.')
      if (calls.filter(row => Date.parse(row.at) > Date.now() - 60000).length >= 5) throw http(429, 'Tutor is busy. Try again in a minute.')
      data.audit.push({ id: id(), actorId: studentId, action: 'TUTOR_REQUEST', targetId: today, at: timestamp })
    })
    const answer = await active.service.answerLearningQuestion({ question, excerpt })
    const evidence = clean(answer.evidence)
    const source = evidence.length >= 8 && excerpt.includes(evidence) ? resources.find(row => row.body.includes(evidence)) : null
    response.json({ answer: source ? clean(answer.answer).slice(0, 2000) : 'The approved material does not provide enough evidence to answer this.', sources: source ? source.sourceRefs : [] })
  })

  const recoverJobs = async () => {
    const db = await readLearning()
    for (const job of db.jobs.filter(item => ['QUEUED', 'RUNNING'].includes(item.status) && (item.status === 'QUEUED' || !item.leaseUntil || Date.parse(item.leaseUntil) <= Date.now()))) {
      if (job.stage === 'EXTRACT') setImmediate(() => runExtraction(job.id).catch(error => console.error('Learning extraction recovery failed:', error.message)))
      if (job.stage === 'INTAKE' && db.sources.find(source => source.id === job.sourceId && !['QUEUED', 'RUNNING'].includes(source.status))) setImmediate(() => runIntake(job.id).catch(error => console.error('Book intake recovery failed:', error.message)))
      if (job.stage === 'GENERATE') setImmediate(() => pumpGeneration().catch(error => console.error('Learning generation recovery failed:', error.message)))
    }
  }
  if (enabled) {
    setImmediate(() => recoverJobs().catch(error => console.error('Learning job recovery failed:', error.message)))
    const recoveryTimer = setInterval(() => recoverJobs().catch(error => console.error('Learning job recovery failed:', error.message)), 30000)
    recoveryTimer.unref()
  }

  router.use((error, _request, response, _next) => response.status(error.status || 500).json({ message: error.status ? error.message : 'Learning request failed.' }))
  return router
}
