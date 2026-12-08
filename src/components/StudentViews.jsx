import { useCallback, useEffect, useRef, useState } from 'react'
import { buildQuizQuestions } from '../lib/documents'
import { api } from '../lib/api'
import { getQuestionMinutes, getQuizTotalMinutes } from '../lib/storage'
import { Icon } from './Icons'
import { Brand, Button } from './Shared'
import { buildPaper, downloadResultPdf } from '../lib/resultPdf'

// Session years offered to new students: next year back to 2015 (newest first).
const SESSION_YEARS = Array.from({ length: new Date().getFullYear() + 2 - 2015 }, (_, i) => String(new Date().getFullYear() + 1 - i))

// Shown after the student presses Exit, if the browser does not allow the page to close its own tab.
function ExitScreen() {
  return (
    <div className="student-wrap">
      <div className="student-topbar">
        <Brand />
      </div>
      <div className="student-card student-exit-card">
        <div className="student-exit-icon">
          <Icon name="check" size={26} />
        </div>
        <h1>Quiz finished</h1>
        <p>Your answers have been submitted and your result has been emailed to you.</p>
        <p className="student-exit-close">You can now close this tab.</p>
      </div>
    </div>
  )
}

export function StudentResult({ result, name, questions, exit, publicMode, onRefresh, quizTitle }) {
  const [exited, setExited] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [pdfError, setPdfError] = useState('')
  // Live exams hide the answer key until the session ends (the server decides).
  const released = result.answersReleased !== false
  const marksById = new Map((result.questionMarks || []).map(item => [item.id, item]))

  const downloadPdf = async () => {
    if (pdfBusy) return
    setPdfBusy(true)
    setPdfError('')
    try {
      // `questions` are already in this student's order (and option order), so no reordering here.
      const paper = buildPaper({
        questions,
        attempt: { ...result, questionOrder: questions.map(q => q.id), optionOrder: {} },
        questionMarks: result.questionMarks,
        key: result.questionKey,
        released,
        quizTitle: quizTitle || result.quizTitle,
      })
      await downloadResultPdf(paper)
    } catch (error) {
      setPdfError(error.message || 'Could not create the PDF.')
    } finally {
      setPdfBusy(false)
    }
  }

  const checkAnswers = async () => {
    if (!onRefresh || refreshing) return
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  // Browsers only let a page close a tab it opened itself, so if closing is refused
  // the quiz is cleared from the screen and the student is told to close the tab.
  const exitQuiz = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    window.close()
    window.setTimeout(() => {
      setExited(true)
      window.history.replaceState(null, '', window.location.pathname)
      window.scrollTo(0, 0)
    }, 300)
  }

  if (exited) return <ExitScreen />

  const keyMap = new Map((result.questionKey || []).map(item => [item.id, item]))
  const resolvedQuestions = questions.map(q => {
    const key = keyMap.get(q.id)
    return key ? { ...q, ...key } : q
  })

  const mcqQuestions = resolvedQuestions.filter(q => q.type === 'mcq')
  const writtenQuestions = resolvedQuestions.filter(q => q.type === 'written')
  const answers = result.answers || {}
  const writtenGrading = result.writtenGrading || []

  const mcqRows = mcqQuestions.map(q => ({
    id: q.id,
    topic: q.topic,
    prompt: q.prompt,
    explanation: released ? q.explanation : '',
    studentAnswer: answers[q.id] || 'No answer selected',
    correct: released ? q.correct : null,
    isCorrect: marksById.has(q.id) ? Boolean(marksById.get(q.id).isCorrect) : Boolean(q.correct && answers[q.id] === q.correct),
  }))

  const writtenRows = writtenQuestions.map(q => {
    const grading = writtenGrading.find(g => g.questionId === q.id)
    return {
      id: q.id,
      topic: q.topic,
      prompt: q.prompt,
      studentAnswer: answers[q.id] || '',
      referenceAnswer: grading?.referenceAnswer || q.referenceAnswer || '',
      similarity: grading?.similarity ?? null,
      matchedConcepts: grading?.matchedConcepts || [],
      missingConcepts: grading?.missingConcepts || [],
      feedback: grading?.feedback || '',
    }
  })

  const mcqCorrect = result.mcqCorrect ?? mcqRows.filter(r => r.isCorrect).length
  const writtenAvg =
    result.writtenScore ??
    (writtenRows.length && writtenRows.some(r => r.similarity != null)
      ? Math.round(writtenRows.reduce((s, r) => s + (r.similarity ?? 0), 0) / writtenRows.length)
      : null)

  const score = result.score ?? 0
  const scoreColor = score >= 70 ? '#059669' : score >= 50 ? '#d97706' : '#dc2626'
  const grade =
    score >= 90 ? 'Excellent' : score >= 70 ? 'Proficient' : score >= 50 ? 'Developing' : 'Needs review'

  return (
    <div className="student-wrap">
      <div className="student-topbar">
        <Brand />
        {!publicMode && (
          <Button className="secondary sm" onClick={exit}>
            <Icon name="arrowLeft" size={14} />
            Back to admin
          </Button>
        )}
        {publicMode && (
          <Button className="dark sm" onClick={exitQuiz}>
            <Icon name="logout" size={14} />
            Exit
          </Button>
        )}
      </div>

      <div className="result-full-card">
        <div className="result-hero">
          <div className="result-score-ring" style={{ '--score-color': scoreColor }}>
            <svg viewBox="0 0 100 100" className="ring-svg">
              <circle cx="50" cy="50" r="42" className="ring-bg" />
              <circle
                cx="50"
                cy="50"
                r="42"
                className="ring-fill"
                style={{ strokeDashoffset: `${264 - (264 * score) / 100}` }}
              />
            </svg>
            <div className="ring-label">
              <b style={{ color: scoreColor }}>{score}%</b>
              <span>{grade}</span>
            </div>
          </div>

          <div className="result-hero-text">
            <h1>Assessment complete</h1>
            <p>Great effort, {name}. Here is your complete score and AI concept analysis.</p>
            <div className="result-quick-stats">
              {mcqQuestions.length > 0 && (
                <div>
                  <b>{mcqCorrect}/{mcqQuestions.length}</b>
                  <span>MCQ correct</span>
                </div>
              )}
              {writtenAvg != null && (
                <div>
                  <b>{writtenAvg}%</b>
                  <span>Concept match</span>
                </div>
              )}
              {result.totalMarks > 0 && (
                <div>
                  <b>{result.earnedMarks}/{result.totalMarks}</b>
                  <span>Marks earned</span>
                </div>
              )}
              <div>
                <b>{score}%</b>
                <span>Final score</span>
              </div>
            </div>
          </div>
        </div>

        {result.status === 'terminated' && (
          <div className="notice-banner error" style={{ marginBottom: 14 }}>
            <Icon name="stop" size={16} />
            <span>
              <b>Ended early.</b> {result.terminationReason || 'You left the exam window.'} Questions you answered before that were
              marked; unanswered questions score zero. This attempt cannot be reopened.
            </span>
          </div>
        )}
        <div className="result-actions">
          <Button className="gold" onClick={downloadPdf} disabled={pdfBusy}>
            <Icon name="download" size={15} />
            {pdfBusy ? 'Preparing PDF…' : 'Download result (PDF)'}
          </Button>
          {!released && onRefresh && (
            <Button className="secondary" onClick={checkAnswers} disabled={refreshing}>
              {refreshing ? 'Checking…' : 'Check for correct answers'}
            </Button>
          )}
        </div>
        {pdfError && <div className="notice-banner error" style={{ marginBottom: 12 }}><span>{pdfError}</span></div>}
        {!released && (
          <div className="notice-banner warning" style={{ marginBottom: 16 }}>
            <Icon name="clock" size={16} />
            <span>Correct answers and model answers will be shown after the exam session ends. Your marks below are final.</span>
          </div>
        )}

        {mcqRows.length > 0 && (
          <>
            <div className="result-section-head">Multiple Choice Breakdown</div>
            <div className="result-breakdown">
              {mcqRows.map(row => (
                <div key={row.id} className={`result-q-row ${row.isCorrect ? 'correct' : 'wrong'}`}>
                  <div className="result-q-num">
                    <Icon name={row.isCorrect ? 'check' : 'close'} size={17} />
                  </div>
                  <div>
                    <p className="result-q-topic">{row.topic}</p>
                    <p className="result-q-prompt">{row.prompt}</p>
                    <div className="result-q-answers">
                      <span className={`result-ans ${row.isCorrect ? 'ans-correct' : 'ans-wrong'}`}>
                        Your answer: <b>{row.studentAnswer}</b>
                      </span>
                      {!row.isCorrect && row.correct && (
                        <span className="result-ans correct-ans">
                          Correct answer: <b>{row.correct}</b>
                        </span>
                      )}
                    </div>
                    {row.explanation && <p className="result-explanation">{row.explanation}</p>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {writtenRows.length > 0 && (
          <>
            <div className="result-section-head">Concept Answers — AI Similarity Analysis</div>
            <div className="result-breakdown">
              {writtenRows.map(row => (
                <div key={row.id} className="result-q-row written-result">
                  <div className="result-q-num written-num">
                    {row.similarity != null ? `${row.similarity}%` : '—'}
                  </div>
                  <div>
                    <p className="result-q-topic">{row.topic}</p>
                    <p className="result-q-prompt">{row.prompt}</p>

                    <div className="result-answer-compare">
                      <div>
                        <span className="compare-label">Your answer</span>
                        <div className="result-written-answer">
                          {row.studentAnswer || <em>No answer submitted</em>}
                        </div>
                      </div>
                      {row.referenceAnswer && (
                        <div>
                          <span className="compare-label">Expected book / concept answer</span>
                          <div className="result-reference-answer">{row.referenceAnswer}</div>
                        </div>
                      )}
                    </div>

                    {row.similarity != null && (
                      <div className="result-similarity-bar">
                        <div className="sim-bar-track">
                          <div
                            className="sim-bar-fill"
                            style={{
                              width: `${row.similarity}%`,
                              backgroundColor:
                                row.similarity >= 70 ? '#059669' : row.similarity >= 40 ? '#d97706' : '#dc2626',
                            }}
                          />
                        </div>
                        <span>{row.similarity}% similar to right answer</span>
                      </div>
                    )}

                    {(row.matchedConcepts.length > 0 || row.missingConcepts.length > 0) && (
                      <div className="concept-chips">
                        {row.matchedConcepts.map((c, idx) => (
                          <span key={`m-${idx}`} className="concept-chip matched">
                            <Icon name="check" size={12} /> {c}
                          </span>
                        ))}
                        {row.missingConcepts.map((c, idx) => (
                          <span key={`x-${idx}`} className="concept-chip missed">
                            Missing: {c}
                          </span>
                        ))}
                      </div>
                    )}

                    {row.feedback && <p className="result-ai-feedback">{row.feedback}</p>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {!publicMode && (
          <Button className="primary lg full" style={{ marginTop: 28 }} onClick={exit}>
            <Icon name="arrowLeft" size={16} />
            Return to admin workspace
          </Button>
        )}
        {publicMode && (
          <Button className="dark lg full" style={{ marginTop: 28 }} onClick={exitQuiz}>
            <Icon name="logout" size={16} />
            Exit quiz
          </Button>
        )}
      </div>
    </div>
  )
}

export function Student({ quiz, onStart, onComplete, exit, publicMode, loadError }) {
  const sourceQuestions = quiz.questions?.length ? quiz.questions : buildQuizQuestions(quiz)
  const [orderedQuestions, setOrderedQuestions] = useState(sourceQuestions)
  const questions = orderedQuestions
  const [joined, setJoined] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [rollNumber, setRollNumber] = useState('')
  const [studentProfile, setStudentProfile] = useState(null)
  const [verificationToken, setVerificationToken] = useState('')
  const [verificationCode, setVerificationCode] = useState('')
  const [verificationStage, setVerificationStage] = useState('roll')
  const [verificationBusy, setVerificationBusy] = useState(false)
  // Roll-number lookup: 'idle' | 'checking' | 'found' (locked details) | 'new' (open exam, manual form) | 'error'
  const [lookupState, setLookupState] = useState('idle')
  const [joinOptions, setJoinOptions] = useState({ departments: [], sessions: [], sections: [], semesters: [] })
  const [walkIn, setWalkIn] = useState({ name: '', email: '', department: '', semester: '', session: '', section: '' })
  const lookupSeq = useRef(0)
  const [sessionTerm, sessionYear] = (walkIn.session || ' ').split(' ')
  // Stored as "Fall 2026" once both parts are chosen.
  const setSessionPart = (term, year) => setWalkIn(current => ({ ...current, session: `${term || ''} ${year || ''}` }))
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const [result, setResult] = useState(null)
  const [submitError, setSubmitError] = useState('')
  const [joinError, setJoinError] = useState('')
  const [securityEnded, setSecurityEnded] = useState(false)
  const [securityMessage, setSecurityMessage] = useState('')
  const [grading, setGrading] = useState(false)
  const current = questions[index]
  const [secondsLeft, setSecondsLeft] = useState(() => getQuestionMinutes(quiz, questions[0]) * 60)

  const answersRef = useRef(answers)
  const timeoutLockRef = useRef(false)
  const attemptIdRef = useRef('')
  const resultTokenRef = useRef('')
  const securityLockRef = useRef(false)
  const fullscreenEnforcedRef = useRef(false)
  const quizTitle = quiz.title?.trim() || (quiz.materialName ? quiz.materialName.replace(/\.[^.]+$/, '') : 'Live Quiz')
  const totalMinutes = getQuizTotalMinutes(quiz, questions)

  const startClaimedQuiz = async token => {
    const claimed = onStart
      ? await onStart({ verificationToken: token, startedAt: new Date().toISOString() })
      : { id: crypto.randomUUID() }
    attemptIdRef.current = claimed.id
    resultTokenRef.current = claimed.resultToken || ''
    if (Array.isArray(claimed.questionOrder) && claimed.questionOrder.length) {
      const byId = new Map(sourceQuestions.map(question => [question.id, question]))
      const optionOrder = claimed.optionOrder || {}
      setOrderedQuestions(
        claimed.questionOrder
          .map(id => byId.get(id))
          .filter(Boolean)
          .map(question => {
            const order = optionOrder[question.id]
            if (question.type !== 'mcq' || !Array.isArray(order) || order.length !== (question.options || []).length) return question
            return { ...question, options: order.map(index => question.options[index]) }
          }),
      )
    }
    setJoined(true)
    if (publicMode && document.fullscreenEnabled && document.documentElement.requestFullscreen) {
      try {
        await document.documentElement.requestFullscreen()
        fullscreenEnforcedRef.current = Boolean(document.fullscreenElement)
      } catch {
        fullscreenEnforcedRef.current = false
      }
    }
  }

  const resetLookup = value => {
    setRollNumber(value)
    setStudentProfile(null)
    setLookupState('idle')
    setJoinError('')
  }

  // Checks the roll number in the Student Directory as soon as it is entered.
  const lookupRoll = async () => {
    const roll = rollNumber.trim()
    if (!roll || lookupState === 'checking' || lookupState === 'found' || lookupState === 'new') return
    const seq = ++lookupSeq.current
    setLookupState('checking')
    setJoinError('')
    try {
      const lookup = await api.lookupStudent(quiz.id, roll)
      if (seq !== lookupSeq.current) return
      if (lookup.found) {
        setStudentProfile(lookup.student)
        setName(lookup.student.name)
        setEmail(lookup.student.email)
        setLookupState('found')
      } else {
        setJoinOptions(lookup.options || { departments: [], sessions: [], sections: [], semesters: [] })
        setLookupState('new')
      }
    } catch (error) {
      if (seq !== lookupSeq.current) return
      setLookupState('error')
      setJoinError(error.message || 'Could not check this roll number.')
    }
  }

  const sendCode = async event => {
    event.preventDefault()
    if (verificationBusy) return
    if (lookupState !== 'found' && lookupState !== 'new') {
      await lookupRoll()
      return
    }
    setVerificationBusy(true)
    setJoinError('')
    try {
      const payload = lookupState === 'new' ? { rollNumber: rollNumber.trim(), ...walkIn } : { rollNumber: rollNumber.trim() }
      const delivery = await api.requestStudentCode(quiz.id, payload)
      setStudentProfile(delivery.student)
      setName(delivery.student.name)
      setEmail(delivery.student.email)
      setVerificationToken(delivery.token)
      setVerificationStage('code')
    } catch (error) {
      setJoinError(error.message || 'Could not send the verification code.')
    } finally {
      setVerificationBusy(false)
    }
  }

  const verifyAndStart = async event => {
    event.preventDefault()
    if (!verificationCode.trim() || verificationBusy) return
    setVerificationBusy(true)
    setJoinError('')
    try {
      const verified = await api.verifyStudentCode(quiz.id, {
        token: verificationToken,
        code: verificationCode.trim(),
      })
      setStudentProfile(verified.student)
      setName(verified.student.name)
      setEmail(verified.student.email)
      await startClaimedQuiz(verified.verificationToken)
    } catch (error) {
      setJoinError(error.message || 'The verification code is invalid.')
    } finally {
      setVerificationBusy(false)
    }
  }

  const setAnswer = value => {
    setAnswers(items => {
      const next = { ...items, [current.id]: value }
      answersRef.current = next
      return next
    })
  }

  const submit = useCallback(async () => {
    if (grading || submitted) return
    setGrading(true)
    setSubmitError('')
    const attempt = {
      id: attemptIdRef.current || crypto.randomUUID(),
      name,
      email,
      completedAt: new Date().toISOString(),
      answers: answersRef.current,
    }
    const saved = await onComplete(attempt)
    if (saved?.error) {
      setSubmitError(saved.error)
      setGrading(false)
      return
    }
    setResult(saved || attempt)
    setSubmitted(true)
    setGrading(false)
  }, [email, grading, name, onComplete, submitted])

  const terminateForSecurity = useCallback(reason => {
    if (!publicMode || !joined || submitted || securityLockRef.current) return
    securityLockRef.current = true
    setSecurityMessage(reason)
    setSecurityEnded(true)
    // The answers given so far are marked; the student then sees their result (with an "Ended early" banner).
    Promise.resolve(
      onComplete({
        id: attemptIdRef.current || crypto.randomUUID(),
        name,
        email,
        completedAt: new Date().toISOString(),
        status: 'terminated',
        securityViolation: true,
        terminationReason: reason,
        answers: answersRef.current,
      }),
    )
      .then(saved => {
        if (saved && !saved.error) {
          setResult({ ...saved, status: 'terminated', terminationReason: saved.terminationReason || reason })
          setSubmitted(true)
        }
      })
      .catch(() => {})
  }, [email, joined, name, onComplete, publicMode, submitted])

  useEffect(() => {
    if (!publicMode || !joined || submitted || securityEnded) return undefined

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        terminateForSecurity('The quiz ended because the quiz tab was hidden or another tab/window was opened.')
      }
    }
    const handleBlur = () => {
      if (document.visibilityState !== 'hidden') {
        terminateForSecurity('The quiz ended because the quiz window lost focus.')
      }
    }
    const handleFullscreenChange = () => {
      if (fullscreenEnforcedRef.current && !document.fullscreenElement) {
        terminateForSecurity('The quiz ended because fullscreen mode was exited.')
      }
    }
    const handleKeyDown = event => {
      const key = String(event.key || '').toLowerCase()
      const browserShortcut = event.ctrlKey || event.metaKey || event.altKey
      const restricted = key === 'escape' || key === 'f5' || key === 'f11' || (browserShortcut && ['l', 'r', 't', 'w', 'n'].includes(key))
      if (restricted) {
        event.preventDefault()
        terminateForSecurity('The quiz ended because a browser navigation or window shortcut was used.')
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('blur', handleBlur)
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('blur', handleBlur)
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [joined, publicMode, securityEnded, submitted, terminateForSecurity])

  useEffect(() => {
    timeoutLockRef.current = false
    setSecondsLeft(getQuestionMinutes(quiz, current) * 60)
  }, [index, current, quiz.minutesPerQuestion, quiz.writtenMinutesPerQuestion])

  useEffect(() => {
    if (!joined || submitted || grading || !current) return undefined
    const timer = window.setInterval(() => {
      setSecondsLeft(value => (value > 0 ? value - 1 : 0))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [joined, submitted, grading, current])

  useEffect(() => {
    if (!joined || submitted || grading || !current || secondsLeft > 0 || timeoutLockRef.current) return
    timeoutLockRef.current = true
    if (index >= questions.length - 1) {
      submit()
    } else {
      setIndex(v => v + 1)
    }
  }, [secondsLeft, joined, submitted, grading, current, index, questions.length, submit])

  const timerLabel = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`

  if (grading) {
    return (
      <div className="student-wrap">
        <div className="join-card" style={{ textAlign: 'center' }}>
          <Brand />
          <div className="upload-badge" style={{ margin: '28px auto 18px' }}>
            <span className="spinner" />
          </div>
          <h1>Evaluating your answers…</h1>
          <p>AI is comparing your conceptual responses with the textbook reference answers to compute your similarity score.</p>
        </div>
      </div>
    )
  }

  if (securityEnded && !(submitted && result)) {
    return (
      <div className="student-wrap">
        <div className="join-card" style={{ textAlign: 'center' }}>
          <Brand />
          <div className="empty-state-icon" style={{ margin: '26px auto 12px', background: 'var(--rose-soft)', color: 'var(--rose)' }}>
            <Icon name="stop" size={22} />
          </div>
          <h1>Assessment ended</h1>
          <p>{securityMessage}</p>
          <p><strong>This attempt is locked and cannot be reopened.</strong> Your answers so far are being marked…</p>
          <span className="spinner" style={{ margin: '8px auto' }} />
        </div>
      </div>
    )
  }

  if (submitted && result) {
    return (
      <StudentResult
        result={result}
        name={name}
        questions={questions}
        exit={exit}
        publicMode={publicMode}
        quizTitle={quizTitle}
        onRefresh={
          publicMode && resultTokenRef.current
            ? async () => {
                const fresh = await api.getMyResult(quiz.id, attemptIdRef.current, resultTokenRef.current)
                setResult(current => ({ ...current, ...fresh }))
              }
            : undefined
        }
      />
    )
  }

  if (publicMode && (loadError || quiz.status !== 'live' || !questions.length)) {
    const isEnded = !loadError && quiz.status === 'ended'
    return (
      <div className="student-wrap">
        <div className="join-card" style={{ textAlign: 'center' }}>
          <Brand />
          <div
            className="empty-state-icon"
            style={{
              margin: '26px auto 12px',
              ...(isEnded ? { background: 'var(--rose-soft)', color: 'var(--rose)' } : {}),
            }}
          >
            <Icon name={isEnded ? 'stop' : 'alert'} size={22} />
          </div>
          <h1>{isEnded ? 'Session has ended' : 'Session unavailable'}</h1>
          <p>
            {loadError
              ? 'We could not find this quiz session. Double-check the link with your instructor.'
              : isEnded
                ? 'This quiz session was closed by the instructor and is no longer accepting new responses.'
                : 'This assessment is not currently live or has no published questions yet.'}
          </p>
        </div>
      </div>
    )
  }

  if (!joined) {
    return (
      <div className="student-wrap">
        <div className="student-topbar">
          <Brand />
          {!publicMode && (
            <Button className="secondary sm" onClick={exit}>
              <Icon name="arrowLeft" size={14} />
              Exit preview
            </Button>
          )}
        </div>

        <div className="join-card">
          <div className="session-tag">
            <span className="status-dot" />
            Live Assessment
          </div>
          <h1>{quizTitle}</h1>
          <p>{publicMode ? 'Enter your roll number to begin. A verification code will be sent to your email.' : 'Enter your name and school email to begin.'}</p>
          {joinError && (
            <div className="notice-banner error" style={{ margin: '18px 0 0' }}>
              <Icon name="alert" size={17} />
              <span>{joinError}</span>
            </div>
          )}

          <div className="join-meta-pills">
            <span><Icon name="bank" size={14} /> {questions.length} questions</span>
            <span><Icon name="clock" size={14} /> {totalMinutes} min total</span>
          </div>

          {publicMode ? (
            verificationStage === 'roll' ? (
              <form className="join-form" onSubmit={sendCode}>
                <label className="field">
                  <span className="field-label">Roll number</span>
                  <input
                    className="input"
                    value={rollNumber}
                    onChange={e => resetLookup(e.target.value)}
                    onBlur={lookupRoll}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && lookupState !== 'found' && lookupState !== 'new') {
                        e.preventDefault()
                        lookupRoll()
                      }
                    }}
                    placeholder="e.g. S25-DPT-300003"
                    required
                    autoComplete="off"
                  />
                  {lookupState === 'checking' && <small className="join-hint">Checking roll number…</small>}
                  {lookupState === 'found' && <small className="join-hint ok">Registered student found. Your details are filled in below.</small>}
                  {lookupState === 'new' && <small className="join-hint">New student: fill in your details. The code will be sent to your email.</small>}
                </label>

                {lookupState === 'found' && studentProfile && (
                  <div className="join-locked">
                    {[
                      ['Full name', studentProfile.name],
                      ['Email (code is sent here)', studentProfile.email],
                      ['Department', studentProfile.department],
                      ['Semester', studentProfile.semester],
                      ['Session', studentProfile.session],
                      ['Section', studentProfile.section || '—'],
                    ].map(([label, value]) => (
                      <label className="field" key={label}>
                        <span className="field-label">{label} <Icon name="lock" size={11} /></span>
                        <input className="input" value={value || ''} readOnly disabled />
                      </label>
                    ))}
                  </div>
                )}

                {lookupState === 'new' && (
                  <div className="join-new">
                    <label className="field">
                      <span className="field-label">Full name</span>
                      <input className="input" value={walkIn.name} onChange={e => setWalkIn({ ...walkIn, name: e.target.value })} placeholder="Your full name" required />
                    </label>
                    <label className="field">
                      <span className="field-label">Email (code is sent here)</span>
                      <input className="input" type="email" value={walkIn.email} onChange={e => setWalkIn({ ...walkIn, email: e.target.value })} placeholder="you@example.com" required />
                    </label>
                    <label className="field">
                      <span className="field-label">Department</span>
                      {joinOptions.departments.length ? (
                        <select className="input" value={walkIn.department} onChange={e => setWalkIn({ ...walkIn, department: e.target.value })} required>
                          <option value="">Choose department</option>
                          {joinOptions.departments.map(option => <option key={option} value={option}>{option}</option>)}
                        </select>
                      ) : (
                        <input className="input" value={walkIn.department} onChange={e => setWalkIn({ ...walkIn, department: e.target.value })} required />
                      )}
                    </label>
                    <label className="field">
                      <span className="field-label">Semester</span>
                      <select className="input" value={walkIn.semester} onChange={e => setWalkIn({ ...walkIn, semester: e.target.value })} required>
                        <option value="">Choose semester</option>
                        {(joinOptions.semesters.length ? joinOptions.semesters : ['1', '2', '3', '4', '5', '6', '7', '8']).map(option => (
                          <option key={option} value={option}>Semester {option}</option>
                        ))}
                      </select>
                    </label>
                    <div className="field">
                      <span className="field-label">Session</span>
                      <div className="join-session">
                        <select className="input" value={sessionTerm} onChange={e => setSessionPart(e.target.value, sessionYear)} required aria-label="Session term">
                          <option value="">Fall / Spring</option>
                          <option value="Fall">Fall</option>
                          <option value="Spring">Spring</option>
                        </select>
                        <select className="input" value={sessionYear} onChange={e => setSessionPart(sessionTerm, e.target.value)} required aria-label="Session year">
                          <option value="">Year</option>
                          {SESSION_YEARS.map(year => <option key={year} value={year}>{year}</option>)}
                        </select>
                      </div>
                    </div>
                    <label className="field">
                      <span className="field-label">Section (optional)</span>
                      <input
                        className="input"
                        value={walkIn.section}
                        onChange={e => setWalkIn({ ...walkIn, section: e.target.value.slice(0, 20) })}
                        placeholder="e.g. A — leave empty if none"
                      />
                    </label>
                  </div>
                )}

                <Button
                  type="submit"
                  className="primary lg full"
                  disabled={!rollNumber.trim() || verificationBusy || lookupState === 'checking' || lookupState === 'error' || !questions.length}
                >
                  {verificationBusy
                    ? 'Sending code…'
                    : lookupState === 'found' || lookupState === 'new'
                      ? 'Send verification code'
                      : 'Continue'}
                  <Icon name="arrowRight" size={16} />
                </Button>
              </form>
            ) : (
              <form className="join-form" onSubmit={verifyAndStart}>
                <div className="api-status-box">
                  <div><span>Name</span><strong>{studentProfile?.name}</strong></div>
                  <div><span>Email</span><strong>{studentProfile?.email}</strong></div>
                  <div><span>Section</span><strong>{studentProfile?.section || '—'}</strong></div>
                  <div><span>Department · Semester</span><strong>{studentProfile?.department} · {studentProfile?.semester}</strong></div>
                </div>
                <label className="field">
                  <span className="field-label">Verification code sent to your email</span>
                  <input className="input" value={verificationCode} onChange={e => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6-digit code" inputMode="numeric" autoComplete="one-time-code" required />
                </label>
                <Button type="submit" className="primary lg full" disabled={verificationCode.length !== 6 || verificationBusy}>
                  {verificationBusy ? 'Verifying…' : 'Verify & start assessment'}
                  <Icon name="arrowRight" size={16} />
                </Button>
                <Button type="button" className="ghost full" onClick={() => { setVerificationStage('roll'); setVerificationCode(''); setJoinError(''); resetLookup('') }}>
                  Use a different roll number
                </Button>
              </form>
            )
          ) : (
            <form
              className="join-form"
              onSubmit={async e => {
                e.preventDefault()
                if (!name.trim() || !email.trim() || !questions.length) return
                setJoinError('')
                try {
                  await startClaimedQuiz('')
                } catch (error) {
                  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
                  setJoinError(error.message || 'This quiz cannot be started.')
                }
              }}
            >
              <label className="field"><span className="field-label">Full name</span><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Enter your full name" required /></label>
              <label className="field"><span className="field-label">School email</span><input className="input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@school.edu" required /></label>
              <Button type="submit" className="primary lg full" disabled={!name.trim() || !email.trim() || !questions.length}>Start assessment <Icon name="arrowRight" size={16} /></Button>
            </form>
          )}

          <small className="join-footnote">By continuing, you confirm this submission represents your own work.</small>
        </div>
      </div>
    )
  }

  const currentAnswer = answers[current.id] || ''
  const wordCount = currentAnswer.trim() ? currentAnswer.trim().split(/\s+/).length : 0

  return (
    <div className="active-quiz">
      <header className="active-quiz-header">
        <Brand />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className={`timer-pill ${secondsLeft <= 10 ? 'warning' : ''}`}>
            <Icon name="clock" size={15} />
            {timerLabel}
          </span>
          {!publicMode && (
            <Button className="secondary sm" onClick={exit}>
              Exit preview
            </Button>
          )}
        </div>
      </header>

      <main className="student-content">
        <div className="quiz-status">
          <span>Question {index + 1} of {questions.length}</span>
          <span>{Math.round(((index + 1) / questions.length) * 100)}% complete</span>
        </div>
        <div className="progress">
          <i style={{ width: `${((index + 1) / questions.length) * 100}%` }} />
        </div>

        <section className="card question-card">
          {submitError && (
            <div className="notice-banner error" style={{ marginBottom: 18 }}>
              <Icon name="alert" size={17} />
              <span>{submitError}</span>
            </div>
          )}
          <div className="question-card-top">
            <p className="eyebrow" style={{ margin: 0 }}>{current.topic}</p>
            <div style={{ display: 'flex', gap: 6 }}>
              <span className={`type-badge ${current.type}`}>
                {current.type === 'mcq' ? 'Multiple choice' : 'Concept answer'}
              </span>
              {current.marks && <span className="meta-pill">{current.marks} marks</span>}
            </div>
          </div>

          <h1>{current.prompt}</h1>

          {current.type === 'mcq' ? (
            <div className="option-list">
              {current.options.map((option, optionIndex) => (
                <button
                  type="button"
                  key={`${current.id}-${optionIndex}`}
                  className={`option-btn ${currentAnswer === option ? 'selected' : ''}`}
                  onClick={() => setAnswer(option)}
                >
                  <span className="option-key">{String.fromCharCode(65 + optionIndex)}</span>
                  <span>{option}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="written-answer-wrap">
              <textarea
                className="textarea"
                rows={6}
                value={currentAnswer}
                onChange={e => setAnswer(e.target.value)}
                placeholder="Write the concept in your own words — exact textbook wording is not required…"
              />
              <div className="written-meta-row">
                <span>AI checks conceptual similarity against the correct answer</span>
                <span>{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
              </div>
            </div>
          )}

          <div className="question-footer">
            <div className="dots" aria-hidden="true">
              {questions.map((question, qIndex) => (
                <i
                  key={question.id}
                  className={`${qIndex < index || answers[question.id]?.trim() ? 'done' : ''} ${qIndex === index ? 'current' : ''}`}
                />
              ))}
            </div>

            <Button
              className="primary lg"
              disabled={!currentAnswer.trim()}
              onClick={() => (index === questions.length - 1 ? submit() : setIndex(index + 1))}
            >
              {index === questions.length - 1 ? 'Submit & view results' : 'Save & next'}
              <Icon name={index === questions.length - 1 ? 'check' : 'arrowRight'} size={15} />
            </Button>
          </div>
        </section>
      </main>
    </div>
  )
}
