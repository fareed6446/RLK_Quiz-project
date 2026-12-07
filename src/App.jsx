import { useEffect, useState } from 'react'
import { createEmptyQuiz, sanitizeStoredQuiz, useLocalState } from './lib/storage'
import { api, clearAuthToken, setUnauthorizedHandler } from './lib/api'
import { Icon } from './components/Icons'
import { Brand, Button } from './components/Shared'
import { Overview, QuestionBank, Live, Results } from './components/AdminViews'
import { Upload, Review } from './components/QuizWizard'
import { TopicsSettings, QuestionPool } from './components/QuizBuilder'
import { Student } from './components/StudentViews'
import { AuthView } from './components/AuthView'
import { SettingsView } from './components/SettingsView'
import { QuizzesView } from './components/QuizzesView'
import { AdminsView } from './components/AdminsView'
import { StudentDirectory } from './components/StudentDirectory'

// Workspace pages work without a quiz; quiz pages act on the quiz that is currently open.
const WORKSPACE_ITEMS = [
  { id: 'quizzes', label: 'Quizzes', icon: 'bank' },
  { id: 'students', label: 'Students', icon: 'overview' },
  { id: 'admins', label: 'Admins', icon: 'key', mainOnly: true },
  { id: 'settings', label: 'Settings', icon: 'settings' },
]
const QUIZ_ITEMS = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'create', label: 'Build quiz', icon: 'sparkles' },
  { id: 'bank', label: 'Question bank', icon: 'bank' },
  { id: 'live', label: 'Live session', icon: 'live' },
  { id: 'results', label: 'Results', icon: 'results' },
]
const QUIZ_VIEWS = new Set(QUIZ_ITEMS.map(item => item.id))
const MOBILE_ITEMS = ['quizzes', 'create', 'live', 'results', 'students', 'settings']

function getInitials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'AD'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function localFallbackEvaluate(questions = [], answers = {}) {
  const mcqs = questions.filter(q => q.type === 'mcq')
  const written = questions.filter(q => q.type === 'written')
  const mcqCorrect = mcqs.filter(q => answers[q.id] === q.correct).length

  let earnedMarks = 0
  let totalMarks = 0
  for (const q of mcqs) {
    const m = Number(q.marks) || 1
    totalMarks += m
    if (answers[q.id] === q.correct) earnedMarks += m
  }

  const writtenGrading = written.map(q => {
    const m = Number(q.marks) || 3
    totalMarks += m
    const ans = String(answers[q.id] || '').trim().toLowerCase()
    const refWords = new Set(
      (`${q.referenceAnswer || ''} ${(q.keyConcepts || []).join(' ')} ${q.prompt}`.toLowerCase().match(/[a-z0-9]{4,}/g) || []),
    )
    const ansWords = new Set((ans.match(/[a-z0-9]{4,}/g) || []))
    const overlap = [...refWords].filter(w => ansWords.has(w)).length
    const similarity = !ansWords.size
      ? 0
      : Math.min(95, Math.max(15, Math.round((overlap / Math.max(Math.min(refWords.size, 15), 1)) * 100)))
    earnedMarks += (similarity / 100) * m
    return {
      questionId: q.id,
      similarity,
      matchedConcepts: [],
      missingConcepts: [],
      referenceAnswer: q.referenceAnswer || '',
      feedback: ans ? `Offline concept overlap estimate: ${similarity}% similarity.` : 'No answer submitted.',
    }
  })

  const writtenScore = writtenGrading.length
    ? Math.round(writtenGrading.reduce((s, g) => s + g.similarity, 0) / writtenGrading.length)
    : null
  const score = totalMarks > 0 ? Math.round((earnedMarks / totalMarks) * 100) : 0
  return {
    score,
    earnedMarks: Math.round(earnedMarks * 10) / 10,
    totalMarks,
    mcqCorrect,
    mcqTotal: mcqs.length,
    writtenScore,
    writtenGrading,
    feedback: `${mcqs.length ? `MCQs: ${mcqCorrect}/${mcqs.length} correct` : ''}${mcqs.length && writtenGrading.length ? ' · ' : ''}${writtenGrading.length ? `Written match: ${writtenScore}%` : ''}`,
    status: 'graded',
  }
}

