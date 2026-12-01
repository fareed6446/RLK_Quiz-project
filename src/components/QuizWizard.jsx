import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  analyzeDocument,
  buildQuizQuestions,
  generateQuizQuestionsFromSource,
  getStoredSourceText,
  setStoredSourceText,
} from '../lib/documents'
import { api } from '../lib/api'
import { Icon } from './Icons'
import { Button, CopyButton, NumberStepper } from './Shared'

const STEP_LABELS = ['Material', 'Topics', 'Question plan', 'Review & launch']

export function Stepper({ step, onNavigate }) {
  return (
    <div className="stepper" role="navigation" aria-label="Quiz setup steps">
      {STEP_LABELS.map((label, index) => {
        const number = index + 1
        const isComplete = number < step
        const isCurrent = number === step
        const canClick = onNavigate && number <= step
        return (
          <div key={label} style={{ display: 'contents' }}>
            <button
              type="button"
              disabled={!canClick}
              onClick={() => canClick && onNavigate(number)}
              className={`step ${isComplete ? 'complete' : ''} ${isCurrent ? 'current' : ''} ${canClick ? 'clickable' : ''}`}
            >
              <span className="step-badge">
                {isComplete ? <Icon name="check" size={13} /> : number}
              </span>
              <span>{label}</span>
            </button>
            {index < STEP_LABELS.length - 1 && (
              <div className={`step-line ${isComplete ? 'done' : ''}`} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function Footer({ back, next, label, disabled = false }) {
  return (
    <div className="page-footer">
      <Button className="ghost" onClick={back}>
        <Icon name="arrowLeft" size={15} />
        Back
      </Button>
      <Button onClick={next} disabled={disabled}>
        {label}
        <Icon name="arrowRight" size={15} />
      </Button>
    </div>
  )
}

export function Upload({ quiz, setQuiz, go }) {
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  const load = async file => {
    if (!file || busy) return
    setBusy(true)
    setError('')
    setProgress('Reading your document…')
    try {
      const data = await analyzeDocument(file, setProgress)
      setStoredSourceText(quiz.id, data.sourceText)
      setProgress('Registering document with backend pipeline…')
      const pipeline = await api.uploadMaterial(quiz.id, file, data.sourceText).catch(() => null)
      const fallbackTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
      setQuiz(q => ({
        ...q,
        title: q.title?.trim() ? q.title : fallbackTitle,
        materialName: file.name,
        materialType: data.type,
        materialPages: data.pages,
        topics: data.topics,
        analysisSource: data.ai ? 'Gemini' : 'Document extraction',
        analysisNotice:
          data.notice ||
          (pipeline?.job ? `Pipeline job ${pipeline.job.id} queued for server processing.` : ''),
        generationNotice: '',
        documentId: pipeline?.document?.id || '',
        jobId: pipeline?.job?.id || '',
        questionPlan: {},
        questions: [],
        status: 'draft',
      }))
      go(2)
    } catch (e) {
      setError(e.message || 'Could not process this file.')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const handleDrop = event => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer?.files?.[0]
    if (file) load(file)
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Step 1 · New Assessment</p>
        <h1>Build a quiz from your study material</h1>
        <p>Give your assessment a title and upload a PDF, DOCX, TXT, or Markdown file to extract key concepts automatically.</p>
      </div>
      <Stepper step={1} />

      <div className="card title-bar-card">
        <label className="field">
          <span className="field-label">Assessment title</span>
          <input
            className="input"
            value={quiz.title || ''}
            onChange={e => setQuiz(q => ({ ...q, title: e.target.value }))}
            placeholder="e.g. Chapter 1: Physical Quantities & Measurement"
          />
        </label>
        <span className="title-bar-hint">Auto-filled from filename if left blank</span>
      </div>

      <div className="upload-grid">
        <label
          className={`dropzone ${busy ? 'loading' : ''} ${dragging ? 'dragging' : ''}`}
          onDragOver={e => { e.preventDefault(); if (!busy) setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <input
            disabled={busy}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            onChange={e => load(e.target.files[0])}
          />
          <div className="upload-badge">
            {busy ? <span className="spinner" /> : <Icon name="upload" size={24} />}
          </div>
          <h3>{busy ? progress : 'Drop your study material here'}</h3>
          <p>
            {busy
              ? 'Keep this tab open while Quizora extracts textbook text and builds your topic map.'
              : 'Drag and drop a file from your computer, or click to browse. Scanned PDFs are processed with OCR.'}
          </p>
          {!busy && (
            <div className="format-pills">
              <span className="format-pill">PDF</span>
              <span className="format-pill">DOCX</span>
              <span className="format-pill">TXT</span>
              <span className="format-pill">MD</span>
            </div>
          )}
          <span className="button primary">{busy ? 'Analyzing material…' : 'Choose file'}</span>
          {error && <div className="upload-error">{error}</div>}
        </label>

        <aside className="card card-padded">
          <p className="card-label">How Quizora works</p>
          <div className="workflow-steps">
            <div className="workflow-item">
              <span className="workflow-num">01</span>
              <div>
                <b>Extract text & OCR</b>
                <small>Reads native PDF/DOCX text and runs OCR on scanned chapters.</small>
              </div>
            </div>
            <div className="workflow-item">
              <span className="workflow-num">02</span>
              <div>
                <b>AI question generation</b>
                <small>Builds textbook-grounded MCQs and short-answer concept checks with model answers.</small>
              </div>
            </div>
            <div className="workflow-item">
              <span className="workflow-num">03</span>
              <div>
                <b>Concept similarity grading</b>
                <small>AI compares student answers against the book answer and scores % conceptual match.</small>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </>
  )
}

export function Topics({ quiz, setQuiz, go }) {
  const topics = quiz.topics || []
  const included = topics.filter(topic => topic.selected)
  const selectedSubtopics = included.reduce(
    (count, topic) => count + topic.subtopics.filter(sub => sub.selected).length,
    0,
  )
  const allSelected = topics.length > 0 && included.length === topics.length

  const update = (topicIndex, fn) =>
    setQuiz(q => ({
      ...q,
      topics: (q.topics || []).map((topic, index) => (index === topicIndex ? fn(topic) : topic)),
    }))

  const toggleAll = () => {
    const nextState = !allSelected
    setQuiz(q => ({
      ...q,
      topics: (q.topics || []).map(topic => ({
        ...topic,
        selected: nextState,
        subtopics: topic.subtopics.map(sub => ({ ...sub, selected: nextState })),
      })),
    }))
  }

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Step 2 · {quiz.analysisSource || 'Document'} Topic Map</p>
          <h1>Choose what to assess</h1>
          <p>Include or exclude detected topics and fine-tune individual subtopics for this assessment.</p>
        </div>
        <div className="file-chip">
          <Icon name="file" size={16} />
          <span className="file-chip-name">{quiz.materialName || 'No material uploaded'}</span>
          <span className="file-chip-meta">
            {quiz.materialPages ? `${quiz.materialPages} pages` : quiz.materialType || 'Awaiting upload'}
          </span>
        </div>
      </div>

      <Stepper step={2} onNavigate={go} />

      {quiz.analysisNotice && (
        <div className="notice-banner warning">
          <Icon name="alert" size={17} />
          <span>{quiz.analysisNotice}</span>
        </div>
      )}

      <div className="blueprint-grid">
        <section className="card topic-list">
          <div className="list-header">
            <div className="list-header-title">
              <b>Detected concepts</b>
              <span className="count-pill">{included.length} / {topics.length} topics</span>
            </div>
            {topics.length > 0 && (
              <Button className="ghost sm" onClick={toggleAll}>
                {allSelected ? 'Deselect all' : 'Select all'}
              </Button>
            )}
          </div>

          {topics.length ? topics.map((topic, topicIndex) => (
            <div className="topic-block" key={topic.id}>
              <label className="topic-row">
                <input
                  type="checkbox"
                  checked={topic.selected}
                  onChange={() => update(topicIndex, current => ({ ...current, selected: !current.selected }))}
                />
                <div>
                  <b>{topic.title}</b>
                  <small>{topic.subtopics.filter(sub => sub.selected).length} of {topic.subtopics.length} subtopics active</small>
                </div>
                <span className={`topic-status ${topic.selected ? 'included' : ''}`}>
                  {topic.selected ? 'Included' : 'Excluded'}
                </span>
              </label>

              {topic.selected && topic.subtopics.length > 0 && (
                <div className="subtopic-list">
                  {topic.subtopics.map((sub, subIndex) => (
                    <label
                      key={sub.id}
                      className={`subtopic-chip ${sub.selected ? 'selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={sub.selected}
                        onChange={() =>
                          update(topicIndex, current => ({
                            ...current,
                            subtopics: current.subtopics.map((item, index) =>
                              index === subIndex ? { ...item, selected: !item.selected } : item,
                            ),
                          }))
                        }
                      />
                      <span>{typeof sub.title === 'string' ? sub.title : String(sub.title?.title || '')}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )) : (
            <div className="empty-state">
              <div className="empty-state-icon"><Icon name="file" size={22} /></div>
              <h3>No topics extracted yet</h3>
              <p>Go back to Step 1 and upload a document to populate your topic outline.</p>
            </div>
          )}
        </section>

        <aside className="summary-aside">
          <div className="card card-padded">
            <p className="card-label">Selection Summary</p>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>
              Only checked topics and subtopics will be used to generate questions from your uploaded study material.
            </p>
            <div className="summary-stat-grid">
              <div className="summary-stat">
                <b>{included.length}</b>
                <span>Topics active</span>
              </div>
              <div className="summary-stat">
                <b>{selectedSubtopics}</b>
                <span>Subtopics</span>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <Footer
        back={() => go(1)}
        next={() => go(3)}
        label="Configure question plan"
        disabled={!included.length}
      />
    </>
  )
}

export function Plan({ quiz, setQuiz, go }) {
  const topics = (quiz.topics || []).filter(topic => topic.selected)
  const [generating, setGenerating] = useState(false)
  const [plan, setPlan] = useState(() =>
    Object.fromEntries(
      topics.map(topic => [
        topic.id,
        {
          mcq: quiz.questionPlan?.[topic.id]?.mcq ?? 3,
          written: quiz.questionPlan?.[topic.id]?.written ?? 1,
        },
      ]),
    ),
  )

  const level = quiz.level || 'advanced'
  const updateCount = (id, field, value) =>
    setPlan(p => ({ ...p, [id]: { ...p[id], [field]: Math.max(0, value) } }))

  const totalMcq = Object.values(plan).reduce((sum, item) => sum + item.mcq, 0)
  const totalWritten = Object.values(plan).reduce((sum, item) => sum + item.written, 0)
  const totalQuestions = totalMcq + totalWritten
  const totalMinutes = totalQuestions * (quiz.minutesPerQuestion || 1)

  const next = async () => {
    if (generating) return
    setGenerating(true)
    const configured = { ...quiz, questionPlan: plan, mcqCount: totalMcq, writtenCount: totalWritten }
    const sourceText = getStoredSourceText(quiz.id)
    try {
      const result = await generateQuizQuestionsFromSource(configured, sourceText)
      setQuiz({
        ...configured,
        questions: result.questions,
        questionSource: result.ai ? 'Gemini AI' : 'Local fallback',
        generationNotice: result.notice || '',
      })
      go(4)
    } finally {
      setGenerating(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Step 3 · Question Blueprint</p>
        <h1>Configure question mix & timing</h1>
        <p>Choose how many MCQs and AI-checked short concept questions to generate per topic from your material.</p>
      </div>
      <Stepper step={3} onNavigate={go} />

      <div className="plan-grid">
        <div className="plan-section-stack">
          <section className="card card-padded">
            <p className="card-label">Cognitive rigor</p>
            <div className="segmented">
              <button
                type="button"
                className={`segment-btn ${level === 'advanced' ? 'active' : ''}`}
                onClick={() => setQuiz(q => ({ ...q, level: 'advanced' }))}
              >
                <b>Advanced (Exam level)</b>
                <span>Application, reasoning, calculations & conceptual explanations</span>
              </button>
              <button
                type="button"
                className={`segment-btn ${level === 'standard' ? 'active' : ''}`}
                onClick={() => setQuiz(q => ({ ...q, level: 'standard' }))}
              >
                <b>Standard (Core recall)</b>
                <span>Definitions, key terms, units & direct comprehension checks</span>
              </button>
            </div>
          </section>

          <section className="card card-padded">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <p className="card-label" style={{ margin: 0 }}>Topic distribution</p>
              <span className="count-pill">{topics.length} selected topics</span>
            </div>

            {topics.length ? topics.map(topic => (
              <div className="topic-plan-row" key={topic.id}>
                <div className="topic-plan-info">
                  <b>{topic.title}</b>
                  <span>
                    {topic.subtopics
                      .filter(sub => sub.selected)
                      .map(sub => (typeof sub.title === 'string' ? sub.title : String(sub.title?.title || '')))
                      .filter(Boolean)
                      .join(' · ') || 'General topic coverage'}
                  </span>
                </div>
                <div className="plan-controls">
                  <div className="stepper-labeled">
                    <span>MCQ</span>
                    <NumberStepper
                      value={plan[topic.id]?.mcq ?? 3}
                      setValue={value => updateCount(topic.id, 'mcq', value)}
                    />
                  </div>
                  <div className="stepper-labeled">
                    <span>Concept</span>
                    <NumberStepper
                      value={plan[topic.id]?.written ?? 1}
                      setValue={value => updateCount(topic.id, 'written', value)}
                    />
                  </div>
                </div>
              </div>
            )) : (
              <div className="empty-state">
                <p>No topics selected. Return to Step 2 to select at least one topic.</p>
              </div>
            )}
          </section>

          <section className="card card-padded inline-setting">
            <div>
              <h2>Time allowance per question</h2>
              <p>Students get {quiz.minutesPerQuestion || 1} minute(s) per item before auto-advancing.</p>
            </div>
            <NumberStepper
              min={1}
              value={quiz.minutesPerQuestion || 1}
              setValue={value => setQuiz(q => ({ ...q, minutesPerQuestion: Math.max(1, value) }))}
            />
          </section>
        </div>

        <aside className="summary-aside">
          <div className="card card-padded">
            <p className="card-label">Blueprint Summary</p>
            <div className="summary-stat-grid" style={{ borderTop: 0, paddingTop: 0, marginBottom: 16 }}>
              <div className="summary-stat">
                <b>{totalQuestions}</b>
                <span>Total items</span>
              </div>
              <div className="summary-stat">
                <b>{totalMinutes}m</b>
                <span>Est. duration</span>
              </div>
            </div>
            <div className="blueprint-breakdown">
              <div className="breakdown-line">
                <span>Multiple choice</span>
                <b>{totalMcq}</b>
              </div>
              <div className="breakdown-line">
                <span>AI concept questions</span>
                <b>{totalWritten}</b>
              </div>
              <div className="breakdown-line">
                <span>Difficulty profile</span>
                <b style={{ textTransform: 'capitalize' }}>{level}</b>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <Footer
        back={() => go(2)}
        next={next}
        label={generating ? 'Generating questions from PDF…' : `Generate ${totalQuestions} questions`}
        disabled={!totalQuestions || generating}
      />
    </>
  )
}

export function Review({ quiz, setQuiz, go, preview, showLive, endSession }) {
  const [questions, setQuestions] = useState(
    quiz.questions?.length ? quiz.questions : buildQuizQuestions(quiz),
  )
  const [notice, setNotice] = useState('')
  const [savedFlag, setSavedFlag] = useState(false)

  const updateQuestion = (id, fn) =>
    setQuestions(items => items.map(item => (item.id === id ? fn(item) : item)))

  const deleteQuestion = id =>
    setQuestions(items => items.filter(item => item.id !== id))

  const addQuestion = type => {
    const newId = `custom-${Date.now()}`
    const defaultTopic = quiz.topics?.find(t => t.selected)?.title || 'General'
    const base = type === 'mcq'
      ? {
          id: newId,
          type: 'mcq',
          topic: defaultTopic,
          bloom: 'Apply',
          marks: 2,
          prompt: 'Enter your multiple-choice question prompt here…',
          options: ['Option A', 'Option B', 'Option C', 'Option D'],
          correct: 'Option A',
          explanation: '',
        }
      : {
          id: newId,
          type: 'written',
          topic: defaultTopic,
          bloom: 'Understand',
          marks: 3,
          prompt: 'Enter your concept / short-answer question here…',
          referenceAnswer: 'Enter the expected book / correct answer here for AI similarity grading…',
          keyConcepts: [],
          correct: null,
        }
    setQuestions(items => [...items, base])
  }

  const save = () => {
    setQuiz(q => ({ ...q, questions }))
    setSavedFlag(true)
    window.setTimeout(() => setSavedFlag(false), 1800)
  }

  const launch = () => {
    setQuiz(q => ({
      ...q,
      questions,
      status: 'live',
      launchedAt: new Date().toISOString(),
    }))
    setNotice('Session is now live. Students can join using the link or QR code.')
    showLive?.()
  }

  const joinUrl = `${window.location.origin}/join/${quiz.id}`

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Step 4 · Question Studio</p>
          <h1>Review, edit & launch</h1>
          <p>Verify questions, MCQ answer keys, and reference book answers used by AI for conceptual similarity grading.</p>
        </div>
        <div className="header-actions">
          <Button className="secondary" onClick={save}>
            <Icon name={savedFlag ? 'check' : 'file'} size={15} />
            {savedFlag ? 'Saved!' : 'Save draft'}
          </Button>
          {quiz.status === 'live' && (
            <Button className="danger" onClick={endSession}>
              <Icon name="stop" size={15} />
              End session
            </Button>
          )}
          <Button onClick={launch} disabled={!questions.length}>
            <Icon name="live" size={15} />
            {quiz.status === 'live' ? 'Update live session' : quiz.status === 'ended' ? 'Reopen live session' : 'Start live session'}
          </Button>
        </div>
      </div>

      <Stepper step={4} onNavigate={go} />

      {quiz.generationNotice && (
        <div className="notice-banner warning">
          <Icon name="alert" size={17} />
          <span>{quiz.generationNotice}</span>
        </div>
      )}

      {notice && (
        <div className="notice-banner success">
          <Icon name="check" size={17} />
          <span>{notice}</span>
        </div>
      )}

      <div className="review-layout">
        <div>
          <div className="review-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="count-pill">{questions.length} questions ready</span>
              {quiz.questionSource && <span className="meta-pill">Source: {quiz.questionSource}</span>}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button className="secondary sm" onClick={() => addQuestion('mcq')}>
                <Icon name="plus" size={14} />
                Add MCQ
              </Button>
              <Button className="secondary sm" onClick={() => addQuestion('written')}>
                <Icon name="plus" size={14} />
                Add Concept Q
              </Button>
            </div>
          </div>

          <section className="review-list">
            {questions.map((item, index) => (
              <article className="card editor-card" key={item.id}>
                <div className="editor-meta">
                  <div className="editor-badges">
                    <span className="q-index-badge">Q{index + 1}</span>
                    <span className={`type-badge ${item.type}`}>
                      {item.type === 'mcq' ? 'Multiple choice' : 'Concept · AI Similarity'}
                    </span>
                    <span className="topic-tag">{item.topic}</span>
                    {item.bloom && <span className="meta-pill">{item.bloom}</span>}
                    {item.marks && <span className="meta-pill">{item.marks} marks</span>}
                  </div>
                  <Button
                    className="danger-ghost"
                    aria-label={`Delete question ${index + 1}`}
                    onClick={() => deleteQuestion(item.id)}
                  >
                    <Icon name="trash" size={15} />
                  </Button>
                </div>

                <textarea
                  className="textarea"
                  rows={2}
                  value={item.prompt}
                  onChange={e => updateQuestion(item.id, current => ({ ...current, prompt: e.target.value }))}
                />

                {item.type === 'mcq' ? (
                  <div className="option-editor">
                    {item.options.map((option, optionIndex) => {
                      const isCorrect = item.correct === option
                      return (
                        <label
                          key={`${item.id}-${optionIndex}`}
                          className={`option-editor-row ${isCorrect ? 'correct-option' : ''}`}
                        >
                          <input
                            type="radio"
                            name={item.id}
                            checked={isCorrect}
                            onChange={() =>
                              updateQuestion(item.id, current => ({
                                ...current,
                                correct: current.options[optionIndex],
                              }))
                            }
                          />
                          <span className="option-letter">{String.fromCharCode(65 + optionIndex)}</span>
                          <input
                            value={option}
                            onChange={e =>
                              updateQuestion(item.id, current => {
                                const options = [...current.options]
                                const wasCorrect = current.correct === options[optionIndex]
                                options[optionIndex] = e.target.value
                                return {
                                  ...current,
                                  options,
                                  correct: wasCorrect ? e.target.value : current.correct,
                                }
                              })
                            }
                          />
                        </label>
                      )
                    })}
                  </div>
                ) : (
                  <div className="reference-answer-box">
                    <label className="field">
                      <span className="field-label">
                        <Icon name="sparkles" size={13} /> Correct / Reference Book Answer (AI checks student % conceptual similarity against this)
                      </span>
                      <textarea
                        className="textarea"
                        rows={3}
                        value={item.referenceAnswer || ''}
                        onChange={e =>
                          updateQuestion(item.id, current => ({
                            ...current,
                            referenceAnswer: e.target.value,
                            guidanceHint: `Expected answer: ${e.target.value}`,
                          }))
                        }
                        placeholder="Enter the expected concept/book answer…"
                      />
                    </label>
                  </div>
                )}
              </article>
            ))}
          </section>
        </div>

        <aside className="card live-card">
          <div className="qr-frame">
            <QRCodeSVG value={joinUrl} size={128} level="M" marginSize={0} fgColor="#0f172a" />
          </div>
          <h3>{quiz.status === 'live' ? 'Session is live' : 'Ready to launch'}</h3>
          <p>
            {quiz.status === 'live'
              ? 'Students can scan this QR code or open the link below to join.'
              : 'Launch the quiz first, then share this join link with learners.'}
          </p>
          <div className="join-link">{joinUrl}</div>
          <CopyButton text={joinUrl} label="Copy join link" className="secondary full" />
          <Button className="light full" onClick={preview} disabled={!questions.length}>
            <Icon name="eye" size={15} />
            Preview student view
          </Button>
        </aside>
      </div>

      <Footer
        back={() => go(3)}
        next={launch}
        label={quiz.status === 'live' ? 'Open live dashboard' : 'Start live session'}
        disabled={!questions.length}
      />
    </>
  )
}
