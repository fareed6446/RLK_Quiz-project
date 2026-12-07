import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import mammoth from 'mammoth'
import { api } from './api'
import { extractPptxText } from './pptx'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

const compact = value => value.replace(/\s+/g, ' ').trim()

async function ocrPages(pdf, pageNumbers, onProgress) {
  const { createScheduler, createWorker } = await import('tesseract.js')
  const workerCount = Math.min(3, Math.max(1, pageNumbers.length))
  const scheduler = createScheduler()
  const workers = await Promise.all(
    Array.from({ length: workerCount }, async () => {
      const worker = await createWorker('eng')
      scheduler.addWorker(worker)
      return worker
    }),
  )

  const results = new Map()
  let completed = 0
  try {
    await Promise.all(
      pageNumbers.map(async pageNumber => {
        const page = await pdf.getPage(pageNumber)
        const viewport = page.getViewport({ scale: 1.35 })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
        const result = await scheduler.addJob('recognize', canvas)
        results.set(pageNumber, result.data.text)
        completed += 1
        onProgress?.(`OCR scanned ${completed} of ${pageNumbers.length} pages…`)
      }),
    )
  } finally {
    await scheduler.terminate()
    await Promise.all(workers.map(w => w.terminate().catch(() => {})))
  }
  return results
}