function Sidebar({ view, setView, quiz, hasQuiz, attemptsCount, isMain }) {
  const questionTotal = quiz.questions?.length || 0
  const quizTitle = quiz.title?.trim() || (quiz.materialName ? quiz.materialName.replace(/\.[^.]+$/, '') : 'Untitled quiz')

  const navButton = item => {
    const badge =
      item.id === 'bank' && questionTotal > 0
        ? questionTotal
        : item.id === 'results' && attemptsCount > 0
          ? attemptsCount
          : null
    return (
      <button
        type="button"
        key={item.id}
        className={`nav-item ${view === item.id ? 'active' : ''}`}
        onClick={() => setView(item.id)}
      >
        <Icon name={item.icon} size={17} />
        <span>{item.label}</span>
        {badge != null && <span className="nav-badge">{badge}</span>}
      </button>
    )
  }

  return (
    <aside className="sidebar">
      <div className="workspace-label">Admin Workspace</div>
      {WORKSPACE_ITEMS.filter(item => !item.mainOnly || isMain).map(navButton)}

      {hasQuiz && (
        <>
          <div className="workspace-label" style={{ marginTop: 18 }}>Open quiz</div>
          <div className="sidebar-quiz-card sidebar-quiz-card-inline">
            <span>
              {quiz.status === 'live' ? 'Live session' : quiz.status === 'ended' ? 'Session ended' : 'Draft'}
            </span>
            <strong>{quizTitle}</strong>
            <small>{questionTotal} questions · {attemptsCount} submissions</small>
          </div>
          {QUIZ_ITEMS.map(navButton)}
        </>
      )}
    </aside>
  )
}

function MobileNav({ view, setView }) {
  const items = [...WORKSPACE_ITEMS, ...QUIZ_ITEMS].filter(item => MOBILE_ITEMS.includes(item.id))
  return (
    <nav className="mobile-nav" aria-label="Primary navigation">
      {items.map(item => (
        <button
          type="button"
          key={item.id}
          className={`mobile-nav-btn ${view === item.id ? 'active' : ''}`}
          onClick={() => setView(item.id)}
        >
          <Icon name={item.icon} size={18} />
          <span>{item.label.split(' ')[0]}</span>
        </button>
      ))}
    </nav>
  )
}

