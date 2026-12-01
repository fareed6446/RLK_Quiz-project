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

/* =====================================================================
   PROFESSOR-STYLE QUIZ BUILDER (ADVANCED / HIGHER-ORDER)
   quiz.level: 'advanced' (default) | 'standard'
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

/* ---------- MCQ kinds: STANDARD (recall) ---------- */
function buildBelongs({ sub, topic, outsiders, seed }) {
  return {
    bloom: 'Remember',
    prompt: `Which of the following is a core concept within "${topic}"?`,
    correct: sub,
    distractors: pick(outsiders, 3, seed),
    explanation: `"${sub}" is covered under "${topic}". The other options belong to different topics in this material.`,
  }
}

function buildOddOneOut({ topic, insiders, outsiders, seed }) {
  const outsider = pick(outsiders, 1, seed)[0]
  const group = pick(insiders, 3, seed + 'in')
  if (!outsider || group.length < 3) return null
  return {
    bloom: 'Analyze',
    prompt: `Four concepts are listed below. Which one does NOT belong to "${topic}"?`,
    correct: outsider,
    distractors: group,
    explanation: `"${outsider}" belongs to a different topic. The other three are part of "${topic}".`,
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
      ? `True or False: "${sub}" is a concept that falls under "${topic}".`
      : `True or False: "${other}" is a concept that falls under "${topic}".`,
    correct: useTrue ? 'True' : 'False',
    fixedOptions: ['True', 'False'],
    explanation: useTrue ? `Correct. "${sub}" is part of "${topic}".` : `"${other}" belongs to a different topic.`,
  }
}

/* ---------- MCQ kinds: ADVANCED (scenario / reasoning, full-sentence options) ---------- */
function buildScenario({ sub, topic }) {
  return {
    bloom: 'Apply',
    prompt: `A student is analysing a real-world case in ${topic} where "${sub}" is the deciding factor. Which approach demonstrates the strongest application of "${sub}"?`,
    correct: `Identify how "${sub}" operates in this case, test it against the specific conditions, and justify the conclusion with evidence.`,
    distractors: [
      `Recite a memorised definition of "${sub}" without checking whether the case's conditions match.`,
      `Set "${sub}" aside and rely on the most familiar concept in ${topic} instead.`,
      `Assume "${sub}" produces the same result in every situation, so no further analysis is needed.`,
    ],
    explanation: `Strong application means linking "${sub}" to the case's conditions and justifying the result, not reciting a definition or assuming it always behaves the same way.`,
  }
}

function buildConsequence({ sub, topic }) {
  return {
    bloom: 'Analyze',
    prompt: `If "${sub}" were misunderstood or applied incorrectly in ${topic}, which consequence is most likely?`,
    correct: `Conclusions that depend on "${sub}" become unreliable, which weakens related decisions across ${topic}.`,
    distractors: [
      `There would be no effect, because "${sub}" is independent of the rest of ${topic}.`,
      `Only the terminology would change, while all outcomes stay identical.`,
      `The error would correct itself, since other concepts in ${topic} compensate automatically.`,
    ],
    explanation: `"${sub}" is connected to other parts of ${topic}, so an error in it propagates into conclusions and decisions that rely on it.`,
  }
}

function buildDistinguish({ sub, topic, insiders }) {
  const other = insiders.find(s => s !== sub)
  if (!other) return null
  return {
    bloom: 'Analyze',
    prompt: `Students often confuse "${sub}" with "${other}" in ${topic}. Which statement correctly distinguishes them?`,
    correct: `They serve different purposes within ${topic}, so each must be applied according to the question being asked.`,
    distractors: [
      `They are interchangeable, so either one can be used in every situation.`,
      `"${other}" is simply a more advanced name for "${sub}".`,
      `"${sub}" matters only in theory, while "${other}" is the only one used in practice.`,
    ],
    explanation: `"${sub}" and "${other}" are separate subtopics of ${topic}, each with its own role.`,
  }
}

function buildLimitation({ sub, topic }) {
  return {
    bloom: 'Evaluate',
    prompt: `Which is the most important limitation to consider when relying on "${sub}" in ${topic}?`,
    correct: `Its conclusions hold only under certain assumptions, so those assumptions must be verified before it is applied.`,
    distractors: [
      `It has no limitations when it is used correctly.`,
      `Its use is restricted to purely theoretical settings.`,
      `Limitations matter only to beginners, so experts can disregard them.`,
    ],
    explanation: `Any concept in ${topic} has conditions under which it holds. Checking these before applying "${sub}" is part of using it well.`,
  }
}

