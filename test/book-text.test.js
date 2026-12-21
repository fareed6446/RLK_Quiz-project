import test from 'node:test'
import assert from 'node:assert/strict'
import { formatBookPage } from '../src/lib/bookText.js'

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
