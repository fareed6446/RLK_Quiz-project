export function groupLearningNodes(weeks = [], nodes = []) {
  if (!weeks.length) return [{ number: null, title: 'Contents', description: '', nodes }]
  const byId = new Map(nodes.map(node => [node.id, node]))
  const assignedWeek = node => {
    const seen = new Set()
    let current = node
    while (current && !seen.has(current.id)) {
      if (current.weekNumber != null) return Number(current.weekNumber)
      seen.add(current.id)
      current = byId.get(current.parentId)
    }
    return null
  }
  const groups = [...weeks].sort((a, b) => a.number - b.number).map(week => ({ ...week, nodes: nodes.filter(node => assignedWeek(node) === week.number) }))
  const unassigned = nodes.filter(node => !weeks.some(week => week.number === assignedWeek(node)))
  if (unassigned.length) groups.push({ number: null, title: 'Unassigned chapters and topics', description: '', nodes: unassigned })
  return groups
}
