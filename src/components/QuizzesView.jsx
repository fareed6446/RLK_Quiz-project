import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { Icon } from './Icons'
import { Button } from './Shared'

const STATUS_LABEL = { draft: 'Draft', live: 'Live', ended: 'Ended' }

function listOf(audience, plural, single) {
  const value = audience?.[plural] ?? audience?.[single]
  if (Array.isArray(value)) return value.filter(Boolean)
  return value ? [value] : []
}

export function audienceLabel(audience = {}) {
  const departments = listOf(audience, 'departments', 'department')
  if (!departments.length) return 'No audience yet'
  const parts = [departments.join(', ')]
  const semesters = listOf(audience, 'semesters', 'semester')
  const sessions = listOf(audience, 'sessions', 'session')
  const sections = listOf(audience, 'sections', 'section')
  if (semesters.length) parts.push(`Sem ${semesters.join(', ')}`)
  if (sessions.length) parts.push(sessions.join(', '))
  if (sections.length) parts.push(`Sec ${sections.join(', ')}`)
  return parts.join(' · ')
}

// Asks for confirmation. A quiz with student results needs the word DELETE typed in.
export function confirmQuizDelete(title, attemptCount) {
  const name = title || 'Untitled quiz'
  if (!attemptCount) return window.confirm(`Delete "${name}"? This cannot be undone.`)
  const typed = window.prompt(
    `"${name}" has ${attemptCount} student attempt${attemptCount === 1 ? '' : 's'}. Deleting it also deletes these results permanently.\n\nType DELETE to confirm:`,
  )
  return String(typed || '').trim().toUpperCase() === 'DELETE'
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts.length === 1 ? parts[0].slice(0, 2) : `${parts[0][0]}${parts[parts.length - 1][0]}`).toUpperCase()
}

