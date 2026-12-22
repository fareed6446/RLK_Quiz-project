import test from 'node:test'
import assert from 'node:assert/strict'
import { planCurriculum, validateCurriculumPlan } from '../server/learning-curriculum.js'

const chapters = count => Array.from({ length: count }, (_, index) => ({
  id: `node-${index + 1}`, nodeKey: `chapter-${index + 1}`, parentId: null,
  title: `Chapter ${index + 1}`, sortOrder: index + 1,
  estimatedMinutes: 60, sourceRefs: [{ sourceId: 'book', pageStart: index + 1, pageEnd: index + 1 }],
  prerequisiteKeys: index ? [`chapter-${index}`] : [], status: 'DRAFT',
}))

test('curriculum duration follows book chapters without empty learning weeks', () => {
  for (const count of [8, 12, 20, 22]) {
    const plan = planCurriculum(chapters(count))
    assert.equal(plan.weeks.length, Math.ceil(count / 2) + 1)
    assert.deepEqual(plan.weeks.map((week, index) => week.monthIndex), plan.weeks.map((_, index) => Math.floor(index / 4) + 1))
    assert.equal(plan.weeks.at(-1).kind, 'FINAL')
    assert.equal(plan.weeks.some(week => week.kind === 'REVISION'), false)
    assert.ok(plan.weeks.filter(week => week.kind === 'LEARN').every(week => week.assignments.some(row => row.kind === 'LEARN')))
    assert.equal(plan.weeks.at(-1).assignments.length, 0)
    const learned = plan.weeks.flatMap(week => week.assignments.filter(row => row.kind === 'LEARN'))
    assert.equal(learned.length, count)
    assert.equal(new Set(learned.map(row => row.nodeId)).size, count)
    assert.equal(plan.coverage.percent, 100)
    assert.ok(plan.weeks.every(week => week.usedMinutes <= week.budgetMinutes))
    assert.equal(validateCurriculumPlan(plan, chapters(count)).percent, 100)
    assert.deepEqual(planCurriculum(chapters(count)), plan)
  }
})

test('previous twelve-week curriculum configuration remains valid', () => {
  const plan = planCurriculum(chapters(22), { durationWeeks: 12, revisionWeeks: [11], finalAssessmentWeeks: [12] })
  assert.equal(plan.weeks.length, 12)
  assert.equal(plan.weeks[10].kind, 'REVISION')
  assert.equal(validateCurriculumPlan(plan, chapters(22)).percent, 100)
})

test('planner reports capacity problems and rejects invalid hierarchy or prerequisites', () => {
  const overloaded = planCurriculum(chapters(22).map(row => ({ ...row, estimatedMinutes: 600 })))
  assert.ok(overloaded.unscheduled.length > 0)
  assert.ok(overloaded.coverage.percent < 100)
  assert.throws(() => planCurriculum([]), /required learning units/)
  assert.throws(() => planCurriculum(chapters(2).map((row, index) => ({ ...row, prerequisiteKeys: [`chapter-${2 - index}`] }))), /cycle/)
  assert.throws(() => planCurriculum(chapters(2), { durationWeeks: 6, revisionWeeks: [6] }), /distinct/)
})

test('an optional revision week revisits every chapter when a book has nested units', () => {
  const nodes = chapters(22).flatMap(chapter => [
    { ...chapter, prerequisiteKeys: [] },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: `${chapter.id}-unit-${index + 1}`, nodeKey: `${chapter.nodeKey}-unit-${index + 1}`,
      parentId: chapter.id, title: `${chapter.title} unit ${index + 1}`, sortOrder: index + 1,
      estimatedMinutes: 15, sourceRefs: chapter.sourceRefs, prerequisiteKeys: [], status: 'DRAFT',
    })),
  ])
  const plan = planCurriculum(nodes, { weeklyMinutes: 420, durationWeeks: 13, revisionWeeks: [12], finalAssessmentWeeks: [13] })
  assert.equal(plan.unscheduled.length, 0)
  const reviewed = plan.weeks.at(-2).assignments.filter(row => row.kind === 'REVIEW').map(row => row.nodeId)
  assert.deepEqual(reviewed, chapters(22).map(chapter => chapter.id))
  assert.equal(plan.weeks.at(-1).assignments.length, 0)
})
