import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

export function BookGeneration({ book, sources, nodes = [], busy, action }) {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const source = sources.find(row => row.status === 'SUCCEEDED' && row.mediaType === 'application/pdf')
  const chapters = nodes.filter(row => row.type === 'CHAPTER' && row.sourceRefs?.some(ref => ref.sourceId === source?.id))
  useEffect(() => {
    if (!book?.draftVersionId) return
    let active = true
    const load = () => learningApi.staff(`/books/${book.id}/generation`).then(row => { if (active) { setStatus(row); setError('') } }).catch(failure => { if (active) setError(failure.message) })
    load()
    const timer = setInterval(load, 4000)
    return () => { active = false; clearInterval(timer) }
  }, [book?.id, book?.draftVersionId])
  if (!book?.draftVersionId) return null
  return <section className="learning-item" aria-label="AI book generation"><h3>AI book learning pack</h3><p>The PDF is processed chapter by chapter. Gemini drafts source-linked lesson claims, flashcards and practice questions. Faculty review them before publication; chapter quizzes and tests are created from approved questions when the draft is published.</p>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status.total ? `${status.needsReview} of ${status.total} chunks ready for review · ${status.running} running · ${status.queued} queued · ${status.failed} failed. ${status.questionDrafts} question drafts and ${status.flashcardDrafts} flashcard drafts.` : 'No chapter generation queued yet.'}</p>}
    {status?.readiness?.required && <div><h4>Publication checklist</h4>{status.readiness.ready ? <p>PDF learning pack is complete. The curriculum and remaining book checks must also pass.</p> : <ul>{status.readiness.blockers.map((blocker, index) => <li key={`${index}-${blocker}`}>{blocker}</li>)}</ul>}</div>}
    {!status?.configured && <p>Gemini is not configured. Set the API key in faculty Settings before starting generation.</p>}
    {!source && <p>Upload and extract a PDF before starting generation.</p>}
    {source && !chapters.length && <p>Review and add the detected chapter outline first. Generation begins automatically after that when Gemini is configured.</p>}
    <Button className="secondary sm" disabled={busy || !source || !chapters.length || !status?.configured} onClick={() => action(() => learningApi.staff(`/books/${book.id}/generation`, 'POST', { sourceId: source.id }), 'Chapter generation queued. Review results as they arrive.', true)}>Generate all chapter drafts</Button>
  </section>
}
