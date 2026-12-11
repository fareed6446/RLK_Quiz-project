import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

export function ProgressCarryEditor({ bookId, draft, previous, currentNodes, busy, action }) {
  const [oldNodes, setOldNodes] = useState([])
  const [mappings, setMappings] = useState(draft.progressCarryMap || [])
  useEffect(() => {
    let active = true
    learningApi.staff(`/books/${bookId}/versions/${previous.id}/structure`).then(data => { if (active) setOldNodes(data.nodes.filter(node => node.status !== 'HIDDEN')) })
    return () => { active = false }
  }, [bookId, previous.id])
  useEffect(() => setMappings(draft.progressCarryMap || []), [draft.id, draft.revision])
  const update = (oldNode, patch) => setMappings(current => {
    const others = current.filter(row => row.fromNodeId !== oldNode.id)
    const row = { fromNodeId: oldNode.id, toNodeId: '', carryRead: true, carryMastery: false, ...current.find(item => item.fromNodeId === oldNode.id), ...patch }
    return row.toNodeId ? [...others, row] : others
  })
  const suggest = () => setMappings(oldNodes.flatMap(oldNode => {
    const next = currentNodes.find(node => node.status !== 'HIDDEN' && node.nodeKey === oldNode.nodeKey)
    return next ? [{ fromNodeId: oldNode.id, toNodeId: next.id, carryRead: true, carryMastery: true }] : []
  }))
  return <section className="learning-item"><h3>Carry progress to this version</h3><p>Review each topic match before publication. Reading carries only completion; mastery carries recent evidence only when the same approved question remains in the new topic.</p><Button className="secondary sm" type="button" onClick={suggest}>Suggest matching topic keys</Button>{oldNodes.map(oldNode => {
    const mapping = mappings.find(row => row.fromNodeId === oldNode.id)
    return <div className="learning-item" key={oldNode.id}><label className="learning-field"><span>{oldNode.title} → new topic</span><select value={mapping?.toNodeId || ''} onChange={event => update(oldNode, { toNodeId: event.target.value })}><option value="">Do not carry</option>{currentNodes.filter(node => node.status !== 'HIDDEN').map(node => <option key={node.id} value={node.id}>{node.title}</option>)}</select></label>{mapping && <><label><input type="checkbox" checked={mapping.carryRead} onChange={event => update(oldNode, { carryRead: event.target.checked })} /> Carry read completion</label> <label><input type="checkbox" checked={mapping.carryMastery} onChange={event => update(oldNode, { carryMastery: event.target.checked })} /> Carry recent mastery evidence</label></>}</div>
  })}<Button disabled={busy} onClick={() => action(() => learningApi.staff(`/books/${bookId}/versions/${draft.id}/progress-map`, 'PUT', { revision: draft.revision || 0, mappings }), 'Progress mapping saved.', true)}>Approve progress mapping</Button></section>
}
