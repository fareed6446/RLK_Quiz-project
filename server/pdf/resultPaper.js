// "Checked exam paper" PDF of one student's attempt.
// Shared by the browser (student / admin download) and the server (PDF attached to the result email),
// so both always produce the same paper. No browser- or Node-only code in this file.

const INK = [21, 23, 28]
const MUTED = [91, 96, 107]
const GOLD = [138, 106, 31]
const GOLD_LINE = [176, 140, 46]
const GREEN = [31, 122, 82]
const RED = [178, 58, 46]
const LINE = [226, 218, 196]
const SOFT = [250, 248, 243]

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

// The built-in PDF fonts cover Western characters only; map common symbols and drop the rest.
const SYMBOLS = { '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~', '×': 'x', '÷': '/', '−': '-', '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'μ': 'u', '•': '-', '√': 'sqrt' }
function pdfText(value) {
  return String(value ?? '')
    .replace(/[→←≤≥≠≈×÷−–—‘’“”…αβγδμ•√]/g, char => SYMBOLS[char] || char)
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?')
}

function gradeLabel(score) {
  return score >= 90 ? 'Excellent' : score >= 70 ? 'Proficient' : score >= 50 ? 'Developing' : 'Needs review'
}

function round1(value) {
  return Math.round(Number(value || 0) * 10) / 10
}

// Puts questions (and MCQ options) in the order this student saw them, with marks and correctness.
export function buildPaper({ questions = [], attempt = {}, questionMarks = null, key = null, released = false, quizTitle = '' }) {
  const keyById = new Map((key || []).map(item => [item.id, item]))
  const byId = new Map(questions.map(question => [question.id, { ...question, ...(keyById.get(question.id) || {}) }]))
  const order = Array.isArray(attempt.questionOrder) && attempt.questionOrder.length ? attempt.questionOrder : questions.map(q => q.id)
  const optionOrder = attempt.optionOrder || {}
  const marksById = new Map((questionMarks || []).map(item => [item.id, item]))
  const grades = new Map((attempt.writtenGrading || []).map(item => [item.questionId, item]))
  const answers = attempt.answers || {}

  const items = order
    .map(id => byId.get(id))
    .filter(Boolean)
    .map((q, index) => {
      const max = Number(q.marks) || (q.type === 'written' ? 3 : 1)
      const answer = answers[q.id]
      const grade = grades.get(q.id) || {}
      let options = Array.isArray(q.options) ? q.options : []
      const ord = optionOrder[q.id]
      if (q.type === 'mcq' && Array.isArray(ord) && ord.length === options.length) options = ord.map(i => options[i])
      const known = marksById.get(q.id)
      let earned
      let isCorrect
      if (q.type === 'mcq') {
        isCorrect = known ? Boolean(known.isCorrect) : Boolean(q.correct) && answer != null && answer === q.correct
        earned = known ? known.earned : isCorrect ? max : 0
      } else {
        const similarity = known?.similarity ?? grade.similarity ?? 0
        earned = known ? known.earned : round1((similarity / 100) * max)
      }
      return {
        number: index + 1,
        type: q.type,
        topic: q.topic || '',
        prompt: q.prompt || '',
        max,
        earned: round1(earned),
        isCorrect,
        options,
        answer: answer ?? '',
        correct: released ? q.correct : null,
        explanation: released ? q.explanation || '' : '',
        similarity: q.type === 'written' ? known?.similarity ?? grade.similarity ?? null : null,
        referenceAnswer: released ? grade.referenceAnswer || q.referenceAnswer || '' : '',
        feedback: grade.feedback || '',
        matched: grade.matchedConcepts || [],
        missing: released ? grade.missingConcepts || [] : [],
      }
    })

  const totalMax = items.reduce((sum, item) => sum + item.max, 0)
  const totalEarned = round1(items.reduce((sum, item) => sum + item.earned, 0))
  const mcqs = items.filter(item => item.type === 'mcq')
  const written = items.filter(item => item.type === 'written')
  const start = attempt.startedAt ? new Date(attempt.startedAt) : null
  const end = attempt.completedAt ? new Date(attempt.completedAt) : null
  const score = attempt.score ?? (totalMax ? Math.round((totalEarned / totalMax) * 100) : 0)

  return {
    student: {
      name: attempt.name || '',
      rollNumber: String(attempt.rollNumber || '').toUpperCase(),
      email: attempt.email || '',
      department: attempt.department || '',
      semester: attempt.semester || '',
      session: attempt.session || '',
      section: attempt.section || '',
    },
    exam: {
      title: quizTitle || attempt.quizTitle || 'Examination',
      date: start || end,
      minutes: start && end ? Math.max(1, Math.round((end - start) / 60000)) : null,
      terminated: attempt.status === 'terminated',
      reason: attempt.terminationReason || '',
      score,
      grade: gradeLabel(score),
      totalMax,
      totalEarned: attempt.earnedMarks ?? totalEarned,
    },
    released,
    items,
    summary: {
      mcqCorrect: mcqs.filter(item => item.isCorrect).length,
      mcqCount: mcqs.length,
      mcqEarned: round1(mcqs.reduce((sum, item) => sum + item.earned, 0)),
      mcqMax: mcqs.reduce((sum, item) => sum + item.max, 0),
      writtenCount: written.length,
      writtenEarned: round1(written.reduce((sum, item) => sum + item.earned, 0)),
      writtenMax: written.reduce((sum, item) => sum + item.max, 0),
    },
  }
}

function drawTick(doc, x, y, size, color) {
  doc.setDrawColor(...color)
  doc.setLineWidth(0.7)
  doc.line(x, y, x + size * 0.38, y + size * 0.38)
  doc.line(x + size * 0.38, y + size * 0.38, x + size, y - size * 0.5)
}

function drawCross(doc, x, y, size, color) {
  doc.setDrawColor(...color)
  doc.setLineWidth(0.7)
  doc.line(x, y - size / 2, x + size, y + size / 2)
  doc.line(x, y + size / 2, x + size, y - size / 2)
}

export function resultPdfFileName(paper) {
  const safe = value => String(value || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)
  return `Result_${safe(paper.student.rollNumber) || 'student'}_${safe(paper.exam.title) || 'exam'}.pdf`
}

// Draws the paper with the given jsPDF class and returns the document. `logo` = PNG data URL (optional).
export function renderResultPdf(jsPDF, paper, logo = null) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 16
  const CONTENT = W - M * 2
  const MARK_COL = 26 // right margin column for marks, like an examiner's pen
  const TEXT_W = CONTENT - MARK_COL
  let y = M

  const text = (value, x, yy, opts = {}) => doc.text(pdfText(value), x, yy, opts)
  const wrap = (value, width) => doc.splitTextToSize(pdfText(value), width)
  const ensure = needed => {
    if (y + needed > H - 18) {
      doc.addPage()
      y = M
    }
  }

  // ── Header ──
  if (logo) doc.addImage(logo, 'PNG', M, y, 14, 14, 'rlk-logo', 'FAST')
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...INK)
  text('RLKG Exams', M + 18, y + 6)
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...GOLD)
  text('RASHID LATIF KHAN GROUP', M + 18, y + 11)
  doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...INK)
  text('EXAMINATION RESULT', W - M, y + 6, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...MUTED)
  text(`Generated ${new Date().toLocaleString()}`, W - M, y + 11, { align: 'right' })
  y += 18
  doc.setDrawColor(...GOLD_LINE).setLineWidth(0.8).line(M, y, W - M, y)
  y += 6

  // ── Student details ──
  const s = paper.student
  const rows = [
    ['Name', s.name, 'Roll No.', s.rollNumber],
    ['Email', s.email, 'Department', s.department],
    ['Semester', s.semester, 'Session', s.session],
    ['Section', s.section || '-', '', ''],
  ]
  doc.setFillColor(...SOFT).setDrawColor(...LINE).setLineWidth(0.3)
  doc.roundedRect(M, y, CONTENT, rows.length * 6.5 + 5, 2, 2, 'FD')
  let ry = y + 6.5
  for (const [l1, v1, l2, v2] of rows) {
    doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...MUTED)
    text(l1.toUpperCase(), M + 4, ry)
    if (l2) text(l2.toUpperCase(), M + CONTENT / 2 + 2, ry)
    doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...INK)
    text(wrap(v1 || '-', CONTENT / 2 - 30)[0], M + 26, ry)
    if (l2) text(wrap(v2 || '-', CONTENT / 2 - 30)[0], M + CONTENT / 2 + 26, ry)
    ry += 6.5
  }
  y += rows.length * 6.5 + 10

  // ── Exam details + score ──
  const e = paper.exam
  doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(...INK)
  const titleLines = wrap(e.title, CONTENT - 50)
  doc.text(titleLines, M, y + 2)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...MUTED)
  const meta = [
    e.date ? `Date: ${e.date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}, ${e.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '',
    e.minutes ? `Time taken: ${e.minutes} min` : '',
    `Questions: ${paper.items.length}`,
    `Total marks: ${e.totalMax}`,
  ].filter(Boolean)
  text(meta.join('   |   '), M, y + 2 + titleLines.length * 5.5)
  // score box
  const boxX = W - M - 44
  doc.setFillColor(...INK).roundedRect(boxX, y - 4, 44, 20, 2, 2, 'F')
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(255, 255, 255)
  text(`${e.totalEarned} / ${e.totalMax}`, boxX + 22, y + 4, { align: 'center' })
  doc.setFontSize(9).setTextColor(212, 176, 97)
  text(`${e.score}%  -  ${e.grade}`, boxX + 22, y + 11, { align: 'center' })
  y += Math.max(20, titleLines.length * 5.5 + 8)

  if (e.terminated) {
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(...RED)
    const reasonLines = wrap(`Ended early: ${String(e.reason || 'the student left the exam window').replace(/[.\s]+$/, '')}. Questions answered before that point were marked; unanswered questions score zero.`, CONTENT)
    doc.text(reasonLines, M, y)
    y += reasonLines.length * 4.6 + 2
  }
  if (!paper.released) {
    doc.setFillColor(244, 236, 216).setDrawColor(226, 211, 172)
    doc.roundedRect(M, y - 4, CONTENT, 9, 1.5, 1.5, 'FD')
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...GOLD)
    text('Correct answers and model answers are added to this paper after the exam session ends.', M + 3, y + 1.6)
    y += 9
  }
  doc.setDrawColor(...LINE).setLineWidth(0.3).line(M, y, W - M, y)
  y += 7

  // ── Questions ──
  for (const item of paper.items) {
    doc.setFont('helvetica', 'bold').setFontSize(10.5)
    const promptLines = wrap(`Q${item.number}.  ${item.prompt}`, TEXT_W)
    ensure(promptLines.length * 5 + 16)
    const startY = y
    doc.setTextColor(...INK)
    doc.text(promptLines, M, y)
    y += promptLines.length * 5
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...MUTED)
    text(`${item.type === 'mcq' ? 'Multiple choice' : 'Subjective'}${item.topic ? `  |  ${item.topic}` : ''}  |  ${item.max} mark${item.max === 1 ? '' : 's'}`, M, y)
    y += 5.5

    // examiner's marks in the right margin
    const full = item.earned >= item.max
    const none = item.earned <= 0
    const markColor = full ? GREEN : none ? RED : GOLD
    doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...markColor)
    text(`${item.earned}/${item.max}`, W - M, startY, { align: 'right' })
    if (item.type === 'mcq') {
      if (item.isCorrect) drawTick(doc, W - M - 22, startY - 1.6, 4, GREEN)
      else drawCross(doc, W - M - 21, startY - 1.4, 3.2, RED)
    }

    if (item.type === 'mcq') {
      if (!item.answer) {
        doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...RED)
        text('Not answered', M + 4, y)
        y += 5
      }
      item.options.forEach((option, index) => {
        const chosen = option === item.answer
        const isKey = item.correct != null && option === item.correct
        const lines = wrap(`(${LETTERS[index] || index + 1})  ${option}`, TEXT_W - 50)
        ensure(lines.length * 4.8 + 2)
        let color = INK
        let note = ''
        if (chosen && item.isCorrect) {
          color = GREEN
          note = 'your answer - correct'
        } else if (chosen) {
          color = RED
          note = 'your answer - wrong'
        } else if (isKey) {
          color = GREEN
          note = 'correct answer'
        }
        doc.setFont('helvetica', chosen || isKey ? 'bold' : 'normal').setFontSize(9.5).setTextColor(...color)
        doc.text(lines, M + 8, y)
        if (chosen || isKey) {
          if (color === GREEN) drawTick(doc, M + 2, y - 1.2, 3.2, GREEN)
          else drawCross(doc, M + 2.2, y - 1.2, 2.6, RED)
          doc.setFont('helvetica', 'italic').setFontSize(8)
          text(note, M + 8 + Math.min(doc.getTextWidth(pdfText(lines[0])), TEXT_W - 48) + 4, y)
        }
        y += lines.length * 4.8
      })
      if (item.explanation) {
        doc.setFont('helvetica', 'italic').setFontSize(8.5).setTextColor(...MUTED)
        const lines = wrap(`Explanation: ${item.explanation}`, TEXT_W - 8)
        ensure(lines.length * 4.4 + 2)
        doc.text(lines, M + 8, y + 1)
        y += lines.length * 4.4 + 1
      }
    } else {
      const block = (label, value, color = INK, italic = false) => {
        if (!value) return
        doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...MUTED)
        ensure(10)
        text(label.toUpperCase(), M + 4, y)
        y += 4.2
        doc.setFont('helvetica', italic ? 'italic' : 'normal').setFontSize(9.5).setTextColor(...color)
        const lines = wrap(value, TEXT_W - 8)
        for (const line of lines) {
          ensure(5)
          text(line, M + 4, y)
          y += 4.6
        }
        y += 1.5
      }
      block('Your answer', item.answer || 'No answer written', item.answer ? INK : RED)
      if (item.similarity != null) {
        doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...MUTED)
        text(`Concept match: ${item.similarity}%`, M + 4, y)
        y += 5
      }
      block('Model answer', item.referenceAnswer, GREEN)
      block('AI-assisted remarks', item.feedback, MUTED, true)
      if (item.matched.length) block('Points covered', item.matched.join('; '), GREEN)
      if (item.missing.length) block('Points missed', item.missing.join('; '), RED)
    }
    y += 3
    doc.setDrawColor(...LINE).setLineWidth(0.2).line(M, y, W - M, y)
    y += 6
  }

  // ── Summary ──
  const sm = paper.summary
  ensure(34)
  doc.setFillColor(...SOFT).setDrawColor(...LINE).setLineWidth(0.3)
  doc.roundedRect(M, y, CONTENT, 26, 2, 2, 'FD')
  doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...INK)
  text('Summary', M + 4, y + 7)
  doc.setFont('helvetica', 'normal').setFontSize(9.5)
  const lines = []
  if (sm.mcqCount) lines.push(`Multiple choice: ${sm.mcqCorrect} of ${sm.mcqCount} correct  -  ${sm.mcqEarned} / ${sm.mcqMax} marks`)
  if (sm.writtenCount) lines.push(`Subjective: ${sm.writtenCount} question${sm.writtenCount === 1 ? '' : 's'}  -  ${sm.writtenEarned} / ${sm.writtenMax} marks`)
  lines.push(`Total: ${e.totalEarned} / ${e.totalMax} marks  (${e.score}%, ${e.grade})`)
  lines.forEach((line, index) => text(line, M + 4, y + 13 + index * 5))
  y += 30

  // ── Footer on every page ──
  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page)
    doc.setDrawColor(...GOLD_LINE).setLineWidth(0.4).line(M, H - 12, W - M, H - 12)
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...MUTED)
    text('RLKG Exams  |  Rashid Latif Khan Group  |  Computer-generated result; subjective answers are marked with AI assistance.', M, H - 7.5)
    text(`Page ${page} of ${pages}`, W - M, H - 7.5, { align: 'right' })
  }

  return doc
}
