import 'dotenv/config'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readLearning, updateLearning } from './store.js'

// Original, non-clinical sample material for exercising the local learning UI.
// Fixed IDs make repeated runs additive and leave edited sample records alone.
const program = { id: 'rlkg-demo-program', name: 'RLKG Sample Learning', code: 'RLKG-DEMO' }
const cohort = { id: 'rlkg-demo-cohort', name: 'Sample Cohort', code: 'RLKG-DEMO-COHORT', department: 'Learning', session: 'Demo', semester: '1', section: 'A' }
const samples = [
  {
    key: 'study', subject: 'Learning Strategies', subjectCode: 'RLKG-DEMO-STUDY', title: 'Sample: Learning Strategies',
    lessons: [
      {
        title: 'Retrieval practice', objective: 'Recall a concept before checking a reference.',
        body: 'Retrieval practice means trying to bring an idea to mind before looking at notes. After reading a short section, close the page and explain the main idea in your own words. Check the source, correct gaps, and try again later. The purpose is to reveal what you can recall and what still needs attention.',
        question: 'Which action is an example of retrieval practice?', options: ['Explaining a concept from memory before checking notes', 'Reading the same sentence repeatedly', 'Changing the color of notes', 'Skipping every review session'], answer: 'o1',
        cardFront: 'What is retrieval practice?', cardBack: 'Trying to recall an idea before checking the source, then correcting any gaps.',
      },
      {
        title: 'Spaced review', objective: 'Plan short reviews across more than one day.',
        body: 'Spaced review puts time between study sessions. A learner can review an idea after an initial lesson, return to it later, and check whether it can still be recalled. Keep each review focused and use mistakes to decide what to revisit next. A simple schedule is easier to maintain than one long session just before an assessment.',
        question: 'What is the defining feature of spaced review?', options: ['Time between review sessions', 'One long review at the end', 'Only rereading highlighted text', 'Avoiding difficult topics'], answer: 'o1',
        cardFront: 'What does spaced review add?', cardBack: 'Time between short study sessions so recall can be checked again later.',
      },
    ],
  },
  {
    key: 'research', subject: 'Research Literacy', subjectCode: 'RLKG-DEMO-RESEARCH', title: 'Sample: Research Literacy',
    lessons: [
      {
        title: 'Start with the question', objective: 'Identify the question a study is trying to answer.',
        body: 'Before reading a study in detail, identify its main question. Note who or what was studied, what was compared, and which outcome was measured. These details help you decide whether the methods and results address the stated question. If the question is unclear, write a short version in your own words and check it against the paper.',
        question: 'What should you identify before reading a study in detail?', options: ['The main question being investigated', 'Only the number of references', 'The journal cover color', 'Only the authors’ job titles'], answer: 'o1',
        cardFront: 'What is a useful first step when reading a study?', cardBack: 'Identify the main question, the comparison, and the measured outcome.',
      },
      {
        title: 'Separate results from conclusions', objective: 'Distinguish observations from interpretations.',
        body: 'Results describe the observations or measurements reported by a study. Conclusions interpret those results and may discuss what they mean. Read both sections, then compare each conclusion with the actual measurements and limitations. A conclusion should not be treated as a new measurement simply because it appears after the results.',
        question: 'Which part of a study reports observations and measurements?', options: ['Results', 'Conclusions', 'Title', 'Acknowledgments'], answer: 'o1',
        cardFront: 'How do results differ from conclusions?', cardBack: 'Results report observations; conclusions interpret them.',
      },
    ],
  },
  {
    key: 'communication', subject: 'Professional Communication', subjectCode: 'RLKG-DEMO-COMMS', title: 'Sample: Team Communication',
    lessons: [
      {
        title: 'Give a clear handoff', objective: 'Organize a short handoff around context and next actions.',
        body: 'A clear handoff gives the receiving person enough context to understand the task. State the current situation, the relevant background, what has already been done, and the next action or decision needed. Leave time for a question and confirm who will follow up. This sample discusses communication structure only; it is not a clinical protocol.',
        question: 'Which detail makes a team handoff more actionable?', options: ['A clear next action and responsible person', 'Only a long list of unrelated facts', 'An unexplained abbreviation', 'No opportunity for questions'], answer: 'o1',
        cardFront: 'What belongs in a clear handoff?', cardBack: 'Current context, relevant background, completed work, next action, and follow-up owner.',
      },
      {
        title: 'Offer useful feedback', objective: 'Describe an observation and a practical next step.',
        body: 'Useful feedback describes a specific observation, explains its effect, and suggests a practical next step. Ask the other person for their view and agree on what to try next time. Focus on the work or behavior rather than making assumptions about character or intent. A short follow-up can check whether the change helped.',
        question: 'Which feedback is most actionable?', options: ['A specific observation with a practical next step', 'A vague judgment about personality', 'Silence after a problem', 'An unrelated compliment only'], answer: 'o1',
        cardFront: 'What makes feedback actionable?', cardBack: 'A specific observation, its effect, and a practical next step.',
      },
    ],
  },
]

