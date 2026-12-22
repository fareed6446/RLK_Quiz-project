import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

const tabs = [['lessons', 'Reading'], ['questions', 'Questions'], ['cards', 'Flashcards']]
const countFor = (chapter, kind) => kind === 'lessons' ? chapter.draftLessons + chapter.approvedLessons : kind === 'questions' ? chapter.draftQuestions + chapter.approvedQuestions : chapter.draftCards + chapter.approvedCards
const pages = row => (row.sourceRefs || []).map(ref => `${ref.pageStart}${ref.pageEnd > ref.pageStart ? `–${ref.pageEnd}` : ''}`).join(', ')

function ReviewItem({ item, kind, busy, review }) {
  const title = kind === 'lessons' ? item.claimEvidence?.[0]?.text || item.body?.slice(0, 110) || 'Reading draft' : kind === 'questions' ? item.prompt : item.front
  return <details className="book-review-item"><summary><span>{title}</span><small className={`book-review-state ${item.status === 'APPROVED' ? 'is-approved' : ''}`}>{item.status === 'DRAFT' ? 'Needs review' : item.status.toLowerCase()}</small></summary><div className="book-review-item-body">
    {kind === 'lessons' && <>{item.claimEvidence?.length ? item.claimEvidence.map((claim, index) => <div key={index} className="book-review-claim"><strong>{claim.kind?.replaceAll('_', ' ')}</strong><p>{claim.text}</p><small>Source evidence: “{claim.evidence}”</small></div>) : <p>{item.body}</p>}</>}
    {kind === 'questions' && <><p>{item.prompt}</p><ol>{(item.options || []).map(option => <li key={option.id}>{option.text}{option.id === item.correctOptionId && <strong> · Correct</strong>}</li>)}</ol>{item.explanation && <p><strong>Explanation:</strong> {item.explanation}</p>}{item.evidence && <p><strong>Source evidence:</strong> “{item.evidence}”</p>}</>}
    {kind === 'cards' && <><p><strong>Front:</strong> {item.front}</p><p><strong>Back:</strong> {item.back}</p>{item.evidence && <p><strong>Source evidence:</strong> “{item.evidence}”</p>}</>}
    <p className="book-review-pages">PDF pages: {pages(item) || 'No source pages'}</p>
    {item.status === 'DRAFT' && <div className="book-review-actions"><Button className="sm" disabled={busy} onClick={() => review(item, kind, 'APPROVE')}>Approve</Button><Button className="secondary sm" disabled={busy} onClick={() => review(item, kind, 'REJECT')}>Reject</Button></div>}
  </div></details>
}

