import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { getQuizTotalMinutes } from '../lib/storage'
import { exportResultsToExcel } from '../lib/exportExcel'
import { Icon } from './Icons'
import { buildPaper } from '../lib/resultPdf'
import { Button, CopyButton } from './Shared'

// "In progress" while the student is still answering, "Marking…" while subjective answers are queued.
function scoreLabel(item) {
  if (item.status === 'in_progress') return 'In progress'
  if (item.gradingStatus === 'pending' || typeof item.score !== 'number') return 'Marking…'
  return `${item.score}%`
}

export function Overview({ quiz, attempts, go, setView, preview, newQuiz, endSession, reopenSession, onDelete }) {
  const questions = quiz.questions || []
  const total = questions.length || (quiz.mcqCount || 0) + (quiz.writtenCount || 0)
  // Only finished, fully marked attempts count towards averages.
  const scored = attempts.filter(item => typeof item.score === 'number')
  const average = scored.length
    ? Math.round(scored.reduce((sum, item) => sum + item.score, 0) / scored.length)
    : null
  const quizTitle = quiz.title?.trim() || (quiz.materialName ? quiz.materialName.replace(/\.[^.]+$/, '') : 'Untitled Assessment')
  const statusLabel = quiz.status === 'live' ? 'Live' : quiz.status === 'ended' ? 'Ended' : 'Draft'
  const statusClass = quiz.status === 'live' ? 'stat-live' : quiz.status === 'ended' ? 'stat-ended' : ''

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Dashboard</p>
          <h1>Assessment overview</h1>
          <p>Build assessments from study materials, launch live sessions, and review graded results.</p>
        </div>
        <div className="header-actions">
          <Button className="secondary" onClick={preview} disabled={!questions.length}>
            <Icon name="eye" size={15} />
            Student preview
          </Button>
          {onDelete && (
            <Button
              className="danger-outline"
              onClick={onDelete}
              disabled={quiz.status === 'live'}
              title={quiz.status === 'live' ? 'End the live session before deleting this quiz' : 'Delete this quiz and its results'}
            >
              <Icon name="trash" size={15} />
              Delete quiz
            </Button>
          )}
          <Button onClick={newQuiz}>
            <Icon name="plus" size={15} />
            New quiz
          </Button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Session status</span>
            <span className="stat-icon"><Icon name="live" size={16} /></span>
          </div>
          <b className={statusClass}>{statusLabel}</b>
        </div>
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Total questions</span>
            <span className="stat-icon"><Icon name="bank" size={16} /></span>
          </div>
          <b>{total}</b>
        </div>
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Submissions</span>
            <span className="stat-icon"><Icon name="users" size={16} /></span>
          </div>
          <b>{attempts.length}</b>
        </div>
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Average score</span>
            <span className="stat-icon"><Icon name="results" size={16} /></span>
          </div>
          <b>{average != null ? `${average}%` : '—'}</b>
        </div>
      </div>

      <section className="card dashboard-hero-card">
        <div>
          <p className="eyebrow">Active quiz</p>
          <h2>{quizTitle}</h2>
          <div className="dashboard-meta">
            <span><Icon name="file" size={14} /> {quiz.materialName || 'No material uploaded'}</span>
            <span>·</span>
            <span>{total} questions</span>
            <span>·</span>
            <span>{quiz.minutesPerQuestion || 1}m MCQ / {quiz.writtenMinutesPerQuestion ?? 3}m Concept</span>
          </div>
        </div>
        <div className="dashboard-actions">
          {questions.length > 0 && (
            <Button className="secondary" onClick={() => setView('bank')}>
              Question bank
            </Button>
          )}
          {quiz.status === 'live' && (
            <>
              <Button className="light" onClick={() => setView('live')}>
                Share live link
              </Button>
              <Button className="danger" onClick={endSession}>
                <Icon name="stop" size={15} />
                End session
              </Button>
            </>
          )}
          {quiz.status === 'ended' && (
            <>
              <Button className="secondary" onClick={() => setView('results')}>
                View results
              </Button>
              <Button className="light" onClick={reopenSession}>
                <Icon name="live" size={15} />
                Reopen session
              </Button>
            </>
          )}
          <Button onClick={() => go(questions.length ? 4 : quiz.topics?.length ? 3 : 1)}>
            {quiz.status === 'live' ? 'Manage quiz' : quiz.status === 'ended' ? 'Edit questions' : questions.length ? 'Review & launch' : 'Continue setup'}
            <Icon name="arrowRight" size={15} />
          </Button>
        </div>
      </section>

      {attempts.length > 0 && (
        <section className="card results-table">
          <div className="list-header">
            <div className="list-header-title">
              <b>Recent submissions</b>
              <span className="count-pill">{attempts.length}</span>
            </div>
            <Button className="ghost sm" onClick={() => setView('results')}>
              View all results
              <Icon name="arrowRight" size={14} />
            </Button>
          </div>
          {attempts.slice(0, 3).map(item => (
            <div className="result-item" key={item.id}>
              <div className="result-row">
                <div className="result-learner">
                  <b>
                    {item.name}
                    {item.status === 'terminated' && <span className="ended-early-pill" title={item.terminationReason || ''}>Ended early</span>}
                  </b>
                  <small>{item.email}</small>
                </div>
                <span className="result-time">
                  {new Date(item.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className={`score-badge ${item.score >= 70 ? 'high' : item.score >= 50 ? 'mid' : 'low'}`}>
                  {scoreLabel(item)}
                </span>
                <div className="result-feedback-cell">{item.feedback || 'Graded'}</div>
                <Button className="ghost sm" onClick={() => setView('results')}>Inspect</Button>
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  )
}

export function QuestionBank({ quiz, edit, startCreate }) {
  const [filter, setFilter] = useState('all')
  const questions = quiz.questions || []
  const filtered = filter === 'all' ? questions : questions.filter(q => q.type === filter)
  const mcqCount = questions.filter(q => q.type === 'mcq').length
  const writtenCount = questions.filter(q => q.type === 'written').length

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Question Bank</p>
          <h1>Quiz questions</h1>
          <p>Inspect every generated question, verify Bloom levels, or jump into the editor to refine wording and answer keys.</p>
        </div>
        <Button onClick={questions.length ? edit : startCreate}>
          <Icon name={questions.length ? 'sparkles' : 'plus'} size={15} />
          {questions.length ? 'Edit in studio' : 'Create from material'}
        </Button>
      </div>

      {questions.length > 0 && (
        <div className="filter-bar">
          <div className="filter-tabs" role="tablist">
            <button
              type="button"
              className={`filter-tab ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All ({questions.length})
            </button>
            <button
              type="button"
              className={`filter-tab ${filter === 'mcq' ? 'active' : ''}`}
              onClick={() => setFilter('mcq')}
            >
              Multiple choice ({mcqCount})
            </button>
            <button
              type="button"
              className={`filter-tab ${filter === 'written' ? 'active' : ''}`}
              onClick={() => setFilter('written')}
            >
              Concept ({writtenCount})
            </button>
          </div>
        </div>
      )}

      <section className="card bank-list">
        {filtered.length ? filtered.map((question, index) => (
          <article key={question.id} className="bank-row">
            <div className="bank-number">{index + 1}</div>
            <div>
              <div className="bank-meta">
                <span className={`type-badge ${question.type}`}>
                  {question.type === 'mcq' ? 'MCQ' : 'Concept'}
                </span>
                <span className="topic-tag">{question.topic}</span>
                {question.bloom && <span className="meta-pill">{question.bloom}</span>}
                {question.difficulty && <span className="meta-pill">{question.difficulty}</span>}
                {question.marks && <span className="meta-pill">{question.marks} pts</span>}
              </div>
              <b>{question.prompt}</b>
            </div>
            <span className={`grading-pill ${question.type === 'written' ? 'ai' : ''}`}>
              {question.type === 'mcq' ? 'Auto-scored' : 'AI % similarity'}
            </span>
          </article>
        )) : (
          <div className="empty-state">
            <div className="empty-state-icon"><Icon name="bank" size={22} /></div>
            <h3>No questions yet</h3>
            <p>Upload study material, choose your topics, and configure your question blueprint to populate the bank.</p>
            <Button onClick={startCreate}>
              <Icon name="plus" size={15} />
              Build a quiz
            </Button>
          </div>
        )}
      </section>
    </>
  )
}

export function Live({ quiz, attemptsCount = 0, preview, goReview, endSession, reopenSession, goResults }) {
  const url = `${window.location.origin}/join/${quiz.id}`
  const questions = quiz.questions || []
  const totalMinutes = getQuizTotalMinutes(quiz, questions)
  const title = quiz.title?.trim() || (quiz.materialName ? quiz.materialName.replace(/\.[^.]+$/, '') : 'Live Assessment')

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Live Session</p>
          <h1>
            {quiz.status === 'live'
              ? 'Session is live & accepting learners'
              : quiz.status === 'ended'
                ? 'This quiz session has ended'
                : 'Session is currently in draft'}
          </h1>
          <p>
            {quiz.status === 'live'
              ? 'Share the QR code or join URL below so students can enter, or end the session when everyone has finished.'
              : quiz.status === 'ended'
                ? 'New student joins and submissions are closed. Review the graded results or reopen the session anytime.'
                : 'Review your questions and start the live session before sharing the join link.'}
          </p>
        </div>
        <div className="header-actions">
          {quiz.status === 'live' && (
            <Button className="danger" onClick={endSession}>
              <Icon name="stop" size={15} />
              End current session
            </Button>
          )}
          {quiz.status === 'ended' && (
            <>
              <Button className="secondary" onClick={goResults}>
                <Icon name="results" size={15} />
                View results ({attemptsCount})
              </Button>
              <Button onClick={reopenSession}>
                <Icon name="live" size={15} />
                Reopen session
              </Button>
            </>
          )}
          {quiz.status === 'draft' && (
            <Button onClick={goReview}>
              Review & launch
              <Icon name="arrowRight" size={15} />
            </Button>
          )}
        </div>
      </div>

      {quiz.status === 'live' ? (
        <div className="launch-grid">
          <section className="quiz-poster">
            <div className="poster-top">
              <span className="status-pill is-live">
                <span className="status-dot" />
                Live Now
              </span>
              <span className="poster-code">ID: {quiz.id}</span>
            </div>
            <div>
              <h2>{title}</h2>
              <div className="poster-meta">
                <span>{questions.length} questions</span>
                <span>{totalMinutes} min total</span>
                <span>{quiz.minutesPerQuestion || 1}m MCQ · {quiz.writtenMinutesPerQuestion ?? 3}m Concept</span>
                <span>{attemptsCount} submitted</span>
              </div>
            </div>
            <div className="poster-bottom">
              <span>Source: <b>{quiz.materialName || 'Custom material'}</b></span>
              <span>AI concept grading active</span>
            </div>
          </section>

          <section className="card qr-card">
            <div className="qr-frame">
              <QRCodeSVG value={url} size={184} level="M" marginSize={0} fgColor="#7a1424" />
            </div>
            <h3>Scan to join quiz</h3>
            <div className="join-link">{url}</div>
            <div className="qr-actions">
              <CopyButton text={url} label="Copy link" className="secondary" />
              <Button onClick={preview}>
                <Icon name="external" size={15} />
                Preview
              </Button>
            </div>
          </section>
        </div>
      ) : quiz.status === 'ended' ? (
        <section className="card empty-state">
          <div className="empty-state-icon" style={{ background: 'var(--rose-soft)', color: 'var(--rose)' }}>
            <Icon name="stop" size={22} />
          </div>
          <h3>Session closed</h3>
          <p>
            <strong>{title}</strong> ended
            {quiz.endedAt ? ` at ${new Date(quiz.endedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.
            {' '}Students visiting the join link will see that this session is closed.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Button className="secondary" onClick={goResults}>
              <Icon name="results" size={15} />
              View {attemptsCount} submission{attemptsCount === 1 ? '' : 's'}
            </Button>
            <Button onClick={reopenSession}>
              <Icon name="live" size={15} />
              Reopen session
            </Button>
          </div>
        </section>
      ) : (
        <section className="card empty-state">
          <div className="empty-state-icon"><Icon name="live" size={22} /></div>
          <h3>Not launched yet</h3>
          <p>Your quiz is still in draft mode. Finalize your questions and launch to generate a live student join link.</p>
          <Button onClick={goReview}>
            Go to Review & Launch
            <Icon name="arrowRight" size={15} />
          </Button>
        </section>
      )}
    </>
  )
}

// Full breakdown of one attempt: every question in the order the student saw it.
function AttemptBreakdown({ quiz, attempt }) {
  const paper = buildPaper({ questions: quiz.questions || [], attempt, released: true, quizTitle: quiz.title })
  const letters = ['A', 'B', 'C', 'D', 'E', 'F']
  return (
    <div className="attempt-breakdown">
      <div className="attempt-breakdown-head">
        <span><b>{paper.student.rollNumber || '—'}</b> · {paper.student.department || '—'} · Sem {paper.student.semester || '—'} · {paper.student.session || '—'}</span>
        <span>
          {paper.summary.mcqCount > 0 && `MCQs ${paper.summary.mcqCorrect}/${paper.summary.mcqCount} correct · `}
          Total {paper.exam.totalEarned}/{paper.exam.totalMax} marks
        </span>
      </div>
      {paper.exam.terminated && (
        <div className="notice-banner error" style={{ margin: '0 0 10px' }}>
          <span><b>Ended early:</b> {String(attempt.terminationReason || 'left the exam window').replace(/[.\s]+$/, '')}. Answered questions were marked.</span>
        </div>
      )}
      {paper.items.map(item => {
        const tone = item.earned >= item.max ? 'full' : item.earned <= 0 ? 'zero' : 'part'
        return (
          <div className={`bd-item bd-${tone}`} key={item.number}>
            <div className="bd-top">
              <span className="bd-num">Q{item.number}</span>
              <span className="bd-type">{item.type === 'mcq' ? 'MCQ' : 'Subjective'}{item.topic ? ` · ${item.topic}` : ''}</span>
              <span className="bd-marks">{item.earned}/{item.max}</span>
            </div>
            <p className="bd-prompt">{item.prompt}</p>
            {item.type === 'mcq' ? (
              <ul className="bd-options">
                {item.options.map((option, index) => {
                  const chosen = option === item.answer
                  const isKey = option === item.correct
                  return (
                    <li key={option} className={`${isKey ? 'is-key' : ''} ${chosen && !isKey ? 'is-wrong' : ''}`}>
                      <span className="bd-letter">{letters[index] || index + 1}</span>
                      {option}
                      {chosen && <em>{isKey ? ' — student’s answer, correct' : ' — student’s answer'}</em>}
                      {!chosen && isKey && <em> — correct answer</em>}
                    </li>
                  )
                })}
                {!item.answer && <li className="is-wrong"><em>Not answered</em></li>}
              </ul>
            ) : (
              <div className="bd-written">
                <p><span>Student answer</span>{item.answer || <em>No answer written</em>}</p>
                {item.referenceAnswer && <p><span>Model answer</span>{item.referenceAnswer}</p>}
                {item.similarity != null && <p><span>Concept match</span>{item.similarity}%</p>}
                {item.feedback && <p><span>AI-assisted remarks</span>{item.feedback}</p>}
                {item.matched.length > 0 && <p><span>Points covered</span>{item.matched.join('; ')}</p>}
                {item.missing.length > 0 && <p><span>Points missed</span>{item.missing.join('; ')}</p>}
              </div>
            )}
            {item.explanation && <p className="bd-expl">{item.explanation}</p>}
          </div>
        )
      })}
    </div>
  )
}

export function Results({ attempts, quiz }) {
  const [expandedId, setExpandedId] = useState(null)
  const [pdfBusyId, setPdfBusyId] = useState('')

  // Admins always get the full checked paper, including correct and model answers.
  const downloadAttemptPdf = async attempt => {
    if (pdfBusyId) return
    setPdfBusyId(attempt.id)
    try {
      const { buildPaper, downloadResultPdf } = await import('../lib/resultPdf')
      await downloadResultPdf(buildPaper({ questions: quiz.questions || [], attempt, released: true, quizTitle: quiz.title }))
    } catch (error) {
      window.alert(error.message || 'Could not create the PDF.')
    } finally {
      setPdfBusyId('')
    }
  }
  const questions = quiz.questions || []
  const writtenQuestions = questions.filter(q => q.type === 'written')

  // Only finished, fully marked attempts count towards averages.
  const scored = attempts.filter(item => typeof item.score === 'number')
  const average = scored.length
    ? Math.round(scored.reduce((sum, item) => sum + item.score, 0) / scored.length)
    : 0
  const highest = scored.length
    ? Math.max(...scored.map(item => item.score))
    : null

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Results & Analytics</p>
          <h1>Student performance</h1>
          <p>Multiple-choice answers are auto-scored. Written responses are evaluated by AI for conceptual similarity.</p>
        </div>
        <div className="header-actions">
          <Button
            className="secondary"
            disabled={!attempts.length}
            onClick={() => exportResultsToExcel({ quiz, attempts })}
          >
            <Icon name="download" size={15} />
            Export Excel (.xlsx)
          </Button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Submitted attempts</span>
            <span className="stat-icon"><Icon name="users" size={16} /></span>
          </div>
          <b>{attempts.length}</b>
        </div>
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Class average</span>
            <span className="stat-icon"><Icon name="results" size={16} /></span>
          </div>
          <b>{attempts.length ? `${average}%` : '—'}</b>
        </div>
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Top score</span>
            <span className="stat-icon"><Icon name="sparkles" size={16} /></span>
          </div>
          <b>{highest != null ? `${highest}%` : '—'}</b>
        </div>
        <div className="card stat-card">
          <div className="stat-card-top">
            <span>Written prompts</span>
            <span className="stat-icon"><Icon name="file" size={16} /></span>
          </div>
          <b>{writtenQuestions.length}</b>
        </div>
      </div>

      <section className="card results-table">
        <div className="result-head">
          <span>Learner</span>
          <span>Submitted</span>
          <span>Score</span>
          <span>Evaluation</span>
          <span>Details</span>
        </div>

        {attempts.length ? attempts.map(item => {
          const isOpen = expandedId === item.id
          const tone = item.score >= 70 ? 'high' : item.score >= 50 ? 'mid' : 'low'
          const gradingList = item.writtenGrading || []

          return (
            <div className="result-item" key={item.id}>
              <div className="result-row">
                <div className="result-learner">
                  <b>{item.name}{item.status === 'terminated' && <span className="ended-early-pill" title={item.terminationReason || ''}>Ended early</span>}</b>
                  <small>{item.email}</small>
                </div>
                <span className="result-time">
                  {new Date(item.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className={`score-badge ${typeof item.score === 'number' ? tone : 'mid'}`}>{scoreLabel(item)}</span>
                <div className="result-feedback-cell">
                  {item.feedback || 'Grading complete'}
                  {item.writtenScore != null && (
                    <span className="written-score">Written match: {item.writtenScore}%</span>
                  )}
                </div>
                <div className="result-row-actions">
                  <Button
                    className="secondary sm"
                    onClick={() => setExpandedId(isOpen ? null : item.id)}
                  >
                    {isOpen ? 'Hide' : 'Breakdown'}
                  </Button>
                  <Button className="dark sm" onClick={() => downloadAttemptPdf(item)} disabled={pdfBusyId === item.id} title="Download this student's checked paper">
                    <Icon name="download" size={13} />
                    {pdfBusyId === item.id ? '…' : 'PDF'}
                  </Button>
                </div>
              </div>

              {isOpen && <AttemptBreakdown quiz={quiz} attempt={item} />}
            </div>
          )
        }) : (
          <div className="empty-state">
            <div className="empty-state-icon"><Icon name="results" size={22} /></div>
            <h3>No submissions yet</h3>
            <p>Once students complete your live quiz, their scores and AI-graded written evaluations will appear here.</p>
          </div>
        )}
      </section>
    </>
  )
}
