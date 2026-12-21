import { createHash } from 'node:crypto'

const heading = text => {
  const value = String(text || '').trim().replace(/\s+/g, ' ')
  if (value.length > 120 || /\.{3,}\s*\d+$/.test(value)) return null
  const chapter = value.match(/^(?:chapter|unit)\s+(\d{1,3})\s*[:.\-]?\s+(.{3,100})$/i)
  if (chapter) return { path: chapter[1], type: 'CHAPTER', title: chapter[2].trim(), parentPath: null }
  const numbered = value.match(/^(\d{1,3})\.(\d{1,3})(?:\.(\d{1,3}))?\s*[:.\-]?\s+(.{3,100})$/)
  if (numbered) return numbered[3]
    ? { path: `${numbered[1]}.${numbered[2]}.${numbered[3]}`, type: 'SUBTOPIC', title: numbered[4].trim(), parentPath: `${numbered[1]}.${numbered[2]}` }
    : { path: `${numbered[1]}.${numbered[2]}`, type: 'TOPIC', title: numbered[4].trim(), parentPath: numbered[1] }
  return null
}

export function suggestOutline(source) {
  const seen = new Map()
  for (const page of source.pages || []) {
    for (const line of String(page.text || '').split(/\r?\n/)) {
      const found = heading(line)
      if (!found || seen.has(found.path)) continue
      const key = `outline-${createHash('sha256').update(`${source.id}:${found.path}`).digest('hex').slice(0, 24)}`
      seen.set(found.path, { key, type: found.type, title: found.title, parentPath: found.parentPath, sourceRefs: [{ sourceId: source.id, pageStart: page.pageNumber, pageEnd: page.pageNumber }] })
    }
  }
  return [...seen.values()].map(({ parentPath, ...item }) => ({ ...item, parentKey: seen.get(parentPath)?.key || null }))
}

// Textbook sections use chapter-section[-subsection] labels (for example 1-1a).
// Restrict matches to a known chapter and its physical page range so prose,
// tables, and running headers cannot invent curriculum nodes.
export function suggestBookSections(source, chapters) {
  const suggestions = new Map()
  for (const chapter of chapters) {
    const chapterNumber = Number(/^chapter-(\d+)$/.exec(chapter.nodeKey)?.[1])
    const ref = chapter.sourceRefs?.find(item => item.sourceId === source.id)
    if (!chapterNumber || !ref) continue
    for (let pageNumber = ref.pageStart; pageNumber <= ref.pageEnd; pageNumber++) {
      const page = source.pages?.[pageNumber - 1]
      if (!page?.text) continue
      for (const raw of page.text.split(/\r?\n/)) {
        const line = raw.trim().replace(/\s+/g, ' ')
        const match = /^(\d{1,2})-(\d{1,2})([a-z])?\s+(.{5,110})$/i.exec(line)
        if (!match || Number(match[1]) !== chapterNumber) continue
        const title = match[4].trim()
        if (/^(?:copyright|www\.|https?:)/i.test(title) || !/[a-z]{3}/i.test(title)) continue
        const section = Number(match[2]), suffix = match[3]?.toLowerCase() || ''
        const topicKey = `chapter-${chapterNumber}-topic-${section}`
        const parentKey = suffix ? topicKey : chapter.nodeKey
        const key = suffix ? `${topicKey}-subtopic-${suffix}` : topicKey
        if (suggestions.has(key)) continue
        suggestions.set(key, { key, type: suffix ? 'SUBTOPIC' : 'TOPIC', title: `${chapterNumber}-${section}${suffix} ${title}`, parentKey,
          sourceRefs: [{ sourceId: source.id, pageStart: pageNumber, pageEnd: pageNumber }] })
      }
    }
  }
  return [...suggestions.values()].filter(item => item.type === 'TOPIC' || suggestions.has(item.parentKey))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))
}

export function suggestPdfChapters(source) {
  if (source.mediaType !== 'application/pdf') return []
  const found = new Map()
  for (const page of source.pages || []) {
    const lines = String(page.text || '').split(/\r?\n/).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean)
    const marker = lines.findIndex((line, index) => /^CHAPTER$/i.test(line) && /^\d{1,3}$/.test(lines[index + 1] || ''))
    if (marker < 0) continue
    const number = Number(lines[marker + 1])
    if (found.has(number)) continue
    const before = []
    for (let index = marker - 1; index >= Math.max(0, marker - 3); index--) {
      const line = lines[index]
      if (!line || line.length > 55 || /^\d+$/.test(line) || /[.!?]$/.test(line)) break
      before.unshift(line)
    }
    if (!/^[A-Z]/.test(before[0] || '')) before.length = 0
    const after = lines.slice(marker + 2)
    const titleLines = before.length ? before : after.slice(0, 3).filter(line => line.length > 1 && line.length < 55 && !/^Copyright/i.test(line))
    const title = titleLines.join(' ').trim()
    if (title.length < 5 || title.length > 130) continue
    found.set(number, { number, title, pageStart: page.pageNumber })
  }
  const ordered = [...found.values()].sort((a, b) => a.number - b.number)
  const lastStart = ordered.at(-1)?.pageStart || 0
  const backmatter = (source.pages || []).find(page => page.pageNumber > lastStart && String(page.text || '').split(/\r?\n/).slice(0, 5).some(line => /^(?:Glossary|Index|References)$/i.test(line.trim())))
  return ordered.map((row, index) => ({ key: `chapter-${row.number}`, type: 'CHAPTER', title: `Chapter ${row.number}: ${row.title}`, parentKey: null,
    sourceRefs: [{ sourceId: source.id, pageStart: row.pageStart, pageEnd: index + 1 < ordered.length ? ordered[index + 1].pageStart - 1 : backmatter ? backmatter.pageNumber - 1 : source.pages.length }] }))
}
