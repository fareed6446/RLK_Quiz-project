import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import mammoth from 'mammoth'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

const compact = value => value.replace(/\s+/g, ' ').trim()

async function ocrPdf(pdf, onProgress) {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  const pages = []
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress?.(`OCR is reading page ${pageNumber} of ${pdf.numPages}…`)
      const page = await pdf.getPage(pageNumber)
      const viewport = page.getViewport({ scale: 1.65 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
      const result = await worker.recognize(canvas)
      pages.push(result.data.text)
    }
  } finally {
    await worker.terminate()
  }
  return pages.join('\n')
}

export async function extractDocumentText(file, onProgress) {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'pdf') {
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise
    const pages = []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      pages.push(content.items.map(item => item.str).join(' '))
    }
    const text = pages.join('\n').trim()
    if (text.length > 80) return { text, pages: pdf.numPages, type: 'PDF', usedOcr: false }
    onProgress?.(`This is a scanned PDF. Starting OCR for ${pdf.numPages} pages…`)
    const ocrText = await ocrPdf(pdf, onProgress)
    if (!ocrText.trim()) throw new Error('OCR could not read this scanned PDF. Please upload a clearer scan or a text-based PDF.')
    return { text: ocrText, pages: pdf.numPages, type: 'Scanned PDF (OCR)', usedOcr: true }
  }
  if (extension === 'docx') {
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    return { text: result.value, pages: null, type: 'DOCX' }
  }
  if (extension === 'txt' || extension === 'md') {
    return { text: await file.text(), pages: null, type: 'Text document' }
  }
  throw new Error('Upload a PDF, DOCX, TXT, or Markdown file. PPT files need a server-side converter.')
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
  const frequent = Object.entries(words.reduce((all, word) => {
    const key = word.toLowerCase()
    if (!['this', 'that', 'with', 'from', 'into', 'their', 'there', 'which', 'about', 'have', 'will', 'your', 'these', 'those'].includes(key)) all[key] = (all[key] || 0) + 1
    return all
  }, {})).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([word]) => titleCase(word))
  const source = unique.length ? unique : (frequent.length ? frequent.slice(0, 5) : [fileName.replace(/\.[^.]+$/, '')])
  return source.map((heading, index) => ({
    id: `topic-${index}`,
    title: heading,
    selected: true,
    subtopics: (frequent.filter(word => !heading.toLowerCase().includes(word.toLowerCase())).slice(index * 2, index * 2 + 3).length
      ? frequent.filter(word => !heading.toLowerCase().includes(word.toLowerCase())).slice(index * 2, index * 2 + 3)
      : ['Key terms', 'Core concepts']).map((title, subIndex) => ({ id: `topic-${index}-sub-${subIndex}`, title, selected: true })),
  }))
}

export async function analyzeDocument(file, onProgress) {
  const document = await extractDocumentText(file, onProgress)
  if (!document.text.trim()) throw new Error('No readable text was found in this document.')
  const localTopics = buildLocalOutline(document.text, file.name)
  try {
    const response = await fetch('/api/analyze-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, text: document.text.slice(0, 45000) }),
    })
    if (response.ok) {
      const data = await response.json()
    return { ...document, topics: data.topics.map((topic, index) => ({ id: `topic-${index}`, title: topic.title, selected: true, subtopics: topic.subtopics.map((title, subIndex) => ({ id: `topic-${index}-sub-${subIndex}`, title, selected: true })) })), ai: true }
    }
    const data = await response.json().catch(() => ({}))
    return { ...document, topics: localTopics, ai: false, notice: data.message || 'Gemini is unavailable, so Quizora created a document-based outline locally.' }
  } catch (error) {
    const reason = error?.cause?.code ? ` (${error.cause.code})` : ''
    return { ...document, topics: localTopics, ai: false, notice: `Gemini could not be reached${reason}. Check outbound HTTPS access from the Node/Vite process; the displayed OCR outline requires review.` }
  }
}

export function buildQuizQuestions(quiz) {
  const selectedTopics = (quiz.topics || []).filter(topic => topic.selected)
  const questions = []
  const usedPrompts = new Set()
  const usedOptionSets = new Set()
  const templates = [
    focus => `Which concept best matches “${focus}” in ${quiz.title || 'this study material'}?`,
    focus => `Which option describes the role of “${focus}” in this topic?`,
    focus => `When studying this topic, what does “${focus}” refer to?`,
    focus => `Which statement is most closely associated with “${focus}”?`,
  ]
  selectedTopics.forEach((topic, topicIndex) => {
    const selectedSubtopics = topic.subtopics.filter(subtopic => subtopic.selected)
    const plan = quiz.questionPlan?.[topic.id] || { mcq: 3, written: 1 }
    for (let index = 0; index < plan.mcq; index += 1) {
      const correct = selectedSubtopics[index % Math.max(selectedSubtopics.length, 1)]?.title || topic.title
      const alternatives = [...new Set(selectedTopics.flatMap(item => item.subtopics.filter(subtopic => subtopic.selected).map(subtopic => subtopic.title)).filter(option => option !== correct))]
      const fallback = [`Related concept ${topicIndex + 1}`, `Compare with ${topic.title}`, `Another ${correct} example`, `Applied ${correct}`]
      let options = []
      let offset = (topicIndex * 3 + index) % Math.max(alternatives.length, 1)
      let signature = ''
      for (let attempt = 0; attempt <= alternatives.length + 2; attempt += 1) {
        const pool = [...alternatives.slice(offset), ...alternatives.slice(0, offset)]
        options = [correct, ...pool.slice(0, 3)]
        while (options.length < 4) options.push(fallback[(options.length + topicIndex + index + attempt) % fallback.length])
        options = [...new Set(options)]
        while (options.length < 4) options.push(`Related concept ${topicIndex + index + options.length}`)
        signature = [...options].sort().join('|')
        if (!usedOptionSets.has(signature)) break
        offset = (offset + 1) % Math.max(alternatives.length, 1)
      }
      usedOptionSets.add(signature)
      const basePrompt = templates[index % templates.length](correct)
      const prompt = usedPrompts.has(basePrompt) ? `${basePrompt} (variant ${index + 1})` : basePrompt
      usedPrompts.add(prompt)
      questions.push({ id: `${topic.id}-mcq-${index}`, type: 'mcq', topic: topic.title, prompt, options: options.sort((a, b) => (a.length + index) % 3 - (b.length + index) % 3), correct })
    }
    for (let index = 0; index < plan.written; index += 1) {
      const focus = selectedSubtopics[index % selectedSubtopics.length]?.title || topic.title
      const basePrompt = `Explain “${focus}” and describe how it connects to ${topic.title}.`
      let prompt = basePrompt
      let variant = 1
      while (usedPrompts.has(prompt)) prompt = `${basePrompt} Include one example (${variant += 1}).`
      usedPrompts.add(prompt)
      questions.push({ id: `${topic.id}-written-${index}`, type: 'written', topic: topic.title, prompt, correct: null })
    }
  })
  return questions
}
