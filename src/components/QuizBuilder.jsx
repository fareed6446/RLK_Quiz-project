// Step 2 (topics + question settings) and Step 3 (question pool + selection) of the quiz builder.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { buildExcerpt, getStoredSourceText, makeTopic } from '../lib/documents'
import { Icon } from './Icons'
import { Button, NumberStepper } from './Shared'
import { Footer, LEVELS, POOL_PER_LEVEL, Stepper, defaultBlueprint, levelTargets, poolUnits } from './QuizWizard'

const TYPES = [
  { id: 'mcq', label: 'MCQs', single: 'MCQ' },
  { id: 'written', label: 'Subjective', single: 'Subjective' },
]

function sourceBadge(topic) {
  if (topic.source === 'outside') return { className: 'is-outside', text: 'Related field' }
  if (topic.source === 'document') return { className: 'is-document', text: topic.sourceFile || 'From your file' }
  return { className: 'is-manual', text: 'Added by you' }
}

function InlineEdit({ value, onSave, className = '', placeholder = '' }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  if (!editing) {
    return (
      <span className={`inline-edit-text ${className}`} onDoubleClick={() => setEditing(true)} title="Double-click to rename">
        {value || placeholder}
      </span>
    )
  }
  const commit = () => {
    const clean = draft.trim()
    if (clean && clean !== value) onSave(clean)
    else setDraft(value)
    setEditing(false)
  }
  return (
    <input
      className="input inline-edit-input"
      autoFocus
      value={draft}
      onChange={event => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') {
          setDraft(value)
          setEditing(false)
        }
      }}
    />
  )
}

function BlueprintBox({ type, config, setConfig, available }) {
  const sum = LEVELS.reduce((total, level) => total + (Number(config[level.id]) || 0), 0)
  const targets = levelTargets(config)
  const valid = config.total === 0 || sum === 100
  return (
    <div className="card card-padded blueprint-box">
      <div className="blueprint-box-head">
        <p className="card-label" style={{ margin: 0 }}>{type.label}</p>
        <span className={`blueprint-sum ${valid ? 'ok' : 'bad'}`}>{sum}%</span>
      </div>
      <div className="blueprint-total">
        <span>Total {type.label.toLowerCase()} in the quiz</span>
        <NumberStepper value={config.total} setValue={value => setConfig({ ...config, total: Math.max(0, value) })} />
      </div>
      {LEVELS.map(level => (
        <label className="blueprint-level" key={level.id}>
          <span>
            <b>{level.label}</b>
            <small>{level.hint}</small>
          </span>
          <span className="blueprint-pct">
            <input
              className="input"
              type="number"
              min={0}
              max={100}
              value={config[level.id]}
              onChange={event => setConfig({ ...config, [level.id]: Math.max(0, Math.min(100, Number(event.target.value) || 0)) })}
            />
            %
          </span>
          <span className="blueprint-target">≈ {targets[level.id]}</span>
        </label>
      ))}
      {!valid && <p className="blueprint-warning">The three percentages must add up to 100%.</p>}
      {config.total > available && (
        <p className="blueprint-warning">
          Only {available} {type.single} questions will be in the pool. Select more subtopics or lower the total.
        </p>
      )}
    </div>
  )
}