export function BookReviewWorkspace({ book, questions, cards, busy, action, onAdvanced, mainCanPublish = false }) {
  const [summary, setSummary] = useState(null)
  const [curriculum, setCurriculum] = useState(null)
  const [chapterId, setChapterId] = useState('')
  const [lessonRows, setLessonRows] = useState([])
  const [loadingChapter, setLoadingChapter] = useState(false)
  const [tab, setTab] = useState('lessons')
  const [error, setError] = useState('')
  const [batchResult, setBatchResult] = useState(null)
  const loadSummary = async () => {
    const [nextSummary, nextCurriculum] = await Promise.all([
      learningApi.staff(`/books/${book.id}/review-summary`),
      learningApi.staff(`/books/${book.id}/curriculum`).catch(() => null),
    ])
    setSummary(nextSummary); setCurriculum(nextCurriculum)
    setChapterId(current => nextSummary.chapters.some(row => row.id === current) ? current : nextSummary.chapters[0]?.id || '')
  }
  const loadChapter = async id => {
    if (!id) return setLessonRows([])
    setLoadingChapter(true)
    try { const row = await learningApi.staff(`/nodes/${id}/content`); setLessonRows(row.resources || []) }
    catch (failure) { setError(failure.message) }
    finally { setLoadingChapter(false) }
  }
  useEffect(() => { setSummary(null); setChapterId(''); loadSummary().catch(failure => setError(failure.message)) }, [book.id])
  useEffect(() => { setLessonRows([]); loadChapter(chapterId) }, [book.id, chapterId])
  const run = async (fn, message) => {
    const result = await action(fn, message, true)
    if (result) { await loadSummary(); await loadChapter(chapterId) }
  }
  const review = (item, kind, decision) => {
    const route = kind === 'lessons' ? 'resources' : kind === 'questions' ? 'questions' : 'flashcards'
    run(() => learningApi.staff(`/${route}/${item.id}/review`, 'POST', { decision }), `${kind === 'lessons' ? 'Reading' : kind === 'questions' ? 'Question' : 'Flashcard'} ${decision === 'APPROVE' ? 'approved' : 'rejected'}.`)
  }
  const approveBatch = async (scope, selectedChapter) => {
    const count = scope === 'BOOK' ? pending : selectedChapter.draftLessons + selectedChapter.draftQuestions + selectedChapter.draftCards
    const label = scope === 'BOOK' ? 'the whole book' : selectedChapter.title
    if (!window.confirm(`Approve ${count} drafts in ${label}? Each item will be checked against its PDF source. Items without valid evidence will remain in review. Publishing is a separate step.`)) return
    setBatchResult(null); setError('')
    const result = await action(() => learningApi.staff(`/books/${book.id}/review-batch`, 'POST', { scope, ...(selectedChapter ? { nodeId: selectedChapter.id } : {}) }), 'Bulk review complete.', true)
    if (result) { setBatchResult(result); await loadSummary(); await loadChapter(chapterId) }
  }
  if (!summary) return <section className="card card-padded" role="status">Loading book review…{error && <p role="alert">{error}</p>}</section>
  const chapter = summary.chapters.find(row => row.id === chapterId)
  const items = tab === 'lessons' ? lessonRows : tab === 'questions' ? questions.filter(row => row.nodeId === chapterId) : cards.filter(row => row.nodeId === chapterId)
  const pending = summary.totals.draftLessons + summary.totals.draftQuestions + summary.totals.draftCards
  const curriculumReady = curriculum?.status === 'APPROVED'
  const canPublish = summary.version.status === 'DRAFT' && summary.readiness.ready && curriculumReady
  const names = new Map(summary.chapters.map(row => [row.id, row.title]))
  return <div className="book-review-workspace">
    <section className="card card-padded book-review-intro"><div><p className="eyebrow">BOOK REVIEW · VERSION {summary.version.number}</p><h2>{book.title}</h2><p>The PDF has been processed. Check a sample of the source evidence, then approve a chapter or all source-validated drafts at once. The weekly plan and publishing are separate steps.</p><div className="book-review-actions"><Button disabled={busy || !pending || summary.version.status !== 'DRAFT'} onClick={() => approveBatch('BOOK')}>Approve all book drafts</Button></div></div><span className="book-review-badge">{summary.version.status === 'PUBLISHED' ? 'Published' : `${pending} drafts to review`}</span></section>
    {batchResult && <section className="card card-padded book-review-result" role="status"><strong>Bulk review complete</strong><p>Approved {batchResult.approved.lessons} readings, {batchResult.approved.questions} questions, and {batchResult.approved.flashcards} flashcards.</p>{batchResult.skipped.length > 0 && <><p>{batchResult.skipped.length} items still need attention. Fix their source evidence before publishing.</p><ul>{batchResult.skipped.slice(0, 8).map(row => <li key={row.id}><button type="button" onClick={() => { setChapterId(row.nodeId); setTab(row.kind === 'flashcards' ? 'cards' : row.kind) }}>{names.get(row.nodeId) || 'Chapter'} · {row.kind.slice(0, -1)}: {row.reason}</button></li>)}</ul>{batchResult.skipped.length > 8 && <small>Showing the first 8 items.</small>}</>}</section>}
    <section className="book-review-stats" aria-label="Review progress"><div><strong>{summary.totals.chapters}</strong><span>Chapters</span></div><div><strong>{summary.totals.approvedLessons} / {summary.totals.approvedLessons + summary.totals.draftLessons}</strong><span>Readings approved</span></div><div><strong>{summary.totals.approvedQuestions} / {summary.totals.approvedQuestions + summary.totals.draftQuestions}</strong><span>Questions approved</span></div><div><strong>{summary.totals.approvedCards} / {summary.totals.approvedCards + summary.totals.draftCards}</strong><span>Flashcards approved</span></div></section>
    <div className="book-review-layout"><aside className="card card-padded book-review-chapters"><h3>Chapters</h3><p>Select a chapter to review its materials.</p><div>{summary.chapters.map((row, index) => <button key={row.id} type="button" className={row.id === chapterId ? 'is-selected' : ''} onClick={() => { setChapterId(row.id); setTab('lessons') }}><span>{index + 1}. {row.title}</span><small>{row.weekNumber ? `Week ${row.weekNumber} · ` : ''}{row.draftLessons + row.draftQuestions + row.draftCards} drafts</small></button>)}</div></aside>
      <section className="card card-padded book-review-content"><div className="book-review-content-head"><div><p className="eyebrow">CHAPTER REVIEW</p><h3>{chapter?.title || 'Choose a chapter'}</h3></div>{chapter?.weekNumber && <span>Week {chapter.weekNumber}</span>}</div>
        {chapter && <div className="book-review-actions book-review-chapter-action"><Button className="secondary sm" disabled={busy || !chapter.draftLessons && !chapter.draftQuestions && !chapter.draftCards || summary.version.status !== 'DRAFT'} onClick={() => approveBatch('CHAPTER', chapter)}>Approve chapter drafts</Button><small>{chapter.draftLessons + chapter.draftQuestions + chapter.draftCards} remaining</small></div>}
        {chapter && <><nav className="book-review-tabs" aria-label="Material type">{tabs.map(([key, label]) => <button key={key} type="button" className={tab === key ? 'is-selected' : ''} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label} <span>{countFor(chapter, key)}</span></button>)}</nav>{loadingChapter && tab === 'lessons' ? <p role="status">Loading reading drafts…</p> : items.length ? <div className="book-review-items">{items.map(item => <ReviewItem key={item.id} item={item} kind={tab} busy={busy} review={review} />)}</div> : <p>No {tabs.find(([key]) => key === tab)?.[1].toLowerCase()} for this chapter.</p>}</>}
      </section></div>
    <section className="card card-padded book-review-finalize"><p className="eyebrow">FINAL STEP</p><h3>Plan and publish</h3><p>{summary.readiness.ready ? 'The generated learning pack meets the chapter requirements.' : `${summary.readiness.blockerCount} publication checks remain. ${summary.readiness.firstBlocker || ''}`}</p>
      <details><summary>Review the {curriculum?.weeks?.length ? `${curriculum.weeks.length}-week` : 'weekly'} plan · {curriculum?.status || 'Not prepared'}</summary>{curriculum?.weeks?.map(week => <div key={week.number} className="book-review-week"><strong>Week {week.number} · {week.kind === 'LEARN' ? 'Learning' : week.kind === 'REVISION' ? 'Revision' : 'Final assessment'}</strong><span>{week.assignments.map(row => names.get(row.nodeId)).filter(Boolean).filter((name, index, all) => all.indexOf(name) === index).join(', ') || (week.kind === 'FINAL' ? 'Book and subject assessments' : 'No chapters assigned')}</span></div>)}{curriculum?.status === 'DRAFT' && <Button disabled={busy || curriculum.coverage?.percent !== 100} onClick={() => run(() => learningApi.staff(`/books/${book.id}/curriculum/review`, 'POST', { revision: curriculum.revision }), 'Curriculum approved.')}>Approve weekly plan</Button>}</details>
      <div className="book-review-actions">{mainCanPublish && <Button disabled={busy || !canPublish} onClick={() => { if (window.confirm('Publish the reviewed book to learners?')) run(() => learningApi.staff(`/books/${book.id}/publish`, 'POST', {}), 'Book published.') }}>Publish book</Button>}<Button className="secondary" onClick={onAdvanced}>Advanced book tools</Button></div>
      {mainCanPublish && !canPublish && summary.version.status === 'DRAFT' && <small>Publishing becomes available after chapter requirements and the weekly plan are approved.</small>}
    </section>
    {error && <p role="alert">{error}</p>}
  </div>
}
