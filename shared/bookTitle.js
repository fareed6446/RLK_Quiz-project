const compact = value => String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()

export function titleFromFileName(fileName) {
  return compact(String(fileName || '').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')).slice(0, 160)
}

function usableTitle(value) {
  const title = compact(value).replace(/^["'“”]+|["'“”]+$/g, '').trim()
  if (title.length < 5 || title.length > 160 || !/[a-z]{3}/i.test(title)) return ''
  if (/^(untitled|document|scan|pdf|book|microsoft word|adobe acrobat)(\s|$)/i.test(title)) return ''
  if (/\.pdf$|[/\\]|https?:\/\//i.test(title)) return ''
  return title
}

function coverTitle(items) {
  const lines = new Map()
  const sizes = []
  for (const item of items) {
    const text = compact(item.str)
    if (!text) continue
    const y = Math.round((item.transform?.[5] || 0) / 3)
    const size = Math.max(Number(item.height) || 0, Math.hypot(item.transform?.[2] || 0, item.transform?.[3] || 0))
    sizes.push(size)
    const line = lines.get(y) || { parts: [], size: 0, y }
    line.parts.push({ x: item.transform?.[4] || 0, text })
    line.size = Math.max(line.size, size)
    lines.set(y, line)
  }
  if (!sizes.length) return null
  const median = [...sizes].sort((a, b) => a - b)[Math.floor((sizes.length - 1) / 2)]
  const ordered = [...lines.values()].map(line => ({
    title: usableTitle(line.parts.sort((a, b) => a.x - b.x).map(part => part.text).join(' ')),
    size: line.size,
    y: line.y,
  })).sort((a, b) => b.y - a.y)
  const candidates = ordered.filter(line => line.title && line.size >= Math.max(18, median * 1.35) && !/^(chapter|contents|preface|copyright|introduction|published by|all rights reserved|about|brief contents)\b/i.test(line.title))
  for (const line of candidates) {
    if (line.title.split(' ').length > 1) continue
    const above = ordered.find(row => row.y > line.y && row.y - line.y <= line.size * 1.3 && row.size >= line.size * .35 && row.title)
    if (above) line.title = usableTitle(`${above.title} ${line.title}`) || line.title
  }
  candidates.sort((a, b) => b.size - a.size || b.y - a.y)
  return candidates.find(line => line.title.split(' ').length >= 2) || null
}

export async function extractBookTitle(pdf, fileName) {
  try {
    const metadata = await pdf.getMetadata()
    const title = usableTitle(metadata?.info?.Title)
    if (title) return { title, source: 'metadata' }
  } catch { /* Some PDFs have no readable metadata. */ }
  let best = null
  for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages || 1, 8); pageNumber += 1) {
    try {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const candidate = coverTitle(content.items || [])
      if (candidate && (!best || candidate.size > best.size)) best = candidate
    } catch { /* A scanned page may have no extractable text. */ }
  }
  if (best) return { title: best.title, source: 'cover' }
  return { title: titleFromFileName(fileName), source: 'filename' }
}
