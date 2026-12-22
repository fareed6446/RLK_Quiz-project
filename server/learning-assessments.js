// Build comprehensive assessments from reviewed questions across the book.
// Round-robin selection gives every chapter a place before adding second items.
export function bookAssessmentPlans(db, book, version) {
  const nodes = db.nodes.filter(row => row.versionId === version.id && row.status !== 'HIDDEN')
  const byId = new Map(nodes.map(row => [row.id, row]))
  const roots = nodes.filter(row => !row.parentId).sort((a, b) => a.sortOrder - b.sortOrder)
  if (!roots.length) return []
  const rootFor = nodeId => {
    let node = byId.get(nodeId)
    while (node?.parentId && byId.has(node.parentId)) node = byId.get(node.parentId)
    return node?.id
  }
  const groups = roots.map(root => db.questions.filter(row => row.versionId === version.id && row.status === 'APPROVED' && row.type === 'MCQ' && rootFor(row.nodeId) === root.id).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id)))
  if (groups.some(group => !group.length) || groups.flat().length < 3) return []
  const select = limit => {
    const pools = groups.map(group => [...group])
    const ids = []
    while (ids.length < limit && pools.some(group => group.length)) for (const pool of pools) if (pool.length && ids.length < limit) ids.push(pool.shift().id)
    return ids
  }
  const total = groups.reduce((sum, group) => sum + group.length, 0)
  const oneSubjectBook = db.books.filter(row => row.subjectId === book.subjectId && (row.id === book.id || row.activeVersionId && db.versions.some(item => item.id === row.activeVersionId && item.status === 'PUBLISHED'))).length === 1
  const plans = [
    { assessmentKind: 'BOOK_ASSESSMENT', title: `${book.title} assessment`, questionIds: select(Math.min(100, Math.max(roots.length, Math.min(30, total)))) },
  ]
  if (oneSubjectBook) plans.push({ assessmentKind: 'SUBJECT_ASSESSMENT', title: `${db.subjects.find(row => row.id === book.subjectId)?.name || book.title} subject assessment`, questionIds: select(Math.min(100, Math.max(roots.length, Math.min(50, total)))), subjectId: book.subjectId })
  return plans.map(plan => ({ ...plan, bookId: book.id, versionId: version.id, nodeId: null, purpose: 'REVIEW', questionCount: plan.questionIds.length, mcqCount: plan.questionIds.length, writtenCount: 0, difficultyMix: null, durationMinutes: Math.max(30, Math.min(120, plan.questionIds.length * 2)), passingScore: 70, attemptCap: 0, feedbackPolicy: 'AFTER_SUBMIT', strictPrerequisites: false, active: true, origin: 'BOOK_PIPELINE' }))
}