export async function extractDocumentText(file, onProgress) {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'pdf') {
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise
    const nativePages = []
    const scannedPageNumbers = []

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress?.(`Reading PDF page ${pageNumber} of ${pdf.numPages}…`)
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const pageText = compact(content.items.map(item => item.str || '').join(' '))
      nativePages.push(pageText)
      if (pageText.length < 25) scannedPageNumbers.push(pageNumber)
    }

    const nativeCombined = nativePages.filter(Boolean).join('\n').trim()
    if (nativeCombined.length > 80 && scannedPageNumbers.length === 0) {
      return { text: nativeCombined, pages: pdf.numPages, type: 'PDF', usedOcr: false }
    }

    if (scannedPageNumbers.length > 0) {
      onProgress?.(`Detected ${scannedPageNumbers.length} scanned page(s). Running OCR…`)
      const ocrMap = await ocrPages(pdf, scannedPageNumbers, onProgress)
      const merged = nativePages
        .map((nativeText, idx) => {
          const ocrText = ocrMap.get(idx + 1)
          return ocrText && ocrText.trim().length > nativeText.length ? ocrText : nativeText
        })
        .join('\n')
        .trim()
      if (!merged) {
        throw new Error('OCR could not read this scanned PDF. Please upload a clearer scan or a text-based PDF.')
      }
      return {
        text: merged,
        pages: pdf.numPages,
        type: nativeCombined.length > 80 ? 'Hybrid PDF (OCR)' : 'Scanned PDF (OCR)',
        usedOcr: true,
      }
    }

    if (!nativeCombined) throw new Error('No readable text was found in this PDF.')
    return { text: nativeCombined, pages: pdf.numPages, type: 'PDF', usedOcr: false }
  }

  if (extension === 'docx') {
    onProgress?.('Extracting Word (.docx) document…')
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    return { text: result.value, pages: null, type: 'Word (DOCX)' }
  }

  if (extension === 'doc') {
    onProgress?.('Extracting legacy Word (.doc) text…')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    const clean = decoded
      .replace(/[^\x20-\x7E\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (clean.length < 40) {
      throw new Error('Legacy binary .doc could not be read cleanly. Please save as .docx or .pdf and upload again.')
    }
    return { text: clean, pages: null, type: 'Word (DOC)' }
  }

  if (extension === 'pptx') {
    onProgress?.('Extracting PowerPoint (.pptx) slides…')
    const { text, slidesCount } = await extractPptxText(await file.arrayBuffer())
    if (!text.trim()) throw new Error('No readable text was found in this PowerPoint presentation.')
    return { text, pages: slidesCount, type: 'PowerPoint (PPTX)' }
  }

  if (extension === 'rtf') {
    onProgress?.('Reading RTF document…')
    const raw = await file.text()
    const text = raw
      .replace(/\{\*?\\[^{}]+}/g, ' ')
      .replace(/\\par[d]?/g, '\n')
      .replace(/\\[a-z]+-?\d*\s?/gi, ' ')
      .replace(/[{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return { text, pages: null, type: 'RTF document' }
  }

  if (extension === 'html' || extension === 'htm') {
    onProgress?.('Extracting HTML content…')
    const raw = await file.text()
    const doc = new DOMParser().parseFromString(raw, 'text/html')
    doc.querySelectorAll('script,style,noscript').forEach(el => el.remove())
    const text = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim()
    return { text, pages: null, type: 'HTML document' }
  }

  if (extension === 'txt' || extension === 'md' || extension === 'csv') {
    onProgress?.('Reading text document…')
    return { text: await file.text(), pages: null, type: extension === 'csv' ? 'CSV table' : 'Text document' }
  }

  throw new Error('Supported formats: PDF, Word (.docx/.doc), PowerPoint (.pptx), TXT, Markdown (.md), RTF, CSV, and HTML.')
}

function isOutlineHeading(line) {
  const words = line.split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 14 || line.length > 110) return false
  const letters = line.replace(/[^A-Za-z]/g, '')
  const upper = letters.length > 3 && letters === letters.toUpperCase()
  return upper || /^(chapter|unit|lesson|topic|module|section|\d+[.)])\s/i.test(line)
}

function cleanOutlineTitle(line) {
  return compact(line.replace(/^[\s\-*•\d.)]+/, '').replace(/[:：]\s*$/, ''))
}

export function buildLocalOutline(text, fileName) {
  const lines = text.split(/\r?\n/).map(compact).filter(Boolean)
  const sections = []
  let current = null

  for (const line of lines) {
    if (isOutlineHeading(line)) {
      current = { title: cleanOutlineTitle(line), subtopics: [] }
      sections.push(current)
      continue
    }
    if (!current) continue
    const title = cleanOutlineTitle(line)
    const words = title.split(/\s+/).filter(Boolean)
    const bullet = /^[-*•]|\d+[.)]\s/.test(line)
    if ((bullet || (words.length >= 2 && words.length <= 10 && title.length < 90)) && current.subtopics.length < 6) {
      current.subtopics.push(title)
    }
  }

  const unique = []
  const seen = new Set()
  for (const section of sections) {
    const key = section.title.toLowerCase()
    if (!section.title || seen.has(key)) continue
    seen.add(key)
    unique.push({
      title: section.title,
      subtopics: [...new Set(section.subtopics.map(item => item.toLowerCase()))]
        .map(name => section.subtopics.find(item => item.toLowerCase() === name))
        .filter(item => item && item.toLowerCase() !== section.title.toLowerCase())
        .slice(0, 6),
    })
    if (unique.length >= 12) break
  }

  const outline = unique.length
    ? unique
    : [{
        title: fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') || 'Document outline',
        subtopics: [],
      }]

  return outline.map((section, index) => ({
    id: `topic-${index}`,
    title: section.title,
    selected: true,
    subtopics: section.subtopics.map((title, subIndex) => ({
      id: `topic-${index}-sub-${subIndex}`,
      title,
      selected: true,
    })),
  }))
}

function normalizeTopics(rawTopics = []) {
  return rawTopics.map((topic, index) => {
    const subs = Array.isArray(topic.subtopics) ? topic.subtopics : []
    return {
      id: topic.id || `topic-${index}`,
      title: String(topic.title || `Topic ${index + 1}`),
      selected: topic.selected !== false,
      subtopics: subs.map((sub, subIndex) => {
        const subTitle = typeof sub === 'string' ? sub : String(sub?.title || `Subtopic ${subIndex + 1}`)
        return {
          id: (typeof sub === 'object' && sub?.id) || `topic-${index}-sub-${subIndex}`,
          title: subTitle,
          selected: typeof sub === 'object' && sub?.selected !== undefined ? Boolean(sub.selected) : true,
        }
      }),
    }
  })
}

