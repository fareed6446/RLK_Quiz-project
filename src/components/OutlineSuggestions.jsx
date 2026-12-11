import { useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

export function OutlineSuggestions({ bookId, source, busy, action }) {
  const [outline, setOutline] = useState(null)
  const [selection, setSelection] = useState([])
  const base = `/books/${bookId}/sources/${source.id}/outline`
  const preview = async () => {
    const result = await action(() => learningApi.staff(base), 'Outline suggestions loaded.')
    if (result) { setOutline(result); setSelection(result.suggestions.map(item => item.key)) }
  }
  return <div className="learning-outline">
    <Button type="button" className="secondary sm" disabled={busy} onClick={preview}>Suggest chapters and topics</Button>
    {outline && <div>
      <p>Review headings extracted from {source.originalName}. Edit titles and weeks after adding them.</p>
      {outline.suggestions.length ? <><div className="learning-outline-list">{outline.suggestions.map(item => <label key={item.key}><input type="checkbox" checked={selection.includes(item.key)} onChange={event => setSelection(current => event.target.checked ? [...current, item.key] : current.filter(key => key !== item.key))} /><span>{item.type.toLowerCase()} · {item.title} · source page {item.sourceRefs[0].pageStart}</span></label>)}</div>
        <Button type="button" disabled={busy || !selection.length} onClick={async () => {
          const result = await action(() => learningApi.staff(base, 'POST', { revision: outline.versionRevision, selection }), 'Selected outline added as draft nodes.', true)
          if (result) setOutline(null)
        }}>Add selected draft nodes</Button></> : <p>No numbered chapter or topic headings were found. You can add nodes manually.</p>}
    </div>}
  </div>
}
