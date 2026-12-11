import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestOutline } from '../server/learning-outline.js'
import { extractDocument } from '../server/pipeline/extractor.js'
import { extractLearningDocument } from '../server/learning-extractor.js'
import { jsPDF } from 'jspdf'
import { createCanvas } from '@napi-rs/canvas'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

test('source headings become reviewable nested outline suggestions', () => {
  const source = { id: 'source-1', pages: [
    { pageNumber: 1, text: 'Chapter 1 Cell biology' },
    { pageNumber: 2, text: '1.1 Cell membranes' },
    { pageNumber: 3, text: '1.1.1 Transport across membranes' },
    { pageNumber: 4, text: '1.1 Cell membranes' },
    { pageNumber: 5, text: 'Chapter 2 Energy' },
  ] }
  const result = suggestOutline(source)
  assert.equal(result.length, 4)
  assert.deepEqual(result.map(row => row.type), ['CHAPTER', 'TOPIC', 'SUBTOPIC', 'CHAPTER'])
  assert.equal(result[1].parentKey, result[0].key)
  assert.equal(result[2].parentKey, result[1].key)
  assert.deepEqual(result[2].sourceRefs, [{ sourceId: 'source-1', pageStart: 3, pageEnd: 3 }])
  assert.equal(suggestOutline(source)[0].key, result[0].key)
})

test('PDF extraction retains heading lines for outline review', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quizora-outline-'))
  try {
    const file = path.join(dir, 'outline.pdf')
    const pdf = new jsPDF()
    pdf.text('Chapter 1 Cell biology', 20, 20)
    pdf.text('1.1 Cell membranes', 20, 35)
    pdf.text('1.1.1 Transport across membranes', 20, 50)
    await writeFile(file, Buffer.from(pdf.output('arraybuffer')))
    const extracted = await extractDocument(file, 'outline.pdf')
    const suggestions = suggestOutline({ id: 'pdf-source', pages: extracted.pages })
    assert.deepEqual(suggestions.map(item => item.type), ['CHAPTER', 'TOPIC', 'SUBTOPIC'])
    assert.equal(suggestions[1].parentKey, suggestions[0].key)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('scanned PDF is read by OCR when language data is available', { skip: !process.env.LEARNING_OCR_LANG_PATH }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quizora-ocr-'))
  try {
    const canvas = createCanvas(1400, 700), context = canvas.getContext('2d')
    context.fillStyle = 'white'; context.fillRect(0, 0, 1400, 700)
    context.fillStyle = 'black'; context.font = 'bold 64px Arial'
    context.fillText('Chapter 1 Cell biology', 70, 160)
    context.fillText('1.1 Cell membranes', 70, 300)
    context.fillText('1.1.1 Membrane transport', 70, 440)
    const pdf = new jsPDF({ unit: 'pt', format: [700, 350] })
    pdf.addImage(canvas.toBuffer('image/png'), 'PNG', 0, 0, 700, 350)
    const file = path.join(dir, 'scan.pdf')
    await writeFile(file, Buffer.from(pdf.output('arraybuffer')))
    const extracted = await extractLearningDocument(file, 'scan.pdf', { langPath: process.env.LEARNING_OCR_LANG_PATH })
    assert.equal(extracted.needsOcr, false, extracted.warning)
    assert.equal(extracted.pages[0].source, 'ocr')
    assert.ok(extracted.pages[0].confidence >= 60)
    assert.deepEqual(suggestOutline({ id: 'scan', pages: extracted.pages }).map(item => item.type), ['CHAPTER', 'TOPIC', 'SUBTOPIC'])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
