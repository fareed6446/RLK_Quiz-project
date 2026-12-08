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

const STEP_LABELS = ['Material', 'Topics & settings', 'Question pool', 'Review & launch']

export const LEVELS = [
  { id: 'simple', label: 'Simple', hint: 'Direct recall from the topic' },
  { id: 'intermediate', label: 'Intermediate', hint: 'Understanding & application' },
  { id: 'complex', label: 'Complex', hint: 'Conceptual reasoning' },
]
// Questions the AI writes per level (Simple / Intermediate / Complex) for every subtopic.
export const POOL_PER_LEVEL = { mcq: 3, written: 2 }

export function defaultBlueprint() {
  return {
    mcq: { total: 20, simple: 40, intermediate: 40, complex: 20 },
    written: { total: 5, simple: 40, intermediate: 40, complex: 20 },
  }
}

// Every selected subtopic is one generation unit. A topic without subtopics is its own unit.
export function poolUnits(topics = []) {
  const units = []
  for (const topic of topics) {
    if (!topic.selected) continue
    const subs = (topic.subtopics || []).filter(sub => sub.selected)
    if (!(topic.subtopics || []).length) {
      units.push({ key: `${topic.id}::_`, topic, subtopic: null })
    } else {
      for (const sub of subs) units.push({ key: `${topic.id}::${sub.id}`, topic, subtopic: sub })
    }
  }
  return units
}

// How many of `total` questions each level should get, from its percentage (guide only).
export function levelTargets(config) {
  const total = Math.max(0, Number(config?.total) || 0)
  const simple = Math.round((total * (Number(config?.simple) || 0)) / 100)
  const intermediate = Math.round((total * (Number(config?.intermediate) || 0)) / 100)
  return { simple, intermediate, complex: Math.max(0, total - simple - intermediate) }
}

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

