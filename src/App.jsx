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
import { QuizzesView, confirmQuizDelete } from './components/QuizzesView'
import { AdminsView } from './components/AdminsView'
import { StudentDirectory } from './components/StudentDirectory'
import { StaffLearning } from './components/StaffLearning'
import { StudentLearning } from './components/StudentLearning'
import { PublicLearning } from './components/PublicLearning'
import { parsePublicLearningPath } from './lib/publicLearningRoutes'
import { parseStaffLearningPath, parseStudentLearningPath, staffLearningUrl } from './lib/learningPortalRoutes'
import { InstitutionsFooter, RlkBrand, LearningBrand } from './components/Brand'

// Workspace pages work without a quiz; quiz pages act on the quiz that is currently open.
const WORKSPACE_ITEMS = [
  { id: 'quizzes', label: 'Quizzes', icon: 'list' },
  { id: 'students', label: 'Students', icon: 'cap' },
  { id: 'learning', label: 'Learning Management', icon: 'bank' },
  { id: 'admins', label: 'Admins', icon: 'shield', mainOnly: true },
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
const onLearningPath = () => Boolean(parsePublicLearningPath(window.location.pathname))
const onStudyPath = () => Boolean(parseStudentLearningPath(window.location.pathname))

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

function NavButton({ item, view, setView, badge }) {
  return (
    <button
      type="button"
      className="rlk-nav__item"
      aria-current={view === item.id ? 'page' : undefined}
      onClick={() => setView(item.id)}
    >
      <Icon name={item.icon} size={18} />
      <span>{item.label}</span>
      {badge != null && <span className="rlk-nav__badge">{badge}</span>}
    </button>
  )
}

function Sidebar({ view, setView, quiz, hasQuiz, attemptsCount, isMain, adminUser, onLogout, learningEnabled }) {
  const questionTotal = quiz.questions?.length || 0
  const quizTitle = quiz.title?.trim() || (quiz.materialName ? quiz.materialName.replace(/\.[^.]+$/, '') : 'Untitled quiz')
  const badgeFor = item =>
    item.id === 'bank' && questionTotal > 0 ? questionTotal : item.id === 'results' && attemptsCount > 0 ? attemptsCount : null

  return (
    <nav aria-label="Main" className="rlk-side">
      <img src="/brand/rlk-logo-white.png" alt="" aria-hidden="true" className="rlk-side__watermark" />
      <div className="rlk-side__top">
        <RlkBrand dark />
        <div className="rlk-nav">
          <div className="rlk-nav__label">Admin workspace</div>
          {WORKSPACE_ITEMS.filter(item => (!item.mainOnly || isMain) && (item.id !== 'learning' || learningEnabled)).map(item => (
            <NavButton key={item.id} item={item} view={view} setView={setView} />
          ))}
          {hasQuiz && (
            <>
              <div className="rlk-nav__label" style={{ marginTop: 14 }}>Open quiz</div>
              <div className="rlk-side__quiz">
                <span className={`rlk-side__quiz-status is-${quiz.status || 'draft'}`}>
                  {quiz.status === 'live' ? 'Live' : quiz.status === 'ended' ? 'Ended' : 'Draft'}
                </span>
                <strong title={quizTitle}>{quizTitle}</strong>
                <small>{questionTotal} questions · {attemptsCount} submissions</small>
              </div>
              {QUIZ_ITEMS.map(item => (
                <NavButton key={item.id} item={item} view={view} setView={setView} badge={badgeFor(item)} />
              ))}
            </>
          )}
        </div>
      </div>
      <div className="rlk-me">
        <span className="rlk-initials rlk-initials--gold" aria-hidden="true">{getInitials(adminUser?.name)}</span>
        <div className="rlk-me__text">
          <span className="rlk-me__name">{adminUser?.name || 'Administrator'}</span>
          <span className="rlk-me__role">{({ department: 'Department admin', hod: 'HOD', teacher: 'Teacher' })[adminUser?.role] || 'Admin'}</span>
        </div>
        <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className="rlk-iconbtn rlk-iconbtn--dark">
          <Icon name="logout" size={18} />
        </button>
      </div>
    </nav>
  )
}

function pageTitle(view, quiz, hasQuiz) {
  const all = [...WORKSPACE_ITEMS, ...QUIZ_ITEMS]
  const label = all.find(item => item.id === view)?.label || 'Quizzes'
  if (QUIZ_VIEWS.has(view) && hasQuiz) {
    const title = quiz.title?.trim() || 'Untitled quiz'
    return ['Quizzes', title, label]
  }
  return [label]
}

function AccountMenu({ adminUser, onLogout, openSettings, dark = false }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="account-menu-wrap">
      <button
        type="button"
        className={dark ? 'rlk-iconbtn rlk-iconbtn--dark' : 'rlk-topbar__me'}
        aria-label="Account menu"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <span className={`rlk-initials ${dark ? 'rlk-initials--gold' : 'rlk-initials--ink'}`}>{getInitials(adminUser?.name)}</span>
        {!dark && <span className="rlk-topbar__name">{adminUser?.name || 'Administrator'}</span>}
      </button>
      {open && (
        <div className="account-popover">
          <div className="account-info">
            <b>{adminUser?.name || 'Administrator'}</b>
            <small>{adminUser?.email}</small>
            <small>{({ department: 'Department admin', hod: 'Head of Department', teacher: 'Teacher' })[adminUser?.role] || 'Main admin'}</small>
          </div>
          <Button className="secondary sm full" onClick={() => { setOpen(false); openSettings() }}>
            <Icon name="settings" size={14} />
            Settings
          </Button>
          <Button className="danger sm full" onClick={() => { setOpen(false); onLogout() }}>
            <Icon name="logout" size={14} />
            Sign out
          </Button>
        </div>
      )}
    </div>
  )
}

