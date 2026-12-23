import { useEffect, useState } from 'react'
import '../learning-academic.css'
import { api, learningApi } from '../lib/api'
import { AdminsView } from './AdminsView'
import { Button } from './Shared'
import { WeekManager } from './WeekManager'
import { CurriculumPlanner } from './CurriculumPlanner'
import { AcademicEditor, BookMetadataEditor } from './LearningMetadataEditors'
import { OutlineSuggestions } from './OutlineSuggestions'
import { BookGeneration } from './BookGeneration'
import { BookIntake, BookIntakeStatus } from './BookIntake'
import { BookReviewWorkspace } from './BookReviewWorkspace'
import { LearningHierarchy } from './LearningHierarchy'
import { StructureOperations } from './StructureOperations'
import { ResourceSplitControl } from './ResourceSplitControl'
import { BlueprintManager } from './BlueprintManager'
import { ProgressCarryEditor } from './ProgressCarryEditor'
import { LearningAnalyticsTrends } from './LearningAnalyticsTrends'
import { parseStaffLearningPath, staffLearningUrl } from '../lib/learningPortalRoutes'
import { StaffLearningNavigation } from './LearningPortalNavigation'
import { LearningOverview } from './LearningOverview'
import { AcademicSpreadsheetImport } from './AcademicSpreadsheetImport'
import { AcademicStructureCards } from './AcademicStructureCards'
import { groupLearningNodes } from '../lib/learningWeeks'

const blank = { name: '', code: '' }
const Field = ({ label, ...props }) => <label className="learning-field"><span>{label}</span><input {...props} /></label>
const Select = ({ label, children, ...props }) => <label className="learning-field"><span>{label}</span><select {...props}>{children}</select></label>
const Option = ({ value, children }) => <option value={value}>{children}</option>
const Message = ({ error, notice }) => (error || notice) && <p role={error ? 'alert' : 'status'} className={`notice-banner ${error ? 'error' : ''}`}>{error || notice}</p>

function NodeEditor({ node, nodes, weeks, sources, busy, save, remove, editable }) {
  const [title, setTitle] = useState(node.title)
  const [objectives, setObjectives] = useState((node.objectives || []).join('\n'))
  const [sortOrder, setSortOrder] = useState(node.sortOrder)
  const [estimatedMinutes, setEstimatedMinutes] = useState(node.estimatedMinutes || 15)
  const [parentId, setParentId] = useState(node.parentId || '')
  const [weekNumber, setWeekNumber] = useState(node.weekNumber ?? '')
  const [sourceUrl, setSourceUrl] = useState('')
  useEffect(() => { setTitle(node.title); setObjectives((node.objectives || []).join('\n')); setSortOrder(node.sortOrder); setEstimatedMinutes(node.estimatedMinutes || 15); setParentId(node.parentId || ''); setWeekNumber(node.weekNumber ?? '') }, [node.id, node.revision])
  useEffect(() => () => { if (sourceUrl) URL.revokeObjectURL(sourceUrl) }, [sourceUrl])
  return <div className="learning-item"><h3>Structure editor</h3><form onSubmit={event => { event.preventDefault(); save(() => learningApi.staff(`/nodes/${node.id}`, 'PATCH', { revision: node.revision, title, objectives: objectives.split('\n').map(value => value.trim()).filter(Boolean), sortOrder: Number(sortOrder), estimatedMinutes: Number(estimatedMinutes), parentId: parentId || null, weekNumber: parentId ? null : (weekNumber === '' ? null : Number(weekNumber)) }), 'Node updated.', true) }}><Field label="Title" value={title} onChange={event => setTitle(event.target.value)} required disabled={!editable} /><Select label="Parent" value={parentId} onChange={event => { setParentId(event.target.value); setSortOrder(1) }} disabled={!editable}><Option value="">Root</Option>{nodes.filter(row => row.id !== node.id).map(row => <Option key={row.id} value={row.id}>{row.title}</Option>)}</Select><Select label="Week" value={parentId ? '' : weekNumber} onChange={event => setWeekNumber(event.target.value)} disabled={!editable || Boolean(parentId)}><Option value="">Unassigned</Option>{weeks.map(week => <Option key={week.number} value={week.number}>Week {week.number}: {week.title}</Option>)}</Select><Field label="Sibling order" type="number" min="1" value={sortOrder} onChange={event => setSortOrder(event.target.value)} disabled={!editable} /><Field label="Estimated minutes" type="number" min="1" max="600" value={estimatedMinutes} onChange={event => setEstimatedMinutes(event.target.value)} disabled={!editable} /><label className="learning-field"><span>Learning objectives, one per line</span><textarea value={objectives} onChange={event => setObjectives(event.target.value)} disabled={!editable} /></label>{editable && <Button type="submit" disabled={busy}>Save node</Button>}</form>{editable && <><Button className="secondary sm" disabled={busy} onClick={() => save(() => learningApi.staff(`/nodes/${node.id}`, 'PATCH', { revision: node.revision, status: node.status === 'HIDDEN' ? 'DRAFT' : 'HIDDEN' }), node.status === 'HIDDEN' ? 'Node shown.' : 'Node hidden.', true)}>{node.status === 'HIDDEN' ? 'Show node' : 'Hide node'}</Button> <Button className="danger sm" disabled={busy} onClick={() => { if (window.confirm(`Delete draft node “${node.title}”?`)) remove() }}>Delete node</Button></>}<h3>Source preview</h3>{sources.map(source => <Button key={source.id} className="secondary sm" onClick={async () => setSourceUrl(await learningApi.file(source.id, false))}>{source.originalName}</Button>)}{sourceUrl && <iframe title="Draft source preview" src={sourceUrl} className="learning-source" />}</div>
}

