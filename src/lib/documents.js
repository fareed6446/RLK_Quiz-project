import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import mammoth from 'mammoth'
import { api } from './api'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

const compact = value => value.replace(/\s+/g, ' ').trim()

async function ocrPages(pdf, pageNumbers, onProgress) {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  const results = new Map()
  try {
    for (let idx = 0; idx < pageNumbers.length; idx += 1) {
      const pageNumber = pageNumbers[idx]
      onProgress?.(`OCR is reading scanned page ${idx + 1} of ${pageNumbers.length}…`)
      const page = await pdf.getPage(pageNumber)
      const viewport = page.getViewport({ scale: 1.65 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
      const result = await worker.recognize(canvas)
      results.set(pageNumber, result.data.text)
    }
  } finally {
    await worker.terminate()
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
    onProgress?.('Extracting DOCX paragraphs…')
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    return { text: result.value, pages: null, type: 'DOCX' }
  }

  if (extension === 'txt' || extension === 'md') {
    onProgress?.('Reading text document…')
    return { text: await file.text(), pages: null, type: 'Text document' }
  }

  throw new Error('Upload a PDF, DOCX, TXT, or Markdown file.')
}

function titleCase(value) {
  return value.toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase())
}

export function buildLocalOutline(text, fileName) {
  const lines = text.split(/\r?\n/).map(compact).filter(Boolean)
  const headings = lines.filter(line => {
    const words = line.split(' ').length
    const letters = line.replace(/[^A-Za-z]/g, '')
    const upper = letters && letters === letters.toUpperCase()
    return words >= 2 && words <= 12 && line.length < 110 && (upper || /^(chapter|unit|lesson|topic|module|section|\d+[.)])\s/i.test(line))
  })
  const unique = [...new Set(headings.map(line => line.replace(/^\d+[.)]\s*/, '')))].slice(0, 8)
  const words = text.match(/[A-Za-z][A-Za-z-]{3,}/g) || []
  const frequent = Object.entries(
    words.reduce((all, word) => {
      const key = word.toLowerCase()
      if (!['this', 'that', 'with', 'from', 'into', 'their', 'there', 'which', 'about', 'have', 'will', 'your', 'these', 'those'].includes(key)) {
        all[key] = (all[key] || 0) + 1
      }
      return all
    }, {}),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([word]) => titleCase(word))
  const source = unique.length ? unique : frequent.length ? frequent.slice(0, 5) : [fileName.replace(/\.[^.]+$/, '')]
  return source.map((heading, index) => ({
    id: `topic-${index}`,
    title: heading,
    selected: true,
    subtopics: (
      frequent.filter(word => !heading.toLowerCase().includes(word.toLowerCase())).slice(index * 2, index * 2 + 3).length
        ? frequent.filter(word => !heading.toLowerCase().includes(word.toLowerCase())).slice(index * 2, index * 2 + 3)
        : ['Key terms', 'Core concepts']
    ).map((title, subIndex) => ({ id: `topic-${index}-sub-${subIndex}`, title, selected: true })),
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

export async function analyzeDocument(file, onProgress) {
  const document = await extractDocumentText(file, onProgress)
  if (!document.text.trim()) throw new Error('No readable text was found in this document.')
  const localTopics = normalizeTopics(buildLocalOutline(document.text, file.name))
  onProgress?.('Identifying topics & concepts with AI…')
  try {
    const data = await api.analyzeDocument(file.name, document.text.slice(0, 80000))
    const topics = normalizeTopics(data.topics || [])
    if (!topics.length) throw new Error('No topics returned by AI.')
    return {
      ...document,
      sourceText: document.text,
      topics,
      ai: true,
    }
  } catch (error) {
    return {
      ...document,
      sourceText: document.text,
      topics: localTopics,
      ai: false,
      notice: error.message || 'Gemini is unavailable, so Quizora created a document-based outline locally.',
    }
  }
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

const MCQ_KINDS = [buildBelongs, buildTopicMatch, buildOddOneOut, buildTrueFalse]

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

  selectedTopics.forEach((topic, topicIndex) => {
    const subs = subsOf(topic).length ? subsOf(topic) : [topic.title]
    const outsiders = allSubs.filter(s => !subs.includes(s))
    const otherTopics = selectedTopics.filter(t => t.id !== topic.id).map(t => t.title)
    const mcqCount = quiz.questionPlan?.[topic.id]?.mcq ?? 3
    const writtenCount = quiz.questionPlan?.[topic.id]?.written ?? 1

    for (let i = 0; i < mcqCount; i += 1) {
      const sub = subs[i % subs.length]
      let built = null
      for (let k = 0; k < MCQ_KINDS.length && !built; k += 1) {
        const kind = MCQ_KINDS[(topicIndex + i + k) % MCQ_KINDS.length]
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
        marks: level.marks,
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
        marks: item.marks,
        correct: null,
      })
    }
  })
  return questions
}

export async function generateQuizQuestionsFromSource(quiz, sourceText) {
  const topics = normalizeTopics(quiz.topics || []).filter(t => t.selected)
  if (!sourceText || !sourceText.trim()) {
    return {
      questions: buildQuizQuestions(quiz),
      ai: false,
      notice: 'Source document text was not cached in this session; generated outline-based fallback questions. Re-upload the PDF to generate textbook-grounded AI questions.',
    }
  }

  try {
    const data = await api.generateQuiz({
      documentId: quiz.documentId || '',
      title: quiz.title,
      topics,
      text: sourceText.slice(0, 80000),
      questionPlan: quiz.questionPlan || {},
      level: quiz.level || 'advanced',
    })
    if (!Array.isArray(data.questions) || !data.questions.length) {
      throw new Error('AI returned no questions.')
    }

    return {
      questions: data.questions,
      ai: true,
      notice: '',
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