export function TopicsSettings({ quiz, setQuiz, go }) {
  const topics = quiz.topics || []
  const blueprint = quiz.blueprint || defaultBlueprint()
  const [newTopic, setNewTopic] = useState('')
  const [newSub, setNewSub] = useState({})
  const units = poolUnits(topics)
  const availableFor = typeId => units.length * POOL_PER_LEVEL[typeId] * LEVELS.length

  const setTopics = fn => setQuiz(q => ({ ...q, topics: fn(q.topics || []) }))
  const updateTopic = (topicId, fn) => setTopics(list => list.map(topic => (topic.id === topicId ? fn(topic) : topic)))
  const setBlueprint = (typeId, config) => setQuiz(q => ({ ...q, blueprint: { ...(q.blueprint || defaultBlueprint()), [typeId]: config } }))

  const removeTopic = topic => {
    if (!window.confirm(`Delete the topic "${topic.title}" and its subtopics?`)) return
    setTopics(list => list.filter(item => item.id !== topic.id))
  }
  const addTopic = event => {
    event.preventDefault()
    if (!newTopic.trim()) return
    setTopics(list => [...list, makeTopic(newTopic, [], { source: 'manual' })])
    setNewTopic('')
  }
  const addSubtopic = topic => {
    const title = String(newSub[topic.id] || '').trim()
    if (!title) return
    const [sub] = makeTopic('x', [title]).subtopics
    updateTopic(topic.id, current => ({ ...current, selected: true, subtopics: [...current.subtopics, sub] }))
    setNewSub(current => ({ ...current, [topic.id]: '' }))
  }

  const documentTopics = topics.filter(topic => topic.source !== 'outside')
  const outsideTopics = topics.filter(topic => topic.source === 'outside')
  const percentagesValid = TYPES.every(type => {
    const config = blueprint[type.id]
    const sum = LEVELS.reduce((total, level) => total + (Number(config[level.id]) || 0), 0)
    return config.total === 0 || sum === 100
  })
  const totalWanted = blueprint.mcq.total + blueprint.written.total
  const canContinue = units.length > 0 && totalWanted > 0 && percentagesValid

  const renderTopic = topic => {
    const badge = sourceBadge(topic)
    const activeSubs = topic.subtopics.filter(sub => sub.selected).length
    return (
      <div className={`topic-block editable ${topic.selected ? '' : 'is-off'}`} key={topic.id}>
        <div className="topic-row">
          <input
            type="checkbox"
            checked={topic.selected}
            onChange={() =>
              updateTopic(topic.id, current => ({
                ...current,
                selected: !current.selected,
                subtopics: current.subtopics.map(sub => ({ ...sub, selected: !current.selected })),
              }))
            }
          />
          <div className="topic-row-main">
            <InlineEdit value={topic.title} onSave={title => updateTopic(topic.id, current => ({ ...current, title }))} className="topic-title" />
            <small>
              <span className={`source-badge ${badge.className}`}>{badge.text}</span>
              {topic.subtopics.length ? ` ${activeSubs} of ${topic.subtopics.length} subtopics` : ' No subtopics: the topic itself is used'}
            </small>
          </div>
          <button type="button" className="icon-btn danger" onClick={() => removeTopic(topic)} title="Delete topic">
            <Icon name="trash" size={15} />
          </button>
        </div>
        <div className="subtopic-list">
          {topic.subtopics.map(sub => (
            <span className={`subtopic-chip ${sub.selected ? 'selected' : ''}`} key={sub.id}>
              <input
                type="checkbox"
                checked={sub.selected}
                onChange={() =>
                  updateTopic(topic.id, current => {
                    const subtopics = current.subtopics.map(item => (item.id === sub.id ? { ...item, selected: !item.selected } : item))
                    return { ...current, subtopics, selected: subtopics.some(item => item.selected) }
                  })
                }
              />
              <InlineEdit
                value={sub.title}
                onSave={title =>
                  updateTopic(topic.id, current => ({
                    ...current,
                    subtopics: current.subtopics.map(item => (item.id === sub.id ? { ...item, title } : item)),
                  }))
                }
              />
              <button
                type="button"
                className="chip-remove"
                title="Delete subtopic"
                onClick={() => updateTopic(topic.id, current => ({ ...current, subtopics: current.subtopics.filter(item => item.id !== sub.id) }))}
              >
                ×
              </button>
            </span>
          ))}
          <span className="subtopic-add">
            <input
              className="input"
              value={newSub[topic.id] || ''}
              placeholder="+ Add subtopic"
              onChange={event => setNewSub(current => ({ ...current, [topic.id]: event.target.value }))}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addSubtopic(topic)
                }
              }}
            />
          </span>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="page-head split">
        <div>
          <p className="eyebrow">Step 2 · Topics & question settings</p>
          <h1>Choose topics and the question mix</h1>
          <p>Tick, rename (double-click), add or delete topics and subtopics. Then set how many MCQs and subjective questions you want, and the mix of levels.</p>
        </div>
        <div className="file-chip" title={(quiz.materialFiles || []).map(file => file.name).join(', ') || quiz.materialName || ''}>
          <Icon name="file" size={16} />
          <span className="file-chip-name">{quiz.materialName || 'No material uploaded'}</span>
          <span className="file-chip-meta">{(quiz.materialFiles || []).length > 1 ? `${quiz.materialFiles.length} files` : quiz.materialPages ? `${quiz.materialPages} pages` : ''}</span>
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
              <b>Topics from your files</b>
              <span className="count-pill">{units.length} subtopics selected</span>
            </div>
          </div>
          {documentTopics.map(renderTopic)}

          <form className="topic-add-row" onSubmit={addTopic}>
            <input className="input" value={newTopic} onChange={event => setNewTopic(event.target.value)} placeholder="Add your own topic…" />
            <Button type="submit" className="secondary sm" disabled={!newTopic.trim()}>
              <Icon name="plus" size={14} />
              Add topic
            </Button>
          </form>

          {outsideTopics.length > 0 && (
            <>
              <div className="list-header outside-header">
                <div className="list-header-title">
                  <b>Related topics from the wider field</b>
                  <span className="count-pill">Not in your files · tick to include</span>
                </div>
              </div>
              {outsideTopics.map(renderTopic)}
            </>
          )}

          {!topics.length && (
            <div className="empty-state">
              <div className="empty-state-icon"><Icon name="file" size={22} /></div>
              <h3>No topics yet</h3>
              <p>Go back to Step 1 to upload material, or add your own topic above.</p>
            </div>
          )}
        </section>

        <aside className="summary-aside">
          {TYPES.map(type => (
            <BlueprintBox
              key={type.id}
              type={type}
              config={blueprint[type.id]}
              setConfig={config => setBlueprint(type.id, config)}
              available={availableFor(type.id)}
            />
          ))}
          <div className="card card-padded pool-size-note">
            <p className="card-label">Question pool</p>
            <p>
              For every selected subtopic the AI writes <b>{POOL_PER_LEVEL.mcq} MCQs</b> and <b>{POOL_PER_LEVEL.written} subjective</b> questions per
              level: about <b>{availableFor('mcq')}</b> MCQs and <b>{availableFor('written')}</b> subjective questions to choose from.
            </p>
          </div>
        </aside>
      </div>

      <Footer back={() => go(1)} next={() => go(3)} label="Generate question pool" disabled={!canContinue} />
    </>
  )
}