function Topbar({ view, quiz, hasQuiz, preview, endSession, adminUser, onLogout, openSettings }) {
  const crumbs = pageTitle(view, quiz, hasQuiz)
  const statusClass = quiz.status === 'live' ? 'is-live' : quiz.status === 'ended' ? 'is-ended' : ''
  const statusLabel = quiz.status === 'live' ? 'Live session' : quiz.status === 'ended' ? 'Session ended' : 'Draft'
  const quizPage = hasQuiz && QUIZ_VIEWS.has(view)
  return (
    <header className="rlk-topbar">
      <div className="rlk-crumbs">
        <span>Rashid Latif Khan Group</span>
        {crumbs.map((crumb, index) => (
          <span key={`${crumb}-${index}`} className={index === crumbs.length - 1 ? 'is-current' : ''}>
            {' / '}
            {crumb}
          </span>
        ))}
      </div>
      <div className="top-actions">
        {quizPage && (
          <span className={`status-pill ${statusClass}`}>
            <span className="status-dot" />
            {statusLabel}
          </span>
        )}
        {quizPage && quiz.status === 'live' && (
          <Button className="danger sm" onClick={endSession}>
            <Icon name="stop" size={14} />
            End session
          </Button>
        )}
        {quizPage && (
          <Button className="secondary sm" onClick={preview} disabled={!(quiz.questions?.length)}>
            <Icon name="eye" size={14} />
            Student preview
          </Button>
        )}
        <AccountMenu adminUser={adminUser} onLogout={onLogout} openSettings={openSettings} />
      </div>
    </header>
  )
}