function formatDate(value) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function QuizzesView({ currentQuizId, openQuiz, newQuiz, refreshKey, onDeleted }) {
  const [quizzes, setQuizzes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [busyId, setBusyId] = useState('')

  const load = () => {
    setLoading(true)
    api
      .listQuizzes()
      .then(setQuizzes)
      .catch(err => setError(err.message || 'Could not load quizzes.'))
      .finally(() => setLoading(false))
  }

  useEffect(load, [refreshKey])

  const counts = useMemo(() => {
    const result = { all: quizzes.length, draft: 0, live: 0, ended: 0 }
    for (const quiz of quizzes) result[quiz.status || 'draft'] += 1
    return result
  }, [quizzes])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return quizzes
      .filter(quiz => statusFilter === 'all' || (quiz.status || 'draft') === statusFilter)
      .filter(quiz => !term || [quiz.title, quiz.materialName, quiz.createdByName, audienceLabel(quiz.audience)]
        .some(value => String(value || '').toLowerCase().includes(term)))
      .sort((a, b) => {
        const rank = { live: 0, draft: 1, ended: 2 }
        return (rank[a.status] ?? 1) - (rank[b.status] ?? 1) || String(b.updatedAt).localeCompare(String(a.updatedAt))
      })
  }, [quizzes, statusFilter, search])

  const handleDelete = async quiz => {
    if (busyId) return
    if (!confirmQuizDelete(quiz.title || quiz.materialName, quiz.attemptCount)) return
    setBusyId(quiz.id)
    setError('')
    try {
      await api.deleteQuiz(quiz.id)
      setQuizzes(items => items.filter(item => item.id !== quiz.id))
      onDeleted?.(quiz.id)
    } catch (err) {
      setError(err.message || 'Could not delete this quiz.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Quizzes</p>
          <h1>All quizzes</h1>
          <p>Several quizzes can be live at the same time. Each has its own join link and only admits its own audience.</p>
        </div>
        <Button className="gold" onClick={newQuiz}>
          <Icon name="plus" size={16} />
          New quiz
        </Button>
      </div>

      {error && (
        <div className="notice-banner error" style={{ marginBottom: 16 }}>
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="rlk-stats">
        <div className="rlk-stat"><span>Total quizzes</span><b>{counts.all}</b></div>
        <div className="rlk-stat is-live"><span>Live now</span><b>{counts.live}</b></div>
        <div className="rlk-stat is-draft"><span>Drafts</span><b>{counts.draft}</b></div>
        <div className="rlk-stat"><span>Total attempts</span><b>{quizzes.reduce((sum, quiz) => sum + (quiz.attemptCount || 0), 0)}</b></div>
      </div>

      <section className="card quiz-list-card">
        <div className="quiz-list-toolbar">
          <div className="filter-tabs" role="tablist">
            {['all', 'live', 'draft', 'ended'].map(key => (
              <button
                type="button"
                key={key}
                className={`filter-tab ${statusFilter === key ? 'active' : ''}`}
                onClick={() => setStatusFilter(key)}
              >
                {key === 'all' ? 'All' : STATUS_LABEL[key]} ({counts[key]})
              </button>
            ))}
          </div>
          <label className="rlk-search">
            <Icon name="search" size={16} />
            <input
              className="input"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search title, audience, creator…"
            />
          </label>
        </div>

        {loading ? (
          <p className="student-directory-empty">Loading quizzes…</p>
        ) : !visible.length ? (
          <p className="student-directory-empty">
            {quizzes.length ? 'No quizzes match this filter.' : 'No quizzes yet. Click "New quiz" to create the first one.'}
          </p>
        ) : (
          <div className="student-table-wrap">
            <table className="student-table quiz-table">
              <thead>
                <tr>
                  <th>Quiz</th>
                  <th>Status</th>
                  <th>Audience</th>
                  <th>Questions</th>
                  <th>Attempts</th>
                  <th>Created by</th>
                  <th>Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map(quiz => {
                  const status = quiz.status || 'draft'
                  const isLive = status === 'live'
                  return (
                    <tr key={quiz.id} className={quiz.id === currentQuizId ? 'is-current' : ''}>
                      <td>
                        <button type="button" className="quiz-title-link" onClick={() => openQuiz(quiz.id)}>
                          {quiz.title || quiz.materialName || 'Untitled quiz'}
                        </button>
                        <small className="quiz-id">ID {quiz.id}</small>
                      </td>
                      <td>
                        <span className={`status-pill ${status === 'live' ? 'is-live' : status === 'ended' ? 'is-ended' : ''}`}>
                          <span className="status-dot" />
                          {STATUS_LABEL[status]}
                        </span>
                      </td>
                      <td className="quiz-audience" title={quiz.openForAll ? 'Open for all' : audienceLabel(quiz.audience)}>
                        {quiz.openForAll ? <span className="open-pill">Open for all</span> : audienceLabel(quiz.audience)}
                      </td>
                      <td>{quiz.questionCount}</td>
                      <td>{quiz.attemptCount}</td>
                      <td>
                        {quiz.createdByName ? (
                          <span className="quiz-creator">
                            <span className="rlk-initials rlk-initials--ink sm">{initialsOf(quiz.createdByName)}</span>
                            {quiz.createdByName}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{formatDate(quiz.updatedAt)}</td>
                      <td>
                        <div className="quiz-actions">
                        <Button className="dark sm" onClick={() => openQuiz(quiz.id)}>
                          Open
                        </Button>
                        <Button
                          className="danger-outline sm"
                          onClick={() => handleDelete(quiz)}
                          disabled={isLive || busyId === quiz.id}
                          title={isLive ? 'End the live session before deleting this quiz' : 'Delete this quiz and its results'}
                        >
                          Delete
                        </Button>
                      </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && quizzes.length > 0 && (
          <div className="quiz-list-foot">
            Showing {visible.length} of {quizzes.length} {quizzes.length === 1 ? 'quiz' : 'quizzes'}
          </div>
        )}
      </section>
    </>
  )
}
