// Return the complete extracted text of an authorized chapter directly from
// its source pages. The LMS keeps the reviewed lesson summary separately.
export function chapterPagesFor(db, book, node) {
  if (node?.type !== 'CHAPTER' || book?.rightsStatus !== 'AUTHORIZED') return []
  const pages = new Map()
  for (const ref of node.sourceRefs || []) {
    const source = db.sources.find(row => row.id === ref.sourceId)
    if (source?.versionId !== node.versionId || source.status !== 'SUCCEEDED' || source.mediaType !== 'application/pdf') continue
    const start = Number(ref.pageStart), end = Number(ref.pageEnd)
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > source.pages.length) continue
    for (let number = start; number <= end; number++) {
      const page = source.pages[number - 1]
      const text = String(page?.text || '').split(/\r?\n/)
        .filter(line => !/^Copyright \d{4} Cengage Learning\. All Rights Reserved\./.test(line.trim()))
        .join('\n').trim()
      if (text && !pages.has(number)) pages.set(number, { number, text })
    }
  }
  return [...pages.values()].sort((a, b) => a.number - b.number)
}
