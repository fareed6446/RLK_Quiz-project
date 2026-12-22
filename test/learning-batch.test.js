import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestPdfChapters } from '../server/learning-outline.js'
import { chapterGenerationChunks, chapterTestPlans, pdfBookReadiness } from '../server/learning-batch.js'
import { topicQuizPlans } from '../server/learning-topic-quizzes.js'

test('PDF chapter openers produce source page ranges for review', () => {
  const source = { id: 'source', mediaType: 'application/pdf', pages: [
    { pageNumber: 1, text: 'Introduction\nCHAPTER\n1\nOpening prose' },
    { pageNumber: 2, text: 'A full page of chapter text' },
    { pageNumber: 3, text: 'Next Subject\nCHAPTER\n2\nNext opening prose' },
    { pageNumber: 4, text: 'Glossary\nA term and its definition' },
  ] }
  const chapters = suggestPdfChapters(source)
  assert.deepEqual(chapters.map(row => row.title), ['Chapter 1: Introduction', 'Chapter 2: Next Subject'])
  assert.deepEqual(chapters.map(row => row.sourceRefs[0]), [
    { sourceId: 'source', pageStart: 1, pageEnd: 2 }, { sourceId: 'source', pageStart: 3, pageEnd: 3 },
  ])
})

test('chapter batch covers every readable source page without crossing chapter bounds', () => {
  const source = { id: 'source', pages: Array.from({ length: 6 }, () => ({ text: 'A'.repeat(4000) })) }
  const nodes = [
    { id: 'one', type: 'CHAPTER', status: 'DRAFT', sourceRefs: [{ sourceId: 'source', pageStart: 1, pageEnd: 4 }] },
    { id: 'two', type: 'CHAPTER', status: 'DRAFT', sourceRefs: [{ sourceId: 'source', pageStart: 5, pageEnd: 6 }] },
  ]
  const chunks = chapterGenerationChunks(nodes, source, 9000)
  assert.deepEqual(chunks.map(row => [row.nodeId, row.pageStart, row.pageEnd]), [['one', 1, 2], ['one', 3, 4], ['two', 5, 6]])
  const covered = chunks.flatMap(row => Array.from({ length: row.pageEnd - row.pageStart + 1 }, (_, index) => row.pageStart + index))
  assert.deepEqual(covered, [1, 2, 3, 4, 5, 6])
})

test('chapter tests only count approved questions within the chapter', () => {
  const version = { id: 'v' }, book = { id: 'b' }
  const db = { nodes: [{ id: 'c', versionId: 'v', type: 'CHAPTER', title: 'Chapter 1', status: 'DRAFT' }, { id: 't', versionId: 'v', type: 'TOPIC', parentId: 'c' }], questions: [
    { versionId: 'v', nodeId: 'c', status: 'APPROVED', type: 'MCQ' },
    { versionId: 'v', nodeId: 't', status: 'APPROVED', type: 'MCQ' },
    { versionId: 'v', nodeId: 't', status: 'DRAFT', type: 'MCQ' },
  ] }
  assert.equal(chapterTestPlans(db, book, version)[0].approvedQuestions, 2)
})

test('PDF publication requires reviewed generated material for each chapter chunk', () => {
  const version = { id: 'v' }
  const db = {
    sources: [{ id: 's', versionId: 'v', mediaType: 'application/pdf', status: 'SUCCEEDED', pages: [{ text: 'A'.repeat(100) }] }],
    nodes: [{ id: 'c', versionId: 'v', type: 'CHAPTER', title: 'Cells', status: 'DRAFT', sourceRefs: [{ sourceId: 's', pageStart: 1, pageEnd: 1 }] }],
    jobs: [{ id: 'j', versionId: 'v', nodeId: 'c', sourceId: 's', batchId: 'b', stage: 'GENERATE', pageStart: 1, pageEnd: 1, status: 'NEEDS_REVIEW' }],
    resources: [{ nodeId: 'c', aiJobId: 'j', status: 'APPROVED', claimEvidence: [{ kind: 'KEY_CONCEPT' }, { kind: 'EXAMPLE' }] }],
    flashcards: [{ nodeId: 'c', aiJobId: 'j', status: 'APPROVED' }],
    questions: Array.from({ length: 3 }, () => ({ nodeId: 'c', aiJobId: 'j', status: 'APPROVED', type: 'MCQ' })),
  }
  assert.equal(pdfBookReadiness(db, version).ready, true)
  db.questions[0].status = 'DRAFT'
  assert.match(pdfBookReadiness(db, version).blockers.join(' '), /three generated questions/)
  db.questions[0].status = 'APPROVED'
  db.resources[0].claimEvidence.pop()
  assert.match(pdfBookReadiness(db, version).blockers.join(' '), /source-backed example/)
  db.resources[0].claimEvidence.push({ kind: 'EXAMPLE' })
  db.jobs[0].status = 'FAILED'
  assert.match(pdfBookReadiness(db, version).blockers.join(' '), /finish AI generation/)
})

test('printed Quick Quiz checkpoints use approved questions from their own topic text', () => {
  const db = {
    nodes: [{ id: 'chapter', versionId: 'version', type: 'CHAPTER', status: 'DRAFT', sourceRefs: [{ sourceId: 'pdf', pageStart: 1, pageEnd: 2 }] }],
    sources: [{ id: 'pdf', versionId: 'version', status: 'SUCCEEDED', mediaType: 'application/pdf', pages: [
      { text: '1-1 First Topic\nScarcity means limited resources.\nQuick Quiz\nExplain scarcity.\n1-2 Second Topic\nTrade enables specialization.' },
      { text: 'Quick Quiz\nExplain trade.' },
    ] }],
    questions: [
      { id: 'first', versionId: 'version', nodeId: 'chapter', status: 'APPROVED', type: 'MCQ', evidence: 'Scarcity means limited resources.' },
      { id: 'second', versionId: 'version', nodeId: 'chapter', status: 'APPROVED', type: 'MCQ', evidence: 'Trade enables specialization.' },
      { id: 'draft', versionId: 'version', nodeId: 'chapter', status: 'DRAFT', type: 'MCQ', evidence: 'Trade enables specialization.' },
    ],
  }
  const plans = topicQuizPlans(db, { id: 'book' }, { id: 'version' })
  assert.deepEqual(plans.map(plan => [plan.topicTitle, plan.pageNumber, plan.questionIds]), [
    ['First Topic', 1, ['first']], ['Second Topic', 2, ['second']],
  ])
})
