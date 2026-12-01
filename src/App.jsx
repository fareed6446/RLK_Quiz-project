import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { analyzeDocument, buildQuizQuestions } from './lib/documents'
import { defaultQuiz, useLocalState } from './lib/storage'
import { api } from './lib/api'

const nav = [['overview', 'Overview'], ['create', 'Create quiz'], ['bank', 'Question bank'], ['live', 'Live sessions'], ['results', 'Results']]
const icons = { overview: '▦', create: '✦', bank: '◫', live: '◉', results: '↗' }

function Brand() { return <div className="brand"><span>Q</span>Quizora</div> }
function Button({ children, className = 'primary', ...props }) { return <button className={`button ${className}`} {...props}>{children}</button> }
function Sidebar({ view, setView }) { return <aside className="sidebar"><div className="workspace">ADMIN WORKSPACE</div>{nav.map(([id, label]) => <button className={`nav-item ${view === id ? 'active' : ''}`} onClick={() => setView(id)} key={id}><b>{icons[id]}</b>{label}</button>)}<div className="sidebar-bottom"><div className="help-card"><span>✦</span><strong>Need a hand?</strong><small>Build, launch, and review quizzes</small></div></div></aside> }
function Topbar({ preview }) { return <header className="topbar"><Brand /><div className="top-actions"><button className="text-button" onClick={preview}>Student preview</button><div className="admin-avatar">AM</div></div></header> }
function Stepper({ step }) { return <div className="stepper">{['Material', 'Topics', 'Question plan', 'Review & launch'].map((label, index) => <div className={`step ${index + 1 <= step ? 'complete' : ''} ${index + 1 === step ? 'current' : ''}`} key={label}><span>{index + 1 < step ? '✓' : index + 1}</span><b>{label}</b>{index < 3 && <i />}</div>)}</div> }
function Number({ value, setValue }) { return <div className="number"><button onClick={() => setValue(Math.max(0, value - 1))}>−</button><b>{value}</b><button onClick={() => setValue(value + 1)}>+</button></div> }

function Upload({ quiz, setQuiz, go }) {
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState(''), [error, setError] = useState('')
  const load = async file => {
    if (!file) return
    setBusy(true); setError(''); setProgress('Opening your document…')
    try {
      const data = await analyzeDocument(file, setProgress)
      setProgress('Sending document to the processing pipeline…')
      const pipeline = await api.uploadMaterial(quiz.id, file).catch(() => null)
      setProgress('Building your topic map…')
      setQuiz(q => ({ ...q, materialName: file.name, materialType: data.type, materialPages: data.pages, topics: data.topics, analysisSource: data.ai ? 'Gemini' : 'Document extraction', analysisNotice: data.notice || (pipeline?.job ? `Pipeline job ${pipeline.job.id} queued for server processing.` : ''), documentId: pipeline?.document?.id || '', jobId: pipeline?.job?.id || '', questionPlan: {}, questions: [], status: 'draft' }))
      go(2)
    } catch (e) { setError(e.message) } finally { setBusy(false); setProgress('') }
  }
  return <>
    <div className="page-head"><p className="eyebrow">NEW ASSESSMENT</p><h1>Build a quiz from your material</h1><p>Upload a PDF or DOCX. Quizora extracts its content before creating a topic map.</p></div>
    <Stepper step={1}/>
    <div className="upload-grid">
      <label className={`dropzone ${busy ? 'loading' : ''}`}>
        <input disabled={busy} type="file" accept=".pdf,.docx,.txt,.md" onChange={e => load(e.target.files[0])}/>
        <div className="upload-icon">{busy ? '◌' : '↥'}</div>
        <h3>{busy ? progress : 'Drop your study material here'}</h3>
        <p>{busy ? 'Keep this tab open while Quizora reads the file.' : 'PDF, DOCX, TXT or Markdown · Scanned PDFs supported'}</p>
        <span className="button primary">{busy ? 'Analyzing…' : 'Choose a file'}</span>
        {error && <small className="upload-error">{error}</small>}
      </label>
      <div className="info-card">
        <div className="card-label">WORKFLOW</div>
        <div className="info-row"><span>01</span><p><b>Extract text or OCR scans</b><small>Reads text PDFs and image-based chapters</small></p></div>
        <div className="info-row"><span>02</span><p><b>Select concepts</b><small>Admin chooses topics and subtopics</small></p></div>
        <div className="info-row"><span>03</span><p><b>AI-graded results</b><small>MCQ auto-scored · Written answers graded by AI similarity</small></p></div>
      </div>
    </div>
  </>
}

