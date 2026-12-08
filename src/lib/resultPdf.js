// Browser download of the checked-paper PDF. jsPDF loads only when a PDF is requested.
export { buildPaper } from '../../server/pdf/resultPaper.js'

async function loadLogo() {
  try {
    const blob = await (await fetch('/brand/rlk-logo-gold.png')).blob()
    return await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

export async function downloadResultPdf(paper) {
  const [{ jsPDF }, { renderResultPdf, resultPdfFileName }, logo] = await Promise.all([
    import('jspdf'),
    import('../../server/pdf/resultPaper.js'),
    loadLogo(),
  ])
  renderResultPdf(jsPDF, paper, logo).save(resultPdfFileName(paper))
}