function ResourceEditor({ resource, busy, save, editable }) {
  const [body, setBody] = useState(resource.body)
  useEffect(() => setBody(resource.body), [resource.id, resource.revision])
  if (!editable || resource.status !== 'DRAFT') return <div className="learning-item"><p>{resource.body}</p><small>{resource.status} · {resource.origin}</small>{resource.evidence && <p className="learning-evidence">Source evidence: “{resource.evidence}”</p>}{resource.claimEvidence?.map((claim, index) => <p className="learning-evidence" key={index}><strong>{claim.kind?.replaceAll('_', ' ')}: {claim.text}</strong><br />Source evidence: “{claim.evidence}”</p>)}</div>
  return <form className="learning-item" onSubmit={event => { event.preventDefault(); save(() => learningApi.staff(`/resources/${resource.id}`, 'PATCH', { revision: resource.revision, body }), 'Lesson updated.', true) }}><label className="learning-field"><span>Draft lesson text</span><textarea value={body} onChange={event => setBody(event.target.value)} required /></label><small>{resource.status} · {resource.origin}</small>{resource.evidence && <p className="learning-evidence">Source evidence: “{resource.evidence}”</p>}{resource.claimEvidence?.map((claim, index) => <p className="learning-evidence" key={index}><strong>{claim.kind?.replaceAll('_', ' ')}: {claim.text}</strong><br />Source evidence: “{claim.evidence}”</p>)}<Button type="submit" disabled={busy}>Save lesson changes</Button><ResourceSplitControl resource={resource} busy={busy} action={save} unsaved={body !== resource.body} /></form>
}

function QuestionEditor({ question, busy, save, editable }) {
  const [prompt, setPrompt] = useState(question.prompt)
  const [explanation, setExplanation] = useState(question.explanation)
  const [options, setOptions] = useState(question.options?.map(option => option.text) || [])
  const [correctOptionId, setCorrectOptionId] = useState(question.correctOptionId || 'o1')
  const [difficulty, setDifficulty] = useState(question.difficulty || 'MEDIUM')
  const [rubric, setRubric] = useState(question.rubric || '')
  if (!editable || question.status !== 'DRAFT') return <div className="learning-item"><p>{question.prompt} · {question.status}</p></div>
  return <form className="learning-item" onSubmit={event => { event.preventDefault(); save(() => learningApi.staff(`/questions/${question.id}`, 'PATCH', { revision: question.revision || 0, prompt, explanation, difficulty, ...(question.type === 'MCQ' ? { options, correctOptionId } : { rubric }) }), 'Question updated.', true) }}><Field label="Draft question" value={prompt} onChange={event => setPrompt(event.target.value)} required />{question.type === 'MCQ' ? <>{options.map((value, index) => <Field key={index} label={`Option ${index + 1}`} value={value} onChange={event => setOptions(current => current.map((item, position) => position === index ? event.target.value : item))} required />)}<Select label="Correct option" value={correctOptionId} onChange={event => setCorrectOptionId(event.target.value)}>{options.map((_, index) => <Option key={index} value={`o${index + 1}`}>Option {index + 1}</Option>)}</Select></> : <label className="learning-field"><span>Scoring rubric</span><textarea value={rubric} onChange={event => setRubric(event.target.value)} required /></label>}<Select label="Difficulty" value={difficulty} onChange={event => setDifficulty(event.target.value)}><Option value="EASY">Easy</Option><Option value="MEDIUM">Medium</Option><Option value="HARD">Hard</Option></Select><label className="learning-field"><span>Explanation</span><textarea value={explanation} onChange={event => setExplanation(event.target.value)} required /></label><Button type="submit" disabled={busy}>Save question changes</Button></form>
}

function WrittenReview({ attempt, item, busy, grade }) {
  const [earned, setEarned] = useState('')
  const [comment, setComment] = useState('')
  return <form className="learning-item" onSubmit={event => { event.preventDefault(); grade({ attemptId: attempt.id, revision: attempt.revision, itemId: item.id, earned: Number(earned), comment }) }}><h3>{attempt.student.name}: {item.prompt}</h3><p>Answer: {item.answer || 'No answer'}</p><p>Approved rubric: {item.rubric}</p><Field label={`Points earned (0–${item.points})`} type="number" min="0" max={item.points} step="0.1" value={earned} onChange={event => setEarned(event.target.value)} required /><Field label="Review comment" value={comment} onChange={event => setComment(event.target.value)} required /><Button type="submit" disabled={busy}>Finalize written grade</Button></form>
}

