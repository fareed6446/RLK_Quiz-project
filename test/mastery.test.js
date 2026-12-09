import test from 'node:test'
import assert from 'node:assert/strict'
import { masteryFor } from '../server/learning.js'

const recent = new Date().toISOString()
const old = new Date(Date.now() - 40 * 86400000).toISOString()
const item = (id, earned, points = 1, nodeId = 'n') => ({ logicalQuestionId: id, earned, points, nodeId })
const attempt = (at, items) => ({ studentId: 's', status: 'GRADED', submittedAt: at, items })

test('mastery requires distinct recent questions and weights points', () => {
  const db = { attempts: [] }
  assert.equal(masteryFor(db, 's', 'n').status, 'NOT_ASSESSED')
  db.attempts.push(attempt(recent, [item('q1', 1)]))
  assert.equal(masteryFor(db, 's', 'n').status, 'INSUFFICIENT')
  db.attempts.push(attempt(recent, [item('q1', 0), item('q2', 1), item('q3', 1), item('q4', 1), item('q5', 1)]))
  const result = masteryFor(db, 's', 'n')
  assert.equal(result.evidenceCount, 5)
  assert.equal(result.score, 80)
  assert.equal(result.status, 'PROFICIENT')
  db.attempts.push(attempt(old, [item('expired', 1)]))
  assert.equal(masteryFor(db, 's', 'n').evidenceCount, 5)
  db.attempts.push(attempt(recent, [item('q5', 0, 4)]))
  const weighted = masteryFor(db, 's', 'n')
  assert.equal(weighted.evidenceCount, 5)
  assert.equal(weighted.score, 3 / 8 * 100)
  assert.equal(weighted.status, 'WEAK')
})

test('parent mastery keeps unassessed descendants visible', () => {
  const db = { nodes: [{ id: 'parent', versionId: 'v', parentId: null }, { id: 'a', versionId: 'v', parentId: 'parent' }, { id: 'b', versionId: 'v', parentId: 'parent' }], attempts: [attempt(recent, [item('1', 1, 1, 'a'), item('2', 1, 1, 'a'), item('3', 1, 1, 'a'), item('4', 1, 1, 'a'), item('5', 1, 1, 'a')])] }
  const parent = masteryFor(db, 's', 'parent')
  assert.equal(parent.score, 100)
  assert.equal(parent.status, 'INSUFFICIENT')
  assert.equal(parent.assessedLeafNodes, 1)
  assert.equal(parent.requiredLeafNodes, 2)
})
