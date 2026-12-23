import { useState } from 'react'
import { learningApi } from '../lib/api'
import { downloadAcademicTemplate } from '../lib/exportExcel'
import { Button } from './Shared'

export function AcademicSpreadsheetImport({ onApplied }) {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const run = async mode => {
    if (!file) return
    setBusy(true); setError(''); setSuccess('')
    try {
      const result = await learningApi.staff(`/academic-import/${mode}?fileName=${encodeURIComponent(file.name)}`, 'POST', file)
      if (mode === 'preview') setPreview(result)
      else {
        setPreview(null)
        setSuccess(`Import complete: ${result.counts.programs} programs, ${result.counts.cohorts} cohorts, ${result.counts.subjects} subjects and ${result.counts.assignments} teacher assignments created.`)
        await onApplied()
      }
    } catch (cause) { setError(cause.message) }
    finally { setBusy(false) }
  }
  return <section className="card card-padded learning-academic-import">
    <div className="learning-import-heading"><div><p className="eyebrow">BULK MAPPING</p><h2>Import academic structure</h2><p>Map programs, cohorts, subjects and optional teachers from one spreadsheet.</p></div><Button className="secondary" type="button" onClick={downloadAcademicTemplate}>↓ Download template</Button></div>
    <ol className="learning-import-steps"><li><span>1</span><div><strong>Prepare</strong><small>Replace the example row with your data.</small></div></li><li><span>2</span><div><strong>Preview</strong><small>Check codes and resolve row errors.</small></div></li><li><span>3</span><div><strong>Import</strong><small>Save the validated mapping.</small></div></li></ol>
    <div className="learning-import-actions"><label className="learning-import-file"><input type="file" accept=".xlsx,.csv" onChange={event => { setFile(event.target.files?.[0] || null); setPreview(null); setError(''); setSuccess('') }} /><span className="learning-import-file-icon" aria-hidden="true">↑</span><span><strong>{file?.name || 'Choose an Excel or CSV file'}</strong><small>{file ? `${Math.ceil(file.size / 1024)} KB · Click to choose a different file` : 'Use the template columns; teacher email is optional.'}</small></span></label><Button type="button" disabled={!file || busy} onClick={() => run('preview')}>{busy ? 'Checking…' : 'Preview mapping'}</Button></div>
    {error && <p className="notice-banner error" role="alert">{error}</p>}
    {success && <p className="notice-banner" role="status">{success}</p>}
    {preview && <div className="learning-import-preview"><h3>Import preview</h3><p>{preview.rows.length} rows checked · {preview.counts.programs} programs · {preview.counts.cohorts} cohorts · {preview.counts.subjects} subjects · {preview.counts.assignments} teacher assignments to create</p>
      {preview.errors.length > 0 && <div role="alert"><strong>Correct these rows before importing:</strong><ul>{preview.errors.map((item, index) => <li key={index}>Row {item.row}: {item.message}</li>)}</ul></div>}
      <div className="learning-import-table-wrap"><table><thead><tr><th>Row</th><th>Department</th><th>Program</th><th>Cohort</th><th>Subject</th><th>Teacher</th><th>Action</th></tr></thead><tbody>{preview.rows.map(item => <tr key={item.row}><td>{item.row}</td><td>{item.department}</td><td>{item.program}</td><td>{item.cohort}</td><td>{item.subject}</td><td>{item.teacherEmail || '—'}</td><td>{item.action}</td></tr>)}</tbody></table></div>
      <Button type="button" disabled={!preview.valid || busy} onClick={() => run('apply')}>{busy ? 'Importing…' : 'Apply mapping'}</Button>
    </div>}
  </section>
}
