import { useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

export function ResourceSplitControl({ resource, busy, action, unsaved }) {
  const paragraphs = resource.body.split(/\n\s*\n/).map(value => value.trim()).filter(Boolean)
  const [splitAfter, setSplitAfter] = useState(1)
  if (paragraphs.length < 2) return null
  return <div className="learning-split-control">
    <label className="learning-field"><span>Split this draft lesson after paragraph</span><select value={splitAfter} onChange={event => setSplitAfter(Number(event.target.value))}>{paragraphs.slice(0, -1).map((paragraph, index) => <option key={index} value={index + 1}>{index + 1}: {paragraph.slice(0, 70)}</option>)}</select></label>
    {unsaved && <p>Save lesson changes before splitting.</p>}
    <Button type="button" className="secondary sm" disabled={busy || unsaved} onClick={() => {
      if (window.confirm('Create two separately reviewed lesson parts at this paragraph boundary?')) action(() => learningApi.staff(`/resources/${resource.id}/split`, 'POST', { revision: resource.revision, splitAfterParagraph: splitAfter }), 'Lesson split into draft parts.', true)
    }}>Split lesson into two parts</Button>
  </div>
}
