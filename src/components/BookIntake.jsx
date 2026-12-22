import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

const Field = ({ label, ...props }) => <label className="learning-field"><span>{label}</span><input {...props} /></label>
const Select = ({ label, children, ...props }) => <label className="learning-field"><span>{label}</span><select {...props}>{children}</select></label>
const Option = ({ value, children }) => <option value={value}>{children}</option>

const statusLabel = {
  EXTRACTING: 'Reading PDF',
  PREPARING: 'Building chapters and weekly plan',
  GENERATING: 'Generating learning materials',
  READY_FOR_REVIEW: 'Ready for faculty review',
  NEEDS_ATTENTION: 'Needs attention',
  PUBLISHED: 'Published',
}

export function BookIntake({ programs, busy, onCreated }) {
  const [programId, setProgramId] = useState('')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState(null)
  const [rights, setRights] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [error, setError] = useState('')
  return <section className="card card-padded"><h2>Upload a book</h2><p>Choose a program and a PDF. The server will extract chapters, plan enough weeks for the book, and generate reviewable learning materials.</p>
    <form onSubmit={async event => {
      event.preventDefault(); const form = event.currentTarget; setError(''); setUploadProgress(0); setUploading(true)
      try {
        const result = await learningApi.uploadBook({ programId, title: title.trim(), file }, setUploadProgress)
        setTitle(''); setFile(null); setRights(false); form.reset()
        await onCreated?.(result.bookId)
      } catch (failure) { setError(failure.message) }
      finally { setUploading(false) }
    }}>
      <Select label="Program" value={programId} onChange={event => setProgramId(event.target.value)} required disabled={uploading || busy}><Option value="">Choose program</Option>{programs.filter(row => row.active).map(row => <Option key={row.id} value={row.id}>{row.name}</Option>)}</Select>
      <Field label="Book name" value={title} onChange={event => setTitle(event.target.value)} required disabled={uploading || busy} />
      <label className="learning-field"><span>PDF book</span><input type="file" accept="application/pdf,.pdf" required disabled={uploading || busy} onChange={event => setFile(event.target.files?.[0] || null)} /></label>
      <label className="learning-check"><input type="checkbox" checked={rights} onChange={event => setRights(event.target.checked)} required disabled={uploading || busy} /> I confirm RLKG is authorized to use this PDF.</label>
      {uploading && <div role="status"><p>Uploading PDF · {uploadProgress}%</p><progress value={uploadProgress} max="100" /></div>}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={uploading || busy || !file || !rights}>{uploading ? 'Uploading…' : 'Upload book'}</Button>
    </form>
  </section>
}

export function BookIntakeStatus({ book, onReview }) {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [retrying, setRetrying] = useState(false)
  useEffect(() => {
    let active = true
    const load = () => learningApi.staff(`/books/${book.id}/intake`).then(row => { if (active) { setStatus(row); setError('') } }).catch(failure => { if (active) setError(failure.message) })
    load()
    const timer = setInterval(load, 5000)
    return () => { active = false; clearInterval(timer) }
  }, [book.id])
  return <div className="learning-item" aria-label={`${book.title} upload status`}><h3>{book.title}</h3>
    {status ? <><p role="status">{statusLabel[status.status] || status.status} · {status.progress}%</p><progress value={status.progress} max="100" />
      <p>{status.chapters} chapters · {status.completedChunks}/{status.totalChunks} learning chunks generated · {status.questionDrafts} question drafts · {status.flashcardDrafts} flashcard drafts</p>
      {status.error && <p role="alert">{status.error}</p>}
      {status.status === 'READY_FOR_REVIEW' && <p>Faculty must review the generated material before publication.</p>}
      {status.status === 'NEEDS_ATTENTION' && status.sourceStatus === 'SUCCEEDED' && <Button className="secondary sm" disabled={retrying} onClick={async () => { setRetrying(true); setError(''); try { await learningApi.staff(`/books/${book.id}/intake/retry`, 'POST'); setStatus(null) } catch (failure) { setError(failure.message) } finally { setRetrying(false) } }}>Retry pipeline</Button>}
    </> : <p role="status">Loading upload status…</p>}
    {error && <p role="alert">{error}</p>}
    {status && ['READY_FOR_REVIEW', 'NEEDS_ATTENTION', 'PUBLISHED'].includes(status.status) && <Button className="secondary sm" onClick={() => onReview(book.id)}>{status.status === 'PUBLISHED' ? 'Open book' : 'Open faculty review'}</Button>}
  </div>
}
