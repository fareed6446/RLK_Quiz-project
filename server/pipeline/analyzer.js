const compact = value => String(value || '').replace(/\s+/g, ' ').trim()
const titleCase = value => value.toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase())

const STOP_WORDS = new Set([
  'this', 'that', 'with', 'from', 'into', 'their', 'there', 'which', 'about',
  'have', 'will', 'your', 'these', 'those', 'they', 'them', 'been', 'were',
  'when', 'what', 'where', 'also', 'more', 'some', 'such', 'than', 'then',
  'only', 'other', 'each', 'many', 'most', 'very', 'here', 'between',
])

function isHeading(line) {
  const words = line.split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 14 || line.length > 110) return false
  const letters = line.replace(/[^A-Za-z]/g, '')
  const upper = letters.length > 3 && letters === letters.toUpperCase()
  return upper || /^(chapter|unit|lesson|topic|section|module|\d+[.)])\s/i.test(line)
}

function cleanTitle(line) {
  return compact(line.replace(/^[\s\-*•\d.)]+/, '').replace(/[:：]\s*$/, ''))
}

function localTopics(text) {
  const lines = text.split(/\r?\n/).map(compact).filter(Boolean)
  const sections = []
  let current = null

  for (const line of lines) {
    if (isHeading(line)) {
      current = { title: cleanTitle(line), subtopics: [] }
      sections.push(current)
      continue
    }
    if (!current) continue
    const title = cleanTitle(line)
    const words = title.split(/\s+/).filter(Boolean)
    const bullet = /^[-*•]|\d+[.)]\s/.test(line)
    if ((bullet || (words.length >= 2 && words.length <= 10 && title.length < 90)) && current.subtopics.length < 6) {
      current.subtopics.push(title)
    }
  }

  const uniqueSections = []
  const seen = new Set()
  for (const section of sections) {
    const key = section.title.toLowerCase()
    if (!section.title || seen.has(key)) continue
    seen.add(key)
    const subtopics = [...new Set(section.subtopics.map(item => item.toLowerCase()))]
      .map(keyName => section.subtopics.find(item => item.toLowerCase() === keyName))
      .filter(item => item && item.toLowerCase() !== section.title.toLowerCase())
      .slice(0, 6)
    uniqueSections.push({ title: section.title, subtopics })
    if (uniqueSections.length >= 12) break
  }

  const outline = uniqueSections.length
    ? uniqueSections
    : [{ title: 'Document outline', subtopics: frequentTerms(text).slice(0, 6) }]

  return outline.map((section, index) => ({
    id: `topic-${index}`,
    title: section.title,
    selected: true,
    sourceElementIds: [],
    subtopics: section.subtopics.map((subtopic, subIndex) => ({
      id: `topic-${index}-sub-${subIndex}`,
      title: subtopic,
      selected: true,
    })),
  }))
}

function frequentTerms(text) {
  const words = (text.match(/[A-Za-z][A-Za-z-]{3,}/g) || [])
    .map(word => word.toLowerCase())
    .filter(word => !STOP_WORDS.has(word))
  return Object.entries(
    words.reduce((all, word) => {
      all[word] = (all[word] || 0) + 1
      return all
    }, {}),
  )
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([word]) => titleCase(word))
}

export async function analyzeKnowledge(document, geminiService, fileName = 'Study Material') {
  const nativeText = (document.elements || []).map(element => element.text).join('\n').trim()
  const text = (document.ocrText || nativeText).trim()
  if (!text) {
    return {
      topics: [],
      source: 'none',
      needsReview: true,
      message: 'No text was extracted. OCR is required before analysis.',
    }
  }
  if (geminiService?.configured) {
    try {
      return { topics: await geminiService.extractTopics(text, fileName), source: 'gemini', needsReview: false }
    } catch (error) {
      return { topics: localTopics(text), source: 'local-fallback', needsReview: true, message: error.message }
    }
  }
  return {
    topics: localTopics(text),
    source: 'local-fallback',
    needsReview: true,
    message: 'Gemini is not configured; local extraction requires teacher review.',
  }
}
