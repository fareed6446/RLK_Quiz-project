import test from 'node:test'
import assert from 'node:assert/strict'
import { planCurriculum } from '../server/learning-curriculum.js'

const chapters = count => Array.from({ length: count }, (_, index) => ({
  id: `node-${index + 1}`, nodeKey: `chapter-${index + 1}`, parentId: null,
  title: `Chapter ${index + 1}`, sortOrder: index + 1,
  estimatedMinutes: 60, sourceRefs: [{ sourceId: 'book', pageStart: index + 1, pageEnd: index + 1 }],
  prerequisiteKeys: index ? [`chapter-${index}`] : [], status: 'DRAFT',
}))

test('twelve-week curriculum covers book chapters once and reserves review and final weeks', () => {
  for (const count of [8, 12, 20, 22]) {
    const plan = planCurriculum(chapters(count))
    assert.equal(plan.weeks.length, 12)
    assert.deepEqual(plan.weeks.map(week => week.monthIndex), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3])
    assert.equal(plan.weeks[10].kind, 'REVISION')
    assert.equal(plan.weeks[11].kind, 'FINAL')
    assert.equal(plan.weeks.slice(10).flatMap(week => week.assignments).some(row => row.kind === 'LEARN'), false)
    const learned = plan.weeks.flatMap(week => week.assignments.filter(row => row.kind === 'LEARN'))
    assert.equal(learned.length, count)
    assert.equal(new Set(learned.map(row => row.nodeId)).size, count)
    assert.equal(plan.coverage.percent, 100)
    assert.ok(plan.weeks.every(week => week.usedMinutes <= week.budgetMinutes))
    assert.deepEqual(planCurriculum(chapters(count)), plan)
  }
})

test('planner reports capacity problems and rejects invalid hierarchy or prerequisites', () => {
  const overloaded = planCurriculum(chapters(22).map(row => ({ ...row, estimatedMinutes: 600 })))
  assert.ok(overloaded.unscheduled.length > 0)
  assert.ok(overloaded.coverage.percent < 100)
  assert.throws(() => planCurriculum([]), /required learning units/)
  assert.throws(() => planCurriculum(chapters(2).map((row, index) => ({ ...row, prerequisiteKeys: [`chapter-${2 - index}`] }))), /cycle/)
  assert.throws(() => planCurriculum(chapters(2), { revisionWeeks: [12] }), /distinct/)
})
