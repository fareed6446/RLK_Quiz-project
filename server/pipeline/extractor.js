import { readFile } from 'node:fs/promises'
import path from 'node:path'
import mammoth from 'mammoth'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'

function normalize(value) { return value.replace(/\s+/g, ' ').trim() }

export async function extractDocument(filePath, originalName) {
  const extension = path.extname(originalName).toLowerCase()
  if (extension === '.docx') {
    const result = await mammoth.extractRawText({ buffer: await readFile(filePath) })
    const paragraphs = result.value.split(/\r?\n/).map(normalize).filter(Boolean)
    return { format: 'DOCX', pages: [], elements: paragraphs.map((text, index) => ({ id: `element-${index + 1}`, index: index + 1, type: 'paragraph', text })), textLength: result.value.length, needsOcr: false }
  }
  if (extension !== '.pdf') throw new Error('Only PDF and DOCX documents are supported.')
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await readFile(filePath)) }).promise
  const pages = []
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number)
    const content = await page.getTextContent()
    const text = normalize(content.items.map(item => item.str || '').join(' '))
    pages.push({ id: `page-${number}`, pageNumber: number, text, width: page.view[2], height: page.view[3], source: text ? 'native' : 'none' })
  }
  const textLength = pages.reduce((total, page) => total + page.text.length, 0)
  return { format: 'PDF', pages, elements: pages.map(page => ({ id: page.id, index: page.pageNumber, type: 'page', text: page.text })), textLength, needsOcr: pages.some(page => page.source === 'none'), ocrPages: pages.filter(page => page.source === 'none').map(page => page.pageNumber) }
}