function uid(prefix) {
  const random = globalThis.crypto?.randomUUID?.().slice(0, 8) || Math.random().toString(36).slice(2, 10)
  return `${prefix}-${random}`
}

// Builds an editable topic with labelled origin: 'document' (from a file), 'outside' (AI, wider field) or 'manual'.
export function makeTopic(title, subtopics = [], { source = 'manual', sourceFile = '', selected = true } = {}) {
  return {
    id: uid('t'),
    title: String(title || '').trim(),
    selected,
    source,
    sourceFile,
    subtopics: subtopics.map(sub => ({
      id: uid('s'),
      title: String(typeof sub === 'string' ? sub : sub?.title || '').trim(),
      selected,
    })).filter(sub => sub.title),
  }
}

// Each document is read and analysed on its own, so a large first file can no longer crowd out the others.
export async function analyzeDocuments(inputFiles, onProgress, { subject = '' } = {}) {
  const files = Array.from(inputFiles || []).filter(Boolean)
  if (!files.length) throw new Error('Please choose at least one study material file.')

  const extractedDocs = []
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]
    const prefix = files.length > 1 ? `[${i + 1}/${files.length} ${file.name}] ` : ''
    const doc = await extractDocumentText(file, msg => onProgress?.(`${prefix}${msg}`))
    if (doc.text.trim()) extractedDocs.push({ file, ...doc })
  }
  if (!extractedDocs.length) throw new Error('No readable text was found in the selected document(s).')

  // Topics per document (each with its own 80,000-character allowance).
  const topics = []
  const notices = []
  let aiUsed = false
  for (let i = 0; i < extractedDocs.length; i += 1) {
    const doc = extractedDocs[i]
    onProgress?.(
      extractedDocs.length > 1
        ? `Extracting topics from document ${i + 1} of ${extractedDocs.length}: ${doc.file.name}…`
        : 'Extracting topics and subtopics from your file…',
    )
    let docTopics = []
    try {
      const data = await api.analyzeDocument(doc.file.name, doc.text.slice(0, 80000))
      docTopics = normalizeTopics(data.topics || [])
      if (!docTopics.length) throw new Error('No topics returned by AI.')
      aiUsed = true
    } catch (error) {
      docTopics = normalizeTopics(buildLocalOutline(doc.text, doc.file.name))
      notices.push(`${doc.file.name}: ${error.message || 'AI unavailable'} — a basic outline was created from the text.`)
    }
    for (const topic of docTopics) {
      topics.push(makeTopic(topic.title, topic.subtopics.map(sub => sub.title), { source: 'document', sourceFile: doc.file.name }))
    }
  }

  // Related topics from the wider subject field. Added unticked: the teacher decides whether to include them.
  if (aiUsed && topics.length) {
    onProgress?.('Finding related topics from the wider subject field…')
    try {
      const related = await api.suggestTopics({ subject, existingTopics: topics.map(topic => topic.title), count: 6 })
      for (const topic of related.topics || []) {
        topics.push(makeTopic(topic.title, topic.subtopics, { source: 'outside', selected: false }))
      }
    } catch (error) {
      notices.push(`Related outside topics could not be loaded: ${error.message || 'AI unavailable'}.`)
    }
  }

  // Keep a share of every document in the stored source text (used for question excerpts).
  const share = Math.floor(85000 / extractedDocs.length)
  const sourceText = extractedDocs
    .map(doc => (extractedDocs.length > 1 ? `=== ${doc.file.name} ===\n${doc.text.slice(0, share)}` : doc.text))
    .join('\n\n')
  const totalPages = extractedDocs.reduce((sum, doc) => sum + (doc.pages || 0), 0) || null
  const primaryName =
    extractedDocs.length === 1 ? extractedDocs[0].file.name : `${extractedDocs[0].file.name} + ${extractedDocs.length - 1} more`
  const materialType =
    extractedDocs.length === 1
      ? extractedDocs[0].type
      : `${extractedDocs.length} files (${[...new Set(extractedDocs.map(d => d.type))].join(', ')})`

  return {
    text: sourceText,
    sourceText,
    pages: totalPages,
    type: materialType,
    materialName: primaryName,
    files: extractedDocs.map(d => ({ name: d.file.name, type: d.type, pages: d.pages })),
    topics,
    ai: aiUsed,
    notice: notices.join(' '),
  }
}