function Topics({ quiz, setQuiz, go }) {
  const topics = quiz.topics || []
  const update = (topicIndex, fn) => setQuiz(q => ({ ...q, topics: (q.topics || []).map((topic, index) => index === topicIndex ? fn(topic) : topic) }))
  const included = topics.filter(topic => topic.selected)
  return <>
    <div className="page-head split">
      <div>
        <p className="eyebrow">{quiz.analysisSource || 'DOCUMENT'} TOPIC MAP</p>
        <h1>Choose what to assess</h1>
        <p>Select the topics and subtopics that should be included in this quiz.</p>
        {quiz.analysisNotice && <p className="analysis-notice">{quiz.analysisNotice}</p>}
      </div>
      <div className="file-chip">▧ {quiz.materialName || 'No material uploaded'} <span>{quiz.materialPages ? `${quiz.materialPages} pages` : quiz.materialType || 'Awaiting upload'}</span></div>
    </div>
    <Stepper step={2}/>
    <div className="blueprint-grid">
      <section className="topic-list">
        <div className="list-header"><b>Detected concepts</b><span>{included.length} selected topics</span></div>
        {topics.length ? topics.map((topic, topicIndex) => <div className="topic-block" key={topic.id}>
          <label className="topic-row">
            <input type="checkbox" checked={topic.selected} onChange={() => update(topicIndex, current => ({ ...current, selected: !current.selected }))}/>
            <div><b>{topic.title}</b><small>{topic.subtopics.filter(sub => sub.selected).length} selected subtopics</small></div>
            <span>{topic.selected ? 'Included' : 'Excluded'}</span>
          </label>
          {topic.selected && <div className="subtopic-list">{topic.subtopics.map((sub, subIndex) => <label key={sub.id}><input type="checkbox" checked={sub.selected} onChange={() => update(topicIndex, current => ({ ...current, subtopics: current.subtopics.map((item, index) => index === subIndex ? { ...item, selected: !item.selected } : item) }))}/>{sub.title}</label>)}</div>}
        </div>) : <div className="no-results">Upload study material to detect topics and subtopics.</div>}
      </section>
      <aside className="info-card blueprint-note">
        <span className="spark">✦</span>
        <h3>Source-aware selection</h3>
        <p>Topics will appear here after the uploaded document has been analyzed.</p>
        <div className="mini-stat"><b>{included.reduce((n, topic) => n + topic.subtopics.filter(sub => sub.selected).length, 0)}</b><span>selected subtopics</span></div>
      </aside>
    </div>
    <Footer back={() => go(1)} next={() => go(3)} label="Set question plan"/>
  </>
}

function Plan({ quiz, setQuiz, go }) {
  const topics = (quiz.topics || []).filter(topic => topic.selected)
  const [plan, setPlan] = useState(() => Object.fromEntries(topics.map(topic => [topic.id, { mcq: quiz.questionPlan?.[topic.id]?.mcq ?? 3 }])))
  const update = (id, value) => setPlan(p => ({ ...p, [id]: { mcq: Math.max(0, value) } }))
  const totalMcq = Object.values(plan).reduce((sum, item) => sum + item.mcq, 0)
  const totalWritten = topics.length // 1 written per topic, auto
  const next = () => {
    const configured = { ...quiz, questionPlan: plan, mcqCount: totalMcq, writtenCount: totalWritten }
    setQuiz({ ...configured, questions: buildQuizQuestions(configured) })
    go(4)
  }
  return <>
    <div className="page-head"><p className="eyebrow">QUESTION BLUEPRINT</p><h1>Set MCQ count per topic</h1><p>Choose how many multiple-choice questions each topic gets. Each topic also automatically gets one AI-graded written question.</p></div>
    <Stepper step={3}/>
    <section className="settings-card topic-plan">
      <div className="plan-head"><h2>Topic question plan</h2><span>MCQ count · +1 written (auto)</span></div>
      {topics.length ? topics.map(topic => <div className="topic-plan-row" key={topic.id}>
        <div>
          <b>{topic.title}</b>
          <span>{topic.subtopics.filter(sub => sub.selected).map(sub => sub.title).join(' · ')}</span>
        </div>
        <div className="plan-controls">
          <Number value={plan[topic.id].mcq} setValue={value => update(topic.id, value)}/>
        </div>
      </div>) : <div className="no-results">Select topics first. Question counts will appear after document analysis.</div>}
    </section>
    <section className="settings-card inline-setting">
      <div><h2>Per-question time</h2><p>{quiz.minutesPerQuestion} minutes per question · {(totalMcq + totalWritten) * quiz.minutesPerQuestion} minutes total ({totalMcq} MCQ + {totalWritten} written)</p></div>
      <Number value={quiz.minutesPerQuestion} setValue={value => setQuiz(q => ({ ...q, minutesPerQuestion: Math.max(1, value) }))}/>
    </section>
    <Footer back={() => go(2)} next={next} label={`Review ${totalMcq + totalWritten} questions`}/>
  </>
}

