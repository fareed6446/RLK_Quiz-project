import { formatBookPage } from './bookText.js'

export function chapterTopicSteps(pages = [], chapterTitle = '', quizzes = []) {
  const steps = []
  let current = []
  for (const [pageIndex, page] of pages.entries()) {
    const blocks = formatBookPage(page.text, { chapterTitle, firstPage: pageIndex === 0 })
    for (let index = 0; index < blocks.length; index++) {
      const block = blocks[index]
      if (block.kind === 'heading' && /^Quick Quiz$/i.test(block.text)) {
        while (blocks[index + 1]?.kind === 'paragraph') index++
        const quiz = quizzes.find(row => row.pageNumber === page.number) || null
        current.push({ kind: 'quiz', pageNumber: page.number, quiz })
        steps.push(current)
        current = []
      } else current.push({ ...block, pageNumber: page.number })
    }
  }
  if (current.length) {
    if (steps.length) steps.at(-1).push(...current)
    else steps.push(current)
  }
  return steps.map((blocks, index) => ({
    number: index + 1,
    title: blocks.find(row => row.kind === 'quiz')?.quiz?.topicTitle || blocks.find(row => row.kind === 'heading' && /^\d{1,2}-\d{1,2}\s/.test(row.text))?.text.replace(/^\d{1,2}-\d{1,2}\s+/, '') || `Topic ${index + 1}`,
    quiz: blocks.find(row => row.kind === 'quiz')?.quiz || null,
    blocks,
  }))
}

const normalizeEvidence = value => String(value || '').normalize('NFKC').toLowerCase()
  .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')

export function flashcardsForTopics(steps, cards = []) {
  const groups = steps.map(() => [])
  for (const card of cards) {
    const evidence = normalizeEvidence(card.evidence)
    let index = evidence ? steps.findIndex(step => normalizeEvidence(step.blocks.map(block => block.text || '').join(' ')).includes(evidence)) : -1
    if (index < 0) {
      const firstPage = card.sourcePages?.[0]?.pageStart
      index = steps.findIndex(step => firstPage && step.blocks.some(block => block.pageNumber === firstPage))
    }
    if (index < 0) index = steps.length - 1
    if (index >= 0) groups[index].push(card)
  }
  return groups
}
