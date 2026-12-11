import { readFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import { extractDocument } from './pipeline/extractor.js'

const normalize = value => String(value || '').replace(/\s+/g, ' ').trim()

export async function extractLearningDocument(filePath, originalName, { langPath } = {}) {
  const extracted = await extractDocument(filePath, originalName)
  if (extracted.format !== 'PDF') return extracted
  const missing = extracted.pages.filter(page => page.source === 'none')
  if (!missing.length) return extracted
  const cachePath = path.resolve('server/data/ocr-cache')
  await mkdir(cachePath, { recursive: true })
  let worker, pdf, task, warning = null
  try {
    const [{ createCanvas }, { createWorker }] = await Promise.all([import('@napi-rs/canvas'), import('tesseract.js')])
    worker = await createWorker('eng', 1, { cachePath, ...(langPath ? { langPath } : {}) })
    task = pdfjsLib.getDocument({ data: new Uint8Array(await readFile(filePath)) })
    pdf = await task.promise
    for (const entry of missing) {
      const page = await pdf.getPage(entry.pageNumber)
      const viewport = page.getViewport({ scale: 2 })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
      const result = await worker.recognize(canvas.toBuffer('image/png'))
      const text = String(result.data.text || '').split(/\r?\n/).map(normalize).filter(Boolean).join('\n'), confidence = Number(result.data.confidence) || 0
      if (text.length >= 25 && confidence >= 60) { entry.text = text; entry.source = 'ocr'; entry.confidence = confidence }
      else { entry.confidence = confidence; warning = 'OCR could not read every page with enough confidence.' }
    }
  } catch {
    warning = 'OCR could not run. Check the OCR language data and retry extraction.'
  } finally {
    if (worker) await worker.terminate()
    if (task) await task.destroy()
  }
  const unreadable = extracted.pages.filter(page => page.source === 'none').map(page => page.pageNumber)
  return { ...extracted, textLength: extracted.pages.reduce((sum, page) => sum + page.text.length, 0), needsOcr: unreadable.length > 0, ocrPages: unreadable, warning }
}
