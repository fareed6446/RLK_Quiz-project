import { useEffect, useRef, useState } from 'react'
import { api, learningApi, setAuthToken, setLearningUnauthorizedHandler, getAuthToken } from '../lib/api'
import { Button } from './Shared'
import { Icon } from './Icons'
import { LearningBrand } from './Brand'
import { groupLearningNodes } from '../lib/learningWeeks'
import { persistWrittenDrafts } from '../lib/learningWrittenAnswers'
import { parseStudentLearningPath, studentLearningUrl } from '../lib/learningPortalRoutes'
import { StudentLearningNavigation } from './LearningPortalNavigation'
import { StudentLearningDashboard } from './StudentLearningDashboard'
import { ChapterText } from './ChapterText'

const Field = ({ label, ...props }) => <label className="learning-field"><span>{label}</span><input {...props} /></label>
const Message = ({ error, notice }) => (error || notice) && <p role={error ? 'alert' : 'status'} className={`notice-banner ${error ? 'error' : ''}`}>{error || notice}</p>

function PersonalNote({ note, busy, run, refresh }) {
  const [body, setBody] = useState(note.body)
  return <div className="card card-padded learning-item"><label className="learning-field"><span>Note text {note.archived ? '(archived lesson)' : ''}</span><textarea value={body} onChange={event => setBody(event.target.value)} /></label><small>Page {note.page}</small> <Button className="secondary sm" disabled={busy || !body.trim()} onClick={() => run(async () => { await learningApi.student(`/notes/${note.id}`, 'PATCH', { body }); await refresh() })}>Save changes</Button> <Button className="danger sm" disabled={busy} onClick={() => run(async () => { await learningApi.student(`/notes/${note.id}`, 'DELETE'); await refresh() })}>Delete</Button></div>
}