function buildCritique({ sub, topic }) {
  return {
    bloom: 'Evaluate',
    prompt: `A peer argues that "${sub}" can be ignored when studying ${topic}. Which response best evaluates this claim?`,
    correct: `The claim is weak: "${sub}" is a foundational part of ${topic}, and omitting it leaves gaps in understanding.`,
    distractors: [
      `The claim is valid, since ${topic} can be fully understood without "${sub}".`,
      `The claim is valid, as "${sub}" only matters outside of ${topic}.`,
      `The claim cannot be judged without first replacing "${sub}" with a newer concept.`,
    ],
    explanation: `"${sub}" is a core subtopic of "${topic}", so dismissing it undermines complete understanding of the topic.`,
  }
}

function buildRelationship({ sub, topic, insiders }) {
  const other = insiders.find(s => s !== sub)
  if (!other) return null
  return {
    bloom: 'Analyze',
    prompt: `Which statement most accurately describes the relationship between "${sub}" and "${other}" in ${topic}?`,
    correct: `They are complementary parts of ${topic}, each addressing a different aspect of the subject.`,
    distractors: [
      `They are synonyms and can be used interchangeably in ${topic}.`,
      `"${sub}" becomes irrelevant once "${other}" is understood.`,
      `They belong to unrelated fields and have no connection to ${topic}.`,
    ],
    explanation: `Both "${sub}" and "${other}" are subtopics of "${topic}" and contribute different aspects to it.`,
  }
}

const MCQ_STANDARD = [buildBelongs, buildTopicMatch, buildOddOneOut, buildTrueFalse]
const MCQ_ADVANCED = [buildScenario, buildConsequence, buildDistinguish, buildLimitation, buildCritique, buildRelationship, buildOddOneOut]

/* ---------- Written kinds (with rubric) ---------- */
function buildWritten({ topic, subs, index, advanced }) {
  const f = subs[0] || topic
  const g = subs[1]
  const standard = [
    { bloom: 'Understand', prompt: `Explain "${f}" in your own words and describe its role within ${topic}.`,
      rubric: [['Accurate definition of the concept', 2], ['Explains its role in the topic', 2], ['Clear writing', 1]] },
    g && { bloom: 'Analyze', prompt: `Compare "${f}" with "${g}". Explain how each contributes to ${topic}.`,
      rubric: [['Correctly describes both concepts', 2], ['Identifies a difference or link', 2], ['Connects to the wider topic', 1]] },
    { bloom: 'Apply', prompt: `Give a practical example that illustrates "${f}" and explain why it fits.`,
      rubric: [['Relevant example', 2], ['Justifies the fit', 2], ['Correct terminology', 1]] },
    { bloom: 'Evaluate', prompt: `Critically evaluate the importance of "${f}" within ${topic}.`,
      rubric: [['Clear position', 1], ['Reasoned support', 2], ['Considers a limitation', 1], ['Structure', 1]] },
  ]
  const high = [
    { bloom: 'Evaluate',
      prompt: `Critically evaluate the role of "${f}" in ${topic}. Take a clear position and justify it with reasoning, address at least one counter-argument, and support your answer with a real-world example.`,
      rubric: [['Clear thesis or position', 1], ['Well-reasoned argument', 2], ['Addresses a counter-argument', 1], ['Relevant real-world example', 1], ['Structure and academic tone', 1]] },
    g && { bloom: 'Analyze',
      prompt: `Analyse the relationship between "${f}" and "${g}" in ${topic}. Discuss their interdependence, the strengths and limitations of each, and the consequences of misunderstanding either one.`,
      rubric: [['Accurate treatment of both concepts', 2], ['Analyses interdependence', 2], ['Strengths and limitations', 1], ['Consequences or implications', 1]] },
    { bloom: 'Apply',
      prompt: `Apply "${f}" to a complex real-world problem within ${topic}. Show your reasoning step by step and justify why this approach is preferable to at least one alternative.`,
      rubric: [['Suitable, realistic problem', 1], ['Step-by-step reasoning', 2], ['Justified comparison with an alternative', 1], ['Correct use of terminology', 1]] },
    { bloom: 'Create',
      prompt: `Design a scenario, case study or solution that integrates "${f}"${g ? ` and "${g}"` : ''} within ${topic}. Justify each design decision and discuss the limitations of your design.`,
      rubric: [['Originality and quality of design', 2], ['Integrates the concepts correctly', 2], ['Justifies key decisions', 2], ['Discusses limitations', 1], ['Clarity', 1]] },
  ]
  const variants = (advanced ? high : standard).filter(Boolean)
  const v = variants[index % variants.length]
  const marks = v.rubric.reduce((sum, [, m]) => sum + m, 0)
  return { ...v, marks, rubric: v.rubric.map(([criterion, points]) => ({ criterion, points })) }
}

