export function chapterGenerationChunks(nodes, source, maxChars = 11000) {
  const chapters = nodes.filter(node => node.type === 'CHAPTER' && node.status !== 'HIDDEN')
  const chunks = []
  for (const chapter of chapters) {
    for (const ref of chapter.sourceRefs || []) {
      if (ref.sourceId !== source.id) continue
      let start = null, end = null, chars = 0
      const push = () => { if (start !== null && chars >= 80) chunks.push({ nodeId: chapter.id, sourceId: source.id, pageStart: start, pageEnd: end }) }
      for (let pageNumber = ref.pageStart; pageNumber <= ref.pageEnd; pageNumber++) {
        const page = source.pages[pageNumber - 1]
        const size = String(page?.text || '').length
        if (size < 20) continue
        if (size > maxChars) throw new Error(`PDF page ${pageNumber} is too long for grounded generation.`)
        if (start !== null && chars + size > maxChars) { push(); start = null; chars = 0 }
        if (start === null) start = pageNumber
        end = pageNumber; chars += size + 1
      }
      push()
    }
  }
  return chunks
}

export function chapterTestPlans(db, book, version) {
  return db.nodes.filter(node => node.versionId === version.id && node.type === 'CHAPTER' && node.status !== 'HIDDEN').map(node => {
    const ids = new Set([node.id])
    let changed = true
    while (changed) {
      changed = false
      for (const child of db.nodes.filter(row => row.versionId === version.id)) if (ids.has(child.parentId) && !ids.has(child.id)) { ids.add(child.id); changed = true }
    }
    const count = db.questions.filter(row => row.versionId === version.id && ids.has(row.nodeId) && row.status === 'APPROVED' && row.type === 'MCQ').length
    return { bookId: book.id, versionId: version.id, nodeId: node.id, title: `${node.title} test`, approvedQuestions: count }
  })
}
