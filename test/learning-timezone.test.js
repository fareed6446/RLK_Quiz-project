import test from 'node:test'
import assert from 'node:assert/strict'
import { learningLocalDate, learningReviewQueue, scheduleLearningTasks } from '../server/learning.js'

test('study dates respect learner timezones at UTC midnight', () => {
  const instant = new Date('2026-12-10T01:00:00.000Z')
  assert.equal(learningLocalDate('America/Los_Angeles', instant), '2026-12-09')
  assert.equal(learningLocalDate('Asia/Karachi', instant), '2026-12-10')
  assert.throws(() => learningLocalDate('Invalid/Zone', instant), { status: 400 })
})

test('study tasks respect daily capacity and the target date', () => {
  const tasks = [25, 20, 10].map(estimatedMinutes => ({ status: 'OPEN', estimatedMinutes }))
  const plan = scheduleLearningTasks(tasks, { dailyMinutes: 30, targetDate: '2026-12-11' }, '2026-12-10')
  assert.deepEqual(tasks.map(task => task.scheduledDate), ['2026-12-10', '2026-12-11', '2026-12-11'])
  assert.equal(plan.unmetByTargetMinutes, 0)
  const cutoff = scheduleLearningTasks(tasks, { dailyMinutes: 30, targetDate: '2026-12-10' }, '2026-12-10')
  assert.deepEqual(tasks.map(task => task.scheduledDate), ['2026-12-10', null, null])
  assert.equal(cutoff.unmetByTargetMinutes, 30)
})

test('revision due status changes at the learner local midnight', () => {
  const rows = [{ dueDate: '2026-12-09' }, { dueDate: '2026-12-10' }]
  const instant = new Date('2026-12-10T01:00:00.000Z')
  assert.equal(learningReviewQueue(rows, 'America/Los_Angeles', instant).due.length, 1)
  assert.equal(learningReviewQueue(rows, 'Asia/Karachi', instant).due.length, 2)
})