// Picks the paragraphs of the source text that mention the topic / subtopic words (for question generation).
export function buildExcerpt(sourceText, topicTitle, subtopicTitle, limit = 5000) {
  const text = String(sourceText || '')
  if (!text) return ''
  const words = `${topicTitle || ''} ${subtopicTitle || ''}`
    .toLowerCase()
    .match(/[a-z0-9]{4,}/g) || []
  if (!words.length) return ''
  const paragraphs = text.split(/\n\s*\n|\n(?=[A-Z0-9])/).map(part => part.trim()).filter(part => part.length > 40)
  const scored = paragraphs
    .map((part, index) => {
      const lower = part.toLowerCase()
      return { part, index, score: words.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0), 0) }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
  let excerpt = ''
  for (const item of scored) {
    if (excerpt.length + item.part.length > limit) continue
    excerpt += `${item.part}\n\n`
  }
  return excerpt.trim()
}

export async function analyzeDocument(file, onProgress) {
  return analyzeDocuments([file], onProgress)
}

/* =====================================================================
   LOCAL FALLBACK QUIZ BUILDER & AI QUESTION GENERATOR
   ===================================================================== */

const hash = s => {
  let h = 2166136261
  for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) }
  return h >>> 0
}
const shuffle = (arr, seed) => arr.map(v => [hash(seed + v), v]).sort((a, b) => a[0] - b[0]).map(x => x[1])
const pick = (arr, n, seed) => shuffle(arr, seed).slice(0, n)
const uniq = arr => [...new Set(arr)]

const LEVELS = {
  Remember:   { difficulty: 'Easy',   marks: 1 },
  Understand: { difficulty: 'Easy',   marks: 1 },
  Apply:      { difficulty: 'Medium', marks: 2 },
  Analyze:    { difficulty: 'Hard',   marks: 3 },
  Evaluate:   { difficulty: 'Hard',   marks: 3 },
  Create:     { difficulty: 'Expert', marks: 4 },
}

function buildBelongs({ sub, topic, outsiders, seed }) {
  return {
    bloom: 'Remember',
    prompt: `Which of the following is a core concept within "${topic}"?`,
    correct: sub,
    distractors: pick(outsiders, 3, seed),
    explanation: `"${sub}" is covered under "${topic}".`,
  }
}

function buildOddOneOut({ topic, insiders, outsiders, seed }) {
  const outsider = pick(outsiders, 1, seed)[0]
  const group = pick(insiders, 3, seed + 'in')
  if (!outsider || group.length < 3) return null
  return {
    bloom: 'Analyze',
    prompt: `Which of the following concepts does NOT belong to "${topic}"?`,
    correct: outsider,
    distractors: group,
    explanation: `"${outsider}" belongs to a different topic; the other three belong to "${topic}".`,
  }
}

function buildTopicMatch({ sub, topic, otherTopics, seed }) {
  const distractors = pick(otherTopics, 3, seed)
  if (!distractors.length) return null
  return {
    bloom: 'Understand',
    prompt: `The concept "${sub}" is primarily studied under which topic?`,
    correct: topic,
    distractors,
    explanation: `"${sub}" is a subtopic of "${topic}".`,
  }
}

function buildTrueFalse({ sub, topic, outsiders, seed }) {
  const useTrue = hash(seed) % 2 === 0
  const other = pick(outsiders, 1, seed)[0]
  if (!useTrue && !other) return null
  return {
    bloom: 'Apply',
    prompt: useTrue
      ? `True or False: "${sub}" is studied under "${topic}".`
      : `True or False: "${other}" is studied under "${topic}".`,
    correct: useTrue ? 'True' : 'False',
    fixedOptions: ['True', 'False'],
    explanation: useTrue ? `"${sub}" is part of "${topic}".` : `"${other}" belongs to a different topic.`,
  }
}