export function StudentLearning() {
  const writtenDrafts = useRef({})
  const writtenSaveQueue = useRef(Promise.resolve())
  const [route, setRoute] = useState(() => parseStudentLearningPath(window.location.pathname) || { page: 'dashboard' })
  const [routeLoading, setRouteLoading] = useState(false)
  const [user, setUser] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [sessionLoading, setSessionLoading] = useState(() => Boolean(learningApi.token() || getAuthToken()))
  const [notice, setNotice] = useState('')
  const [books, setBooks] = useState([])
  const [book, setBook] = useState(null)
  const [lesson, setLesson] = useState(null)
  const [blueprints, setBlueprints] = useState([])
  const [attempt, setAttempt] = useState(null)
  const [attemptHistory, setAttemptHistory] = useState([])
  const [quizContinuation, setQuizContinuation] = useState(null)
  const [readerTopicStep, setReaderTopicStep] = useState(0)
  const [result, setResult] = useState(null)
  const [progress, setProgress] = useState(null)
  const [plan, setPlan] = useState(null)
  const [revision, setRevision] = useState({ due: [], upcoming: [] })
  const [cards, setCards] = useState([])
  const [revealed, setRevealed] = useState({})
  const [notes, setNotes] = useState([])
  const [bookmarks, setBookmarks] = useState([])
  const [noteText, setNoteText] = useState('')
  const [tutorQuestion, setTutorQuestion] = useState('')
  const [tutorReply, setTutorReply] = useState(null)
  const section = ['book', 'topic'].includes(route.page) ? 'reader' : route.page
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sourceUrl, setSourceUrl] = useState('')
  const [openedAt, setOpenedAt] = useState(Date.now())
  const navigate = (page, bookId, nodeId) => {
    const url = studentLearningUrl(page, bookId, nodeId)
    if (window.location.pathname !== url) window.history.pushState({ learningPage: page }, '', url)
    setRoute(parseStudentLearningPath(url))
    window.scrollTo(0, 0)
  }
  const setSection = page => navigate(page)
  useEffect(() => {
    const onBack = () => setRoute(parseStudentLearningPath(window.location.pathname) || { page: 'dashboard' })
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
  useEffect(() => { document.title = `${({ dashboard: 'My learning', library: 'My library', book: 'Book reader', topic: 'Lesson reader', practice: 'Practice', plan: 'Study plan', revision: 'Revision', flashcards: 'Flashcards', notes: 'Notes', progress: 'Progress', account: 'My account' })[route.page] || 'Learning page'} — RLKG` }, [route.page])
  const load = async () => {
    const token = learningApi.token()
    const [me, library, assessments, summary, schedule, due, personalNotes, savedBookmarks, history] = await Promise.all([learningApi.student('/auth/me'), learningApi.student('/books?limit=100'), learningApi.student('/blueprints'), learningApi.student('/progress'), learningApi.student('/study-plan'), learningApi.student('/revision'), learningApi.student('/notes'), learningApi.student('/bookmarks'), learningApi.student('/practice')])
    if (!token || token !== learningApi.token()) return
    setUser(me); setBooks(library.items); setBlueprints(assessments); setProgress(summary); setPlan(schedule); setRevision(due); setNotes(personalNotes); setBookmarks(savedBookmarks); setAttemptHistory(history)
  }
  const loadDueCards = async () => (await Promise.all(books.map(row => learningApi.student(`/flashcards?bookId=${encodeURIComponent(row.id)}`)))).flat()
  useEffect(() => {
    setLearningUnauthorizedHandler(() => {
      setUser(null); setBooks([]); setBook(null); setLesson(null); setBlueprints([]); setAttempt(null); setProgress(null); setPlan(null); setSessionLoading(false)
      setError('Your learning session has expired. Please sign in again.')
    })
    if (learningApi.token()) load().catch(error => { if (learningApi.token()) setError(error.message) }).finally(() => setSessionLoading(false))
    else if (getAuthToken()) api.authMe().then(() => window.location.assign('/admin/learning')).catch(() => setSessionLoading(false))
    else setSessionLoading(false)
    return () => setLearningUnauthorizedHandler(null)
  }, [])
  const signOut = () => run(async () => {
    try { await learningApi.logout() } catch { /* Clear local session even if the server is unreachable. */ }
    learningApi.setToken(''); setUser(null); setBooks([]); setBook(null); setLesson(null); setBlueprints([]); setAttempt(null); setResult(null); setProgress(null); setPlan(null); setPassword(''); setError(''); setNotice('')
  })
  useEffect(() => {
    if (!user || route.page !== 'flashcards') return
    let active = true
    loadDueCards().then(rows => { if (active) setCards(rows) }).catch(failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [user?.id, route.page, books])
  useEffect(() => {
    if (!user || !route.bookId) return
    let active = true
    setRouteLoading(true); setError('')
    Promise.all([
      learningApi.student(`/books/${encodeURIComponent(route.bookId)}/structure`),
      learningApi.student(`/flashcards?bookId=${encodeURIComponent(route.bookId)}`),
      route.nodeId ? learningApi.student(`/nodes/${encodeURIComponent(route.nodeId)}/content`) : Promise.resolve(null),
    ]).then(([tree, dueCards, content]) => {
      if (!active) return
      if (content && !tree.nodes.some(node => node.id === content.node.id)) throw new Error('This lesson is unavailable in the selected book.')
      setBook(tree); setCards(dueCards); setLesson(content); setOpenedAt(Date.now()); setSourceUrl(''); setTutorReply(null)
    }).catch(failure => { if (active) setError(failure.message) }).finally(() => { if (active) setRouteLoading(false) })
    return () => { active = false }
  }, [user?.id, route.bookId, route.nodeId])
  useEffect(() => () => { if (sourceUrl) URL.revokeObjectURL(sourceUrl.split('#')[0]) }, [sourceUrl])
  const run = async fn => { setBusy(true); setError(''); try { return await fn() } catch (e) { setError(e.message); return null } finally { setBusy(false) } }
  const openBook = bookId => navigate('book', bookId)
  const openLesson = nodeId => {
    setReaderTopicStep(0)
    const bookId = book?.nodes.some(node => node.id === nodeId) ? book.book.id : attemptHistory.find(row => row.id === (result?.id || attempt?.id))?.bookId || plan?.tasks.find(row => row.nodeId === nodeId)?.bookId
    if (bookId) navigate('topic', bookId, nodeId)
    else setError('The book for this lesson is unavailable. Open it from your library.')
  }
  const openBookmark = bookmark => {
    const match = books.find(row => row.activeVersionId === bookmark.versionId)
    if (!match) { setError('This bookmark belongs to an older book version.'); return }
    navigate('topic', match.id, bookmark.nodeId)
  }
  const start = (blueprintId, continuation = null) => run(async () => { const row = await learningApi.student('/practice/start', 'POST', { blueprintId, idempotencyKey: crypto.randomUUID() }); writtenDrafts.current = {}; writtenSaveQueue.current = Promise.resolve(); setQuizContinuation(continuation); setAttempt(row); setAttemptHistory(await learningApi.student('/practice')); setResult(null); setSection('practice') })
  const answer = (itemId, optionId) => run(async () => {
    await writtenSaveQueue.current.catch(() => {})
    const latest = await learningApi.student(`/practice/${attempt.id}`)
    await learningApi.student(`/practice/${attempt.id}/answers`, 'PATCH', { itemId, optionId, revision: latest.revision })
    setAttempt(await learningApi.student(`/practice/${attempt.id}`))
  })
  const saveWritten = (itemId, text) => {
    writtenDrafts.current[itemId] = text
    const save = writtenSaveQueue.current.catch(() => {}).then(async () => {
      const latest = await learningApi.student(`/practice/${attempt.id}`)
      setAttempt(await persistWrittenDrafts(latest, { [itemId]: writtenDrafts.current[itemId] }, learningApi.student))
    })
    writtenSaveQueue.current = save
    save.catch(error => setError(error.message))
  }
  const submit = () => run(async () => {
    await writtenSaveQueue.current.catch(() => {})
    const latest = await learningApi.student(`/practice/${attempt.id}`)
    const ready = await persistWrittenDrafts(latest, writtenDrafts.current, learningApi.student)
    setAttempt(ready)
    await learningApi.student(`/practice/${ready.id}/submit`, 'POST', { revision: ready.revision, idempotencyKey: crypto.randomUUID() })
    setResult(await learningApi.student(`/practice/${ready.id}/result`))
    setAttemptHistory(await learningApi.student('/practice'))
    setProgress(await learningApi.student('/progress'))
    setPlan(await learningApi.student('/study-plan'))
    setRevision(await learningApi.student('/revision'))
  })
  const readerOrder = book ? groupLearningNodes(book.weeks, book.nodes).flatMap(group => group.nodes) : []
  const readerIndex = readerOrder.findIndex(row => row.id === lesson?.node.id)
  if (sessionLoading && !user) return <div className="learning-auth-shell"><div className="learning-auth-card"><LearningBrand /><h1>Restoring your learning session…</h1></div></div>
  if (!user) return <div className="learning-auth-shell"><div className="learning-auth-card"><LearningBrand /><h1>Learning sign-in</h1><p>Students and faculty can use their existing RLKG account.</p><Message error={error} /><form onSubmit={event => { event.preventDefault(); run(async () => { const reply = await learningApi.login({ email, password }); setPassword(''); if (reply.role === 'staff') { setAuthToken(reply.token); window.location.assign('/admin/learning'); return } learningApi.setToken(reply.token); if (!parseStudentLearningPath(window.location.pathname)) { window.location.assign('/study'); return } await load() }) }}><Field label="Email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /><Field label="Password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /><Button type="submit" disabled={busy}>Sign in</Button></form><p><a href="/learning">Browse the public learning library</a></p></div></div>
  return <div className="learning-portal"><a className="rlk-skip" href="#learning-main">Skip to learning content</a><header className="learning-header"><LearningBrand /><details className="learning-profile"><summary aria-label="User profile" title="User profile"><Icon name="user" size={20} /></summary><div className="learning-profile-menu"><div className="learning-profile-identity"><strong>{user.name}</strong><small>{user.email}</small></div><button type="button" onClick={() => { navigate('account'); document.querySelector('.learning-profile')?.removeAttribute('open') }}>My account</button><button type="button" onClick={() => { navigate('dashboard'); document.querySelector('.learning-profile')?.removeAttribute('open') }}>My learning</button><button type="button" disabled={busy} onClick={signOut}>Sign out</button></div></details></header><StudentLearningNavigation page={route.page} onNavigate={setSection} /><main id="learning-main" tabIndex="-1" className="learning-main"><Message error={error} notice={notice} />
    {section === 'account' && <section className="card card-padded"><h1>My account</h1><p>{user.name} · {user.email}</p><h2>Change password</h2><form onSubmit={event => { event.preventDefault(); if (newPassword !== confirmPassword) { setError('New passwords do not match.'); return } run(async () => { const response = await learningApi.changePassword({ currentPassword, newPassword }); learningApi.setToken(response.token); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setNotice('Password changed. Other learning sessions have been signed out.') }) }}><Field label="Current password" type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} required /><Field label="New password" type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={event => setNewPassword(event.target.value)} required /><Field label="Confirm new password" type="password" autoComplete="new-password" minLength={12} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required /><Button type="submit" disabled={busy}>Change password</Button></form></section>}
    {section === 'dashboard' && <StudentLearningDashboard user={user} books={books} progress={progress} plan={plan} revision={revision} onOpenBook={openBook} onOpenTask={task => task.type === 'READ' ? navigate('topic', task.bookId, task.nodeId) : setSection('practice')} onNavigate={setSection} />}
    {section === 'reader' && <nav className="learning-breadcrumb" aria-label="Breadcrumb"><a href={studentLearningUrl('library')} onClick={event => { event.preventDefault(); navigate('library') }}>My library</a><span aria-hidden="true">/</span>{route.nodeId ? <><a href={studentLearningUrl('book', route.bookId)} onClick={event => { event.preventDefault(); navigate('book', route.bookId) }}>{book?.book.title || 'Book'}</a><span aria-hidden="true">/</span><span aria-current="page">{lesson?.node.title || 'Lesson'}</span></> : <span aria-current="page">{book?.book.title || 'Book'}</span>}</nav>}
    {section === 'not-found' && <section className="card card-padded"><h1>Learning page unavailable</h1><p>This address does not match a student learning page.</p><a href="/study">Go to my learning</a></section>}
    {section === 'library' && <><h1>My learning library</h1>{books.length ? books.map(row => <button type="button" className="learning-row" key={row.id} onClick={() => openBook(row.id)}>{row.title}</button>) : <p>No published books are assigned yet.</p>}</>}
    {section === 'reader' && (routeLoading || !book || book.book.id !== route.bookId || (route.nodeId && lesson?.node.id !== route.nodeId)) && !error && <p role="status">Loading book and lessons…</p>}
    {section === 'reader' && !routeLoading && book?.book.id === route.bookId && (!route.nodeId || lesson?.node.id === route.nodeId) && <><h1>{book?.book.title || 'Reader'}</h1>{book ? <div className="learning-reader"><aside className="card card-padded">{groupLearningNodes(book.weeks, book.nodes).map(group => <div key={group.number ?? 'contents'} className="learning-week-group"><h3>{group.number ? `Week ${group.number}: ${group.title}` : group.title}</h3>{group.description && <p>{group.description}</p>}{group.nodes.map(row => <button type="button" className="learning-row" key={row.id} onClick={() => openLesson(row.id)} aria-current={lesson?.node.id === row.id ? 'page' : undefined}>{row.parentId ? '↳ ' : ''}{row.title}</button>)}</div>)}</aside><article className="card card-padded">{lesson ? <>{!lesson.chapterPages?.length && <nav aria-label="Lesson navigation"><Button className="secondary sm" disabled={busy || readerIndex <= 0} onClick={() => openLesson(readerOrder[readerIndex - 1].id)}>Previous topic</Button> <span>{readerIndex + 1} / {readerOrder.length}</span> <Button className="secondary sm" disabled={busy || readerIndex < 0 || readerIndex >= readerOrder.length - 1} onClick={() => openLesson(readerOrder[readerIndex + 1].id)}>Next topic</Button></nav>}<h2>{lesson.node.title}</h2>{lesson.node.objectives?.length > 0 && <p>Objectives: {lesson.node.objectives.join(', ')}</p>}{lesson.resources.map(row => <div key={row.id}>{row.claimEvidence?.length ? row.claimEvidence.map((part, index) => <section key={index} className="learning-lesson-section"><h3>{part.kind.replaceAll('_', ' ')}</h3><p className="learning-text">{part.text}</p></section>) : <p className="learning-text">{row.body}</p>}{row.sourceRefs.map(ref => <p key={ref.sourceId}><Button className="secondary sm" onClick={() => run(async () => { const url = await learningApi.file(ref.sourceId); setSourceUrl(`${url}#page=${ref.pageStart}`) })}>Open source pages {ref.pageStart}–{ref.pageEnd}</Button></p>)}</div>)}<ChapterText key={`${lesson.node.id}-${readerTopicStep}`} pages={lesson.chapterPages} title={lesson.node.title} topicQuizzes={lesson.topicQuizzes} flashcards={lesson.flashcards} completedQuizIds={attemptHistory.filter(row => row.status === 'GRADED').map(row => row.blueprintId)} initialTopicIndex={readerTopicStep} onStartQuiz={(id, topicIndex, totalTopics) => start(id, { bookId: book.book.id, nodeId: topicIndex + 1 < totalTopics ? lesson.node.id : readerOrder[readerIndex + 1]?.id || null, topicIndex: topicIndex + 1 < totalTopics ? topicIndex + 1 : 0, nextChapter: topicIndex + 1 >= totalTopics })} nextChapterHref={readerOrder[readerIndex + 1] ? studentLearningUrl('topic', book.book.id, readerOrder[readerIndex + 1].id) : null} bookHref={studentLearningUrl('book', book.book.id)} onNextChapter={() => readerOrder[readerIndex + 1] ? openLesson(readerOrder[readerIndex + 1].id) : openBook(book.book.id)} />{sourceUrl && <iframe title="Authorized source" src={sourceUrl} className="learning-source" />}<Button disabled={busy} onClick={() => run(async () => { await learningApi.student('/progress', 'POST', { nodeId: lesson.node.id, markRead: true, activeSeconds: Math.min(300, Math.floor((Date.now() - openedAt) / 1000)), eventId: crypto.randomUUID() }); setProgress(await learningApi.student('/progress')); setPlan(await learningApi.student('/study-plan')) })}>Mark read</Button> <Button className="secondary" disabled={busy} onClick={() => run(async () => { await learningApi.student('/bookmarks', 'POST', { nodeId: lesson.node.id, page: 1 }); setBookmarks(await learningApi.student('/bookmarks')) })}>Bookmark</Button><h3>Private note</h3><form onSubmit={event => { event.preventDefault(); run(async () => { await learningApi.student('/notes', 'POST', { nodeId: lesson.node.id, body: noteText }); setNotes(await learningApi.student('/notes')); setNoteText('') }) }}><label className="learning-field"><span>Note text</span><textarea value={noteText} onChange={event => setNoteText(event.target.value)} required /></label><Button type="submit" disabled={busy}>Save note</Button></form><h3>Ask the source grounded tutor</h3><form onSubmit={event => { event.preventDefault(); run(async () => setTutorReply(await learningApi.student('/tutor', 'POST', { nodeId: lesson.node.id, question: tutorQuestion }))) }}><Field label="Question about this lesson" value={tutorQuestion} onChange={event => setTutorQuestion(event.target.value)} required /><Button type="submit" disabled={busy}>Ask tutor</Button></form>{tutorReply && <div role="status"><p>{tutorReply.answer}</p><p>{tutorReply.sources.map(ref => `Source pages ${ref.pageStart}–${ref.pageEnd}`).join(', ')}</p></div>}</> : <p>Choose a lesson from the book structure.</p>}</article></div> : <p>Choose a book from the library.</p>}</>}
    {section === 'practice' && <><h1>Practice and diagnostic</h1>{!attempt && attemptHistory.filter(row => row.status === 'IN_PROGRESS').map(row => <div className="learning-row" key={row.id}>In progress since {new Date(row.startedAt).toLocaleString()} <Button className="secondary sm" disabled={busy} onClick={() => run(async () => { writtenDrafts.current = {}; writtenSaveQueue.current = Promise.resolve(); setAttempt(await learningApi.student(`/practice/${row.id}`)); setResult(null) })}>Resume</Button></div>)}{attempt && !result ? <div className="card card-padded"><p>{attempt.status} · {attempt.items.length} questions</p>{attempt.items.map((item, index) => <fieldset key={item.id} className="learning-question"><legend>{index + 1}. {item.prompt}</legend>{item.type === 'MCQ' ? item.options.map(option => <label key={option.id}><input type="radio" name={item.id} checked={item.answer === option.id} onChange={() => answer(item.id, option.id)} disabled={busy || attempt.status !== 'IN_PROGRESS'} /> {option.text}</label>) : <textarea key={`${attempt.id}-${item.id}`} aria-label={`Answer ${index + 1}`} defaultValue={item.answer || ''} onChange={e => { writtenDrafts.current[item.id] = e.target.value }} onBlur={e => saveWritten(item.id, e.target.value)} disabled={busy || attempt.status !== 'IN_PROGRESS'} />}</fieldset>)}<Button disabled={busy || attempt.status !== 'IN_PROGRESS'} onClick={submit}>Submit answers</Button></div> : result ? <div className="card card-padded"><h2>Result</h2><p>{result.status} · {result.score === null ? 'Waiting for written review' : `${result.score.toFixed(1)}%`}</p>{result.items.map(item => <div className="learning-item" key={item.id}><strong>{item.prompt}</strong><p>{item.earned ?? 'Pending'} / {item.points} points</p><p>{item.explanation}</p><Button className="secondary sm" onClick={() => openLesson(item.nodeId)}>Revise lesson</Button></div>)}{quizContinuation && <Button onClick={() => { setAttempt(null); setResult(null); setReaderTopicStep(quizContinuation.topicIndex); if (quizContinuation.nodeId) navigate('topic', quizContinuation.bookId, quizContinuation.nodeId); else navigate('book', quizContinuation.bookId); setQuizContinuation(null) }}>{quizContinuation.nextChapter ? quizContinuation.nodeId ? 'Continue to next chapter' : 'Back to book' : 'Continue to next topic'}</Button>}<Button onClick={() => { setAttempt(null); setResult(null); setQuizContinuation(null) }}>Choose another assessment</Button></div> : blueprints.length ? blueprints.filter(row => row.assessmentKind !== 'TOPIC_QUIZ').map(row => <div className="learning-row" key={row.id}><strong>{row.title}</strong> · {row.purpose} · {row.questionCount} questions <Button className="secondary sm" disabled={busy} onClick={() => start(row.id)}>Start</Button></div>) : <p>No approved assessments are available yet.</p>}{!attempt && attemptHistory.filter(row => row.status !== 'IN_PROGRESS').slice(0, 5).map(row => <div className="learning-row" key={row.id}>Previous {row.status.toLowerCase()} attempt · {row.score === null ? 'Pending review' : `${row.score.toFixed(1)}%`} <Button className="secondary sm" disabled={busy} onClick={() => run(async () => { setQuizContinuation(null); setResult(await learningApi.student(`/practice/${row.id}/result`)) })}>View result</Button></div>)}</>}
    {section === 'plan' && <><h1>My study plan</h1>{plan && <><p>{plan.today} · {plan.preferences.dailyMinutes} minutes available today</p><form className="learning-pref" onSubmit={event => { event.preventDefault(); const body = Object.fromEntries(new FormData(event.currentTarget)); run(async () => setPlan(await learningApi.student('/study-plan/preferences', 'PATCH', { dailyMinutes: Number(body.dailyMinutes), timezone: body.timezone, targetDate: body.targetDate || null }))) }}><Field label="Daily minutes" name="dailyMinutes" type="number" min="5" max="480" defaultValue={plan.preferences.dailyMinutes} /><Field label="Timezone" name="timezone" defaultValue={plan.preferences.timezone} /><Field label="Target date" name="targetDate" type="date" defaultValue={plan.preferences.targetDate || ''} /><Button type="submit" disabled={busy}>Update plan</Button></form>{plan.tasks.map(task => <div className="learning-row" key={task.id}><strong>{task.title}</strong> · {task.type} · {task.estimatedMinutes} min · {task.reason} · {task.status === 'COMPLETED' ? 'Completed' : task.status === 'SNOOZED' ? `Snoozed until ${task.snoozedUntil}` : task.scheduledToday ? 'Today' : task.scheduledDate ? `Planned ${task.scheduledDate}` : 'Unscheduled'} {task.status === 'OPEN' && <Button className="secondary sm" disabled={busy} onClick={() => run(async () => setPlan(await learningApi.student(`/study-plan/tasks/${encodeURIComponent(task.id)}/complete`, 'POST', {})))}>Complete</Button>} {task.status === 'OPEN' && task.type !== 'REVISION' && task.priority !== 0 && <Button className="secondary sm" disabled={busy} onClick={() => run(async () => setPlan(await learningApi.student(`/study-plan/tasks/${encodeURIComponent(task.id)}/snooze`, 'POST', { until: new Date(Date.parse(`${plan.today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10) })))}>Snooze 1 day</Button>}</div>)}{plan.unmetMinutes > 0 && <p>{plan.unmetMinutes} minutes of work do not fit today.</p>}{plan.preferences.targetDate && <p>{plan.unmetByTargetMinutes ? `${plan.unmetByTargetMinutes} minutes exceed your target date.` : `All open tasks fit by ${plan.preferences.targetDate}.`}</p>}</>}</>}
    {section === 'revision' && <><h1>Revision queue</h1><h2>Due</h2>{revision.due.map(row => <div className="learning-row" key={row.id}>Due {row.dueDate} · {book?.nodes.find(node => node.id === row.nodeId)?.title || row.nodeId}</div>)}{!revision.due.length && <p>No reviews due.</p>}<h2>Upcoming</h2>{revision.upcoming.map(row => <div className="learning-row" key={row.id}>Due {row.dueDate} · {book?.nodes.find(node => node.id === row.nodeId)?.title || row.nodeId}</div>)}</>}
    {section === 'flashcards' && <><h1>Due flashcards</h1>{cards.map(card => <div className="card card-padded learning-item" key={card.id}><h2>{card.front}</h2>{revealed[card.id] ? <><p>{revealed[card.id].back}</p>{[0, 1, 2].map(rating => <Button key={rating} className="secondary sm" disabled={busy} onClick={() => run(async () => { await learningApi.student(`/flashcards/${card.id}/rate`, 'POST', { rating }); setCards(await loadDueCards()) })}>{['Again', 'Hard', 'Easy'][rating]}</Button>)}</> : <Button disabled={busy} onClick={() => run(async () => { const reply = await learningApi.student(`/flashcards/${card.id}/reveal`, 'POST', {}); setRevealed(current => ({ ...current, [card.id]: reply })) })}>Reveal answer</Button>}</div>)}{!cards.length && <p>No flashcards are due across your books.</p>}</>}
    {section === 'notes' && <><h1>My private notes</h1><Button className="secondary sm" disabled={busy || !notes.length} onClick={() => run(() => learningApi.studentDownload('/notes/export', 'learning-notes.txt'))}>Export notes</Button>{notes.map(note => <PersonalNote key={note.id} note={note} busy={busy} run={run} refresh={async () => setNotes(await learningApi.student('/notes'))} />)}{!notes.length && <p>No notes saved yet. Add one in the reader.</p>}<h2>Saved bookmarks</h2>{bookmarks.map(mark => <div className="learning-row" key={mark.id}>Page {mark.page} {mark.archived ? '· Archived lesson' : ''} <Button className="secondary sm" disabled={busy || mark.archived} onClick={() => openBookmark(mark)}>Open lesson</Button> <Button className="danger sm" disabled={busy} onClick={() => run(async () => { await learningApi.student(`/bookmarks/${mark.id}`, 'DELETE'); setBookmarks(await learningApi.student('/bookmarks')) })}>Remove</Button></div>)}{!bookmarks.length && <p>No bookmarks saved yet.</p>}</>}
    {section === 'progress' && <><h1>My progress</h1>{progress && <div className="card card-padded"><p>Read: {progress.readNodes} / {progress.requiredNodes} units ({progress.coveragePercent}%)</p>{progress.books.map(book => <div key={book.bookId}><h2>{book.title}: {book.coveragePercent}% read</h2>{book.weeks.map(week => <p key={week.number}>Week {week.number} {week.title}: {week.readNodes}/{week.requiredNodes} read, {week.assessedNodes} assessed, {week.weakNodes} weak</p>)}</div>)}<p>Assessed: {progress.assessedNodes} / {progress.requiredNodes} units</p><p>Adequate evidence: {progress.adequateEvidenceNodes} / {progress.requiredNodes}</p><p>Weak units: {progress.weakNodes}</p><p>Study time: {Math.round(progress.activeSeconds / 60)} minutes</p><p>Latest practice score: {progress.latestScore === null ? 'Unassessed' : `${progress.latestScore.toFixed(1)}%`}</p></div>}</>}
  </main></div>
}
