import test from 'node:test'
import assert from 'node:assert/strict'
import { jsPDF } from 'jspdf'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { extractBookTitle, titleFromFileName } from '../shared/bookTitle.js'

async function detect(pdf, fileName) {
  const task = getDocument({ data: new Uint8Array(pdf.output('arraybuffer')) })
  try { return await extractBookTitle(await task.promise, fileName) }
  finally { await task.destroy() }
}

test('book upload reads a real PDF title and falls back to a cleaned filename', async () => {
  const withMetadata = new jsPDF()
  withMetadata.setProperties({ title: 'Principles of Microeconomics' })
  withMetadata.text('Cover', 20, 30)
  assert.deepEqual(await detect(withMetadata, 'random-scan.pdf'), { title: 'Principles of Microeconomics', source: 'metadata' })

  const withCover = new jsPDF()
  withCover.setFontSize(28)
  withCover.text('Principles of Microeconomics', 20, 35)
  withCover.setFontSize(12)
  withCover.text('A study of scarcity and choice.', 20, 60)
  assert.deepEqual(await detect(withCover, 'random-scan.pdf'), { title: 'Principles of Microeconomics', source: 'cover' })

  const withTitlePage = new jsPDF()
  for (let page = 2; page <= 4; page += 1) withTitlePage.addPage()
  withTitlePage.setPage(4)
  withTitlePage.setFontSize(25)
  withTitlePage.text('PRINCIPLES OF', 20, 45)
  withTitlePage.setFontSize(55)
  withTitlePage.text('MICROECONOMICS', 20, 64)
  withTitlePage.setFontSize(16)
  withTitlePage.text('Eighth Edition', 20, 75)
  assert.deepEqual(await detect(withTitlePage, 'unhelpful-file.pdf'), { title: 'PRINCIPLES OF MICROECONOMICS', source: 'cover' })

  const blank = new jsPDF()
  assert.deepEqual(await detect(blank, 'Principles-of-Microeconomics_8th-Ed.pdf'), { title: 'Principles of Microeconomics 8th Ed', source: 'filename' })
  assert.equal(titleFromFileName('Human-Resource_Management.pdf'), 'Human Resource Management')
})
