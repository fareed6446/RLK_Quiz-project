import { randomUUID } from 'node:crypto'
import { getDocument, saveDocument, saveJob } from '../store.js'
import { stageProgress } from './status.js'
import { extractDocument } from './extractor.js'
import { analyzeKnowledge } from './analyzer.js'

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

export async function processDocument({ documentId, geminiService, clientText = '', clientTopics = null }) {
  const document = await getDocument(documentId)
  if (!document) throw new Error('Document not found.')
  const update = async (stage, extra = {}) =>
    saveJob({ id: document.jobId, documentId, stage, progress: stageProgress[stage] ?? 0, ...extra })

  try {
    await update('validating')

    if (Array.isArray(clientTopics) && clientTopics.length > 0) {
      const text = String(clientText || '').trim()
      const extraction = {
        format: document.originalName.split('.').pop()?.toUpperCase() || 'PDF',
        textLength: text.length,
        needsOcr: false,
      }
      const analysis = { topics: clientTopics, source: 'gemini', needsReview: false }
      await saveDocument({ ...document, extraction, analysis, topics: clientTopics, status: 'completed' })
      await update('completed', { message: 'Document pipeline completed.' })
      return analysis
    }

    await update('extracting')
    const extraction = await extractDocument(document.storagePath, document.originalName)

    const hasClientOcr = Boolean(String(clientText || '').trim())
    if (extraction.needsOcr && hasClientOcr) {
      await update('ocr', { message: 'Using browser OCR text for scanned pages.' })
      extraction.ocrText = String(clientText).trim()
      extraction.needsOcr = false
      extraction.textLength = extraction.ocrText.length
    }

    await saveDocument({
      ...document,
      extraction,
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
    const analysis = await analyzeKnowledge(extraction, geminiService, document.originalName)
    await saveDocument({
      ...document,
      extraction,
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
  const generated = await geminiService.generateQuiz({ title, topics, text, questionPlan, level, levelMix, mcqMarks, writtenMarks })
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

export async function createDocumentJob({ file, geminiService, clientText = '', clientTopics = null }) {
  const documentId = randomUUID()
  const jobId = randomUUID()
  const document = {
    id: documentId,
    jobId,
    originalName: file.originalname,
    mimeType: file.mimetype,
    size: file.size,
    storagePath: file.path,
    status: 'uploaded',
    createdAt: new Date().toISOString(),
  }
  await saveDocument(document)
  const job = await saveJob({ id: jobId, documentId, stage: 'queued', progress: 2 })
  processDocument({ documentId, geminiService, clientText, clientTopics }).catch(() => {})
  return { document, job }
}
