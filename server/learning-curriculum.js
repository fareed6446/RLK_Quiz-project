import { createHash } from 'node:crypto'

export const CURRICULUM_SOLVER_VERSION = 'adaptive-v2'
export const defaultCurriculumConfig = Object.freeze({
  durationWeeks: 12, weeksPerMonth: 4, weeklyMinutes: 360,
  revisionWeeks: [], finalAssessmentWeeks: [12],
  weeklyAssessmentMinutes: 20, monthlyAssessmentWeeks: [4, 8],
  monthlyAssessmentMinutes: 40, finalAssessmentMinutes: 90,
  reviewMinutesPerUnit: 10,
})

const integer = (value, low, high, label) => {
  if (!Number.isInteger(value) || value < low || value > high) throw new Error(`${label} must be an integer from ${low} to ${high}.`)
  return value
}
const sortedWeeks = (value, label, durationWeeks) => {
  if (!Array.isArray(value) || value.some(n => !Number.isInteger(n) || n < 1 || n > durationWeeks) || new Set(value).size !== value.length) throw new Error(`${label} must contain unique week numbers from 1 to ${durationWeeks}.`)
  return [...value].sort((a, b) => a - b)
}

export function validateCurriculumConfig(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !(key in defaultCurriculumConfig))) throw new Error('Curriculum configuration contains unsupported fields.')
  const config = { ...defaultCurriculumConfig, ...input }
  integer(config.durationWeeks, 2, 52, 'Duration weeks')
  if (config.weeksPerMonth !== 4) throw new Error('A curriculum month has four weeks.')
  if (!Object.hasOwn(input, 'revisionWeeks')) config.revisionWeeks = []
  if (!Object.hasOwn(input, 'finalAssessmentWeeks')) config.finalAssessmentWeeks = [config.durationWeeks]
  if (!Object.hasOwn(input, 'monthlyAssessmentWeeks')) config.monthlyAssessmentWeeks = Array.from({ length: Math.floor((config.durationWeeks - 1) / 4) }, (_, index) => (index + 1) * 4)
  integer(config.weeklyMinutes, 60, 2400, 'Weekly minutes')
  integer(config.weeklyAssessmentMinutes, 0, 600, 'Weekly assessment minutes')
  integer(config.monthlyAssessmentMinutes, 0, 600, 'Monthly assessment minutes')
  integer(config.finalAssessmentMinutes, 0, 600, 'Final assessment minutes')
  integer(config.reviewMinutesPerUnit, 1, 120, 'Review minutes per unit')
  config.revisionWeeks = sortedWeeks(config.revisionWeeks, 'Revision weeks', config.durationWeeks)
  config.finalAssessmentWeeks = sortedWeeks(config.finalAssessmentWeeks, 'Final weeks', config.durationWeeks)
  config.monthlyAssessmentWeeks = sortedWeeks(config.monthlyAssessmentWeeks, 'Monthly assessment weeks', config.durationWeeks)
  if (config.revisionWeeks.some(n => config.finalAssessmentWeeks.includes(n))) throw new Error('Revision and final weeks must be distinct.')
  if (!Array.from({ length: config.durationWeeks }, (_, i) => i + 1).some(n => !config.revisionWeeks.includes(n) && !config.finalAssessmentWeeks.includes(n))) throw new Error('At least one learning week is required.')
  return config
}

export function curriculumConfigHash(config) {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex')
}