/* ---------- Main builder (local fallback) ---------- */
export function buildQuizQuestions(quiz) {
  const advanced = quiz.level !== 'standard'
  const kinds = advanced ? MCQ_ADVANCED : MCQ_STANDARD
  const selectedTopics = (quiz.topics || []).filter(t => t.selected)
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

    for (let i = 0; i < mcqCount; i += 1) {
      const sub = subs[i % subs.length]
      let built = null
      for (let k = 0; k < kinds.length && !built; k += 1) {
        const kind = kinds[(topicIndex + i + k) % kinds.length]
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
          distractors: ['Not covered in this material', 'Unrelated concept', 'None of the above'],
          explanation: `"${sub}" is part of "${topic.title}".`,
        }
      }
      const seed = `${topic.id}-${i}`
      const options = built.fixedOptions || shuffle(uniq([built.correct, ...built.distractors]).slice(0, 4), seed)
      const level = LEVELS[built.bloom]
      const prompt = usedPrompts.has(built.prompt) ? `${built.prompt} (Q${i + 1})` : built.prompt
      usedPrompts.add(prompt)
      questions.push({
        id: `${topic.id}-mcq-${i}`, type: 'mcq', topic: topic.title, prompt, options,
        correct: built.correct, explanation: built.explanation,
        bloom: built.bloom, difficulty: level.difficulty, marks: level.marks,
      })
    }

    const w = buildWritten({ topic: topic.title, subs, index: topicIndex, advanced })
    questions.push({
      id: `${topic.id}-written-0`, type: 'written', topic: topic.title,
      prompt: `${w.prompt} [${w.marks} marks]`,
      guidanceHint: `Marking rubric: ${w.rubric.map(r => `${r.criterion} (${r.points})`).join('; ')}. Conceptual accuracy matters more than exact wording.`,
      rubric: w.rubric, bloom: w.bloom, difficulty: LEVELS[w.bloom].difficulty, marks: w.marks, correct: null,
    })
  })
  return questions
}

/* ---------- AI (Gemini) graduate-level generation ---------- */
export function buildProfessorPrompt({ title, topics, text, mcqPerTopic = 3 }) {
  return `You are a senior university professor setting a rigorous postgraduate-level examination.
Course material: "${title}".
Topics: ${topics.map(t => `${t.title} [${t.subtopics.filter(s => s.selected).map(s => s.title).join(', ')}]`).join(' | ')}.

Using ONLY the source text below, write for EACH topic:
- ${mcqPerTopic} multiple-choice questions: at least 70% must be Analyze, Evaluate or Apply level. Use scenario, case-based or "best explanation" stems that require reasoning, not recall. Exactly one correct option; 3 plausible distractors built from common misconceptions and similar in length and style to the correct answer. Never use "all of the above" or "none of the above". Vary the correct option's position.
- 1 extended written question at Evaluate, Analyze or Create level, with a marking rubric (criteria and points).
Every MCQ needs a 1-2 sentence explanation of why the answer is correct and why the main distractor is wrong.
Do not repeat questions. Use precise academic wording.

Return JSON only, no markdown:
{"questions":[{"topic":"","type":"mcq|written","bloom":"Apply|Analyze|Evaluate|Create","difficulty":"Medium|Hard|Expert","marks":1,"prompt":"","options":["","","",""],"correct":"","explanation":"","rubric":[{"criterion":"","points":0}]}]}

SOURCE TEXT:
${text.slice(0, 45000)}`
}

export async function generateAdvancedQuestions(quiz, text) {
  const topics = (quiz.topics || []).filter(t => t.selected)
  const mcqPerTopic = Math.max(3, ...Object.values(quiz.questionPlan || {}).map(p => p?.mcq || 0))
  try {
    const response = await fetch('/api/generate-quiz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: buildProfessorPrompt({ title: quiz.title, topics, text, mcqPerTopic }) }),
    })
    if (!response.ok) throw new Error('Generation failed')
    const data = await response.json()
    if (!Array.isArray(data.questions) || !data.questions.length) throw new Error('Empty result')
    return data.questions.map((q, index) => ({
      ...q,
      id: `ai-${index}`,
      correct: q.type === 'written' ? null : q.correct,
      guidanceHint: q.type === 'written'
        ? `Marking rubric: ${(q.rubric || []).map(r => `${r.criterion} (${r.points})`).join('; ')}.`
        : undefined,
    }))
  } catch {
    return buildQuizQuestions(quiz) // local fallback
  }
}