// ── Step 3: question pool ──────────────────────────────────────────

function batchKey(unitKey, type) {
  return `${unitKey}|${type}`
}

function newQuestionId(type, level) {
  const random = globalThis.crypto?.randomUUID?.().slice(0, 8) || Math.random().toString(36).slice(2, 10)
  return `pool-${type}-${level}-${random}`
}

export function QuestionPool({ quiz, setQuiz, go }) {
  const blueprint = quiz.blueprint || defaultBlueprint()
  const units = useMemo(() => poolUnits(quiz.topics || []), [quiz.topics])
  const neededTypes = TYPES.filter(type => blueprint[type.id].total > 0)
  const [activeType, setActiveType] = useState(neededTypes[0]?.id || 'mcq')
  const [running, setRunning] = useState({})
  const [errors, setErrors] = useState({})
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [notice, setNotice] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const pool = quiz.pool || []
  const poolStatus = quiz.poolStatus || {}
  const selected = useMemo(() => new Set(quiz.poolSelected || []), [quiz.poolSelected])
  const unitKeys = useMemo(() => new Set(units.map(unit => unit.key)), [units])
  const livePool = useMemo(() => pool.filter(item => unitKeys.has(item.unitKey)), [pool, unitKeys])

  const batches = useMemo(
    () => units.flatMap(unit => neededTypes.map(type => ({ key: batchKey(unit.key, type.id), unit, type: type.id }))),
    [units, neededTypes.map(type => type.id).join(',')],
  )
  const doneCount = batches.filter(batch => poolStatus[batch.key] === 'done').length
  const missing = batches.filter(batch => poolStatus[batch.key] !== 'done' && !running[batch.key])
  const isGenerating = Object.keys(running).length > 0

  const runBatch = async batch => {
    setRunning(current => ({ ...current, [batch.key]: true }))
    setErrors(current => {
      const next = { ...current }
      delete next[batch.key]
      return next
    })
    try {
      const sourceText = batch.unit.topic.source === 'outside' ? '' : getStoredSourceText(quiz.id)
      const excerpt = buildExcerpt(sourceText, batch.unit.topic.title, batch.unit.subtopic?.title)
      const result = await api.generatePool({
        title: quiz.title,
        topic: batch.unit.topic.title,
        subtopic: batch.unit.subtopic?.title || '',
        type: batch.type,
        perLevel: POOL_PER_LEVEL[batch.type],
        excerpt,
      })
      const items = LEVELS.flatMap(level =>
        (result[level.id] || []).map(question => ({
          ...question,
          id: newQuestionId(batch.type, level.id),
          type: batch.type,
          level: level.id,
          unitKey: batch.unit.key,
          topicId: batch.unit.topic.id,
          subtopicId: batch.unit.subtopic?.id || '',
        })),
      )
      setQuiz(q => ({
        ...q,
        pool: [...(q.pool || []).filter(item => !(item.unitKey === batch.unit.key && item.type === batch.type)), ...items],
        poolSelected: (q.poolSelected || []).filter(id => {
          const old = (q.pool || []).find(item => item.id === id)
          return !(old && old.unitKey === batch.unit.key && old.type === batch.type)
        }),
        poolStatus: { ...(q.poolStatus || {}), [batch.key]: 'done' },
      }))
    } catch (error) {
      setErrors(current => ({ ...current, [batch.key]: error.message || 'Generation failed.' }))
    } finally {
      setRunning(current => {
        const next = { ...current }
        delete next[batch.key]
        return next
      })
    }
  }

  // Generates the missing batches, two at a time.
  const generateMissing = async (list = missing) => {
    setNotice('')
    const queue = [...list]
    const worker = async () => {
      while (queue.length && alive.current) {
        await runBatch(queue.shift())
      }
    }
    await Promise.all([worker(), worker()])
  }

  useEffect(() => {
    const todo = batches.filter(batch => poolStatus[batch.key] !== 'done')
    if (todo.length) generateMissing(todo)
    // Only on entering the page; later runs are started with the buttons.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const countSelected = typeId => livePool.filter(item => item.type === typeId && selected.has(item.id)).length
  const countSelectedLevel = (typeId, levelId) =>
    livePool.filter(item => item.type === typeId && item.level === levelId && selected.has(item.id)).length

  const toggle = item => {
    const isSelected = selected.has(item.id)
    if (!isSelected && countSelected(item.type) >= blueprint[item.type].total) return
    setQuiz(q => {
      const current = new Set(q.poolSelected || [])
      if (current.has(item.id)) current.delete(item.id)
      else current.add(item.id)
      return { ...q, poolSelected: [...current] }
    })
  }

  const continueToPreview = () => {
    const shortBy = neededTypes
      .map(type => ({ type, missing: blueprint[type.id].total - countSelected(type.id) }))
      .filter(item => item.missing > 0)
    if (!neededTypes.some(type => countSelected(type.id) > 0)) {
      setNotice('Select at least one question before continuing.')
      return
    }
    if (shortBy.length && !window.confirm(`You selected fewer questions than planned (${shortBy.map(item => `${item.missing} ${item.type.label} short`).join(', ')}). Continue anyway?`)) {
      return
    }
    const existing = new Map((quiz.questions || []).map(question => [question.id, question]))
    const order = new Map(units.map((unit, index) => [unit.key, index]))
    const levelOrder = { simple: 0, intermediate: 1, complex: 2 }
    const chosen = livePool
      .filter(item => selected.has(item.id))
      .sort((a, b) => (order.get(a.unitKey) - order.get(b.unitKey)) || (levelOrder[a.level] - levelOrder[b.level]) || a.type.localeCompare(b.type))
      .map(item => {
        const unit = units.find(entry => entry.key === item.unitKey)
        const previous = existing.get(item.id)
        const base = {
          id: item.id,
          type: item.type,
          level: item.level,
          difficulty: LEVELS.find(level => level.id === item.level)?.label || 'Simple',
          topic: unit?.topic.title || '',
          subtopic: unit?.subtopic?.title || '',
          prompt: item.prompt,
          marks: previous?.customMarks ? previous.marks : item.type === 'mcq' ? Number(quiz.mcqMarks ?? 1) : Number(quiz.writtenMarks ?? 3),
          minutes: previous?.customMinutes ? previous.minutes : item.type === 'mcq' ? Number(quiz.minutesPerQuestion ?? 1) : Number(quiz.writtenMinutesPerQuestion ?? 3),
          customMarks: Boolean(previous?.customMarks),
          customMinutes: Boolean(previous?.customMinutes),
        }
        return item.type === 'mcq'
          ? { ...base, options: item.options, correct: item.correct, explanation: item.explanation || '' }
          : {
              ...base,
              referenceAnswer: item.referenceAnswer || '',
              keyConcepts: item.keyConcepts || [],
              guidanceHint: item.referenceAnswer ? `Expected answer: ${item.referenceAnswer}` : '',
              correct: null,
            }
      })
    setQuiz(q => ({ ...q, questions: chosen }))
    go(4)
  }

  const activeConfig = blueprint[activeType] || { total: 0 }
  const targets = levelTargets(activeConfig)
  const limitReached = countSelected(activeType) >= activeConfig.total
  const errorList = Object.entries(errors)
  const geminiMissing = errorList.some(([, message]) => /not configured/i.test(message))

  const topicsInOrder = []
  for (const unit of units) {
    let group = topicsInOrder.find(entry => entry.topic.id === unit.topic.id)
    if (!group) {
      group = { topic: unit.topic, units: [] }
      topicsInOrder.push(group)
    }
    group.units.push(unit)
  }

  return (
    <>
      <div className="page-head">
        <p className="eyebrow">Step 3 · Question pool</p>
        <h1>Pick the questions for this quiz</h1>
        <p>
          For every subtopic the AI writes {POOL_PER_LEVEL.mcq} MCQs and {POOL_PER_LEVEL.written} subjective questions per level. Tick the ones you want. Once you reach your total, the
          other boxes lock until you untick one.
        </p>
      </div>

      <Stepper step={3} onNavigate={go} />

      {geminiMissing && (
        <div className="notice-banner error">
          <Icon name="alert" size={17} />
          <span>Gemini is not configured. The main admin must add an API key in Settings before questions can be generated.</span>
        </div>
      )}
      {notice && (
        <div className="notice-banner error">
          <Icon name="alert" size={17} />
          <span>{notice}</span>
        </div>
      )}

      <div className="pool-sticky card">
        <div className="pool-counters">
          {neededTypes.map(type => {
            const count = countSelected(type.id)
            const total = blueprint[type.id].total
            return (
              <button
                type="button"
                key={type.id}
                className={`pool-counter ${activeType === type.id ? 'active' : ''} ${count >= total ? 'full' : ''}`}
                onClick={() => setActiveType(type.id)}
              >
                <span>{type.label}</span>
                <b>
                  {count} / {total}
                </b>
              </button>
            )
          })}
          <label className="pool-selected-only">
            <input type="checkbox" checked={selectedOnly} onChange={event => setSelectedOnly(event.target.checked)} />
            Show selected only
          </label>
        </div>
        <div className="pool-guide">
          <span className="pool-guide-label">Level guide</span>
          {LEVELS.map(level => {
            const count = countSelectedLevel(activeType, level.id)
            const target = targets[level.id]
            return (
              <span key={level.id} className={`pool-guide-chip ${count > target ? 'over' : count === target ? 'met' : ''}`}>
                {level.label} {count}/{target}
              </span>
            )
          })}
          <span className="pool-progress">
            {isGenerating
              ? `Generating… ${doneCount} of ${batches.length} batches ready`
              : doneCount === batches.length
                ? `Pool ready · ${livePool.filter(item => item.type === activeType).length} ${activeType === 'mcq' ? 'MCQs' : 'subjective'}`
                : `${doneCount} of ${batches.length} batches ready`}
          </span>
          {!isGenerating && missing.length > 0 && (
            <Button className="secondary sm" onClick={() => generateMissing()}>
              {errorList.length ? 'Retry failed' : 'Generate remaining'}
            </Button>
          )}
        </div>
      </div>

      {!units.length && (
        <div className="empty-state">
          <h3>No subtopics selected</h3>
          <p>Go back to Step 2 and tick at least one topic.</p>
        </div>
      )}

      {topicsInOrder.map(group => (
        <section className="card card-padded pool-topic" key={group.topic.id}>
          <h2 className="pool-topic-title">
            {group.topic.title}
            {group.topic.source === 'outside' && <span className="source-badge is-outside">Related field</span>}
          </h2>
          {group.units.map(unit => {
            const key = batchKey(unit.key, activeType)
            const items = livePool.filter(item => item.unitKey === unit.key && item.type === activeType)
            return (
              <div className="pool-unit" key={unit.key}>
                {unit.subtopic && <h3 className="pool-subtopic-title">{unit.subtopic.title}</h3>}
                {running[key] && <p className="pool-unit-status">Writing {POOL_PER_LEVEL[activeType] * LEVELS.length} questions…</p>}
                {errors[key] && (
                  <p className="pool-unit-status error">
                    {errors[key]}{' '}
                    <button type="button" className="link-btn" onClick={() => generateMissing([{ key, unit, type: activeType }])}>
                      Retry
                    </button>
                  </p>
                )}
                {!running[key] && !errors[key] && !items.length && poolStatus[key] !== 'done' && (
                  <p className="pool-unit-status">Waiting to generate…</p>
                )}
                {LEVELS.map(level => {
                  const levelItems = items.filter(item => item.level === level.id && (!selectedOnly || selected.has(item.id)))
                  if (!levelItems.length) return null
                  return (
                    <div className="pool-level" key={level.id}>
                      <p className={`pool-level-label level-${level.id}`}>
                        {level.label} <small>{level.hint}</small>
                      </p>
                      {levelItems.map(item => {
                        const isSelected = selected.has(item.id)
                        const locked = !isSelected && limitReached
                        return (
                          <label key={item.id} className={`pool-question ${isSelected ? 'selected' : ''} ${locked ? 'locked' : ''}`}>
                            <input type="checkbox" checked={isSelected} disabled={locked} onChange={() => toggle(item)} />
                            <div>
                              <p className="pool-question-prompt">{item.prompt}</p>
                              {item.type === 'mcq' ? (
                                <ul className="pool-options">
                                  {(item.options || []).map(option => (
                                    <li key={option} className={option === item.correct ? 'correct' : ''}>
                                      {option === item.correct && <Icon name="check" size={12} />} {option}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <details className="pool-answer" onClick={event => event.stopPropagation()}>
                                  <summary>Model answer</summary>
                                  <p>{item.referenceAnswer}</p>
                                  {item.keyConcepts?.length > 0 && <p className="pool-key">Key points: {item.keyConcepts.join(' · ')}</p>}
                                </details>
                              )}
                            </div>
                          </label>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </section>
      ))}

      <Footer
        back={() => go(2)}
        next={continueToPreview}
        label={`Continue to preview (${neededTypes.reduce((sum, type) => sum + countSelected(type.id), 0)} selected)`}
        disabled={false}
      />
    </>
  )
}