export function planCurriculum(nodes, input = {}) {
  if (!Array.isArray(nodes)) throw new Error('Content nodes are required.')
  const visible = nodes.filter(node => node.status !== 'HIDDEN')
  const byKey = new Map(visible.map(node => [node.nodeKey, node]))
  if (byKey.size !== visible.length) throw new Error('Content node keys must be unique.')
  const required = visible.filter(node => node.required !== false && !visible.some(child => child.parentId === node.id))
  if (!required.length) throw new Error('Add required learning units before planning.')
  const rootCount = visible.filter(node => node.type === 'CHAPTER').length || visible.filter(node => !node.parentId).length || required.length
  const targetMinutes = Math.max(60, Number(input.weeklyMinutes ?? defaultCurriculumConfig.weeklyMinutes) - Number(input.weeklyAssessmentMinutes ?? defaultCurriculumConfig.weeklyAssessmentMinutes) - Number(input.monthlyAssessmentMinutes ?? defaultCurriculumConfig.monthlyAssessmentMinutes) / 4)
  const estimatedMinutes = required.reduce((sum, node) => sum + (Number(node.estimatedMinutes) || 0), 0)
  const learningWeekCount = Math.max(1, Math.ceil(rootCount / 2), Math.ceil(estimatedMinutes / targetMinutes))
  const config = validateCurriculumConfig({ ...input, durationWeeks: input.durationWeeks ?? Math.min(52, learningWeekCount + 1) })
  for (const node of required) {
    if (!node.id || !node.nodeKey || !node.sourceRefs?.length) throw new Error(`Add source evidence for ${node.title || 'a learning unit'}.`)
    integer(node.estimatedMinutes, 1, 600, `Estimated minutes for ${node.title}`)
  }
  const allKeys = new Set(visible.map(node => node.nodeKey))
  for (const node of visible) for (const key of node.prerequisiteKeys || []) if (!allKeys.has(key)) throw new Error(`Missing prerequisite ${key}.`)
  const byParent = new Map()
  for (const node of visible) byParent.set(node.parentId || null, [...(byParent.get(node.parentId || null) || []), node])
  const bookOrder = []
  const visitTree = (parentId, ancestors = new Set()) => {
    for (const node of [...(byParent.get(parentId) || [])].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.nodeKey.localeCompare(b.nodeKey))) {
      if (ancestors.has(node.id)) throw new Error('Content hierarchy contains a cycle.')
      const next = new Set(ancestors); next.add(node.id)
      if (required.includes(node)) bookOrder.push(node)
      visitTree(node.id, next)
    }
  }
  visitTree(null)
  if (bookOrder.length !== required.length) throw new Error('A required learning unit is disconnected from the book hierarchy.')
  const leafByKey = new Map(required.map(node => [node.nodeKey, node]))
  const ordered = [], visiting = new Set(), visited = new Set()
  const visitPrerequisites = node => {
    if (visited.has(node.id)) return
    if (visiting.has(node.id)) throw new Error('Prerequisite cycle detected.')
    visiting.add(node.id)
    for (const key of node.prerequisiteKeys || []) {
      const prerequisite = leafByKey.get(key)
      if (!prerequisite) throw new Error(`Prerequisite ${key} must identify a schedulable learning unit.`)
      visitPrerequisites(prerequisite)
    }
    visiting.delete(node.id); visited.add(node.id); ordered.push(node)
  }
  bookOrder.forEach(visitPrerequisites)
  const weeks = Array.from({ length: config.durationWeeks }, (_, index) => {
    const number = index + 1
    const kind = config.finalAssessmentWeeks.includes(number) ? 'FINAL' : config.revisionWeeks.includes(number) ? 'REVISION' : 'LEARN'
    const reservedMinutes = kind === 'FINAL' ? config.finalAssessmentMinutes : config.weeklyAssessmentMinutes + (config.monthlyAssessmentWeeks.includes(number) ? config.monthlyAssessmentMinutes : 0)
    if (reservedMinutes > config.weeklyMinutes) throw new Error(`Week ${number} assessment time exceeds its budget.`)
    return { number, monthIndex: Math.floor(index / 4) + 1, kind, budgetMinutes: config.weeklyMinutes, reservedMinutes, usedMinutes: reservedMinutes, assignments: [] }
  })
  const learningWeeks = weeks.filter(week => week.kind === 'LEARN')
  const capacity = learningWeeks.reduce((sum, week) => sum + week.budgetMinutes - week.reservedMinutes, 0)
  const totalMinutes = ordered.reduce((sum, node) => sum + node.estimatedMinutes, 0)
  const assigned = new Map()
  let cursor = 0
  const unscheduled = []
  for (const [index, node] of ordered.entries()) {
    const prerequisites = (node.prerequisiteKeys || []).map(key => byKey.get(key)).filter(Boolean)
    if (prerequisites.some(item => !assigned.has(item.id))) {
      unscheduled.push({ nodeId: node.id, title: node.title, minutes: node.estimatedMinutes, reason: 'A prerequisite could not be scheduled.' })
      continue
    }
    const earliest = prerequisites.reduce((week, item) => Math.max(week, assigned.get(item.id) || 1), 1)
    let placed = false
    const preferredWeek = Math.floor(index * learningWeeks.length / ordered.length)
    for (let i = Math.max(cursor, preferredWeek); i < learningWeeks.length; i++) {
      const week = learningWeeks[i]
      if (week.number < earliest) continue
      const room = week.budgetMinutes - week.usedMinutes
      if (node.estimatedMinutes > room) continue
      week.assignments.push({ nodeId: node.id, kind: 'LEARN', minutes: node.estimatedMinutes })
      week.usedMinutes += node.estimatedMinutes
      assigned.set(node.id, week.number)
      cursor = i
      placed = true
      break
    }
    if (!placed) unscheduled.push({ nodeId: node.id, title: node.title, minutes: node.estimatedMinutes, reason: 'No learning week has enough remaining capacity in prerequisite order.' })
  }
  const visibleById = new Map(visible.map(node => [node.id, node]))
  const reviewable = [...ordered].filter(node => assigned.has(node.id)).map(node => {
    let root = node
    while (root.parentId && visibleById.has(root.parentId)) root = visibleById.get(root.parentId)
    return root
  }).filter((node, index, roots) => roots.findIndex(item => item.id === node.id) === index)
  for (const week of weeks.filter(row => row.kind === 'REVISION')) {
    for (const node of reviewable) {
      if (week.usedMinutes + config.reviewMinutesPerUnit > week.budgetMinutes) break
      week.assignments.push({ nodeId: node.id, kind: 'REVIEW', minutes: config.reviewMinutesPerUnit })
      week.usedMinutes += config.reviewMinutesPerUnit
    }
  }
  const coverage = { required: required.length, assigned: assigned.size, percent: Math.round(100 * assigned.size / required.length), requiredMinutes: totalMinutes, availableMinutes: capacity }
  const warnings = [...(totalMinutes > capacity ? ['Required study minutes exceed the available learning-week capacity.'] : []), ...(unscheduled.length ? [`${unscheduled.length} required units could not be scheduled.`] : [])]
  return { config, configHash: curriculumConfigHash(config), solverVersion: CURRICULUM_SOLVER_VERSION, weeks, coverage, unscheduled, warnings }
}