export function Footer({ back, next, label, disabled = false }) {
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
        <p className="processing-kicker"><span className="processing-live-dot" /> RLKG Exams workspace</p>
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
        <p className="processing-note"><Icon name="clock" size={15} /> This may take a moment. Keep this tab open while RLKG Exams works.</p>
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
      const data = await analyzeDocuments(fileList, handleProgress, { subject: quiz.title || first.name.replace(/\.[^.]+$/, '') })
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
      // Topics come from the per-document analysis in the browser (one AI request per file).
      const serverTopics = data.topics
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
        analysisSource: data.ai ? 'Gemini' : 'Document extraction',
        analysisNotice: data.notice || '',
        generationNotice: '',
        documentId: pipeline?.document?.id || '',
        jobId: pipeline?.job?.id || '',
        sourcePersisted: Boolean(serverDocument?.sourcePath || pipeline?.document?.sourcePath),
        questionPlan: {},
        questions: [],
        pool: [],
        poolSelected: [],
        poolStatus: {},
        blueprint: q.blueprint || defaultBlueprint(),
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
          <p className="card-label">How assessments are built</p>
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

const AUDIENCE_FIELDS = [
  { key: 'departments', field: 'department', label: 'Departments', required: true },
  { key: 'semesters', field: 'semester', label: 'Semesters', required: true },
  { key: 'sessions', field: 'session', label: 'Sessions', required: true },
  { key: 'sections', field: 'section', label: 'Sections', required: false },
]

const sameValue = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

// Accepts the old single-value audience ({ department, session, semester }) and the new lists.
export function normalizeAudience(audience = {}) {
  const list = (plural, single) => {
    const value = audience?.[plural] ?? audience?.[single]
    if (Array.isArray(value)) return value.filter(Boolean)
    return value ? [value] : []
  }
  return {
    departments: list('departments', 'department'),
    semesters: list('semesters', 'semester'),
    sessions: list('sessions', 'session'),
    sections: list('sections', 'section'),
  }
}

function audienceComplete(audience) {
  const a = normalizeAudience(audience)
  return a.departments.length > 0 && a.semesters.length > 0 && a.sessions.length > 0
}

// Department → Semester → Session → Section. Each list only shows values that exist for the choices above it.
function AudiencePicker({ audience, setAudience, directory }) {
  const a = normalizeAudience(audience)
  const active = directory.filter(student => student.active !== false)
  const inList = (list, value) => !list.length || list.some(item => sameValue(item, value))

  const pool = [
    active,
    active.filter(s => inList(a.departments, s.department) && a.departments.length),
    active.filter(s => a.departments.length && inList(a.departments, s.department) && a.semesters.length && inList(a.semesters, s.semester)),
    active.filter(
      s => a.departments.length && inList(a.departments, s.department) && a.semesters.length && inList(a.semesters, s.semester)
        && a.sessions.length && inList(a.sessions, s.session),
    ),
  ]
  const optionsFor = (index, field) =>
    [...new Set(pool[index].map(student => String(student[field] || '').trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))

  const matching = pool[3].filter(student => inList(a.sections, student.section))

  const toggle = (index, key, value) => {
    const current = a[key]
    const nextList = current.some(item => sameValue(item, value)) ? current.filter(item => !sameValue(item, value)) : [...current, value]
    const next = { ...a, [key]: nextList }
    // Drop choices further down that no longer exist for the new selection.
    for (let later = index + 1; later < AUDIENCE_FIELDS.length; later += 1) {
      const { key: laterKey, field } = AUDIENCE_FIELDS[later]
      const allowedStudents = active.filter(student =>
        AUDIENCE_FIELDS.slice(0, later).every(({ key: k, field: f }) => next[k].length && next[k].some(item => sameValue(item, student[f]))),
      )
      next[laterKey] = next[laterKey].filter(item => allowedStudents.some(student => sameValue(student[field], item)))
    }
    setAudience(next)
  }

  return (
    <div className="audience-picker">
      {AUDIENCE_FIELDS.map((item, index) => {
        const options = optionsFor(index, item.field)
        const locked = index > 0 && !a[AUDIENCE_FIELDS[index - 1].key].length
        return (
          <div className={`audience-row ${locked ? 'locked' : ''}`} key={item.key}>
            <div className="audience-row-label">
              <b>{index + 1}. {item.label}</b>
              <small>
                {locked
                  ? `Choose ${AUDIENCE_FIELDS[index - 1].label.toLowerCase()} first`
                  : item.required
                    ? `${a[item.key].length} selected`
                    : a[item.key].length ? `${a[item.key].length} selected` : 'Optional: none selected = all sections'}
              </small>
            </div>
            <div className="audience-chips">
              {!locked && !options.length && <span className="audience-empty">No values in the student directory</span>}
              {!locked &&
                options.map(option => {
                  const selected = a[item.key].some(value => sameValue(value, option))
                  return (
                    <button
                      type="button"
                      key={option}
                      className={`audience-chip ${selected ? 'selected' : ''}`}
                      onClick={() => toggle(index, item.key, option)}
                    >
                      {selected && <Icon name="check" size={12} />}
                      {item.field === 'semester' ? `Semester ${option}` : item.field === 'section' ? `Section ${option}` : option}
                    </button>
                  )
                })}
            </div>
          </div>
        )
      })}
      <div className={`audience-count ${matching.length ? '' : 'zero'}`}>
        <Icon name="users" size={15} />
        {audienceComplete(a)
          ? `${matching.length} active student${matching.length === 1 ? ' matches' : 's match'} this audience`
          : 'Choose at least one department, semester and session'}
      </div>
    </div>
  )
}

function Switch({ checked, onChange, label, hint }) {
  return (
    <label className="switch-row">
      <span className={`switch ${checked ? 'on' : ''}`}>
        <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
        <span className="switch-knob" />
      </span>
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
    </label>
  )
}

export function Review({ quiz, setQuiz, go, preview, showLive, onLaunch, endSession, isMain = true }) {
  // Questions live on the quiz itself, so every edit is auto-saved to the server.
  const questions = quiz.questions || []
  const setQuestions = fn => setQuiz(q => ({ ...q, questions: fn(q.questions || []) }))
  const mcqMarks = Math.max(1, Number(quiz.mcqMarks ?? 1))
  const writtenMarks = Math.max(1, Number(quiz.writtenMarks ?? 3))
  const mcqMinutes = Math.max(1, Number(quiz.minutesPerQuestion ?? 1))
  const writtenMinutes = Math.max(1, Number(quiz.writtenMinutesPerQuestion ?? 3))
  const defaultMarksFor = type => (type === 'mcq' ? mcqMarks : writtenMarks)
  const defaultMinutesFor = type => (type === 'mcq' ? mcqMinutes : writtenMinutes)

  // Changing a default updates every question of that type that has no custom value.
  const setDefault = (field, type, value) => {
    const clean = Math.max(1, Math.min(field === 'marks' ? 100 : 60, Number(value) || 1))
    const quizField = field === 'marks' ? (type === 'mcq' ? 'mcqMarks' : 'writtenMarks') : type === 'mcq' ? 'minutesPerQuestion' : 'writtenMinutesPerQuestion'
    const customFlag = field === 'marks' ? 'customMarks' : 'customMinutes'
    setQuiz(q => ({
      ...q,
      [quizField]: clean,
      questions: (q.questions || []).map(item => (item.type === type && !item[customFlag] ? { ...item, [field]: clean } : item)),
    }))
  }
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
          marks: mcqMarks,
          minutes: mcqMinutes,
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
          marks: writtenMarks,
          minutes: writtenMinutes,
          prompt: 'Enter your concept / short-answer question here…',
          referenceAnswer: 'Enter the expected book / correct answer here for AI similarity grading…',
          keyConcepts: [],
          correct: null,
        }
    setQuestions(items => [...items, base])
  }

  const save = () => {
    setQuiz(q => ({ ...q, questions: [...(q.questions || [])] }))
    setSavedFlag(true)
    window.setTimeout(() => setSavedFlag(false), 1800)
  }

  const launch = async () => {
    if (launching) return
    if (!quiz.openForAll && !audienceComplete(quiz.audience)) {
      setNotice('Choose at least one department, semester and session before launching this quiz.')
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

  const totalMarks = questions.reduce((sum, q) => sum + Math.max(1, Number(q.marks ?? defaultMarksFor(q.type)) || 1), 0)
  const totalMinutes = questions.reduce((sum, q) => sum + Math.max(1, Number(q.minutes ?? defaultMinutesFor(q.type)) || 1), 0)
  const joinUrl = `${window.location.origin}/join/${quiz.id}`
  const audienceReady = Boolean(quiz.openForAll) || audienceComplete(quiz.audience)
  const setAudience = next => setQuiz(current => ({ ...current, audience: next }))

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
          <Button onClick={launch} disabled={!questions.length || !audienceReady || launching}>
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
            <p>Choose who may join. You can pick several departments, semesters, sessions and sections; each list only shows what exists for the choices above it.</p>
          </div>
          <span className="count-pill">{directory.filter(student => student.active !== false).length} students available to you</span>
        </div>
        {isMain && (
          <div className="open-for-all">
            <Switch
              checked={Boolean(quiz.openForAll)}
              onChange={value => setQuiz(q => ({ ...q, openForAll: value }))}
              label="Open for all"
              hint="Any student with the link or QR code can join. Registered students are found by roll number; new students fill in their details and are saved to the Student Directory."
            />
          </div>
        )}
        {quiz.openForAll ? (
          <div className="audience-count">
            <Icon name="users" size={15} />
            Open for all: registered and new students can join. Each roll number and email can attempt it once.
          </div>
        ) : (
          <AudiencePicker audience={quiz.audience} setAudience={setAudience} directory={directory} />
        )}
      </section>

      <div className="review-settings-grid">
        <section className="card card-padded">
          <h2 className="review-card-title">Default marks & time</h2>
          <p className="review-card-hint">Applies to every question without a custom value. Change any single question below.</p>
          <div className="defaults-table">
            <span />
            <b>Marks</b>
            <b>Time (minutes)</b>
            {[
              ['mcq', 'Each MCQ'],
              ['written', 'Each subjective'],
            ].map(([type, label]) => (
              <div className="defaults-row" key={type}>
                <span>{label}</span>
                <NumberStepper value={defaultMarksFor(type)} min={1} setValue={value => setDefault('marks', type, value)} />
                <NumberStepper value={defaultMinutesFor(type)} min={1} setValue={value => setDefault('minutes', type, value)} />
              </div>
            ))}
          </div>
          <p className="defaults-summary">
            <b>{totalMarks}</b> total marks · <b>{totalMinutes}</b> minutes in total
          </p>
        </section>

        <section className="card card-padded">
          <h2 className="review-card-title">Shuffle for each student</h2>
          <p className="review-card-hint">Every student gets their own order, which makes copying harder.</p>
          <Switch
            checked={quiz.shuffleQuestions !== false}
            onChange={value => setQuiz(q => ({ ...q, shuffleQuestions: value }))}
            label="Shuffle question order"
            hint="Questions appear in a different order for each student."
          />
          <Switch
            checked={quiz.shuffleOptions !== false}
            onChange={value => setQuiz(q => ({ ...q, shuffleOptions: value }))}
            label="Shuffle MCQ options"
            hint="A, B, C, D are mixed for each student. Marking is not affected."
          />
        </section>
      </div>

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
                    <label className={`marks-inline ${item.customMarks ? 'is-custom' : ''}`} title={item.customMarks ? 'Custom value' : 'Uses the default'}>
                      <span>Marks</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={item.marks ?? defaultMarksFor(item.type)}
                        onChange={e =>
                          updateQuestion(item.id, current => ({
                            ...current,
                            marks: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                            customMarks: true,
                          }))
                        }
                      />
                    </label>
                    <label className={`marks-inline ${item.customMinutes ? 'is-custom' : ''}`} title={item.customMinutes ? 'Custom value' : 'Uses the default'}>
                      <span>Min</span>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={item.minutes ?? defaultMinutesFor(item.type)}
                        onChange={e =>
                          updateQuestion(item.id, current => ({
                            ...current,
                            minutes: Math.max(1, Math.min(60, Number(e.target.value) || 1)),
                            customMinutes: true,
                          }))
                        }
                      />
                    </label>
                    {(item.customMarks || item.customMinutes) && (
                      <button
                        type="button"
                        className="link-btn reset-default"
                        onClick={() =>
                          updateQuestion(item.id, current => ({
                            ...current,
                            marks: defaultMarksFor(current.type),
                            minutes: defaultMinutesFor(current.type),
                            customMarks: false,
                            customMinutes: false,
                          }))
                        }
                      >
                        Use defaults
                      </button>
                    )}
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
        disabled={!questions.length || !audienceReady || launching}
      />
    </>
  )
}