// Phones: dark header with the brand and a swipeable menu row (replaces the sidebar).
function MobileHeader({ view, setView, hasQuiz, isMain, adminUser, onLogout, openSettings, learningEnabled }) {
  const items = [...WORKSPACE_ITEMS.filter(item => (!item.mainOnly || isMain) && (item.id !== 'learning' || learningEnabled)), ...(hasQuiz ? QUIZ_ITEMS : [])]
  return (
    <header className="rlk-mhead">
      <div className="rlk-mhead__row">
        <RlkBrand dark />
        <AccountMenu adminUser={adminUser} onLogout={onLogout} openSettings={openSettings} dark />
      </div>
      <nav className="rlk-mnav" aria-label="Main">
        {items.map(item => (
          <button
            type="button"
            key={item.id}
            className="rlk-mnav__item"
            aria-current={view === item.id ? 'page' : undefined}
            onClick={() => setView(item.id)}
          >
            <Icon name={item.icon} size={15} />
            {item.label}
          </button>
        ))}
      </nav>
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
  const [view, setViewState] = useState(() => parseStaffLearningPath(window.location.pathname) ? 'learning' : 'quizzes')
  const [step, setStep] = useState(1)
  const [student, setStudent] = useState(false)
  const [publicLoading, setPublicLoading] = useState(false)
  const [publicError, setPublicError] = useState(false)

  const [authLoading, setAuthLoading] = useState(true)
  const [hasAdmin, setHasAdmin] = useState(false)
  const [adminUser, setAdminUser] = useState(null)
  const [learningEnabled, setLearningEnabled] = useState(false)

  const publicMatch = window.location.pathname.match(/^\/join\/([^/]+)\/?$/)
  const publicJoin = Boolean(publicMatch)
  const isMain = adminUser?.role === 'main'
  const hasQuiz = Boolean(currentQuizId) && quizLoaded && quiz.id === currentQuizId

  const setView = target => {
    if (QUIZ_VIEWS.has(target) && !hasQuiz) {
      setViewState('quizzes')
      return
    }
    if (target === 'quizzes') setQuizzesRefresh(n => n + 1)
    if (target === 'learning' && !parseStaffLearningPath(window.location.pathname)) window.history.pushState({ workspaceView: 'learning' }, '', staffLearningUrl())
    else if (target !== 'learning' && parseStaffLearningPath(window.location.pathname)) window.history.pushState({ workspaceView: target }, '', '/')
    setViewState(target)
  }

  useEffect(() => {
    const onBack = event => setViewState(parseStaffLearningPath(window.location.pathname) ? 'learning' : event.state?.workspaceView || 'quizzes')
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])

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
    if (onStudyPath() || onLearningPath()) {
      api.health().then(health => setLearningEnabled(Boolean(health.learningEnabled))).catch(() => setLearningEnabled(false)).finally(() => setAuthLoading(false))
      return
    }
    Promise.allSettled([api.authStatus(), api.health()])
      .then(([authResult, healthResult]) => {
        if (authResult.status === 'fulfilled') {
          setHasAdmin(Boolean(authResult.value.hasAdmin))
          setAdminUser(authResult.value.user || null)
          if (!authResult.value.user) clearAuthToken()
        } else setAdminUser(null)
        setLearningEnabled(healthResult.status === 'fulfilled' && Boolean(healthResult.value.learningEnabled))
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
        // "Build quiz" opens at the furthest step this quiz has reached.
        setStep(serverQuiz.questions?.length ? 4 : (serverQuiz.pool || []).length ? 3 : serverQuiz.topics?.length ? 2 : 1)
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

  // After a delete: forget the quiz if it was the open one, and show the list.
  const handleQuizDeleted = id => {
    if (id === currentQuizId) {
      setCurrentQuizId('')
      setQuizLoaded(false)
      setAttempts([])
      setQuiz(createEmptyQuiz())
    }
  }

  const deleteOpenQuiz = async () => {
    if (quiz.status === 'live') return
    if (!confirmQuizDelete(quiz.title || quiz.materialName, attempts.length)) return
    try {
      await api.deleteQuiz(quiz.id)
      handleQuizDeleted(quiz.id)
      setView('quizzes')
    } catch (error) {
      setQuizError(error.message || 'Could not delete this quiz.')
    }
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
      <div className="rlk-public">
        <Student quiz={quiz} publicMode loadError={publicError} onStart={startAttempt} onComplete={saveAttempt} />
        <InstitutionsFooter />
      </div>
    )
  }

  if (authLoading) {
    if (onStudyPath() || onLearningPath() || parseStaffLearningPath(window.location.pathname)) return <div className="learning-auth-shell"><div className="learning-auth-card"><LearningBrand /><h1>Opening learning portal…</h1></div></div>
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

  if (onStudyPath()) return learningEnabled ? <StudentLearning /> : <div className="auth-shell"><div className="card auth-card"><Brand /><h1>Learning is unavailable</h1><p>Please contact your administrator.</p></div></div>
  if (onLearningPath()) return learningEnabled ? <PublicLearning /> : <div className="auth-shell"><div className="card auth-card"><Brand /><h1>Learning is unavailable</h1><p>Please contact your administrator.</p></div></div>

  if (!adminUser) {
    if (parseStaffLearningPath(window.location.pathname)) return <StudentLearning />
    return (
      <AuthView
        hasAdmin={hasAdmin}
        learningEnabled={learningEnabled}
        onAuthenticated={user => {
          setAdminUser(user)
          setHasAdmin(true)
          setViewState(parseStaffLearningPath(window.location.pathname) ? 'learning' : 'quizzes')
          setQuizzesRefresh(n => n + 1)
        }}
      />
    )
  }

  if (student) {
    return <Student quiz={quiz} onComplete={saveAttempt} exit={() => setStudent(false)} />
  }

  if (parseStaffLearningPath(window.location.pathname)) return <div className="learning-staff-portal">
    <a className="rlk-skip" href="#learning-staff-main">Skip to learning management</a>
    <header className="learning-header"><LearningBrand /><nav className="learning-staff-links" aria-label="Portal links"><a href="/learning">Public library</a><a href="/">Quiz workspace</a></nav><details className="learning-profile"><summary aria-label="User profile" title="User profile"><Icon name="user" size={20} /></summary><div className="learning-profile-menu"><div className="learning-profile-identity"><strong>{adminUser.name}</strong><small>{adminUser.email}</small></div><a href="/">Quiz workspace</a><button type="button" onClick={handleLogout}>Sign out</button></div></details></header>
    <main id="learning-staff-main" tabIndex="-1" className="learning-staff-main">{learningEnabled ? <StaffLearning adminUser={adminUser} /> : <div className="card card-padded"><h1>Learning is unavailable</h1><p>Please contact your administrator.</p></div>}</main>
    <InstitutionsFooter />
  </div>

  const quizLoading = Boolean(currentQuizId) && !quizLoaded && QUIZ_VIEWS.has(view)

  const adminView = quizLoading ? (
    <div className="card card-padded" style={{ textAlign: 'center' }}>
      <span className="spinner" />
      <p>Opening quiz…</p>
    </div>
  ) : view === 'quizzes' || (QUIZ_VIEWS.has(view) && !hasQuiz) ? (
    <QuizzesView currentQuizId={currentQuizId} openQuiz={openQuiz} newQuiz={newQuiz} refreshKey={quizzesRefresh} onDeleted={handleQuizDeleted} />
  ) : view === 'students' ? (
    <>
      <div className="page-head">
        <p className="eyebrow">Students</p>
        <h1>Student directory</h1>
        <p>Upload the student list and control who can take quizzes.</p>
      </div>
      <StudentDirectory adminUser={adminUser} />
    </>
  ) : view === 'learning' ? (
    learningEnabled ? <StaffLearning adminUser={adminUser} /> : <div className="card card-padded"><h1>Learning is unavailable</h1><p>Please contact your administrator.</p></div>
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
      onDelete={deleteOpenQuiz}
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
        isMain={isMain}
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
    <div className="rlk-shell">
      <a className="rlk-skip" href="#workspace-main">Skip to workspace content</a>
      <Sidebar
        view={view}
        setView={setView}
        quiz={quiz}
        hasQuiz={hasQuiz}
        attemptsCount={attempts.length}
        isMain={isMain}
        adminUser={adminUser}
        onLogout={handleLogout}
        learningEnabled={learningEnabled}
      />
      <div className="rlk-mainwrap">
        <Topbar
          view={view}
          quiz={quiz}
          hasQuiz={hasQuiz}
          preview={() => setStudent(true)}
          endSession={endSession}
          adminUser={adminUser}
          onLogout={handleLogout}
          openSettings={() => setView('settings')}
        />
        <MobileHeader
          view={view}
          setView={setView}
          hasQuiz={hasQuiz}
          isMain={isMain}
          adminUser={adminUser}
          onLogout={handleLogout}
          openSettings={() => setView('settings')}
          learningEnabled={learningEnabled}
        />
        <div className="rlk-scroll">
          <img src="/brand/rlk-logo-gold.png" alt="" aria-hidden="true" className="rlk-scroll__watermark" />
          <main id="workspace-main" tabIndex="-1" className="main-content rlk-page">
            {quizError && (
              <div className="notice-banner error" style={{ marginBottom: 16 }}>
                <Icon name="alert" size={16} />
                <span>{quizError}</span>
                <button type="button" className="notice-close" onClick={() => setQuizError('')}>×</button>
              </div>
            )}
            {adminView}
          </main>
          <InstitutionsFooter />
        </div>
      </div>
    </div>
  )
}
