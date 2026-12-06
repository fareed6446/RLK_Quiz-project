import { useEffect, useState } from 'react'
import { defaultQuiz, useLocalState } from './lib/storage'
import { api, clearAuthToken, setUnauthorizedHandler } from './lib/api'
import { Icon } from './components/Icons'
import { Brand, Button } from './components/Shared'
import { Overview, QuestionBank, Live, Results } from './components/AdminViews'
import { Upload, Topics, Plan, Review } from './components/QuizWizard'
import { Student } from './components/StudentViews'
import { AuthView } from './components/AuthView'
import { SettingsView } from './components/SettingsView'

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'create', label: 'Create quiz', icon: 'sparkles' },
  { id: 'bank', label: 'Question bank', icon: 'bank' },
  { id: 'live', label: 'Live session', icon: 'live' },
  { id: 'results', label: 'Results', icon: 'results' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
]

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

function Sidebar({ view, setView, quiz, attemptsCount }) {
  const questionTotal = quiz.questions?.length || 0
  const quizTitle = quiz.title?.trim() || (quiz.materialName ? quiz.materialName.replace(/\.[^.]+$/, '') : 'No active quiz')

  return (
    <aside className="sidebar">
      <div className="workspace-label">Admin Workspace</div>
      {NAV_ITEMS.map(item => {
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
      })}

      <div className="sidebar-bottom">
        <div className="sidebar-quiz-card">
          <span>
            {quiz.status === 'live' ? 'Live session' : quiz.status === 'ended' ? 'Session ended' : 'Current draft'}
          </span>
          <strong>{quizTitle}</strong>
          <small>{questionTotal} questions · {attemptsCount} submissions</small>
        </div>
      </div>
    </aside>
  )
}

function MobileNav({ view, setView }) {
  return (
    <nav className="mobile-nav" aria-label="Primary navigation">
      {NAV_ITEMS.map(item => (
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

function Topbar({ quiz, preview, endSession, adminUser, onLogout, openSettings }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const statusClass =
    quiz.status === 'live' ? 'is-live' : quiz.status === 'ended' ? 'is-ended' : ''
  const statusLabel =
    quiz.status === 'live' ? 'Live session' : quiz.status === 'ended' ? 'Session ended' : 'Draft mode'

  return (
    <header className="topbar">
      <Brand />
      <div className="top-actions">
        <span className={`status-pill ${statusClass}`}>
          <span className="status-dot" />
          {statusLabel}
        </span>
        {quiz.status === 'live' && (
          <Button className="danger sm" onClick={endSession}>
            <Icon name="stop" size={14} />
            End session
          </Button>
        )}
        <Button className="secondary sm" onClick={preview} disabled={!(quiz.questions?.length)}>
          <Icon name="eye" size={14} />
          Student preview
        </Button>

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
              </div>
              <Button
                className="secondary sm full"
                onClick={() => {
                  setMenuOpen(false)
                  openSettings()
                }}
              >
                <Icon name="settings" size={14} />
                API & settings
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
  const [quiz, setQuiz] = useLocalState('quizora:quiz', defaultQuiz)
  const [attempts, setAttempts] = useLocalState('quizora:attempts', [])
  const [view, setView] = useState('overview')
  const [step, setStep] = useState(1)
  const [student, setStudent] = useState(false)
  const [publicLoading, setPublicLoading] = useState(false)
  const [publicError, setPublicError] = useState(false)

  const [authLoading, setAuthLoading] = useState(true)
  const [hasAdmin, setHasAdmin] = useState(false)
  const [adminUser, setAdminUser] = useState(null)

  const publicMatch = window.location.pathname.match(/^\/join\/([^/]+)\/?$/)
  const publicJoin = Boolean(publicMatch)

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

  useEffect(() => {
    if (!publicJoin && adminUser && (quiz.title || quiz.materialName)) {
      api.saveQuiz(quiz).catch(() => {})
    }
  }, [quiz, publicJoin, adminUser])

  useEffect(() => {
    if (!adminUser || publicJoin) return
    api
      .getAttempts(quiz.id)
      .then(serverAttempts => {
        if (serverAttempts.length) setAttempts(serverAttempts)
      })
      .catch(() => {})
  }, [quiz.id, adminUser, publicJoin])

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

  const endSession = () => {
    const endedAt = new Date().toISOString()
    setQuiz(q => ({ ...q, status: 'ended', endedAt }))
    api.endQuiz(quiz.id).catch(() => {})
  }

  const reopenSession = () => {
    setQuiz(q => ({ ...q, status: 'live', endedAt: null, launchedAt: q.launchedAt || new Date().toISOString() }))
  }

  const handleLogout = () => {
    api.authLogout().catch(() => {})
    clearAuthToken()
    setAdminUser(null)
    setHasAdmin(true)
  }

  const go = target => {
    setStep(target)
    setView('create')
  }

  const showLive = () => setView('live')

  const newQuiz = () => {
    setQuiz({
      ...defaultQuiz,
      id: crypto.randomUUID().slice(0, 8).toUpperCase(),
      title: '',
      materialName: '',
      topics: [],
      questions: [],
      questionPlan: {},
      status: 'draft',
      createdAt: new Date().toISOString(),
    })
    setAttempts([])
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
        }}
      />
    )
  }

  if (student) {
    return <Student quiz={quiz} onComplete={saveAttempt} exit={() => setStudent(false)} />
  }

  const adminView =
    view === 'overview' ? (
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
        <Topics quiz={quiz} setQuiz={setQuiz} go={go} />
      ) : step === 3 ? (
        <Plan quiz={quiz} setQuiz={setQuiz} go={go} />
      ) : (
        <Review
          quiz={quiz}
          setQuiz={setQuiz}
          go={go}
          showLive={showLive}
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
    ) : view === 'settings' ? (
      <SettingsView adminUser={adminUser} onLogout={handleLogout} />
    ) : (
      <Results attempts={attempts} quiz={quiz} />
    )

  return (
    <div className="app-shell">
      <Topbar
        quiz={quiz}
        preview={() => setStudent(true)}
        endSession={endSession}
        adminUser={adminUser}
        onLogout={handleLogout}
        openSettings={() => setView('settings')}
      />
      <div className="dashboard">
        <Sidebar view={view} setView={setView} quiz={quiz} attemptsCount={attempts.length} />
        <main className="main-content">{adminView}</main>
      </div>
      <MobileNav view={view} setView={setView} />
    </div>
  )
}