function Topbar({ quiz, hasQuiz, preview, endSession, adminUser, onLogout, openSettings }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const statusClass =
    quiz.status === 'live' ? 'is-live' : quiz.status === 'ended' ? 'is-ended' : ''
  const statusLabel =
    quiz.status === 'live' ? 'Live session' : quiz.status === 'ended' ? 'Session ended' : 'Draft mode'

  return (
    <header className="topbar">
      <Brand />
      <div className="top-actions">
        {hasQuiz && (
        <span className={`status-pill ${statusClass}`}>
          <span className="status-dot" />
          {statusLabel}
        </span>
        )}
        {hasQuiz && quiz.status === 'live' && (
          <Button className="danger sm" onClick={endSession}>
            <Icon name="stop" size={14} />
            End session
          </Button>
        )}
        {hasQuiz && (
        <Button className="secondary sm" onClick={preview} disabled={!(quiz.questions?.length)}>
          <Icon name="eye" size={14} />
          Student preview
        </Button>
        )}

        <div className="account-menu-wrap">
          <button
            type="button"
            className="avatar-btn"
            aria-label="Account menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(o => !o)}
          >
            {getInitials(adminUser?.name)}
          </button>

          {menuOpen && (
            <div className="account-popover">
              <div className="account-info">
                <b>{adminUser?.name || 'Administrator'}</b>
                <small>{adminUser?.email}</small>
                <small>{adminUser?.role === 'department' ? 'Department admin' : 'Main admin'}</small>
              </div>
              <Button
                className="secondary sm full"
                onClick={() => {
                  setMenuOpen(false)
                  openSettings()
                }}
              >
                <Icon name="settings" size={14} />
                Settings
              </Button>
              <Button
                className="danger sm full"
                onClick={() => {
                  setMenuOpen(false)
                  onLogout()
                }}
              >
                <Icon name="logout" size={14} />
                Sign out
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

export default function App() {
  // The open quiz is loaded from the server; only its ID is remembered in this browser.
  const [currentQuizId, setCurrentQuizId] = useLocalState('quizora:currentQuizId', '')
  const [quiz, setQuiz] = useState(() => createEmptyQuiz())
  const [quizLoaded, setQuizLoaded] = useState(false)
  const [quizError, setQuizError] = useState('')
  const [attempts, setAttempts] = useState([])
  const [quizzesRefresh, setQuizzesRefresh] = useState(0)
  const [view, setViewState] = useState('quizzes')
  const [step, setStep] = useState(1)
  const [student, setStudent] = useState(false)
  const [publicLoading, setPublicLoading] = useState(false)
  const [publicError, setPublicError] = useState(false)

  const [authLoading, setAuthLoading] = useState(true)
  const [hasAdmin, setHasAdmin] = useState(false)
  const [adminUser, setAdminUser] = useState(null)

  const publicMatch = window.location.pathname.match(/^\/join\/([^/]+)\/?$/)
  const publicJoin = Boolean(publicMatch)
  const isMain = adminUser?.role !== 'department'
  const hasQuiz = Boolean(currentQuizId) && quizLoaded && quiz.id === currentQuizId

  const setView = target => {
    if (QUIZ_VIEWS.has(target) && !hasQuiz) {
      setViewState('quizzes')
      return
    }
    if (target === 'quizzes') setQuizzesRefresh(n => n + 1)
    setViewState(target)
  }

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAdminUser(null)
      setHasAdmin(true)
    })
  }, [])

  useEffect(() => {
    if (publicJoin) {
      setAuthLoading(false)
      return
    }
    api
      .authStatus()
      .then(status => {
        setHasAdmin(Boolean(status.hasAdmin))
        setAdminUser(status.user || null)
      })
      .catch(() => {
        setAdminUser(null)
      })
      .finally(() => setAuthLoading(false))
  }, [publicJoin])

  useEffect(() => {
    if (!publicJoin) return
    setPublicLoading(true)
    setPublicError(false)
    api
      .getStudentQuiz(publicMatch[1])
      .then(serverQuiz => setQuiz(serverQuiz))
      .catch(() => setPublicError(true))
      .finally(() => setPublicLoading(false))
  }, [publicJoin, publicMatch?.[1]])

  // Load the open quiz (and its attempts) from the server whenever it changes.
  useEffect(() => {
    if (publicJoin || !adminUser) return
    if (!currentQuizId) {
      setQuizLoaded(false)
      setAttempts([])
      return
    }
    if (quiz.id === currentQuizId && quizLoaded) return
    let cancelled = false
    setQuizLoaded(false)
    setQuizError('')
    Promise.all([api.getQuiz(currentQuizId), api.getAttempts(currentQuizId).catch(() => [])])
      .then(([serverQuiz, serverAttempts]) => {
        if (cancelled) return
        setQuiz(sanitizeStoredQuiz(serverQuiz))
        setAttempts(serverAttempts)
        setQuizLoaded(true)
      })
      .catch(error => {
        if (cancelled) return
        setCurrentQuizId('')
        setQuizError(error.message || 'Could not open this quiz.')
        setViewState('quizzes')
      })
    return () => {
      cancelled = true
    }
  }, [currentQuizId, adminUser, publicJoin])

  // Auto-save quiz content (debounced). Status is changed only through launch / end / reopen.
  useEffect(() => {
    if (publicJoin || !adminUser || !quizLoaded || quiz.id !== currentQuizId) return
    if (!(quiz.title || quiz.materialName)) return
    const timer = window.setTimeout(() => {
      api.saveQuiz(quiz).catch(error => setQuizError(error.message || 'Could not save the quiz.'))
    }, 600)
    return () => window.clearTimeout(timer)
  }, [quiz, publicJoin, adminUser, quizLoaded, currentQuizId])

  // Refresh attempts while a quiz is live and its results / live pages are open.
  useEffect(() => {
    if (publicJoin || !adminUser || !hasQuiz || quiz.status !== 'live' || !['live', 'results', 'overview'].includes(view)) return
    const timer = window.setInterval(() => {
      api.getAttempts(quiz.id).then(setAttempts).catch(() => {})
    }, 15000)
    return () => window.clearInterval(timer)
  }, [publicJoin, adminUser, hasQuiz, quiz.id, quiz.status, view])

  const saveAttempt = async attempt => {
    try {
      const saved = await api.addAttempt(quiz.id, attempt)
      setAttempts(items => [saved, ...items.filter(item => item.id !== attempt.id)])
      return saved
    } catch (error) {
      if (publicJoin && error?.message?.toLowerCase().includes('ended')) {
        return { error: error.message }
      }
      try {
        const graded = await api.gradeAnswers(quiz.questions || [], attempt.answers || {})
        const merged = { ...attempt, ...graded }
        setAttempts(items => [merged, ...items.filter(item => item.id !== attempt.id)])
        return merged
      } catch {
        const local = { ...attempt, ...localFallbackEvaluate(quiz.questions || [], attempt.answers || {}) }
        setAttempts(items => [local, ...items.filter(item => item.id !== attempt.id)])
        return local
      }
    }
  }

  const startAttempt = attempt => api.claimAttempt(quiz.id, attempt)

  const applyServerQuiz = serverQuiz => setQuiz(current => ({ ...current, ...serverQuiz }))

  const endSession = async () => {
    try {
      applyServerQuiz(await api.endQuiz(quiz.id))
    } catch (error) {
      setQuizError(error.message || 'Could not end the session.')
    }
  }

  const reopenSession = async () => {
    try {
      applyServerQuiz(await api.reopenQuiz(quiz.id))
    } catch (error) {
      setQuizError(error.message || 'Could not reopen the session.')
    }
  }

  // Saves the latest questions first, then asks the server to launch (it checks audience + scope).
  const launchQuiz = async questions => {
    const latest = { ...quiz, questions }
    setQuiz(latest)
    await api.saveQuiz(latest)
    applyServerQuiz(await api.launchQuiz(quiz.id))
  }

  const openQuiz = id => {
    setQuizError('')
    if (id === currentQuizId && hasQuiz) {
      setViewState('overview')
      return
    }
    setCurrentQuizId(id)
    setViewState('overview')
  }

  const handleLogout = () => {
    api.authLogout().catch(() => {})
    clearAuthToken()
    setAdminUser(null)
    setHasAdmin(true)
    setQuizLoaded(false)
    setViewState('quizzes')
  }

  const go = target => {
    setStep(target)
    setViewState('create')
  }

  const showLive = () => setView('live')

  // A new quiz is kept in this browser until it gets a title or material; then it is saved to the server.
  const newQuiz = () => {
    const fresh = { ...createEmptyQuiz(), id: crypto.randomUUID().slice(0, 8).toUpperCase(), questionPlan: {} }
    setQuiz(fresh)
    setAttempts([])
    setQuizError('')
    setCurrentQuizId(fresh.id)
    setQuizLoaded(true)
    go(1)
  }

  if (publicJoin) {
    return publicLoading ? (
      <div className="student-wrap">
        <div className="join-card" style={{ textAlign: 'center' }}>
          <Brand />
          <div className="upload-badge" style={{ margin: '26px auto 16px' }}>
            <span className="spinner" />
          </div>
          <h1>Loading assessment…</h1>
          <p>Preparing your questions and session details.</p>
        </div>
      </div>
    ) : (
      <Student quiz={quiz} publicMode loadError={publicError} onStart={startAttempt} onComplete={saveAttempt} />
    )
  }

  if (authLoading) {
    return (
      <div className="auth-shell">
        <div className="card auth-card" style={{ textAlign: 'center' }}>
          <Brand />
          <div className="upload-badge" style={{ margin: '26px auto 16px' }}>
            <span className="spinner" />
          </div>
          <h1 style={{ fontSize: 20, margin: '0 0 6px' }}>Verifying session…</h1>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13.5 }}>Checking admin credentials.</p>
        </div>
      </div>
    )
  }

  if (!adminUser) {
    return (
      <AuthView
        hasAdmin={hasAdmin}
        onAuthenticated={user => {
          setAdminUser(user)
          setHasAdmin(true)
          setViewState('quizzes')
          setQuizzesRefresh(n => n + 1)
        }}
      />
    )
  }

  if (student) {
    return <Student quiz={quiz} onComplete={saveAttempt} exit={() => setStudent(false)} />
  }

  const quizLoading = Boolean(currentQuizId) && !quizLoaded && QUIZ_VIEWS.has(view)

  const adminView = quizLoading ? (
    <div className="card card-padded" style={{ textAlign: 'center' }}>
      <span className="spinner" />
      <p>Opening quiz…</p>
    </div>
  ) : view === 'quizzes' || (QUIZ_VIEWS.has(view) && !hasQuiz) ? (
    <QuizzesView currentQuizId={currentQuizId} openQuiz={openQuiz} newQuiz={newQuiz} refreshKey={quizzesRefresh} />
  ) : view === 'students' ? (
    <>
      <div className="page-head">
        <p className="eyebrow">Students</p>
        <h1>Student directory</h1>
        <p>Upload the student list and control who can take quizzes.</p>
      </div>
      <StudentDirectory adminUser={adminUser} />
    </>
  ) : view === 'admins' && isMain ? (
    <AdminsView adminUser={adminUser} />
  ) : view === 'settings' || view === 'admins' ? (
    <SettingsView adminUser={adminUser} onLogout={handleLogout} onPasswordChanged={user => user && setAdminUser(user)} />
  ) : view === 'overview' ? (
    <Overview
      quiz={quiz}
      attempts={attempts}
      go={go}
      setView={setView}
      preview={() => setStudent(true)}
      newQuiz={newQuiz}
      endSession={endSession}
      reopenSession={reopenSession}
    />
  ) : view === 'create' ? (
    step === 1 ? (
      <Upload quiz={quiz} setQuiz={setQuiz} go={go} />
    ) : step === 2 ? (
      <TopicsSettings quiz={quiz} setQuiz={setQuiz} go={go} />
    ) : step === 3 ? (
      <QuestionPool quiz={quiz} setQuiz={setQuiz} go={go} />
    ) : (
      <Review
        quiz={quiz}
        setQuiz={setQuiz}
        go={go}
        showLive={showLive}
        onLaunch={launchQuiz}
        preview={() => setStudent(true)}
        endSession={endSession}
      />
    )
  ) : view === 'bank' ? (
    <QuestionBank quiz={quiz} edit={() => go(4)} startCreate={() => go(1)} />
  ) : view === 'live' ? (
    <Live
      quiz={quiz}
      attemptsCount={attempts.length}
      preview={() => setStudent(true)}
      goReview={() => go(4)}
      endSession={endSession}
      reopenSession={reopenSession}
      goResults={() => setView('results')}
    />
  ) : (
    <Results attempts={attempts} quiz={quiz} />
  )

  return (
    <div className="app-shell">
      <Topbar
        quiz={quiz}
        hasQuiz={hasQuiz}
        preview={() => setStudent(true)}
        endSession={endSession}
        adminUser={adminUser}
        onLogout={handleLogout}
        openSettings={() => setView('settings')}
      />
      <div className="dashboard">
        <Sidebar view={view} setView={setView} quiz={quiz} hasQuiz={hasQuiz} attemptsCount={attempts.length} isMain={isMain} />
        <main className="main-content">
          {quizError && (
            <div className="notice-banner error" style={{ marginBottom: 16 }}>
              <Icon name="alert" size={16} />
              <span>{quizError}</span>
              <button type="button" className="notice-close" onClick={() => setQuizError('')}>×</button>
            </div>
          )}
          {adminView}
        </main>
      </div>
      <MobileNav view={view} setView={setView} />
    </div>
  )
}