export function validateCurriculumPlan(plan, nodes) {
  const config = validateCurriculumConfig(plan.config)
  if (!Array.isArray(plan.weeks) || plan.weeks.length !== config.durationWeeks) throw new Error(`A curriculum must have exactly ${config.durationWeeks} weeks.`)
  const byId = new Map(nodes.filter(node => node.status !== 'HIDDEN').map(node => [node.id, node]))
  const required = [...byId.values()].filter(node => node.required !== false && ![...byId.values()].some(child => child.parentId === node.id))
  const seen = new Map()
  for (const [index, week] of plan.weeks.entries()) {
    if (week.number !== index + 1 || week.monthIndex !== Math.floor(index / config.weeksPerMonth) + 1) throw new Error('Weeks must be ordered in four-week months.')
    const kind = config.finalAssessmentWeeks.includes(week.number) ? 'FINAL' : config.revisionWeeks.includes(week.number) ? 'REVISION' : 'LEARN'
    if (week.kind !== kind) throw new Error(`Week ${week.number} has an invalid type.`)
    const assigned = week.assignments.reduce((sum, row) => sum + row.minutes, 0)
    if (week.budgetMinutes !== config.weeklyMinutes || week.usedMinutes !== week.reservedMinutes + assigned || week.usedMinutes > week.budgetMinutes) throw new Error(`Week ${week.number} exceeds its budget or has inconsistent minutes.`)
    for (const [position, assignment] of week.assignments.entries()) {
      if (!byId.has(assignment.nodeId) || !Number.isInteger(assignment.minutes) || assignment.minutes < 1) throw new Error(`Week ${week.number} has an invalid assignment.`)
      if (assignment.kind === 'LEARN') {
        if (kind !== 'LEARN' || seen.has(assignment.nodeId)) throw new Error('New learning must appear once in a learning week.')
        seen.set(assignment.nodeId, { week: week.number, position })
      } else if (assignment.kind !== 'REVIEW' || kind === 'LEARN') throw new Error('Invalid review assignment.')
    }
  }
  if (required.some(node => !seen.has(node.id))) throw new Error('Every required learning unit must be assigned exactly once.')
  for (const node of required) for (const key of node.prerequisiteKeys || []) {
    const prerequisite = required.find(item => item.nodeKey === key)
    if (!prerequisite) throw new Error(`Prerequisite ${key} must be a required learning unit.`)
    const before = seen.get(prerequisite.id), after = seen.get(node.id)
    if (before.week > after.week || before.week === after.week && before.position >= after.position) throw new Error(`Prerequisite ${key} must appear before ${node.title}.`)
  }
  return { required: required.length, assigned: seen.size, percent: 100 }
}
