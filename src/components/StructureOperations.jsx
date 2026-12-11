import { useState } from 'react'
import { learningApi } from '../lib/api'
import { Button } from './Shared'

export function StructureOperations({ node, nodes, busy, action, onSelect }) {
  const [title, setTitle] = useState('')
  const [nodeKey, setNodeKey] = useState('')
  const [childIds, setChildIds] = useState([])
  const [targetId, setTargetId] = useState('')
  const children = nodes.filter(item => item.parentId === node.id)
  const siblings = nodes.filter(item => item.id !== node.id && item.parentId === node.parentId && item.type === node.type && (item.weekNumber ?? null) === (node.weekNumber ?? null))
  return <div className="learning-structure-operations">
    <h3>Split or merge draft structure</h3>
    {children.length ? <form onSubmit={async event => {
      event.preventDefault()
      const created = await action(() => learningApi.staff(`/nodes/${node.id}/split`, 'POST', { revision: node.revision, title, nodeKey, childIds }), 'Draft node split.', true)
      if (created) { setTitle(''); setNodeKey(''); setChildIds([]); onSelect(created.id) }
    }}>
      <p>Move selected child topics into a new sibling. Its lesson can then be written and reviewed separately.</p>
      <label className="learning-field"><span>New sibling title</span><input value={title} onChange={event => setTitle(event.target.value)} required /></label>
      <label className="learning-field"><span>Stable node key</span><input value={nodeKey} onChange={event => setNodeKey(event.target.value)} required maxLength={100} /></label>
      <div className="learning-outline-list">{children.map(child => <label key={child.id}><input type="checkbox" checked={childIds.includes(child.id)} onChange={event => setChildIds(current => event.target.checked ? [...current, child.id] : current.filter(id => id !== child.id))} /><span>{child.title}</span></label>)}</div>
      <Button type="submit" disabled={busy || !childIds.length}>Split selected topics</Button>
    </form> : <p>Add child topics to this draft node before splitting its structure.</p>}
    {siblings.length > 0 && <div className="learning-merge-controls"><label className="learning-field"><span>Merge this node into sibling</span><select value={targetId} onChange={event => setTargetId(event.target.value)}><option value="">Choose sibling</option>{siblings.map(sibling => <option key={sibling.id} value={sibling.id}>{sibling.title}</option>)}</select></label><Button type="button" className="danger sm" disabled={busy || !targetId} onClick={async () => {
      const target = siblings.find(item => item.id === targetId)
      if (!target || !window.confirm(`Merge “${node.title}” into “${target.title}”? Draft lessons and child topics will move to the target.`)) return
      const result = await action(() => learningApi.staff(`/nodes/${node.id}/merge`, 'POST', { revision: node.revision, targetNodeId: target.id, targetRevision: target.revision }), 'Draft nodes merged.', true)
      if (result) onSelect(target.id)
    }}>Merge into sibling</Button></div>}
  </div>
}
