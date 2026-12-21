const sectionHeading = /^\d{1,2}-\d{1,2}[a-z]?\s+.{4,}$/i
const chapterRunningHead = /^\d+\s+(?:CHAPTER|PART)\s+/i
const standaloneHeading = /^(?:SUMMARY|KEY CONCEPTS|QUESTIONS FOR REVIEW|PROBLEMS AND APPLICATIONS|QUICK QUIZ|IN THE NEWS|CASE STUDY|CONCLUSION)$/i

export function formatBookPage(raw, { chapterTitle = '', firstPage = false } = {}) {
  const lines = String(raw || '').split(/\r?\n/).map(line => line.trim().replace(/\s+/g, ' '))
  const blocks = []
  let paragraph = ''
  const flush = () => { if (paragraph) { blocks.push({ kind: 'paragraph', text: paragraph.replace(/\s+([,.;:!?])/g, '$1') }); paragraph = '' } }
  let chapterMarker = false
  const shortTitle = chapterTitle.replace(/^Chapter\s+\d+:\s*/i, '').toLowerCase()
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index]
    if (!line) { flush(); continue }
    if (chapterRunningHead.test(line)) continue
    if (line.toUpperCase() === 'CHAPTER' && /^\d{1,2}$/.test(lines[index + 1] || '')) { chapterMarker = true; index++; continue }
    if (firstPage && index === 0 && shortTitle && line.toLowerCase() === shortTitle) continue
    if (chapterMarker) { chapterMarker = false; if (line.toLowerCase() === shortTitle) continue }
    // The opening letter is often stored as a separate PDF text item.
    if (/^[A-Z]$/.test(line) && /^[a-z]/.test(lines[index + 1] || '')) { line += lines[++index] }
    if (sectionHeading.test(line) || standaloneHeading.test(line)) {
      flush()
      if (sectionHeading.test(line) && /(?:\b(?:the|of|to|and|for|in|on|a|an)|[,;:])$/i.test(line) && /^[A-Z]/.test(lines[index + 1] || '')) line += ` ${lines[++index]}`
      blocks.push({ kind: 'heading', text: line })
      continue
    }
    if (paragraph) {
      const previousLine = lines[index - 1] || ''
      const startNew = /[.!?][”"']?$/.test(previousLine) && (previousLine.length < 76 || paragraph.length > 850) && /^[A-Z“]/.test(line)
      if (startNew) flush()
    }
    if (!paragraph) paragraph = line
    else if (/[-‐]$/.test(paragraph) && /^[a-z]/.test(line)) paragraph = paragraph.slice(0, -1) + line
    else paragraph += ` ${line}`
  }
  flush()
  // Two-column PDF extraction can place a subsection before its parent heading.
  for (const heading of [...blocks].filter(block => block.kind === 'heading' && /^\d{1,2}-\d{1,2}\s/.test(block.text))) {
    const key = heading.text.match(/^(\d{1,2}-\d{1,2})\s/)[1]
    const parentIndex = blocks.indexOf(heading)
    const childIndex = blocks.findIndex(block => block.kind === 'heading' && block.text.startsWith(key) && /^[a-z]\s/i.test(block.text.slice(key.length)))
    if (childIndex >= 0 && childIndex < parentIndex) { blocks.splice(parentIndex, 1); blocks.splice(childIndex, 0, heading) }
  }
  return blocks
}