const MCQ_EASY = [buildBelongs, buildTopicMatch]
const MCQ_MEDIUM = [buildTrueFalse, buildTopicMatch]
const MCQ_HARD = [buildOddOneOut, buildBelongs]

function resolveDifficultyOrder(_quiz, totalItems) {
  const mix = { easy: 30, medium: 30, hard: 40 }
  const sum = Math.max(1, Number(mix.easy || 0) + Number(mix.medium || 0) + Number(mix.hard || 0))
  const hardCount = Math.round((Number(mix.hard || 0) / sum) * totalItems)
  const medCount = Math.round((Number(mix.medium || 0) / sum) * totalItems)
  const easyCount = Math.max(0, totalItems - hardCount - medCount)
  return [
    ...Array(easyCount).fill('Easy'),
    ...Array(medCount).fill('Medium'),
    ...Array(hardCount).fill('Hard'),
  ]
}

function buildWrittenFallback({ topic, subs, index }) {
  const f = subs[0] || topic
  const g = subs[1]
  const templates = [
    {
      bloom: 'Understand',
      prompt: `Explain "${f}" in your own words and describe its significance in ${topic}.`,
      referenceAnswer: `"${f}" is a fundamental concept within ${topic} that explains key principles and practical applications covered in the study material.`,
      keyConcepts: [f, topic],
    },
    g && {
      bloom: 'Analyze',
      prompt: `Compare "${f}" and "${g}" within ${topic}. How do they differ or relate to each other?`,
      referenceAnswer: `Within ${topic}, "${f}" and "${g}" address distinct aspects that work together to describe the subject accurately.`,
      keyConcepts: [f, g, topic],
    },
    {
      bloom: 'Apply',
      prompt: `Give a real-world example of "${f}" in ${topic} and explain why it applies.`,
      referenceAnswer: `"${f}" applies directly to practical examples in ${topic} when relevant conditions and definitions from the material are satisfied.`,
      keyConcepts: [f, topic],
    },
  ].filter(Boolean)

  const chosen = templates[index % templates.length]
  return { ...chosen, marks: 3 }
}

