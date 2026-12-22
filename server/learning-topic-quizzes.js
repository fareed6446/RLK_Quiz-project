const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase('en')
  .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')

// A book's printed Quick Quiz closes the preceding topic. Match approved AI
// questions by their quoted PDF evidence, so chapter questions cannot leak
// into an unrelated topic checkpoint.
export function topicQuizPlans(db, book, version) {
  const plans = []
  for (const chapter of db.nodes.filter(row => row.versionId === version.id && row.type === 'CHAPTER' && row.status !== 'HIDDEN')) {
    const questions = db.questions.filter(row => row.versionId === version.id && row.nodeId === chapter.id && row.status === 'APPROVED' && row.type === 'MCQ' && row.evidence)
    const assigned = new Set()
    let segment = '', title = '', number = 0
    for (const ref of chapter.sourceRefs || []) {
      const source = db.sources.find(row => row.id === ref.sourceId && row.versionId === version.id && row.status === 'SUCCEEDED' && row.mediaType === 'application/pdf')
      if (!source) continue
      for (let page = ref.pageStart; page <= ref.pageEnd; page++) {
        const text = source.pages[page - 1]?.text || ''
        const marker = /^Quick Quiz\s*$/gmi
        let cursor = 0, match
        while ((match = marker.exec(text))) {
          segment += text.slice(cursor, match.index)
          if (number > 0) {
            const nextHeading = segment.search(/^\s*\d{1,2}-\d{1,2}\s+[^\n]{4,100}/m)
            if (nextHeading >= 0) segment = segment.slice(nextHeading)
          }
          const headings = [...segment.matchAll(/^\s*(\d{1,2}-\d{1,2})\s+([^\n]{4,100})/gm)]
          if (headings.length) title = headings.at(-1)[2].trim()
          const content = normalize(segment)
          const matched = questions.filter(question => !assigned.has(question.id) && content.includes(normalize(question.evidence)))
          matched.forEach(question => assigned.add(question.id))
          number += 1
          if (matched.length) plans.push({ nodeId: chapter.id, pageNumber: page, topicNumber: number, topicTitle: title || `Topic ${number}`, questionIds: matched.map(question => question.id) })
          segment = ''; cursor = marker.lastIndex
        }
        segment += text.slice(cursor) + '\n'
      }
    }
  }
  return plans
}
