const compact = value => value.replace(/\s+/g, ' ').trim()
const titleCase = value => value.toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase())

function localTopics(text) {
  const lines = text.split(/\r?\n/).map(compact).filter(Boolean)
  const headings = lines.filter(line => line.length > 3 && line.length < 120 && (/^(chapter|unit|lesson|topic|section|module|\d+[.)])\s/i.test(line) || line === line.toUpperCase()))
  const words = (text.match(/[A-Za-z][A-Za-z-]{3,}/g) || []).map(word => word.toLowerCase())
  const counts = Object.entries(words.reduce((all, word) => { all[word] = (all[word] || 0) + 1; return all }, {})).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([word]) => titleCase(word))
  const source = [...new Set(headings.concat(counts))].slice(0, 8)
  return (source.length ? source : ['Untitled teaching section']).map((title, index) => ({ id: `topic-${index + 1}`, title, selected: true, sourceElementIds: [], subtopics: counts.slice(index * 2, index * 2 + 3).map((subtopic, subIndex) => ({ id: `topic-${index + 1}-sub-${subIndex + 1}`, title: subtopic, selected: true })) }))
}

export async function analyzeKnowledge(document, geminiService) {
  const text = document.elements.map(element => element.text).join('\n')
  if (!text.trim()) return { topics: [], source: 'none', needsReview: true, message: 'No text was extracted. OCR is required before analysis.' }
  if (geminiService?.configured) {
    try { return { topics: await geminiService.extractTopics(text), source: 'gemini', needsReview: false } } catch (error) { return { topics: localTopics(text), source: 'local-fallback', needsReview: true, message: error.message } }
  }
  return { topics: localTopics(text), source: 'local-fallback', needsReview: true, message: 'Gemini is not configured; local extraction requires teacher review.' }
}
