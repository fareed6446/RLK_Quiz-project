import test from 'node:test'
import assert from 'node:assert/strict'
import { groupLearningNodes } from '../src/lib/learningWeeks.js'

test('weekly reader groups child topics with their root chapter and retains legacy books', () => {
  const nodes = [
    { id: 'chapter', parentId: null, weekNumber: 2, title: 'Cells' },
    { id: 'topic', parentId: 'chapter', weekNumber: null, title: 'Membranes' },
    { id: 'unassigned', parentId: null, weekNumber: null, title: 'Draft topic' },
  ]
  const weeks = [{ number: 1, title: 'Introduction' }, { number: 2, title: 'Cell biology' }]
  const groups = groupLearningNodes(weeks, nodes)
  assert.deepEqual(groups.map(group => group.nodes.map(node => node.id)), [[], ['chapter', 'topic'], ['unassigned']])
  assert.deepEqual(groupLearningNodes([], nodes)[0].nodes, nodes)
})
