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
