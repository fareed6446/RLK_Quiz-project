import { randomUUID } from 'node:crypto'
import { getDocument, saveDocument, saveJob } from '../store.js'
import { stageProgress } from './status.js'
import { extractDocument } from './extractor.js'
import { analyzeKnowledge } from './analyzer.js'

export async function processDocument({ documentId, geminiService }) {
  const document = await getDocument(documentId)
  if (!document) throw new Error('Document not found.')
  const update = async (stage, extra = {}) => saveJob({ id: document.jobId, documentId, stage, progress: stageProgress[stage] ?? 0, ...extra })
  try {
    await update('validating')
    await update('extracting')
    const extraction = await extractDocument(document.storagePath, document.originalName)
    await saveDocument({ ...document, extraction, status: extraction.needsOcr ? 'needs_review' : 'extracting' })
    if (extraction.needsOcr) {
      const message = `OCR required for pages ${extraction.ocrPages.join(', ')}`
      await update('needs_review', { message, ocrPages: extraction.ocrPages })
      return { topics: [], source: 'none', needsReview: true, message }
    }
    await update('classifying')
    await update('detecting_chapters')
    await update('mapping_knowledge')
    const analysis = await analyzeKnowledge(extraction, geminiService)
    await saveDocument({ ...document, extraction, analysis, topics: analysis.topics, status: analysis.needsReview ? 'needs_review' : 'completed' })
    await update(analysis.needsReview ? 'needs_review' : 'completed', { message: analysis.message || 'Document pipeline completed.' })
    return analysis
  } catch (error) {
    await saveDocument({ ...document, status: 'failed', error: error.message })
    await update('failed', { error: error.message })
    throw error
  }
}

export async function createDocumentJob({ file, geminiService }) {
  const documentId = randomUUID()
  const jobId = randomUUID()
  const document = { id: documentId, jobId, originalName: file.originalname, mimeType: file.mimetype, size: file.size, storagePath: file.path, status: 'uploaded', createdAt: new Date().toISOString() }
  await saveDocument(document)
  const job = await saveJob({ id: jobId, documentId, stage: 'queued', progress: 2 })
  processDocument({ documentId, geminiService }).catch(() => {})
  return { document, job }
}
