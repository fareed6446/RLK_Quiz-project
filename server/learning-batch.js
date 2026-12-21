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

// A PDF book is publishable only after every chapter chunk has passed through
// generation and its learning pack has been reviewed. Older published versions
// are never evaluated here; this is a gate on the current draft only.
export function pdfBookReadiness(db, version) {
  const sources = db.sources.filter(row => row.versionId === version.id && row.mediaType === 'application/pdf')
  if (!sources.length) return { required: false, ready: true, blockers: [] }
  const blockers = []
  const chapters = db.nodes.filter(row => row.versionId === version.id && row.type === 'CHAPTER' && row.status !== 'HIDDEN')
  if (!chapters.length) blockers.push('Add and review the PDF chapter outline.')
  for (const chapter of chapters) {
    const source = sources.find(row => row.status === 'SUCCEEDED' && chapter.sourceRefs?.some(ref => ref.sourceId === row.id))
    if (!source) { blockers.push(`${chapter.title}: attach a readable PDF chapter range.`); continue }
    let chunks
    try { chunks = chapterGenerationChunks([chapter], source) }
    catch { blockers.push(`${chapter.title}: fix unreadable or oversized PDF pages.`); continue }
    if (!chunks.length) { blockers.push(`${chapter.title}: no readable PDF pages were found.`); continue }
    const jobs = chunks.map(chunk => db.jobs.find(job => job.versionId === version.id && job.nodeId === chapter.id && job.sourceId === source.id && job.batchId && job.stage === 'GENERATE' && job.pageStart === chunk.pageStart && job.pageEnd === chunk.pageEnd && job.status === 'NEEDS_REVIEW'))
    if (jobs.some(job => !job)) { blockers.push(`${chapter.title}: finish AI generation for every PDF chunk.`); continue }
    const jobIds = new Set(jobs.map(job => job.id))
    const resources = db.resources.filter(row => row.nodeId === chapter.id && jobIds.has(row.aiJobId) && row.status === 'APPROVED')
    const questions = db.questions.filter(row => row.nodeId === chapter.id && jobIds.has(row.aiJobId) && row.status === 'APPROVED' && row.type === 'MCQ')
    const cards = db.flashcards.filter(row => row.nodeId === chapter.id && jobIds.has(row.aiJobId) && row.status === 'APPROVED')
    if (jobs.some(job => !resources.some(row => row.aiJobId === job.id))) blockers.push(`${chapter.title}: approve each generated reading lesson.`)
    if (!resources.some(row => row.claimEvidence?.some(claim => claim.kind === 'KEY_CONCEPT'))) blockers.push(`${chapter.title}: approve a source-backed concept.`)
    if (!resources.some(row => row.claimEvidence?.some(claim => claim.kind === 'EXAMPLE'))) blockers.push(`${chapter.title}: approve a source-backed example.`)
    if (!cards.length) blockers.push(`${chapter.title}: approve at least one generated flashcard.`)
    if (questions.length < 3) blockers.push(`${chapter.title}: approve at least three generated questions for the practice quiz and chapter test.`)
  }
  return { required: true, ready: blockers.length === 0, blockers }
}