function Review({ quiz, setQuiz, go, preview, showLive }) {
  const [questions, setQuestions] = useState(quiz.questions?.length ? quiz.questions : buildQuizQuestions(quiz))
  const [notice, setNotice] = useState('')
  const update = (id, fn) => setQuestions(items => items.map(item => item.id === id ? fn(item) : item))
  const save = () => setQuiz(q => ({ ...q, questions }))
  const launch = () => {
    save()
    setQuiz(q => ({ ...q, questions, status: 'live', launchedAt: new Date().toISOString() }))
    setNotice('Session is live. Students can join now.')
    showLive?.()
  }
  const joinUrl = `${window.location.origin}/join/${quiz.id}`
  return <>
    <div className="page-head split">
      <div>
        <p className="eyebrow">QUESTION REVIEW</p>
        <h1>Review and edit your quiz</h1>
        <p>Edit question text and MCQ options before you launch. Written questions are graded by AI on concept similarity.</p>
      </div>
      <div className="review-actions">
        <Button className="light" onClick={save}>Save draft</Button>
        <Button onClick={launch}>{quiz.status === 'live' ? 'Session is live' : 'Start live session'}</Button>
      </div>
    </div>
    <Stepper step={4}/>
    {notice && <div className="live-banner">● {notice}</div>}
    <div className="review-layout">
      <section className="review-list">
        {questions.map((item, index) => <article className="editor-card" key={item.id}>
          <div className="editor-meta">
            <span>{item.type === 'mcq' ? 'MULTIPLE CHOICE' : 'WRITTEN · AI GRADED'}</span>
            <b>Question {index + 1} · {item.topic}</b>
          </div>
          <textarea value={item.prompt} onChange={e => update(item.id, current => ({ ...current, prompt: e.target.value }))}/>
          {item.type === 'mcq'
            ? <div className="option-editor">
                {item.options.map((option, optionIndex) => <label key={`${item.id}-${optionIndex}`} className={item.correct === option ? 'correct-option' : ''}>
                  <input type="radio" name={item.id} checked={item.correct === option} onChange={() => update(item.id, current => ({ ...current, correct: current.options[optionIndex] }))}/>
                  <input value={option} onChange={e => update(item.id, current => { const options = [...current.options]; const wasCorrect = current.correct === options[optionIndex]; options[optionIndex] = e.target.value; return { ...current, options, correct: wasCorrect ? e.target.value : current.correct } })}/>
                </label>)}
              </div>
            : <div className="written-ai-note">✦ AI will score this answer by comparing the student's concepts to the question topic. No manual grading needed.</div>
          }
        </article>)}
      </section>
      <aside className="live-card">
        <div className="qr"><QRCodeSVG value={joinUrl} size={112} level="M" marginSize={0} fgColor="#151d36"/></div>
        <h3>{quiz.status === 'live' ? 'Session is live' : 'Ready to share'}</h3>
        <p>{quiz.status === 'live' ? 'Students can scan this now.' : 'Launch first, then share this code.'}</p>
        <div className="join-link">{joinUrl}</div>
        <Button className="light" onClick={() => navigator.clipboard?.writeText(joinUrl)}>Copy join link</Button>
        <Button onClick={preview}>Preview student view</Button>
      </aside>
    </div>
    <Footer back={() => go(3)} next={launch} label={quiz.status === 'live' ? 'Session is live' : 'Start live session'}/>
  </>
}

function Footer({ back, next, label }) { return <div className="page-footer"><Button className="ghost" onClick={back}>← Back</Button><Button onClick={next}>{label} →</Button></div> }

