import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { extractBookTitle } from '../../shared/bookTitle.js'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

export async function suggestBookTitle(file) {
  const task = pdfjsLib.getDocument({ data: await file.arrayBuffer() })
  try { return await extractBookTitle(await task.promise, file.name) }
  finally { await task.destroy() }
}
