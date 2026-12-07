import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  analyzeDocuments,
  buildQuizQuestions,
  generateQuizQuestionsFromSource,
  getStoredSourceText,
  setStoredSourceText,
} from '../lib/documents'
import { api } from '../lib/api'
import { Icon } from './Icons'
import { Button, CopyButton, NumberStepper } from './Shared'
import { UploadButtonV2 } from './UploadButtonV2'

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

function estimateUploadProgress(message = '') {
  const msg = String(message).toLowerCase()
  const countMatch = msg.match(/(\d+)\s+of\s+(\d+)/)
  if (msg.includes('ocr') && countMatch) {
    const [, done, total] = countMatch
    return 35 + Math.round((Number(done) / Math.max(1, Number(total))) * 48)
  }
  if (countMatch) {
    const [, done, total] = countMatch
    return 12 + Math.round((Number(done) / Math.max(1, Number(total))) * 22)
  }
  if (msg.includes('identifying topics')) return 88
  if (msg.includes('saving material')) return 96
  if (msg.includes('running ocr')) return 34
  return 18
}

function ProcessingScreen({ mode = 'upload', progress = 0, message = '', fileName = '', fileExt = 'PDF', totalQuestions = 0 }) {
  const isGenerating = mode === 'generating'
  const percent = Math.max(0, Math.min(100, Math.round(progress)))
  const stages = isGenerating
    ? ['Reviewing the selected topics', 'Collecting subject knowledge', 'Writing balanced questions']
    : ['Reading your study material', 'Extracting topics and subtopics', 'Preparing your outline']
  const activeStage = isGenerating ? 1 : percent < 35 ? 0 : percent < 88 ? 1 : 2

  return (
    <section className={`processing-page ${isGenerating ? 'is-generating' : ''}`} aria-live="polite">
      <div className="processing-glow processing-glow-one" />
      <div className="processing-glow processing-glow-two" />
      <div className="processing-hero">
        <div className="processing-orbit" aria-hidden="true">
          <span className="processing-orbit-ring ring-one" />
          <span className="processing-orbit-ring ring-two" />
          <span className="processing-orbit-dot dot-one" />
          <span className="processing-orbit-dot dot-two" />
          <div className="processing-file-icon"><Icon name={isGenerating ? 'sparkles' : 'file'} size={30} /></div>
        </div>
        <p className="processing-kicker"><span className="processing-live-dot" /> RLMC assessment workspace</p>
        <h2>{isGenerating ? 'Building your assessment' : 'Preparing your study material'}</h2>
        <p className="processing-description">
          {isGenerating
            ? `We’re using your blueprint to write ${totalQuestions} clear, balanced question${totalQuestions === 1 ? '' : 's'}.`
            : 'We’re reading your files and turning the content into a clean topic outline.'}
        </p>

        <div className="processing-progress-wrap">
          <div className="processing-progress-meta">
            <span>{message || (isGenerating ? 'Collecting topic knowledge and writing questions…' : 'Reading your document…')}</span>
            {!isGenerating && <b>{percent}%</b>}
          </div>
          <div className="processing-progress-track">
            <span className={isGenerating ? 'indeterminate' : ''} style={isGenerating ? undefined : { width: `${percent}%` }} />
          </div>
        </div>

        {!isGenerating && fileName && (
          <div className="processing-file-chip"><Icon name="file" size={16} /><span>{fileName}</span><b>{fileExt}</b></div>
        )}

        <div className="processing-steps">
          {stages.map((stage, index) => (
            <div className={`processing-step ${index < activeStage ? 'done' : ''} ${index === activeStage ? 'active' : ''}`} key={stage}>
              <span className="processing-step-icon">{index < activeStage ? <Icon name="check" size={14} /> : index + 1}</span>
              <span>{stage}</span>
            </div>
          ))}
        </div>
        <p className="processing-note"><Icon name="clock" size={15} /> This may take a moment. Keep this tab open while RLMC works.</p>
      </div>
    </section>
  )
}

