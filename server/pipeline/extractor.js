import { readFile } from 'node:fs/promises'
import path from 'node:path'
import mammoth from 'mammoth'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'

function normalize(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

export async function extractDocument(filePath, originalName) {
  const extension = path.extname(originalName).toLowerCase()

  if (extension === '.txt' || extension === '.md' || extension === '.csv' || extension === '.rtf' || extension === '.html' || extension === '.htm') {
    const raw = await readFile(filePath, 'utf8')
    const cleaned =
      extension === '.html' || extension === '.htm'
        ? raw.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
        : extension === '.rtf'
          ? raw.replace(/\{\*?\\[^{}]+}/g, ' ').replace(/\\[a-z]+-?\d*\s?/gi, ' ').replace(/[{}]/g, ' ')
          : raw
    const lines = cleaned.split(/\r?\n/).map(normalize).filter(Boolean)
    return {
      format: extension.slice(1).toUpperCase(),
      pages: [],
      elements: lines.map((text, index) => ({
        id: `element-${index + 1}`,
        index: index + 1,
        type: 'paragraph',
        text,
      })),
      textLength: cleaned.length,
      needsOcr: false,
    }
  }

  if (extension === '.docx') {
    const result = await mammoth.extractRawText({ buffer: await readFile(filePath) })
    const paragraphs = result.value.split(/\r?\n/).map(normalize).filter(Boolean)
    return {
      format: 'DOCX',
      pages: [],
      elements: paragraphs.map((text, index) => ({
        id: `element-${index + 1}`,
        index: index + 1,
        type: 'paragraph',
        text,
      })),
      textLength: result.value.length,
      needsOcr: false,
    }
  }

  if (extension !== '.pdf') {
    throw new Error('Unsupported document format on server extractor.')
  }

  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await readFile(filePath)) }).promise
  const pages = []
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number)
    const content = await page.getTextContent()
    const lines = []
    let line = '', lastY = null
    for (const item of content.items) {
      const part = normalize(item.str)
      if (!part) continue
      const y = Number(item.transform?.[5])
      if (line && Number.isFinite(y) && lastY !== null && Math.abs(y - lastY) > 2) { lines.push(normalize(line)); line = '' }
      line += `${line ? ' ' : ''}${part}`
      if (item.hasEOL) { lines.push(normalize(line)); line = '' }
      lastY = Number.isFinite(y) ? y : lastY
    }
    if (line) lines.push(normalize(line))
    const text = lines.filter(Boolean).join('\n')
    pages.push({
      id: `page-${number}`,
      pageNumber: number,
      text,
      width: page.view[2],
      height: page.view[3],
      source: text.length >= 25 ? 'native' : 'none',
    })
  }
  const textLength = pages.reduce((total, page) => total + page.text.length, 0)
  const ocrPages = pages.filter(page => page.source === 'none').map(page => page.pageNumber)
  return {
    format: 'PDF',
    pages,
    elements: pages.map(page => ({ id: page.id, index: page.pageNumber, type: 'page', text: page.text })),
    textLength,
    needsOcr: textLength <= 80 || ocrPages.length === pages.length,
    ocrPages,
  }
}
