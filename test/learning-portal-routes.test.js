import test from 'node:test'
import assert from 'node:assert/strict'
import { parseStaffLearningPath, parseStudentLearningPath, staffLearningUrl, studentLearningUrl } from '../src/lib/learningPortalRoutes.js'

test('student and faculty pages have stable deep links without claiming exam paths', () => {
  assert.deepEqual(parseStudentLearningPath('/study'), { page: 'dashboard' })
  assert.deepEqual(parseStudentLearningPath('/study/practice'), { page: 'practice' })
  assert.deepEqual(parseStudentLearningPath(studentLearningUrl('account')), { page: 'account' })
  assert.deepEqual(parseStudentLearningPath(studentLearningUrl('topic', 'book / one', 'node 2')), { page: 'topic', bookId: 'book / one', nodeId: 'node 2' })
  assert.deepEqual(parseStaffLearningPath(staffLearningUrl('edit', 'book one')), { page: 'edit', bookId: 'book one' })
  assert.deepEqual(parseStaffLearningPath(staffLearningUrl('content')), { page: 'content' })
  assert.deepEqual(parseStaffLearningPath('/admin/learning/reporting'), { page: 'analytics' })
  assert.deepEqual(parseStudentLearningPath('/study/%invalid'), { page: 'not-found' })
  assert.deepEqual(parseStaffLearningPath('/admin/learning/books/%invalid/edit'), { page: 'not-found' })
  assert.equal(parseStudentLearningPath('/join/exam'), null)
  assert.equal(parseStaffLearningPath('/api/quizzes'), null)
})