export function Upload({ quiz, setQuiz, go }) {
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [animStage, setAnimStage] = useState('idle') // idle | dragging | uploading | completing | uploaded
  const [activeFileName, setActiveFileName] = useState('')
  const [activeFileExt, setActiveFileExt] = useState('PDF')
  const [progressPct, setProgressPct] = useState(0)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  const handleProgress = msg => {
    setProgress(msg)
    setProgressPct(prev => Math.max(prev, estimateUploadProgress(msg)))
  }

  const load = async inputFiles => {
    const fileList = Array.from(inputFiles || []).filter(Boolean)
    if (!fileList.length || busy) return
    setBusy(true)
    setError('')
    const first = fileList[0]
    const ext = (first.name.split('.').pop() || 'FILE').toUpperCase()
    setActiveFileName(fileList.length > 1 ? `${first.name} (+${fileList.length - 1})` : first.name)
    setActiveFileExt(ext)
    setAnimStage('uploading')
    setProgressPct(12)
    setProgress(fileList.length > 1 ? `Reading ${fileList.length} documents…` : 'Reading your document…')

    try {
      const data = await analyzeDocuments(fileList, handleProgress)
      setStoredSourceText(quiz.id, data.sourceText)
      handleProgress('Saving material to workspace…')
      const pipeline = await api.uploadMaterial(quiz.id, fileList, data.sourceText, data.topics).catch(() => null)
      let serverDocument = null
      if (pipeline?.job?.id) {
        for (let attempt = 0; attempt < 90; attempt += 1) {
          const job = await api.getJob(pipeline.job.id).catch(() => null)
          if (!job) break
          handleProgress(job.message || `Server pipeline: ${job.stage || 'processing'}…`)
          if (job.stage === 'completed' || job.stage === 'needs_review' || job.stage === 'failed') {
            serverDocument = pipeline.document?.id
              ? await api.getDocument(pipeline.document.id).catch(() => null)
              : null
            break
          }
          await new Promise(resolve => window.setTimeout(resolve, 500))
        }
      }
      const serverTopics = Array.isArray(serverDocument?.topics) && serverDocument.topics.length
        ? serverDocument.topics
        : data.topics
      const fallbackTitle = first.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')

      setProgressPct(100)
      setAnimStage('completing')
      await new Promise(resolve => window.setTimeout(resolve, 360))
      setAnimStage('uploaded')
      await new Promise(resolve => window.setTimeout(resolve, 700))

      setQuiz(q => ({
        ...q,
        title: q.title?.trim() ? q.title : fallbackTitle,
        materialName: data.materialName || fileList[0].name,
        materialType: data.type,
        materialPages: data.pages,
        materialFiles: data.files || [],
        topics: serverTopics,
        analysisSource: serverDocument?.analysis?.source === 'gemini' ? 'Gemini' : data.ai ? 'Gemini' : 'Document extraction',
        analysisNotice: serverDocument?.analysis?.message || data.notice || '',
        generationNotice: '',
        documentId: pipeline?.document?.id || '',
        jobId: pipeline?.job?.id || '',
        sourcePersisted: Boolean(serverDocument?.sourcePath || pipeline?.document?.sourcePath),
        questionPlan: {},
        questions: [],
        status: 'draft',
      }))
      go(2)
    } catch (e) {
      setError(e.message || 'Could not process the selected file(s).')
      setAnimStage('idle')
      setProgressPct(0)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const handleDrop = event => {
    event.preventDefault()
    setDragging(false)
    const files = Array.from(event.dataTransfer?.files || [])
    if (files.length) load(files)
    else setAnimStage('idle')
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Step 1 · New Assessment</p>
        <h1>Build a quiz from your study material</h1>
        <p>Upload your files. This step only reads the material and extracts its topics and subtopics.</p>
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

      {busy ? (
        <ProcessingScreen progress={progressPct} message={progress} fileName={activeFileName} fileExt={activeFileExt} />
      ) : <div className="upload-grid">
        <label
          className={`dropzone ${busy ? 'loading' : ''} ${dragging ? 'dragging' : ''}`}
          onDragOver={e => {
            e.preventDefault()
            if (!busy) {
              setDragging(true)
              setAnimStage('dragging')
            }
          }}
          onDragLeave={() => {
            setDragging(false)
            if (!busy) setAnimStage('idle')
          }}
          onDrop={handleDrop}
        >
          <input
            disabled={busy}
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.pptx,.txt,.md,.rtf,.csv,.html,.htm"
            onChange={e => load(e.target.files)}
          />
          <UploadButtonV2
            stage={animStage}
            progress={progressPct}
            fileName={activeFileName}
            fileExt={activeFileExt}
          />
          {busy && (
            <span className="ub2-stage-tag">
              <span className="status-dot" />
              Processing material
            </span>
          )}
          <h3 style={{ marginTop: busy ? 4 : 6 }}>
            {busy ? progress : 'Drop your study materials here'}
          </h3>
          <p>
            {busy
              ? 'Keep this tab open while topics and subtopics are extracted from your files.'
              : 'Select or drag one or multiple PDF, Word, PowerPoint (.pptx), TXT, Markdown, RTF, CSV, or HTML files at once.'}
          </p>
          {!busy && (
            <div className="format-pills" style={{ marginBottom: 0 }}>
              <span className="format-pill">PDF</span>
              <span className="format-pill">WORD</span>
              <span className="format-pill">PPTX</span>
              <span className="format-pill">TXT / MD</span>
              <span className="format-pill">MULTI-FILE</span>
            </div>
          )}
          {error && <div className="upload-error">{error}</div>}
        </label>

        <aside className="card card-padded">
          <p className="card-label">How RLMC assessments work</p>
          <div className="workflow-steps">
            <div className="workflow-item">
              <span className="workflow-num">01</span>
              <div>
                <b>Read the uploaded files</b>
                <small>Extracts text from PDF, Word, PowerPoint, and text files. Scanned pages are read with OCR.</small>
              </div>
            </div>
            <div className="workflow-item">
              <span className="workflow-num">02</span>
              <div>
                <b>Topics and subtopics only</b>
                <small>This upload step stops after the outline. No questions are created yet.</small>
              </div>
            </div>
            <div className="workflow-item">
              <span className="workflow-num">03</span>
              <div>
                <b>Review the outline</b>
                <small>Keep or remove topics and subtopics before you plan any questions.</small>
              </div>
            </div>
          </div>
        </aside>
      </div>}
    </>
  )
}

export function Topics({ quiz, setQuiz, go }) {
  const [job, setJob] = useState(null)
  const topics = quiz.topics || []
  const included = topics.filter(topic => topic.selected)
  const selectedSubtopics = included.reduce(
    (count, topic) => count + topic.subtopics.filter(sub => sub.selected).length,
    0,
  )
  const allSelected = topics.length > 0 && included.length === topics.length

  useEffect(() => {
    if (!quiz.jobId) return undefined
    let active = true
    let timer = null

    const poll = async () => {
      try {
        const latest = await api.getJob(quiz.jobId)
        if (!active) return
        setJob(latest)
        const terminal = latest.stage === 'completed' || latest.stage === 'failed' || latest.stage === 'needs_review'
        if (!terminal) {
          timer = window.setTimeout(poll, 1500)
        }
      } catch {
        // Ignore transient polling errors
      }
    }

    poll()
    return () => {
      active = false
      if (timer) window.clearTimeout(timer)
    }
  }, [quiz.jobId])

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
          <h1>Topics and subtopics from your files</h1>
          <p>These are the only items extracted from the upload. Include or exclude topics and subtopics before planning questions.</p>
        </div>
        <div
          className="file-chip"
          title={(quiz.materialFiles || []).map(f => f.name).join(', ') || quiz.materialName || ''}
        >
          <Icon name="file" size={16} />
          <span className="file-chip-name">{quiz.materialName || 'No material uploaded'}</span>
          <span className="file-chip-meta">
            {quiz.materialPages ? `${quiz.materialPages} pages` : quiz.materialType || 'Awaiting upload'}
          </span>
        </div>
      </div>

      <Stepper step={2} onNavigate={go} />

      {quiz.analysisNotice && !quiz.analysisNotice.startsWith('Pipeline job ') && (
        <div className="notice-banner warning">
          <Icon name="alert" size={17} />
          <span>{quiz.analysisNotice}</span>
        </div>
      )}

      {job && (
        <div
          className={`notice-banner ${
            job.stage === 'completed' ? 'success' : job.stage === 'failed' ? 'error' : 'warning'
          }`}
        >
          <Icon name={job.stage === 'completed' ? 'check' : 'alert'} size={17} />
          <span>
            {job.stage === 'completed'
              ? `Document pipeline completed (100%).`
              : job.stage === 'failed'
                ? `Pipeline error: ${job.error || 'Processing failed.'}`
                : `Pipeline ${job.stage.replace(/_/g, ' ')} (${job.progress ?? 0}%)${job.message ? ` — ${job.message}` : ''}`}
          </span>
        </div>
      )}

      <div className="blueprint-grid">
        <section className="card topic-list">
          <div className="list-header">
            <div className="list-header-title">
              <b>Extracted topics</b>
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
              Checked topics and subtopics set the quiz scope. Question generation then adds outside subject knowledge about those topics.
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

  const updateCount = (id, field, value) =>
    setPlan(p => ({ ...p, [id]: { ...p[id], [field]: Math.max(0, value) } }))

  const mcqMinutesPerQ = Math.max(1, Number(quiz.minutesPerQuestion || 1))
  const writtenMinutesPerQ = Math.max(1, Number(quiz.writtenMinutesPerQuestion ?? 3))
  const mcqMarksPerQ = Math.max(1, Number(quiz.mcqMarks ?? 1))
  const writtenMarksPerQ = Math.max(1, Number(quiz.writtenMarks ?? 3))
  const totalMcq = Object.values(plan).reduce((sum, item) => sum + item.mcq, 0)
  const totalWritten = Object.values(plan).reduce((sum, item) => sum + item.written, 0)
  const totalQuestions = totalMcq + totalWritten
  const totalMinutes = totalMcq * mcqMinutesPerQ + totalWritten * writtenMinutesPerQ
  const totalPlannedMarks = totalMcq * mcqMarksPerQ + totalWritten * writtenMarksPerQ

  const next = async () => {
    if (generating) return
    setGenerating(true)
    const configured = {
      ...quiz,
      level: 'mixed',
      levelMix: { easy: 30, medium: 30, hard: 40 },
      questionPlan: plan,
      mcqCount: totalMcq,
      writtenCount: totalWritten,
    }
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

  if (generating) {
    return <ProcessingScreen mode="generating" totalQuestions={totalQuestions} />
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Step 3 · Question Blueprint</p>
        <h1>Configure question mix & timing</h1>
        <p>Set the mix for the topics you selected. RLMC will collect outside subject knowledge about them and use it to write the quiz.</p>
      </div>
      <Stepper step={3} onNavigate={go} />

      <div className="plan-grid">
        <div className="plan-section-stack">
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

          <section className="card card-padded">
            <p className="card-label" style={{ marginBottom: 12 }}>Marks per question</p>
            <div className="topic-plan-row" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="topic-plan-info">
                <b>Multiple choice (MCQ)</b>
                <span>{mcqMarksPerQ} mark{mcqMarksPerQ === 1 ? '' : 's'} awarded per correct MCQ</span>
              </div>
              <NumberStepper
                min={1}
                value={mcqMarksPerQ}
                setValue={value => setQuiz(q => ({ ...q, mcqMarks: Math.max(1, value) }))}
              />
            </div>
            <div className="topic-plan-row" style={{ paddingBottom: 0 }}>
              <div className="topic-plan-info">
                <b>Concept / Written answer</b>
                <span>{writtenMarksPerQ} mark{writtenMarksPerQ === 1 ? '' : 's'} max (scaled by AI % similarity)</span>
              </div>
              <NumberStepper
                min={1}
                value={writtenMarksPerQ}
                setValue={value => setQuiz(q => ({ ...q, writtenMarks: Math.max(1, value) }))}
              />
            </div>
          </section>

          <section className="card card-padded">
            <p className="card-label" style={{ marginBottom: 12 }}>Time allowance per question</p>
            <div className="topic-plan-row" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="topic-plan-info">
                <b>Multiple choice (MCQ)</b>
                <span>{mcqMinutesPerQ} minute{mcqMinutesPerQ === 1 ? '' : 's'} per MCQ before auto-advancing</span>
              </div>
              <NumberStepper
                min={1}
                value={mcqMinutesPerQ}
                setValue={value => setQuiz(q => ({ ...q, minutesPerQuestion: Math.max(1, value) }))}
              />
            </div>
            <div className="topic-plan-row" style={{ paddingBottom: 0 }}>
              <div className="topic-plan-info">
                <b>Concept / Written answer</b>
                <span>{writtenMinutesPerQ} minute{writtenMinutesPerQ === 1 ? '' : 's'} per written question</span>
              </div>
              <NumberStepper
                min={1}
                value={writtenMinutesPerQ}
                setValue={value => setQuiz(q => ({ ...q, writtenMinutesPerQuestion: Math.max(1, value) }))}
              />
            </div>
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
                <span>Multiple choice ({mcqMinutesPerQ}m · {mcqMarksPerQ} pts)</span>
                <b>{totalMcq}</b>
              </div>
              <div className="breakdown-line">
                <span>Concept Qs ({writtenMinutesPerQ}m · {writtenMarksPerQ} pts)</span>
                <b>{totalWritten}</b>
              </div>
              <div className="breakdown-line">
                <span>Total marks</span>
                <b>{totalPlannedMarks} pts</b>
              </div>
              <div className="breakdown-line">
                <span>Difficulty profile</span>
                <b>Mixed (30% basic / 30% mid / 40% advanced)</b>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <Footer
        back={() => go(2)}
        next={next}
        label={generating ? 'Collecting topic knowledge and writing questions…' : `Generate ${totalQuestions} questions`}
        disabled={!totalQuestions || generating}
      />
    </>
  )
}

export function Review({ quiz, setQuiz, go, preview, showLive, onLaunch, endSession }) {
  const [questions, setQuestions] = useState(
    quiz.questions?.length ? quiz.questions : buildQuizQuestions(quiz),
  )
  const [notice, setNotice] = useState('')
  const [launching, setLaunching] = useState(false)
  const [savedFlag, setSavedFlag] = useState(false)
  const [directory, setDirectory] = useState([])

  useEffect(() => {
    api.getStudents().then(setDirectory).catch(() => setDirectory([]))
  }, [])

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
          marks: Math.max(1, Number(quiz.mcqMarks ?? 1)),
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
          marks: Math.max(1, Number(quiz.writtenMarks ?? 3)),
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

  const launch = async () => {
    if (launching) return
    const audience = quiz.audience || {}
    if (!audience.department || !audience.session || !audience.semester) {
      setNotice('Select a department, session, and semester before launching this quiz.')
      return
    }
    setLaunching(true)
    setNotice('')
    try {
      await onLaunch(questions)
      setNotice('Session is now live. Students can join using the link or QR code.')
      showLive?.()
    } catch (error) {
      setNotice(error.message || 'Could not launch this quiz.')
    } finally {
      setLaunching(false)
    }
  }

  const totalMarks = questions.reduce((sum, q) => sum + Math.max(1, Number(q.marks) || 1), 0)
  const joinUrl = `${window.location.origin}/join/${quiz.id}`
  const audience = quiz.audience || { department: '', session: '', semester: '' }
  const optionsFor = field => [...new Set(directory.map(student => student[field]).filter(Boolean))].sort()
  const setAudience = (field, value) => setQuiz(current => ({
    ...current,
    audience: { ...(current.audience || {}), [field]: value },
  }))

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
          <Button onClick={launch} disabled={!questions.length || !audience.department || !audience.session || !audience.semester}>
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

      <section className="card card-padded" style={{ marginBottom: 22 }}>
        <div className="settings-card-head">
          <div>
            <h2>Student audience</h2>
            <p>Choose the department, academic session, and semester allowed to join this live quiz.</p>
          </div>
          <span className="count-pill">{directory.length} students in directory</span>
        </div>
        <div className="join-meta-pills" style={{ marginBottom: 0 }}>
          {['department', 'session', 'semester'].map(field => (
            <label className="field" key={field} style={{ flex: '1 1 220px' }}>
              <span className="field-label">{field === 'department' ? 'Department' : field === 'session' ? 'Session' : 'Semester'}</span>
              <input className="input" list={`audience-${field}`} value={audience[field] || ''} onChange={event => setAudience(field, event.target.value)} placeholder={`Select ${field}`} required />
              <datalist id={`audience-${field}`}>
                {optionsFor(field).map(option => <option key={option} value={option} />)}
              </datalist>
            </label>
          ))}
        </div>
      </section>

      <div className="review-layout">
        <div>
          <div className="review-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="count-pill">{questions.length} questions ready</span>
              <span className="meta-pill">{totalMarks} total marks</span>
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
                    {item.difficulty && <span className="meta-pill">{item.difficulty}</span>}
                    <label className="marks-inline">
                      <span>Marks</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={item.marks ?? (item.type === 'written' ? 3 : 1)}
                        onChange={e =>
                          updateQuestion(item.id, current => ({
                            ...current,
                            marks: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                      />
                    </label>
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
            <QRCodeSVG value={joinUrl} size={128} level="M" marginSize={0} fgColor="#7a1424" />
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
        disabled={!questions.length || !audience.department || !audience.session || !audience.semester}
      />
    </>
  )
}
