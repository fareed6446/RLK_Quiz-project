import test from 'node:test'
import assert from 'node:assert/strict'
import { formatBookPage } from '../src/lib/bookText.js'
import { chapterTopicSteps, flashcardsForTopics } from '../src/lib/chapterTopics.js'

test('book text reflows print lines, repairs drop caps and retains section headings', () => {
  const page = 'Ten Principles of Economics\nCHAPTER\n1\nT\nhe word economy comes from the Greek word\noikonomos, which means one who manages a household.\nA household faces many decisions.\n1-1 How People Make Decisions\nThey need computer soft-\nware for their work.'
  const blocks = formatBookPage(page, { firstPage: true, chapterTitle: 'Chapter 1: Ten Principles of Economics' })
  assert.equal(blocks[0].text, 'The word economy comes from the Greek word oikonomos, which means one who manages a household.')
  assert.deepEqual(blocks.find(row => row.kind === 'heading'), { kind: 'heading', text: '1-1 How People Make Decisions' })
  assert.ok(blocks.some(row => row.text.includes('computer software for their work.')))
  assert.ok(!blocks.some(row => row.text === 'CHAPTER' || row.text === '1'))
})

test('book text removes running headers but retains source prose', () => {
  const blocks = formatBookPage('4 PART I InTRoduCTIon\nLike a household, a society faces many decisions.\nIt must decide who does which task.')
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].text, 'Like a household, a society faces many decisions.')
})

test('parent section heading precedes its subsection when PDF columns extract out of order', () => {
  const blocks = formatBookPage('1-1a Principle 1: People Face Trade-offs\nExamples of trade-offs follow.\n1-1 How People Make Decisions')
  assert.deepEqual(blocks.filter(row => row.kind === 'heading').map(row => row.text), [
    '1-1 How People Make Decisions', '1-1a Principle 1: People Face Trade-offs',
  ])
})

test('chapter reader advances through quiz checkpoints and keeps closing material in the final topic', () => {
  const pages = [
    { number: 1, text: '1-1 First Topic\nFirst topic reading.\nQuick Quiz\nCheck first topic.\n1-2 Second Topic\nSecond topic reading.' },
    { number: 2, text: 'Quick Quiz\nCheck second topic.\nConclusion\nFinal chapter summary.' },
  ]
  const steps = chapterTopicSteps(pages, 'Chapter 1: Example', [
    { id: 'quiz-one', pageNumber: 1, topicTitle: 'First Topic' },
    { id: 'quiz-two', pageNumber: 2, topicTitle: 'Second Topic' },
  ])
  assert.equal(steps.length, 2)
  assert.deepEqual(steps.map(step => step.quiz.id), ['quiz-one', 'quiz-two'])
  assert.equal(steps[0].blocks.some(block => block.text?.includes('Second topic reading')), false)
  assert.equal(steps[1].blocks.some(block => block.text?.includes('Final chapter summary')), true)
  assert.equal(steps.some(step => step.blocks.some(block => block.text?.includes('Check first topic') || block.prompts)), false)
})

test('approved flashcards appear beside their evidenced topic', () => {
  const steps = chapterTopicSteps([
    { number: 1, text: '1-1 Scarcity\nResources are limited.\nQuick Quiz\nExplain scarcity.' },
    { number: 2, text: '1-2 Trade\nTrade helps people specialize.\nQuick Quiz\nExplain trade.' },
  ], 'Chapter 1', [{ id: 'q1', pageNumber: 1 }, { id: 'q2', pageNumber: 2 }])
  const groups = flashcardsForTopics(steps, [
    { id: 'scarcity', evidence: 'Resources are limited.' },
    { id: 'trade', evidence: 'Trade helps people specialize.' },
  ])
  assert.deepEqual(groups.map(group => group.map(card => card.id)), [['scarcity'], ['trade']])
})
