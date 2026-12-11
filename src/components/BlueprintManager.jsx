import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

const levels = ['EASY', 'MEDIUM', 'HARD']
const initial = { title: '', purpose: 'PRACTICE', nodeId: '', questionCount: 5, writtenCount: 0, passingScore: 70, durationMinutes: 0, attemptCap: 0, feedbackPolicy: 'AFTER_SUBMIT', strictPrerequisites: false, useDifficultyMix: false, EASY: 0, MEDIUM: 5, HARD: 0 }
const fromRow = row => row ? { ...row, nodeId: row.nodeId || '', useDifficultyMix: Boolean(row.difficultyMix), ...Object.fromEntries(levels.map(level => [level, row.difficultyMix?.[level] ?? 0])) } : initial
const Field = ({ label, ...props }) => <label className="learning-field"><span>{label}</span><input {...props} /></label>
const Select = ({ label, children, ...props }) => <label className="learning-field"><span>{label}</span><select {...props}>{children}</select></label>

export function BlueprintManager({ book, nodes, blueprints, busy, action }) {
  const [selected, setSelected] = useState('')
  const row = blueprints.find(item => item.id === selected)
  const [form, setForm] = useState(initial)
  useEffect(() => setForm(fromRow(row)), [row?.id, row?.revision])
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  const save = event => {
    event.preventDefault()
    const payload = {
      title: form.title, purpose: form.purpose, nodeId: form.nodeId || null,
      questionCount: Number(form.questionCount), writtenCount: Number(form.writtenCount),
      passingScore: Number(form.passingScore), durationMinutes: Number(form.durationMinutes),
      attemptCap: Number(form.attemptCap), feedbackPolicy: form.feedbackPolicy,
      strictPrerequisites: form.strictPrerequisites,
      difficultyMix: form.useDifficultyMix ? Object.fromEntries(levels.map(level => [level, Number(form[level])])) : null,
    }
    action(() => row ? learningApi.staff(`/blueprints/${row.id}`, 'PATCH', { ...payload, revision: row.revision || 0 }) : learningApi.staff('/blueprints', 'POST', { ...payload, bookId: book.id }), row ? 'Assessment updated.' : 'Assessment created.')
  }
  return <div className="learning-grid"><section className="card card-padded"><h2>Practice assessments</h2><p>Assessments use approved questions from the published book.</p>{blueprints.map(item => <div className="learning-row" key={item.id}><strong>{item.title}</strong> · {item.questionCount} items · {item.purpose} · {item.active ? 'Active' : 'Paused'} <Button className="secondary sm" onClick={() => setSelected(item.id)}>Edit</Button> <Button className="secondary sm" disabled={busy} onClick={() => action(() => learningApi.staff(`/blueprints/${item.id}`, 'PATCH', { revision: item.revision || 0, active: !item.active }), item.active ? 'Assessment paused.' : 'Assessment activated.')}>{item.active ? 'Pause' : 'Activate'}</Button></div>)}<Button className="secondary sm" onClick={() => setSelected('')}>New assessment</Button></section><section className="card card-padded"><h2>{row ? `Edit ${row.title}` : 'Create assessment'}</h2><p>Rule changes are available until the first learner attempt. Pause remains available afterward.</p><form onSubmit={save}><Field label="Title" value={form.title} onChange={event => set('title', event.target.value)} required /><Select label="Purpose" value={form.purpose} onChange={event => set('purpose', event.target.value)}><option value="DIAGNOSTIC">Diagnostic</option><option value="PRACTICE">Practice</option><option value="REVIEW">Review</option></Select><Select label="Scope" value={form.nodeId} onChange={event => set('nodeId', event.target.value)}><option value="">Whole book</option>{nodes.map(node => <option value={node.id} key={node.id}>{node.title}</option>)}</Select><Field label="Question count" type="number" min="1" max="100" value={form.questionCount} onChange={event => set('questionCount', event.target.value)} required /><Field label="Written questions" type="number" min="0" max={form.questionCount} value={form.writtenCount} onChange={event => set('writtenCount', event.target.value)} /><Field label="Passing score %" type="number" min="0" max="100" value={form.passingScore ?? 70} onChange={event => set('passingScore', event.target.value)} disabled={form.purpose === 'DIAGNOSTIC'} /><Field label="Duration minutes (0 for untimed)" type="number" min="0" max="1440" value={form.durationMinutes} onChange={event => set('durationMinutes', event.target.value)} /><Field label="Attempt cap (0 for unlimited)" type="number" min="0" max="100" value={form.attemptCap} onChange={event => set('attemptCap', event.target.value)} /><Select label="Answer feedback" value={form.feedbackPolicy} onChange={event => set('feedbackPolicy', event.target.value)}><option value="AFTER_SUBMIT">Objective answers after submission</option><option value="AFTER_GRADE">After all grading</option><option value="NEVER">Do not release answers</option></Select><label className="learning-field"><span><input type="checkbox" checked={form.strictPrerequisites} onChange={event => set('strictPrerequisites', event.target.checked)} /> Require proficient prerequisite topics</span></label><label className="learning-field"><span><input type="checkbox" checked={form.useDifficultyMix} onChange={event => set('useDifficultyMix', event.target.checked)} /> Set MCQ difficulty counts</span></label>{form.useDifficultyMix && levels.map(level => <Field key={level} label={`${level.toLowerCase()} MCQs`} type="number" min="0" value={form[level]} onChange={event => set(level, event.target.value)} />)}<Button type="submit" disabled={busy}>{row ? 'Save assessment' : 'Create assessment'}</Button></form></section></div>
}