const databasePath = path.resolve(process.env.DATABASE_PATH || 'server/data/quizora.db')
const sourceDirectory = path.join(path.dirname(databasePath), 'learning-sources')
const stamp = () => new Date().toISOString()
const sampleId = (kind, key) => `rlkg-demo-${kind}-${key}`
const sourceText = sample => `${sample.title}\n\nDemonstration material for local RLKG Learning evaluation.\n\n${sample.lessons.map(lesson => `${lesson.title}\n${lesson.body}`).join('\n\n')}`
const summary = db => ({ books: db.books.filter(book => book.id.startsWith('rlkg-demo-book-')).length, lessons: db.resources.filter(resource => resource.id.startsWith('rlkg-demo-resource-')).length, questions: db.questions.filter(question => question.id.startsWith('rlkg-demo-question-')).length, flashcards: db.flashcards.filter(card => card.id.startsWith('rlkg-demo-card-')).length })

if (process.env.NODE_ENV === 'production') throw new Error('The demo seed is disabled in production.')
if (!existsSync(databasePath)) throw new Error(`Database not found: ${databasePath}. Start the app locally before seeding.`)

const before = await readLearning()
const missing = samples.filter(sample => !before.books.some(book => book.id === sampleId('book', sample.key)))
const createdFiles = []