function Overview({ quiz, attempts, go, newQuiz }) {
  const total = quiz.questions?.length || quiz.mcqCount + quiz.writtenCount
  return <>
    <div className="page-head split">
      <div><p className="eyebrow">DASHBOARD</p><h1>Assessment overview</h1><p>Manage your active quiz and monitor its live progress.</p></div>
      <Button onClick={newQuiz}>+ Create new quiz</Button>
    </div>
    <div className="result-stats">
      <div><span>Quiz status</span><b className={quiz.status === 'live' ? 'stat-live' : ''}>{quiz.status === 'live' ? 'Live' : 'Draft'}</b></div>
      <div><span>Questions</span><b>{total}</b></div>
      <div><span>Submissions</span><b>{attempts.length}</b></div>
    </div>
    <section className="dashboard-card">
      <div><p className="eyebrow">CURRENT QUIZ</p><h2>{quiz.title}</h2><p>{quiz.materialName} · {total} questions · {quiz.minutesPerQuestion} min each</p></div>
      <Button onClick={() => go(4)}>{quiz.status === 'live' ? 'Manage live quiz' : 'Finish quiz setup'}</Button>
    </section>
  </>
}

function QuestionBank({ quiz, edit }) {
  const questions = quiz.questions || []
  return <>
    <div className="page-head split">
      <div><p className="eyebrow">QUESTION BANK</p><h1>Questions in this quiz</h1><p>Review the current question set, then open the editor to change wording, options, or answer keys.</p></div>
      <Button onClick={edit}>{questions.length ? 'Edit questions' : 'Generate questions'}</Button>
    </div>
    <section className="bank-list">
      {questions.length ? questions.map((question, index) => <article key={question.id} className="bank-row">
        <div className="bank-number">{index + 1}</div>
        <div><span>{question.type === 'mcq' ? 'MCQ' : 'WRITTEN · AI'} · {question.topic}</span><b>{question.prompt}</b></div>
        <em>{question.type === 'mcq' ? 'Auto-scored' : 'AI similarity score'}</em>
      </article>) : <div className="no-results">No questions have been generated yet. Create a quiz, select your topics, and set the question plan first.</div>}
    </section>
  </>
}

function Live({ quiz, preview }) {
  const url = `${window.location.origin}/join/${quiz.id}`
  return <>
    <div className="page-head"><p className="eyebrow">LIVE SESSION</p><h1>{quiz.status === 'live' ? 'Your session is accepting learners' : 'Your session is not live yet'}</h1><p>{quiz.status === 'live' ? 'Students can scan this QR code to join.' : 'Finish question review and start the session to open it to students.'}</p></div>
    {quiz.status === 'live' && <section className="qr-card live-only-qr">
      <div className="qr"><QRCodeSVG value={url} size={220} level="M" marginSize={0} fgColor="#151d36"/></div>
      <h3>Scan to join</h3>
      <div className="join-link">{url}</div>
      <div className="qr-actions">
        <Button className="light" onClick={() => navigator.clipboard?.writeText(url)}>Copy link</Button>
        <Button onClick={preview}>Preview join →</Button>
      </div>
    </section>}
  </>
}