export function StaffLearning({ adminUser }) {
  const isMain = adminUser?.role === 'main'
  const isHod = adminUser?.role === 'hod'
  const isTeacher = adminUser?.role === 'teacher'
  const initialRoute = parseStaffLearningPath(window.location.pathname) || { page: 'overview' }
  const [tab, setTabState] = useState(initialRoute.page)
  const [data, setData] = useState({ departments: [], admins: [], programs: [], cohorts: [], subjects: [], books: [], students: [], blueprints: [], reviewers: [], assignments: [], pending: [], analytics: { students: [] } })
  const [selectedBook, setSelectedBook] = useState(initialRoute.bookId || '')
  const [structure, setStructure] = useState(null)
  const [versions, setVersions] = useState([])
  const [sources, setSources] = useState([])
  const [questions, setQuestions] = useState([])
  const [cards, setCards] = useState([])
  const [enrollments, setEnrollments] = useState([])
  const [selectedNode, setSelectedNode] = useState('')
  const [resources, setResources] = useState([])
  const [jobs, setJobs] = useState([])
  const [form, setForm] = useState({ ...blank })
  const [busy, setBusy] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const setTab = (target, bookId = selectedBook) => {
    const page = target === 'edit' && !bookId ? 'content' : target
    const url = staffLearningUrl(page, bookId)
    if (window.location.pathname !== url) window.history.pushState({ learningPage: page }, '', url)
    if (bookId && bookId !== selectedBook) { setSelectedBook(bookId); setShowAdvanced(false) }
    setTabState(page)
    setNotice(''); setError('')
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const onBack = () => {
      const route = parseStaffLearningPath(window.location.pathname)
      if (!route) return
      setTabState(route.page)
      setSelectedBook(route.bookId || '')
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
  useEffect(() => { document.title = `${tabs.find(([key]) => key === tab)?.[1] || 'Learning Management'} — RLKG Learning Management` }, [tab])
  const [analyticsCohort, setAnalyticsCohort] = useState('')
  const refresh = async () => {
    const booksRequest = learningApi.staff('/books?limit=100').then(books => {
      setData(current => ({ ...current, books: books.items }))
      return books
    })
    const [departments, admins, programs, cohorts, subjects, books, students, blueprints, analytics, reviewers, assignments, pending] = await Promise.all([
      learningApi.staff('/departments'), isMain ? api.listAdmins() : Promise.resolve([]), learningApi.staff('/programs'), learningApi.staff('/cohorts'), learningApi.staff('/subjects'), booksRequest, learningApi.staff('/students'), learningApi.staff('/blueprints'), learningApi.staff(`/analytics${analyticsCohort ? `?cohortId=${encodeURIComponent(analyticsCohort)}` : ''}`), isMain ? learningApi.staff('/reviewers') : Promise.resolve([]), learningApi.staff('/assignments'), learningApi.staff('/practice/pending'),
    ])
    setData({ departments, admins, programs, cohorts, subjects, books: books.items, students, blueprints, analytics, reviewers, assignments, pending })
  }
  const refreshBook = async bookId => {
    if (!bookId) return
    const [tree, versionRows, sourceRows, questionRows, cardRows, enrolled] = await Promise.all([
      learningApi.staff(`/books/${bookId}/structure`), learningApi.staff(`/books/${bookId}/versions`), learningApi.staff(`/books/${bookId}/sources`), learningApi.staff(`/books/${bookId}/questions`), learningApi.staff(`/flashcards?bookId=${bookId}`), learningApi.staff(`/enrollments?bookId=${bookId}`),
    ])
    setStructure(tree); setVersions(versionRows); setSources(sourceRows); setQuestions(questionRows); setCards(cardRows); setEnrollments(enrolled)
  }
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [])
  useEffect(() => {
    if (!['edit', 'access', 'assessments'].includes(tab)) return
    refreshBook(selectedBook).catch(e => setError(e.message))
  }, [selectedBook, tab])
  useEffect(() => {
    if (!selectedNode) { setResources([]); return }
    learningApi.staff(`/nodes/${selectedNode}/content`).then(result => setResources(result.resources)).catch(e => setError(e.message))
  }, [selectedNode, structure])
  useEffect(() => {
    if (!jobs.some(job => !['SUCCEEDED', 'NEEDS_REVIEW', 'FAILED'].includes(job.status))) return
    const timer = setInterval(async () => {
      try {
        const latest = await Promise.all(jobs.map(job => learningApi.staff(`/jobs/${job.id}`)))
        setJobs(latest); await refreshBook(selectedBook)
      } catch (e) { setError(e.message) }
    }, 3000)
    return () => clearInterval(timer)
  }, [jobs, selectedBook])
  const action = async (fn, message, reloadBook = false) => {
    setBusy(true); setError(''); setNotice('')
    try { const result = await fn(); setNotice(message); await refresh(); if (reloadBook) await refreshBook(selectedBook); return result }
    catch (e) { setError(e.message); return null }
    finally { setBusy(false) }
  }
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  const book = data.books.find(row => row.id === selectedBook)
  const version = structure?.version
  const node = structure?.nodes.find(row => row.id === selectedNode)
  const source = sources.find(row => row.status === 'SUCCEEDED')
  const tabs = [['overview', 'Overview'], ['curriculum', 'Academic structure'], ['team', 'Staff accounts'], ['books', 'Book library'], ['content', 'Content and questions'], ['edit', 'Content and questions'], ['access', 'Enrollment'], ['assessments', 'Assessments'], ['reviews', 'Written reviews'], ['analytics', 'Reporting']]
  return <div className="learning-admin"><aside className="learning-admin-sidebar"><div className="learning-admin-sidebar-title"><span>RLKG</span><strong>Learning workspace</strong><small>{adminUser?.role === 'main' ? 'Main administrator' : isHod ? 'Head of Department' : isTeacher ? 'Teacher' : 'Faculty'}</small></div><StaffLearningNavigation page={tab} bookId={selectedBook} onNavigate={setTab} canManageTeam={isMain} /><div className="learning-admin-sidebar-footer"><span>Signed in as</span><strong>{adminUser?.name}</strong></div></aside><div className="learning-admin-content">
    <div className="page-head"><p className="eyebrow">Learning Management</p><h1>{tab === 'edit' && book?.intakeJobId ? 'Review book' : tab === 'overview' ? 'Learning Management' : tabs.find(([key]) => key === tab)?.[1] || 'Learning page'}</h1><p>{tab === 'edit' && book?.intakeJobId ? 'Review generated content chapter by chapter before publishing.' : 'Manage programs, books, assessments, and learner progress.'}</p></div>
    {tab === 'edit' && <nav className="learning-breadcrumb" aria-label="Breadcrumb"><a href={staffLearningUrl('books')} onClick={event => { event.preventDefault(); setTab('books') }}>Book library</a><span aria-hidden="true">/</span><span aria-current="page">{data.books.find(row => row.id === selectedBook)?.title || 'Book editor'}</span></nav>}
    <Message error={error} notice={notice} />
    {tab === 'not-found' && <section className="card card-padded"><h2>Learning page unavailable</h2><p>This address does not match a Learning Management page.</p><a href={staffLearningUrl()}>Open Learning Management</a></section>}
    {tab === 'overview' && <LearningOverview data={data} isMain={isMain} onNavigate={setTab} />}
    {tab === 'team' && (isMain ? <AdminsView adminUser={adminUser} learningMode /> : <section className="card card-padded"><h2>Staff accounts</h2><p>Only the main administrator can manage staff accounts.</p></section>)}
    {tab === 'curriculum' && <div className={`learning-academic${isHod ? ' learning-academic--hod' : ''}`}>
    {(isMain || isHod) && <AcademicStructureCards data={data} isMain={isMain} busy={busy} action={action} error={error} />}
    {(isMain || isHod) && <AcademicSpreadsheetImport onApplied={refresh} />}
    {tab === 'curriculum' && isTeacher && <section className="card card-padded"><h2>Available programs</h2>{data.programs.length ? data.programs.map(row => <p key={row.id}>{row.name} · {row.code}</p>) : <p>No programs are available in your department yet. Ask your HOD to create one.</p>}</section>}
    {tab === 'curriculum' && !isMain && !isHod && !isTeacher && <section className="card card-padded"><h2>Assigned subjects</h2>{data.subjects.length ? data.subjects.map(row => <p key={row.id}>{row.name}</p>) : <p>No subjects assigned yet. Ask the main administrator for access.</p>}</section>}
    {tab === 'curriculum' && isMain && <details className="learning-academic-advanced"><summary>Advanced: cohorts, subjects and reviewer assignments</summary><div className="learning-grid">
      <section className="card card-padded"><h2>Cohorts</h2>{data.cohorts.length ? data.cohorts.map(row => <AcademicEditor key={row.id} kind="cohorts" row={row} programs={data.programs} busy={busy} action={action} />) : <p>No cohorts yet.</p>}
        <form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff('/cohorts', 'POST', form), 'Cohort saved.') }}>
          <Select label="Program" value={form.programId || ''} onChange={e => set('programId', e.target.value)} required><Option value="">Choose program</Option>{data.programs.map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select>
          {['name', 'code', 'department', 'session', 'semester', 'section'].map(key => <Field key={key} label={key} value={form[key] || ''} onChange={e => set(key, e.target.value)} required={key !== 'section'} />)}<Button type="submit" disabled={busy}>Add cohort</Button>
        </form></section>
      <section className="card card-padded"><h2>Subjects</h2>{data.subjects.length ? data.subjects.map(row => <AcademicEditor key={row.id} kind="subjects" row={row} busy={busy} action={action} />) : <p>No subjects yet.</p>}
        <form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff('/subjects', 'POST', { cohortId: form.cohortId, name: form.name, code: form.code }), 'Subject saved.') }}>
          <Select label="Cohort" value={form.cohortId || ''} onChange={e => set('cohortId', e.target.value)} required><Option value="">Choose cohort</Option>{data.cohorts.map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select>
          <Field label="Subject name" value={form.name || ''} onChange={e => set('name', e.target.value)} required /><Field label="Subject code" value={form.code || ''} onChange={e => set('code', e.target.value)} required /><Button type="submit" disabled={busy}>Add subject</Button>
        </form></section>
      <section className="card card-padded"><h2>Reviewer assignments</h2>{data.assignments.filter(row => row.active).map(row => <p key={row.id}>{data.reviewers.find(admin => admin.id === row.adminId)?.name || row.adminId} · {data.subjects.find(subject => subject.id === row.subjectId)?.name || row.subjectId} <Button className="danger sm" disabled={busy} onClick={() => action(() => learningApi.staff(`/assignments/${row.id}`, 'DELETE'), 'Assignment removed.')}>Remove</Button></p>)}<form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff('/assignments', 'POST', { adminId: form.reviewerId, subjectId: form.assignmentSubjectId }), 'Reviewer assigned.') }}><Select label="Department reviewer" value={form.reviewerId || ''} onChange={event => set('reviewerId', event.target.value)} required><Option value="">Choose reviewer</Option>{data.reviewers.map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select><Select label="Subject" value={form.assignmentSubjectId || ''} onChange={event => set('assignmentSubjectId', event.target.value)} required><Option value="">Choose subject</Option>{data.subjects.map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select><Button type="submit" disabled={busy}>Assign reviewer</Button></form></section>
    </div></details>}
    </div>}
    {tab === 'content' && <section className="card card-padded learning-content-library"><h2>Choose a book to review</h2><p>Open a book to review its reading, questions and flashcards.</p>{data.books.length ? <div className="learning-content-book-list">{data.books.map(row => <button className="learning-content-book" key={row.id} type="button" onClick={() => setTab('edit', row.id)}><span><strong>{row.title}</strong><small>{row.archived ? 'Archived' : row.draftVersionId ? 'Draft in review' : row.unpublished ? 'Unpublished' : row.activeVersionId ? 'Published' : 'Draft'}</small></span><span aria-hidden="true">→</span></button>)}</div> : <p>No books are available for review yet. Upload a book from the Book library.</p>}</section>}
    {tab === 'books' && <div className="learning-grid"><section className="card card-padded"><h2>Published books</h2><p>These books are visible in the public learning library.</p>{data.books.filter(row => row.activeVersionId && !row.archived && !row.unpublished).length ? data.books.filter(row => row.activeVersionId && !row.archived && !row.unpublished).map(row => <div className="learning-item" key={row.id}><h3>{row.title}</h3><p>Published{row.draftVersionId ? ' · New draft in review' : ''}</p><div className="book-review-actions"><a href={`/learning/books/${row.id}`} target="_blank" rel="noreferrer">View public book</a><Button className="secondary sm" onClick={() => setTab('edit', row.id)}>Open book</Button>{isMain && <Button className="danger sm" disabled={busy} onClick={() => { if (window.confirm(`Unpublish “${row.title}”? Learners will lose access until a reviewed draft is published again.`)) action(() => learningApi.staff(`/books/${row.id}/unpublish`, 'POST', {}), 'Book unpublished.') }}>Unpublish</Button>}</div></div>) : <p>No published books yet.</p>}<h2>Drafts and unpublished books</h2>{data.books.filter(row => !row.activeVersionId || row.archived || row.unpublished).length ? data.books.filter(row => !row.activeVersionId || row.archived || row.unpublished).map(row => row.unpublished ? <div className="learning-item" key={row.id}><h3>{row.title}</h3><p>Unpublished · hidden from learners</p><div className="book-review-actions"><Button className="secondary sm" onClick={() => setTab('edit', row.id)}>Open book</Button>{isMain && <Button disabled={busy} onClick={() => action(() => learningApi.staff(`/books/${row.id}/republish`, 'POST', {}), 'Book published again.')}>Publish again</Button>}</div></div> : row.intakeJobId ? <BookIntakeStatus key={row.id} book={row} onReview={bookId => setTab('edit', bookId)} /> : <button className="learning-row" key={row.id} type="button" onClick={() => setTab('edit', row.id)}>{row.title} · {row.archived ? 'Archived' : row.unpublished ? 'Unpublished' : 'Draft'} · Open faculty review</button>) : <p>No drafts or unpublished books.</p>}</section>
      {(isMain || isTeacher) && <BookIntake programs={data.programs} busy={busy} onCreated={async () => { await refresh(); setNotice('PDF uploaded. The background pipeline is running; progress appears in the book list.') }} />}</div>}
    {(['access', 'assessments'].includes(tab) || tab === 'edit' && !book?.intakeJobId) && <Select label="Selected book" value={selectedBook} onChange={e => { setSelectedBook(e.target.value); setSelectedNode(''); if (tab === 'edit') setTab('edit', e.target.value) }}><Option value="">Choose book</Option>{data.books.map(row => <Option key={row.id} value={row.id}>{row.title}</Option>)}</Select>}
    {tab === 'edit' && book?.intakeJobId && <BookReviewWorkspace key={book.id} book={book} questions={questions} cards={cards} busy={busy} action={action} onAdvanced={() => setShowAdvanced(true)} mainCanPublish={isMain} />}
    {tab === 'edit' && book?.intakeJobId && showAdvanced && <Button className="secondary sm" onClick={() => setShowAdvanced(false)}>Hide advanced tools</Button>}
    {tab === 'edit' && book && (!book.intakeJobId || showAdvanced) && <div className="learning-grid"><section className="card card-padded"><h2>{book.title} · version {version?.number}</h2><p>Status: {book.archived ? 'Archived' : version?.status || 'Loading'}</p>{version?.status === 'DRAFT' && book.activeVersionId && <p role="status">The public library still shows the previous published version. Review this version's lessons, questions, and flashcards, then publish it to update the public hierarchy and create chapter quizzes and tests from approved questions.</p>}<BookMetadataEditor key={book.id} book={book} busy={busy} action={action} canArchive={isMain} />
      <h3>Version history</h3>{versions.map(row => <p key={row.id}>Version {row.number} · {row.status} · {new Date(row.publishedAt || row.createdAt).toLocaleDateString()}</p>)}
      {book.draftVersionId && book.activeVersionId && version?.id === book.draftVersionId && versions.some(row => row.id === book.activeVersionId) && <ProgressCarryEditor bookId={book.id} draft={version} previous={versions.find(row => row.id === book.activeVersionId)} currentNodes={structure?.nodes || []} busy={busy} action={action} />}
      {!book.draftVersionId && <Button disabled={busy} onClick={() => action(() => learningApi.staff(`/books/${book.id}/versions`, 'POST', {}), 'New draft created.', true)}>Create next draft</Button>}
      {book.draftVersionId && <><h3>Sources</h3><input aria-label="Upload source" type="file" accept=".pdf,.docx,.txt" onChange={event => { const file = event.target.files?.[0]; if (file) action(async () => { const result = await learningApi.staff(`/books/${book.id}/sources?fileName=${encodeURIComponent(file.name)}&autoGenerate=true`, 'POST', file); setJobs(current => [...current, { id: result.jobId, status: 'QUEUED' }]); return result }, 'Source queued for extraction and chapter generation.', true) }} />
      {sources.map(row => <div key={row.id} className="learning-source-row"><p>{row.originalName}: {row.status} {row.warning} <Button type="button" className="danger sm" disabled={busy} onClick={() => { if (window.confirm(`Remove draft source “${row.originalName}”? Existing node and lesson references must be removed first.`)) action(() => learningApi.staff(`/sources/${row.id}`, 'DELETE'), 'Source removed.', true) }}>Remove source</Button></p>{row.status === 'SUCCEEDED' && <OutlineSuggestions bookId={book.id} source={row} busy={busy} action={action} />}</div>)}{jobs.map(row => <p key={row.id}>Job {row.status} · {row.progress || 0}% {(row.status === 'FAILED' || row.status === 'NEEDS_REVIEW' && row.stage === 'EXTRACT') && <Button className="secondary sm" disabled={busy} onClick={() => action(() => learningApi.staff(`/jobs/${row.id}/retry`, 'POST', {}), 'Retry queued.').then(result => { if (result) setJobs(current => [...current, { id: result.jobId, status: 'QUEUED' }]) })}>Retry</Button>}</p>)}
      <BookGeneration book={book} sources={sources} nodes={structure?.nodes || []} busy={busy} action={action} />
      <WeekManager bookId={book.id} weeks={structure?.weeks || []} revision={version?.revision ?? 0} busy={busy} action={action} />
      <CurriculumPlanner book={book} version={version} nodes={structure?.nodes || []} busy={busy} action={action} />
      <h3>Add node</h3><form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff(`/books/${book.id}/nodes`, 'POST', { type: form.nodeType || 'CHAPTER', title: form.nodeTitle, nodeKey: form.nodeKey, parentId: form.parentId || null, weekNumber: form.parentId ? null : (form.weekNumber === undefined || form.weekNumber === '' ? null : Number(form.weekNumber)), estimatedMinutes: Number(form.estimatedMinutes) || 15 }), 'Node added.', true) }}>
        <Select label="Type" value={form.nodeType || 'CHAPTER'} onChange={e => set('nodeType', e.target.value)}>{['CHAPTER', 'TOPIC', 'SUBTOPIC', 'CONCEPT', 'SECTION'].map(type => <Option key={type} value={type}>{type}</Option>)}</Select><Select label="Parent" value={form.parentId || ''} onChange={e => set('parentId', e.target.value)}><Option value="">Root</Option>{structure?.nodes.map(row => <Option key={row.id} value={row.id}>{row.title}</Option>)}</Select><Select label="Week" value={form.parentId ? '' : (form.weekNumber || '')} onChange={e => set('weekNumber', e.target.value)} disabled={Boolean(form.parentId)}><Option value="">Unassigned</Option>{(structure?.weeks || []).map(week => <Option key={week.number} value={week.number}>Week {week.number}: {week.title}</Option>)}</Select><Field label="Stable key" value={form.nodeKey || ''} onChange={e => set('nodeKey', e.target.value)} required /><Field label="Title" value={form.nodeTitle || ''} onChange={e => set('nodeTitle', e.target.value)} required /><Field label="Minutes" type="number" min="1" value={form.estimatedMinutes || 15} onChange={e => set('estimatedMinutes', e.target.value)} /><Button type="submit" disabled={busy}>Add node</Button>
      </form></>}
      {structure && <LearningHierarchy book={book} academic={{ subject: data.subjects.find(row => row.id === book.subjectId)?.name, cohort: data.cohorts.find(row => row.id === data.subjects.find(item => item.id === book.subjectId)?.cohortId)?.name, program: data.programs.find(row => row.id === data.cohorts.find(item => item.id === data.subjects.find(subject => subject.id === book.subjectId)?.cohortId)?.programId)?.name }} nodes={structure.nodes} resources={resources} questions={questions} cards={cards} blueprints={data.blueprints.filter(row => row.bookId === book.id)} onSelect={setSelectedNode} />}
      {book.draftVersionId && isMain && <Button disabled={busy} onClick={() => { if (window.confirm('Publish reviewed lessons to enrolled learners?')) action(() => learningApi.staff(`/books/${book.id}/publish`, 'POST', {}), 'Book published.', true) }}>Publish reviewed draft</Button>}
    </section>
    <section className="card card-padded"><h2>{node?.title || 'Select a node'}</h2>{node && <><p>Source references use physical pages starting at 1.</p><NodeEditor key={node.id} node={node} nodes={structure.nodes} weeks={structure.weeks || []} sources={sources} busy={busy} save={action} remove={() => action(() => learningApi.staff(`/nodes/${node.id}`, 'DELETE'), 'Node deleted.', true).then(() => setSelectedNode(''))} editable={Boolean(book.draftVersionId)} />{book.draftVersionId && <StructureOperations key={node.id} node={node} nodes={structure.nodes} busy={busy} action={action} onSelect={setSelectedNode} />}<h3>Lessons</h3>{resources.filter(row => row.status === 'DRAFT').map(row => <ResourceEditor key={row.id} resource={row} busy={busy} save={action} editable={Boolean(book.draftVersionId)} />)}{resources.map(row => <div className="learning-item" key={row.id}><p>{row.body}</p><small>{row.status} · {row.origin}</small>{row.evidence && <p className="learning-evidence">Source evidence: “{row.evidence}”</p>}{row.claimEvidence?.map((claim, index) => <p className="learning-evidence" key={index}><strong>{claim.kind?.replaceAll('_', ' ')}: {claim.text}</strong><br />Source evidence: “{claim.evidence}”</p>)}{row.status === 'DRAFT' && <Button disabled={busy} onClick={() => action(() => learningApi.staff(`/resources/${row.id}/review`, 'POST', { decision: 'APPROVE' }), 'Lesson approved.', true)}>Approve</Button>}</div>)}
      {book.draftVersionId && <><form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff(`/nodes/${node.id}/resources`, 'POST', { body: form.lesson, sourceRefs: [{ sourceId: form.sourceId || source?.id, pageStart: Number(form.pageStart) || 1, pageEnd: Number(form.pageEnd) || 1 }] }), 'Lesson saved for review.', true) }}><Select label="Source" value={form.sourceId || source?.id || ''} onChange={e => set('sourceId', e.target.value)} required><Option value="">Choose readable source</Option>{sources.filter(row => row.status === 'SUCCEEDED').map(row => <Option key={row.id} value={row.id}>{row.originalName}</Option>)}</Select><Field label="First physical page" type="number" min="1" value={form.pageStart || 1} onChange={e => set('pageStart', e.target.value)} /><Field label="Last physical page" type="number" min="1" value={form.pageEnd || 1} onChange={e => set('pageEnd', e.target.value)} /><label className="learning-field"><span>Lesson text</span><textarea value={form.lesson || ''} onChange={e => set('lesson', e.target.value)} required /></label><Button type="submit" disabled={busy}>Save lesson draft</Button></form>
      {source && <Button className="secondary sm" disabled={busy} onClick={() => action(async () => { const result = await learningApi.staff(`/books/${book.id}/generate`, 'POST', { nodeId: node.id, sourceId: form.sourceId || source.id, pageStart: Number(form.pageStart) || 1, pageEnd: Number(form.pageEnd) || 1 }); setJobs(current => [...current, { id: result.jobId, status: 'QUEUED' }]); return result }, 'AI generation queued for review.', true)}>Generate from source pages</Button>}
      <h3>Add practice item</h3><form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff(`/books/${book.id}/questions`, 'POST', { nodeId: node.id, type: 'MCQ', prompt: form.prompt, options: [form.o1, form.o2, form.o3, form.o4], correctOptionId: form.correctOptionId || 'o1', difficulty: form.questionDifficulty || 'MEDIUM', explanation: form.explanation, sourceRefs: [{ sourceId: form.sourceId || source?.id, pageStart: Number(form.pageStart) || 1, pageEnd: Number(form.pageEnd) || 1 }] }), 'Question saved for review.', true) }}><Field label="Question" value={form.prompt || ''} onChange={e => set('prompt', e.target.value)} required />{[1, 2, 3, 4].map(i => <Field key={i} label={`Option ${i}`} value={form[`o${i}`] || ''} onChange={e => set(`o${i}`, e.target.value)} required />)}<Select label="Correct option" value={form.correctOptionId || 'o1'} onChange={e => set('correctOptionId', e.target.value)}>{[1, 2, 3, 4].map(i => <Option key={i} value={`o${i}`}>Option {i}</Option>)}</Select><Select label="Difficulty" value={form.questionDifficulty || 'MEDIUM'} onChange={e => set('questionDifficulty', e.target.value)}><Option value="EASY">Easy</Option><Option value="MEDIUM">Medium</Option><Option value="HARD">Hard</Option></Select><Field label="Explanation" value={form.explanation || ''} onChange={e => set('explanation', e.target.value)} required /><Button type="submit" disabled={busy}>Save question draft</Button></form><h3>Add written item</h3><form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff(`/books/${book.id}/questions`, 'POST', { nodeId: node.id, type: 'WRITTEN', prompt: form.writtenPrompt, rubric: form.rubric, explanation: form.writtenExplanation, points: Number(form.writtenPoints) || 3, sourceRefs: [{ sourceId: form.sourceId || source?.id, pageStart: Number(form.pageStart) || 1, pageEnd: Number(form.pageEnd) || 1 }] }), 'Written question saved for review.', true) }}><Field label="Written question" value={form.writtenPrompt || ''} onChange={event => set('writtenPrompt', event.target.value)} required /><label className="learning-field"><span>Approved scoring rubric</span><textarea value={form.rubric || ''} onChange={event => set('rubric', event.target.value)} required /></label><Field label="Points" type="number" min="1" value={form.writtenPoints || 3} onChange={event => set('writtenPoints', event.target.value)} /><Field label="Explanation" value={form.writtenExplanation || ''} onChange={event => set('writtenExplanation', event.target.value)} required /><Button type="submit" disabled={busy}>Save written item</Button></form></>}
      <h3>Question bank</h3>{questions.filter(row => row.nodeId === node.id && row.status === 'DRAFT').map(row => <QuestionEditor key={row.id} question={row} busy={busy} save={action} editable={Boolean(book.draftVersionId)} />)}{questions.filter(row => row.nodeId === node.id).map(row => <div className="learning-item" key={row.id}><p>{row.prompt} · {row.status}</p>{row.status === 'DRAFT' && <Button disabled={busy} onClick={() => action(() => learningApi.staff(`/questions/${row.id}/review`, 'POST', { decision: 'APPROVE' }), 'Question approved.', true)}>Approve</Button>}</div>)}
      <h3>Flashcards</h3>{cards.filter(row => row.nodeId === node.id).map(row => <div className="learning-item" key={row.id}><p>{row.front} · {row.status}</p>{row.status === 'DRAFT' && <Button disabled={busy} onClick={() => action(() => learningApi.staff(`/flashcards/${row.id}/review`, 'POST', { decision: 'APPROVE' }), 'Flashcard approved.', true)}>Approve</Button>}</div>)}
      <form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff('/flashcards', 'POST', { nodeId: node.id, front: form.cardFront, back: form.cardBack, sourceRefs: [{ sourceId: form.sourceId || source?.id, pageStart: Number(form.pageStart) || 1, pageEnd: Number(form.pageEnd) || 1 }] }), 'Flashcard saved for review.', true) }}><Field label="Flashcard front" value={form.cardFront || ''} onChange={e => set('cardFront', e.target.value)} required /><Field label="Flashcard back" value={form.cardBack || ''} onChange={e => set('cardBack', e.target.value)} required /><Button type="submit" disabled={busy}>Save flashcard</Button></form>
    </>}</section></div>}
    {tab === 'access' && book && <div className="learning-grid"><section className="card card-padded"><h2>Enroll a learner</h2><form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff('/enrollments', 'POST', { bookId: book.id, studentId: form.studentId }), 'Learner enrolled.', true) }}><Select label="Student" value={form.studentId || ''} onChange={e => set('studentId', e.target.value)} required><Option value="">Choose student</Option>{data.students.map(row => <Option key={row.id} value={row.id}>{row.name} · {row.rollNumber}</Option>)}</Select><Button type="submit" disabled={busy || !book.activeVersionId}>Enroll</Button></form><Button className="secondary sm" disabled={busy || !book.activeVersionId} onClick={() => { if (window.confirm('Enroll all active students in this book cohort?')) action(() => learningApi.staff('/enrollments/cohort', 'POST', { bookId: book.id }), 'Cohort enrollment updated.', true) }}>Enroll cohort</Button><h3>Current learners</h3>{enrollments.map(row => <p key={row.id}>{row.student.name} · {row.student.rollNumber} <Button className="danger sm" disabled={busy} onClick={() => action(() => learningApi.staff(`/enrollments/${row.id}`, 'DELETE'), 'Learner unenrolled.', true)}>Unenroll</Button></p>)}</section><section className="card card-padded"><h2>Provision learning sign-in</h2><form onSubmit={event => { event.preventDefault(); action(() => learningApi.staff(`/students/${form.studentId}/account`, 'POST', { password: form.password }), 'Learning account ready. Share credentials securely.') }}><Select label="Student" value={form.studentId || ''} onChange={e => set('studentId', e.target.value)} required><Option value="">Choose student</Option>{data.students.map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select><Field label="Temporary password (12+ characters)" type="password" minLength="12" value={form.password || ''} onChange={e => set('password', e.target.value)} required /><Button type="submit" disabled={busy}>Set or reset password</Button></form></section></div>}
    {tab === 'assessments' && book && <BlueprintManager book={book} nodes={structure?.nodes || []} blueprints={data.blueprints.filter(row => row.bookId === book.id)} busy={busy} action={action} />}
    {tab === 'analytics' && <section className="card card-padded"><h2>Learner progress</h2><Select label="Cohort filter" value={analyticsCohort} onChange={event => { const value = event.target.value; setAnalyticsCohort(value); learningApi.staff(`/analytics${value ? `?cohortId=${encodeURIComponent(value)}` : ''}`).then(analytics => setData(current => ({ ...current, analytics }))).catch(error => setError(error.message)) }}><Option value="">All assigned cohorts</Option>{data.cohorts.map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select><Button className="secondary sm" disabled={busy} onClick={() => action(() => learningApi.staffDownload(`/analytics/export${analyticsCohort ? `?cohortId=${encodeURIComponent(analyticsCohort)}` : ''}`, 'learning-analytics.csv'), 'Report downloaded.')}>Export CSV</Button><div className="learning-table"><table><thead><tr><th>Student</th><th>Books</th><th>Read / required</th><th>Coverage</th><th>Assessed</th><th>Weak</th><th>Latest score</th></tr></thead><tbody>{data.analytics.students.map(row => <tr key={row.student.id}><td>{row.student.name}<details><summary>Book coverage</summary>{row.books.map(book => <div key={book.bookId}><strong>{book.title}: {book.coveragePercent}% read</strong>{book.weeks.map(week => <p key={week.number}>Week {week.number} {week.title}: {week.readNodes}/{week.requiredNodes} read, {week.assessedNodes} assessed</p>)}</div>)}</details></td><td>{row.enrolledBooks}</td><td>{row.readNodes} / {row.requiredNodes}</td><td>{row.coveragePercent}%</td><td>{row.assessedNodes}</td><td>{row.weakNodes}</td><td>{row.latestScore === null ? 'Unassessed' : `${row.latestScore.toFixed(1)}%`}</td></tr>)}</tbody></table></div><LearningAnalyticsTrends cohortId={analyticsCohort} /></section>}
    {tab === 'reviews' && <section className="card card-padded"><h2>Pending written grades</h2>{data.pending.length ? data.pending.flatMap(attempt => attempt.items.map(item => <WrittenReview key={item.id} attempt={attempt} item={item} busy={busy} grade={payload => action(() => learningApi.staff(`/practice/${payload.attemptId}/review`, 'POST', payload), 'Written grade finalized.')} />)) : <p>No written answers need review.</p>}</section>}
  </div></div>
}