export function buildQuizQuestions(quiz) {
  const selectedTopics = normalizeTopics(quiz.topics || []).filter(t => t.selected)
  const subsOf = t => t.subtopics.filter(s => s.selected).map(s => s.title)
  const allSubs = uniq(selectedTopics.flatMap(subsOf))
  const questions = []
  const usedPrompts = new Set()
  const usedSets = new Set()

  const totalPlannedMcqs = selectedTopics.reduce(
    (sum, t) => sum + (quiz.questionPlan?.[t.id]?.mcq ?? 3),
    0,
  )
  const difficultyOrder = resolveDifficultyOrder(quiz, totalPlannedMcqs)
  let mcqGlobalIdx = 0

  selectedTopics.forEach((topic, topicIndex) => {
    const subs = subsOf(topic).length ? subsOf(topic) : [topic.title]
    const outsiders = allSubs.filter(s => !subs.includes(s))
    const otherTopics = selectedTopics.filter(t => t.id !== topic.id).map(t => t.title)
    const mcqCount = quiz.questionPlan?.[topic.id]?.mcq ?? 3
    const writtenCount = quiz.questionPlan?.[topic.id]?.written ?? 1

    for (let i = 0; i < mcqCount; i += 1) {
      const targetDiff = difficultyOrder[mcqGlobalIdx] || 'Medium'
      mcqGlobalIdx += 1
      const pool =
        targetDiff === 'Easy' ? MCQ_EASY : targetDiff === 'Medium' ? MCQ_MEDIUM : MCQ_HARD
      const sub = subs[i % subs.length]
      let built = null
      for (let k = 0; k < pool.length && !built; k += 1) {
        const kind = pool[(topicIndex + i + k) % pool.length]
        const seed = `${topic.id}-${i}-${k}-${quiz.title || ''}`
        const candidate = kind({ sub, topic: topic.title, insiders: subs, outsiders, otherTopics, seed })
        if (!candidate) continue
        const key = candidate.prompt + '|' + candidate.correct
        if (!usedSets.has(key)) { built = candidate; usedSets.add(key) }
      }
      if (!built) {
        built = {
          bloom: 'Remember',
          prompt: `Which of the following is a core concept within "${topic.title}"?`,
          correct: sub,
          distractors: ['Unrelated concept', 'Not covered in material', 'External principle'],
          explanation: `"${sub}" is part of "${topic.title}".`,
        }
      }
      const seed = `${topic.id}-${i}`
      const options = built.fixedOptions || shuffle(uniq([built.correct, ...built.distractors]).slice(0, 4), seed)
      const level = LEVELS[built.bloom]
      const prompt = usedPrompts.has(built.prompt) ? `${built.prompt} (Q${i + 1})` : built.prompt
      usedPrompts.add(prompt)
      questions.push({
        id: `${topic.id}-mcq-${i}`,
        type: 'mcq',
        topic: topic.title,
        prompt,
        options,
        correct: built.correct,
        explanation: built.explanation,
        bloom: built.bloom,
        difficulty: level.difficulty,
        marks: Math.max(1, Number(quiz.mcqMarks ?? level.marks)),
      })
    }

    for (let w = 0; w < writtenCount; w += 1) {
      const item = buildWrittenFallback({ topic: topic.title, subs, index: topicIndex + w })
      questions.push({
        id: `${topic.id}-written-${w}`,
        type: 'written',
        topic: topic.title,
        prompt: item.prompt,
        referenceAnswer: item.referenceAnswer,
        keyConcepts: item.keyConcepts,
        guidanceHint: `Expected answer: ${item.referenceAnswer}`,
        bloom: item.bloom,
        difficulty: LEVELS[item.bloom].difficulty,
        marks: Math.max(1, Number(quiz.writtenMarks ?? item.marks)),
        correct: null,
      })
    }
  })
  return questions
}

export async function generateQuizQuestionsFromSource(quiz, sourceText) {
  const topics = normalizeTopics(quiz.topics || []).filter(t => t.selected)
  if (!topics.length) {
    return {
      questions: [],
      ai: false,
      notice: 'Select at least one topic before generating questions.',
    }
  }

  try {
    const data = await api.generateQuiz({
      documentId: quiz.documentId || '',
      title: quiz.title,
      topics,
      text: quiz.sourcePersisted ? '' : sourceText,
      questionPlan: quiz.questionPlan || {},
      level: 'mixed',
      levelMix: { easy: 30, medium: 30, hard: 40 },
      mcqMarks: quiz.mcqMarks ?? 1,
      writtenMarks: quiz.writtenMarks ?? 3,
    })
    if (!Array.isArray(data.questions) || !data.questions.length) {
      throw new Error('AI returned no questions.')
    }

    return {
      questions: data.questions,
      ai: true,
      notice: 'Questions use the selected topics plus outside subject knowledge collected for those topics.',
    }
  } catch (error) {
    return {
      questions: buildQuizQuestions(quiz),
      ai: false,
      notice: `${error.message || 'AI question generation unavailable.'} Showing local fallback questions — edit them or retry when Gemini is reachable.`,
    }
  }
}

export async function generateAdvancedQuestions(quiz, text) {
  const result = await generateQuizQuestionsFromSource(quiz, text)
  return result.questions
}

export function getStoredSourceText(quizId) {
  try {
    return localStorage.getItem(`quizora:source:${quizId}`) || ''
  } catch {
    return ''
  }
}

export function setStoredSourceText(quizId, text) {
  try {
    if (text) localStorage.setItem(`quizora:source:${quizId}`, text.slice(0, 90000))
  } catch {
    // Ignore storage quota errors
  }
}
