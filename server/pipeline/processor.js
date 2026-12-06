import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getDocument, saveDocument, saveJob } from '../store.js'
import { stageProgress } from './status.js'
import { extractDocument } from './extractor.js'
import { analyzeKnowledge } from './analyzer.js'

const sourceDirectory = path.resolve('server/data/sources')

async function persistSourceText(documentId, sourceText) {
  await mkdir(sourceDirectory, { recursive: true })
  const sourcePath = path.join(sourceDirectory, `${documentId}.txt`)
  await writeFile(sourcePath, sourceText, 'utf8')
  return sourcePath
}

export async function readDocumentSource(documentId) {
  const document = await getDocument(documentId)
  if (!document) return ''
  if (document.sourcePath) {
    try {
      return await readFile(document.sourcePath, 'utf8')
    } catch {
      // Fall through for documents created before source persistence was added.
    }
  }
  return String(document.sourceText || '')
}

export function verifyQuestions(rawQuestions = []) {
  const seenPrompts = new Set()
  const verified = []
  let removedCount = 0

  for (const q of rawQuestions) {
    const prompt = String(q?.prompt || '').trim()
    if (!prompt) {
      removedCount += 1
      continue
    }
    const key = prompt.toLowerCase()
    if (seenPrompts.has(key)) {
      removedCount += 1
      continue
    }
    seenPrompts.add(key)

    if (q.type === 'written') {
      const referenceAnswer = String(q.referenceAnswer || q.guidanceHint || '').trim()
      verified.push({
        ...q,
        prompt,
        referenceAnswer,
        keyConcepts: Array.isArray(q.keyConcepts) ? q.keyConcepts.filter(Boolean) : [],
        marks: Math.max(1, Number(q.marks) || 3),
        correct: null,
      })
      continue
    }

    const options = [...new Set((Array.isArray(q.options) ? q.options : []).map(o => String(o || '').trim()).filter(Boolean))]
    if (options.length < 2) {
      removedCount += 1
      continue
    }
    const matchedCorrect =
      options.find(opt => opt === q.correct) ||
      options.find(opt => opt.toLowerCase() === String(q.correct || '').trim().toLowerCase()) ||
      options[0]

    verified.push({
      ...q,
      type: 'mcq',
      prompt,
      options: options.slice(0, 4),
      correct: matchedCorrect,
      marks: Math.max(1, Number(q.marks) || 1),
    })
  }

  return { questions: verified, verifiedCount: verified.length, removedCount }
}

export async function processDocument({ documentId, geminiService, clientText = '' }) {
  const document = await getDocument(documentId)
  if (!document) throw new Error('Document not found.')
  const update = async (stage, extra = {}) =>
    saveJob({ id: document.jobId, documentId, stage, progress: stageProgress[stage] ?? 0, ...extra })

  try {
    await update('validating')

    await update('extracting')
    const suppliedSourceText = String(clientText || '').trim()
    let extraction
    try {
      extraction = await extractDocument(document.storagePath, document.originalName)
    } catch (error) {
      if (!suppliedSourceText) throw error
      extraction = {
        format: document.originalName.split('.').pop()?.toUpperCase() || 'DOCUMENT',
        pages: [],
        elements: [],
        textLength: 0,
        needsOcr: false,
        extractionError: error.message,
      }
    }

    if (suppliedSourceText) {
      await update('ocr', { message: 'Using the uploaded source text, including browser OCR where required.' })
      extraction.ocrText = suppliedSourceText
      extraction.textLength = suppliedSourceText.length
      extraction.needsOcr = false
      extraction.source = 'uploaded-text'
    }

    const sourceText = String(extraction.ocrText || extraction.elements?.map(element => element.text).join('\n') || '').trim()
    const sourcePath = await persistSourceText(documentId, sourceText)

    await saveDocument({
      ...document,
      extraction,
      sourcePath,
      sourceTextLength: sourceText.length,
      status: extraction.needsOcr ? 'needs_review' : 'extracting',
    })

    if (extraction.needsOcr) {
      const message = `OCR required for pages ${extraction.ocrPages.join(', ')}`
      await update('needs_review', { message, ocrPages: extraction.ocrPages })
      return { topics: [], source: 'none', needsReview: true, message }
    }

    await update('classifying')
    await update('detecting_chapters')
    await update('mapping_knowledge')
    const analysis = await analyzeKnowledge({ ...extraction, ocrText: sourceText }, geminiService, document.originalName)
    await saveDocument({
      ...document,
      extraction,
      sourcePath,
      sourceTextLength: sourceText.length,
      analysis,
      topics: analysis.topics,
      status: analysis.needsReview ? 'needs_review' : 'completed',
    })
    await update(analysis.needsReview ? 'needs_review' : 'completed', {
      message: analysis.message || 'Document pipeline completed.',
    })
    return analysis
  } catch (error) {
    await saveDocument({ ...document, status: 'failed', error: error.message })
    await update('failed', { error: error.message })
    throw error
  }
}

export async function runQuestionPipeline({ documentId, title, topics, text, questionPlan, level, levelMix, mcqMarks, writtenMarks, geminiService }) {
  const doc = documentId ? await getDocument(documentId) : null
  const update = async (stage, extra = {}) => {
    if (!doc?.jobId) return
    await saveJob({ id: doc.jobId, documentId: doc.id, stage, progress: stageProgress[stage] ?? 0, ...extra })
  }

  await update('generating_questions')
  const sourceText = (documentId ? await readDocumentSource(documentId) : '') || String(text || '')
  const generated = await geminiService.generateQuiz({ title, topics, text: sourceText, questionPlan, level, levelMix, mcqMarks, writtenMarks })
  await update('verifying_questions')
  const { questions, removedCount } = verifyQuestions(generated)

  if (doc) {
    await saveDocument({ ...doc, generatedCount: questions.length, status: 'completed' })
    await update('completed', {
      message: `Generated and verified ${questions.length} questions${removedCount ? ` (${removedCount} duplicates filtered)` : ''}.`,
    })
  }
  return questions
}

export async function createDocumentJob({ file, files = [file], geminiService, clientText = '' }) {
  const documentId = randomUUID()
  const jobId = randomUUID()
  const initialSourceText = String(clientText || '').trim()
  const sourcePath = initialSourceText ? await persistSourceText(documentId, initialSourceText) : ''
  const document = {
    id: documentId,
    jobId,
    originalName: file.originalname,
    files: files.map(item => ({ originalName: item.originalname, mimeType: item.mimetype, size: item.size, storagePath: item.path })),
    mimeType: file.mimetype,
    size: file.size,
    storagePath: file.path,
    ...(sourcePath ? { sourcePath, sourceTextLength: initialSourceText.length } : {}),
    status: 'uploaded',
    createdAt: new Date().toISOString(),
  }
  await saveDocument(document)
  const job = await saveJob({ id: jobId, documentId, stage: 'queued', progress: 2 })
  processDocument({ documentId, geminiService, clientText }).catch(() => {})
  return { document, job }
}
