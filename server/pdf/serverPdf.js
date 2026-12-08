// Server-side PDF for the result email (same layout as the student's download).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { jsPDF } from 'jspdf'
import { buildPaper, renderResultPdf, resultPdfFileName } from './resultPaper.js'

let logoCache
async function logoDataUrl() {
  if (logoCache !== undefined) return logoCache
  for (const file of ['dist/brand/rlk-logo-gold.png', 'public/brand/rlk-logo-gold.png']) {
    try {
      logoCache = `data:image/png;base64,${(await readFile(path.resolve(file))).toString('base64')}`
      return logoCache
    } catch {
      // try the next location
    }
  }
  logoCache = null
  return null
}

// Correct answers are included only once the exam session has ended (same rule as the screen).
export async function createResultPdf({ quiz, attempt, questionMarks = null }) {
  const released = quiz.status === 'ended'
  const paper = buildPaper({
    questions: quiz.questions || [],
    attempt,
    questionMarks,
    released,
    quizTitle: quiz.title || '',
  })
  const doc = renderResultPdf(jsPDF, paper, await logoDataUrl())
  return { filename: resultPdfFileName(paper), content: Buffer.from(doc.output('arraybuffer')), released }
}