try {
  await mkdir(sourceDirectory, { recursive: true })
  for (const sample of missing) {
    const filePath = path.join(sourceDirectory, `${sampleId('source', sample.key)}.txt`)
    const text = sourceText(sample)
    try {
      await writeFile(filePath, text, { flag: 'wx' })
      createdFiles.push(filePath)
    } catch (error) {
      if (error.code !== 'EEXIST' || await readFile(filePath, 'utf8') !== text) throw error
    }
  }

  const result = await updateLearning(db => {
    const at = stamp()
    const add = (collection, row, code) => {
      const existing = db[collection].find(item => item.id === row.id)
      if (existing) {
        if (code && existing.code !== code) throw new Error(`Sample ID conflicts with an existing ${collection} record.`)
        return existing
      }
      if (code && db[collection].some(item => item.code === code)) throw new Error(`Sample code ${code} is already in use.`)
      db[collection].push(row)
      return row
    }
    add('programs', { ...program, active: true, createdAt: at, updatedAt: at }, program.code)
    add('cohorts', { ...cohort, programId: program.id, active: true, createdAt: at, updatedAt: at }, cohort.code)

    let created = 0, weekPlansAdded = 0
    for (const sample of samples) {
      const subjectId = sampleId('subject', sample.key)
      add('subjects', { id: subjectId, cohortId: cohort.id, name: sample.subject, code: sample.subjectCode, active: true, createdAt: at, updatedAt: at }, sample.subjectCode)
      const bookId = sampleId('book', sample.key)
      const versionId = sampleId('version', sample.key)
      const weekPlan = sample.lessons.map((lesson, index) => ({ number: index + 1, title: lesson.title, description: lesson.objective }))
      if (db.books.some(book => book.id === bookId)) {
        const version = db.versions.find(row => row.id === versionId && row.bookId === bookId)
        if (version && !version.weekPlan?.length) {
          version.weekPlan = weekPlan
          sample.lessons.forEach((_, index) => {
            const node = db.nodes.find(row => row.id === sampleId('node', `${sample.key}-${index + 1}`) && row.versionId === versionId)
            if (node) node.weekNumber = index + 1
          })
          weekPlansAdded++
        }
        continue
      }
      const sourceId = sampleId('source', sample.key)
      const text = sourceText(sample)
      const refs = [{ sourceId, pageStart: 1, pageEnd: 1 }]
      db.books.push({ id: bookId, subjectId, title: sample.title, author: 'RLKG sample content', rightsStatus: 'AUTHORIZED', activeVersionId: versionId, draftVersionId: null, createdAt: at, updatedAt: at })
      db.versions.push({ id: versionId, bookId, number: 1, status: 'PUBLISHED', revision: 0, weekPlan, createdAt: at, updatedAt: at, publishedAt: at, publishedBy: 'rlkg-demo-seed' })
      db.sources.push({ id: sourceId, versionId, originalName: `${sample.key}-sample.txt`, mediaType: 'text/plain', hash: createHash('sha256').update(text).digest('hex'), size: Buffer.byteLength(text), filePath: path.join(sourceDirectory, `${sourceId}.txt`), status: 'SUCCEEDED', pages: [{ pageNumber: 1, text }], createdAt: at, updatedAt: at })

      sample.lessons.forEach((lesson, index) => {
        const key = `${sample.key}-${index + 1}`
        const nodeId = sampleId('node', key)
        db.nodes.push({ id: nodeId, versionId, parentId: null, weekNumber: index + 1, nodeKey: key, type: 'CHAPTER', title: lesson.title, sortOrder: index + 1, objectives: [lesson.objective], estimatedMinutes: 10, sourceRefs: refs, prerequisiteKeys: [], status: 'DRAFT', revision: 0, createdAt: at, updatedAt: at })
        db.resources.push({ id: sampleId('resource', key), nodeId, kind: 'LESSON', body: lesson.body, sourceRefs: refs, status: 'APPROVED', origin: 'DEMO_SEED', revision: 0, createdAt: at, updatedAt: at, reviewedBy: 'rlkg-demo-seed', reviewedAt: at })
        db.questions.push({ id: sampleId('question', key), logicalQuestionId: sampleId('logical-question', key), versionId, nodeId, type: 'MCQ', prompt: lesson.question, options: lesson.options.map((option, optionIndex) => ({ id: `o${optionIndex + 1}`, text: option })), correctOptionId: lesson.answer, rubric: null, explanation: lesson.cardBack, sourceRefs: refs, points: 1, difficulty: 'EASY', status: 'APPROVED', visibility: 'PRACTICE', origin: 'DEMO_SEED', createdAt: at, updatedAt: at, reviewedBy: 'rlkg-demo-seed', reviewedAt: at })
        db.flashcards.push({ id: sampleId('card', key), versionId, nodeId, front: lesson.cardFront, back: lesson.cardBack, sourceRefs: refs, status: 'APPROVED', origin: 'DEMO_SEED', createdAt: at, updatedAt: at, reviewedBy: 'rlkg-demo-seed', reviewedAt: at })
      })
      db.blueprints.push({ id: sampleId('blueprint', sample.key), bookId, versionId, nodeId: null, title: `${sample.title} practice`, purpose: 'PRACTICE', questionCount: 2, mcqCount: 2, writtenCount: 0, durationMinutes: 0, passingScore: 70, attemptCap: 0, feedbackPolicy: 'AFTER_SUBMIT', active: true, createdAt: at, updatedAt: at })
      db.audit.push({ id: sampleId('audit', sample.key), actorId: 'rlkg-demo-seed', action: 'SAMPLE_BOOK_SEEDED', targetId: bookId, at })
      created += 1
    }
    return { created, weekPlansAdded, ...summary(db) }
  })
  console.log(JSON.stringify({ database: databasePath, ...result }, null, 2))
} catch (error) {
  await Promise.all(createdFiles.map(file => unlink(file).catch(() => {})))
  throw error
}