function Results({ attempts }) {
  const average = attempts.length ? Math.round(attempts.reduce((sum, item) => sum + item.score, 0) / attempts.length) : 0
  return <>
    <div className="page-head"><p className="eyebrow">RESULTS</p><h1>Student performance</h1><p>MCQs are auto-scored. Written answers are graded by AI on concept similarity.</p></div>
    <div className="result-stats">
      <div><span>Submitted</span><b>{attempts.length}</b></div>
      <div><span>Average score</span><b>{average}%</b></div>
      <div><span>AI graded</span><b>{attempts.length}</b></div>
    </div>
    <section className="results-table">
      <div className="result-head"><b>Learner</b><b>Submitted</b><b>Score</b><b>AI feedback</b></div>
      {attempts.length ? attempts.map(item => <div className="result-row" key={item.id}>
        <div><b>{item.name}</b><small>{item.email}</small></div>
        <span>{new Date(item.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        <strong>{item.score}%</strong>
        <em>{item.feedback || 'AI grading complete'}{item.writtenScore != null && <small className="written-score">Written conceptual match: {item.writtenScore}%</small>}</em>
      </div>) : <div className="no-results">No student submissions yet.</div>}
    </section>
  </>
}

// ── Student result screen ──────────────────────────────────────────────────────
function StudentResult({ result, name, questions, exit, publicMode }) {
  const mcqQuestions = questions.filter(q => q.type === 'mcq')
  const writtenQuestions = questions.filter(q => q.type === 'written')
  const answers = result.answers || {}
  const writtenGrading = result.writtenGrading || []

  // Build per-question breakdown
  const mcqRows = mcqQuestions.map(q => ({
    id: q.id,
    topic: q.topic,
    prompt: q.prompt,
    studentAnswer: answers[q.id] || '—',
    correct: q.correct,
    isCorrect: answers[q.id] === q.correct,
  }))
  const writtenRows = writtenQuestions.map(q => {
    const grading = writtenGrading.find(g => g.questionId === q.id)
    return {
      id: q.id,
      topic: q.topic,
      prompt: q.prompt,
      studentAnswer: answers[q.id] || '',
      similarity: grading?.similarity ?? null,
      feedback: grading?.feedback || '',
    }
  })

  const mcqCorrect = mcqRows.filter(r => r.isCorrect).length
  const writtenAvg = writtenRows.length && writtenRows.some(r => r.similarity != null)
    ? Math.round(writtenRows.reduce((s, r) => s + (r.similarity ?? 0), 0) / writtenRows.length)
    : null

  const scoreColor = result.score >= 70 ? '#18735f' : result.score >= 50 ? '#886919' : '#ae3e3e'
  const grade = result.score >= 90 ? 'Excellent' : result.score >= 70 ? 'Good' : result.score >= 50 ? 'Needs review' : 'Keep practising'

  return (
    <div className="student-wrap">
      {!publicMode && <button className="exit" onClick={exit}>← Admin preview</button>}
      <div className="result-full-card">
        <Brand/>
        <div className="result-hero">
          <div className="result-score-ring" style={{ '--score-color': scoreColor }}>
            <svg viewBox="0 0 100 100" className="ring-svg">
              <circle cx="50" cy="50" r="42" className="ring-bg"/>
              <circle cx="50" cy="50" r="42" className="ring-fill" style={{ strokeDashoffset: `${264 - (264 * result.score) / 100}` }}/>
            </svg>
            <div className="ring-label">
              <b style={{ color: scoreColor }}>{result.score}%</b>
              <span>{grade}</span>
            </div>
          </div>
          <div className="result-hero-text">
            <h1>Quiz complete!</h1>
            <p>Well done, {name}. Here's a full breakdown of your answers.</p>
            <div className="result-quick-stats">
              <div><b>{mcqCorrect}/{mcqQuestions.length}</b><span>MCQ correct</span></div>
              {writtenAvg != null && <div><b>{writtenAvg}%</b><span>Written match</span></div>}
              <div><b>{result.score}%</b><span>Overall score</span></div>
            </div>
          </div>
        </div>

        {mcqRows.length > 0 && <>
          <div className="result-section-head">Multiple Choice</div>
          <div className="result-breakdown">
            {mcqRows.map((row, i) => (
              <div key={row.id} className={`result-q-row ${row.isCorrect ? 'correct' : 'wrong'}`}>
                <div className="result-q-num">{row.isCorrect ? '✓' : '✗'}</div>
                <div className="result-q-body">
                  <p className="result-q-topic">{row.topic}</p>
                  <p className="result-q-prompt">{row.prompt}</p>
                  <div className="result-q-answers">
                    <span className={`result-ans student-ans ${row.isCorrect ? 'ans-correct' : 'ans-wrong'}`}>
                      Your answer: <b>{row.studentAnswer}</b>
                    </span>
                    {!row.isCorrect && <span className="result-ans correct-ans">Correct: <b>{row.correct}</b></span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>}

        {writtenRows.length > 0 && <>
          <div className="result-section-head">Written Answers — AI Analysis</div>
          <div className="result-breakdown">
            {writtenRows.map(row => (
              <div key={row.id} className="result-q-row written-result">
                <div className="result-q-num written-num">
                  {row.similarity != null ? `${row.similarity}%` : '…'}
                </div>
                <div className="result-q-body">
                  <p className="result-q-topic">{row.topic}</p>
                  <p className="result-q-prompt">{row.prompt}</p>
                  <div className="result-written-answer">{row.studentAnswer || <em>No answer given</em>}</div>
                  {row.similarity != null && (
                    <div className="result-similarity-bar">
                      <div className="sim-bar-track">
                        <div className="sim-bar-fill" style={{ width: `${row.similarity}%`, backgroundColor: row.similarity >= 70 ? '#18735f' : row.similarity >= 40 ? '#c97d10' : '#ae3e3e' }}/>
                      </div>
                      <span>{row.similarity}% concept match</span>
                    </div>
                  )}
                  {row.feedback && <p className="result-ai-feedback">✦ {row.feedback}</p>}
                </div>
              </div>
            ))}
          </div>
        </>}

        {!publicMode && <button className="button primary result-exit-btn" onClick={exit}>Return to admin</button>}
      </div>
    </div>
  )
}

// ── Student quiz taker ─────────────────────────────────────────────────────────
function Student({ quiz, onComplete, exit, publicMode }) {
  const questions = quiz.questions?.length ? quiz.questions : buildQuizQuestions(quiz)
  const [joined, setJoined] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const [result, setResult] = useState(null)
  const [grading, setGrading] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState((quiz.minutesPerQuestion || 1) * 60)
  const answersRef = useRef(answers)
  const current = questions[index]

  const setAnswer = value => setAnswers(items => {
    const next = { ...items, [current.id]: value }
    answersRef.current = next
    return next
  })

  const submit = async () => {
    setGrading(true)
    const submittedAnswers = answersRef.current
    const attempt = { id: crypto.randomUUID(), name, email, completedAt: new Date().toISOString(), answers: submittedAnswers }
    const saved = await onComplete(attempt)
    setResult(saved || attempt)
    setSubmitted(true)
    setGrading(false)
  }

  useEffect(() => { setSecondsLeft((quiz.minutesPerQuestion || 1) * 60) }, [index, quiz.minutesPerQuestion])

  useEffect(() => {
    if (!joined || submitted || !current) return undefined
    const timer = window.setInterval(() => {
      setSecondsLeft(value => {
        if (value <= 1) {
          window.clearInterval(timer)
          if (index === questions.length - 1) submit()
          else setIndex(v => v + 1)
          return 0
        }
        return value - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [joined, submitted, index, questions.length, quiz.minutesPerQuestion])

  const timerLabel = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`

  // Grading spinner
  if (grading) return (
    <div className="student-wrap">
      <div className="join-card" style={{ textAlign: 'center' }}>
        <Brand/>
        <div className="success-mark" style={{ background: '#ece9ff', color: '#6246e8' }}>✦</div>
        <h1>Grading your answers…</h1>
        <p>AI is analysing your written responses. This takes a few seconds.</p>
      </div>
    </div>
  )

  // Full result screen
  if (submitted && result) return (
    <StudentResult result={result} name={name} questions={questions} exit={exit} publicMode={publicMode}/>
  )

  // Join screen
  if (!joined) return (
    <div className="student-wrap">
      {!publicMode && <button className="exit" onClick={exit}>← Admin preview</button>}
      <div className="join-card">
        <Brand/>
        <div className="session-tag">LIVE ASSESSMENT</div>
        <h1>Join {quiz.title}</h1>
        <p>Enter your details to begin. Your timer begins after you continue.</p>
        <label>Your name<input value={name} onChange={e => setName(e.target.value)} placeholder="Enter your full name"/></label>
        <label>School email<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@school.edu"/></label>
        <Button className="primary full" disabled={!name || !email || !questions.length} onClick={() => setJoined(true)}>
          {questions.length ? 'Begin quiz →' : 'No questions available'}
        </Button>
        <small>By continuing, you confirm this is your own work.</small>
      </div>
    </div>
  )

  // Active quiz
  return (
    <div className="student-wrap active-quiz">
      <header><Brand/>{!publicMode && <button className="exit" onClick={exit}>Exit preview</button>}</header>
      <main className="student-content">
        <div className="quiz-status">
          <span>Question {index + 1} of {questions.length}</span>
          <b className={secondsLeft <= 10 ? 'timer-warning' : ''}>⏱ {timerLabel}</b>
        </div>
        <div className="progress"><i style={{ width: `${((index + 1) / questions.length) * 100}%` }}/></div>
        <section className="question-card">
          <p className="eyebrow">{current.topic}</p>
          <h1>{current.prompt}</h1>
          {current.type === 'mcq'
            ? <div className="option-list">
                {current.options.map((option, optionIndex) => (
                  <button className={answers[current.id] === option ? 'selected' : ''} onClick={() => setAnswer(option)} key={option}>
                    <span>{String.fromCharCode(65 + optionIndex)}</span>{option}
                  </button>
                ))}
              </div>
            : <textarea
                className="written-answer"
                rows="7"
                value={answers[current.id] || ''}
                onChange={e => setAnswer(e.target.value)}
                placeholder="Write your answer in your own words…"
              />
          }
          <div className="question-footer">
            <div className="dots">{questions.map((question, qIndex) => <i className={qIndex <= index ? 'done' : ''} key={question.id}/>)}</div>
            <Button disabled={!answers[current.id]?.trim()} onClick={() => index === questions.length - 1 ? submit() : setIndex(index + 1)}>
              {index === questions.length - 1 ? 'Submit & get results' : 'Save & next →'}
            </Button>
          </div>
        </section>
      </main>
    </div>
  )
}

// ── Root app ───────────────────────────────────────────────────────────────────
export default function App() {
  const [quiz, setQuiz] = useLocalState('quizora:quiz', defaultQuiz)
  const [attempts, setAttempts] = useLocalState('quizora:attempts', [])
  const [view, setView] = useState('overview')
  const [step, setStep] = useState(1)
  const [student, setStudent] = useState(false)
  const [publicLoading, setPublicLoading] = useState(false)

  const publicMatch = window.location.pathname.match(/^\/join\/([^/]+)\/?$/)
  const publicJoin = Boolean(publicMatch)

  useEffect(() => {
    if (!publicJoin) return
    setPublicLoading(true)
    api.getQuiz(publicMatch[1]).then(serverQuiz => setQuiz(serverQuiz)).catch(() => {}).finally(() => setPublicLoading(false))
  }, [publicJoin, publicMatch?.[1]])

  useEffect(() => {
    if (!publicJoin && (quiz.title || quiz.materialName)) api.saveQuiz(quiz).catch(() => {})
  }, [quiz, publicJoin])

  useEffect(() => {
    api.getAttempts(quiz.id).then(serverAttempts => { if (serverAttempts.length) setAttempts(serverAttempts) }).catch(() => {})
  }, [quiz.id])

  const saveAttempt = attempt => {
    setAttempts(items => [attempt, ...items])
    return api.addAttempt(quiz.id, attempt).then(saved => {
      setAttempts(items => [saved, ...items.filter(item => item.id !== attempt.id)])
      return saved
    }).catch(() => attempt)
  }

  const go = target => { setStep(target); setView('create') }
  const showLive = () => setView('live')
  const newQuiz = () => {
    setQuiz({ ...defaultQuiz, id: crypto.randomUUID().slice(0, 8).toUpperCase(), title: 'Untitled quiz', materialName: 'No material uploaded', topics: [], questions: [], questionPlan: {}, status: 'draft', createdAt: new Date().toISOString() })
    setAttempts([])
    go(1)
  }

  const admin = view === 'overview'
    ? <Overview quiz={quiz} attempts={attempts} go={go} newQuiz={newQuiz}/>
    : view === 'create'
      ? (step === 1 ? <Upload quiz={quiz} setQuiz={setQuiz} go={go}/>
        : step === 2 ? <Topics quiz={quiz} setQuiz={setQuiz} go={go}/>
        : step === 3 ? <Plan quiz={quiz} setQuiz={setQuiz} go={go}/>
        : <Review quiz={quiz} setQuiz={setQuiz} go={go} showLive={showLive} preview={() => setStudent(true)}/>)
    : view === 'bank' ? <QuestionBank quiz={quiz} edit={() => go(4)}/>
    : view === 'live' ? <Live quiz={quiz} preview={() => setStudent(true)}/>
    : <Results attempts={attempts} quiz={quiz}/>

  if (publicJoin) return publicLoading
    ? <div className="student-wrap"><div className="join-card"><Brand/><h1>Loading quiz…</h1><p>Preparing your questions.</p></div></div>
    : <Student quiz={quiz} publicMode onComplete={saveAttempt}/>

  if (student) return <Student quiz={quiz} onComplete={saveAttempt} exit={() => setStudent(false)}/>

  return (
    <div className="app-shell">
      <Topbar preview={() => setStudent(true)}/>
      <div className="dashboard">
        <Sidebar view={view} setView={setView}/>
        <main className="main-content">{admin}</main>
      </div>
    </div>
  )
}
