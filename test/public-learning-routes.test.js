import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePublicLearningPath, publicBookUrl, publicTopicUrl } from '../src/lib/publicLearningRoutes.js'

test('public learning pages have stable deep links without changing exam routes', () => {
  assert.deepEqual(parsePublicLearningPath('/learning'), { page: 'home' })
  assert.deepEqual(parsePublicLearningPath('/learning/library/'), { page: 'library' })
  assert.deepEqual(parsePublicLearningPath('/learning/about'), { page: 'about' })
  assert.deepEqual(parsePublicLearningPath(publicBookUrl('book-1')), { page: 'book', bookId: 'book-1' })
  assert.deepEqual(parsePublicLearningPath(publicTopicUrl('book-1', 'topic-2')), { page: 'topic', bookId: 'book-1', nodeId: 'topic-2' })
  assert.deepEqual(parsePublicLearningPath('/learning/unknown'), { page: 'not-found' })
  assert.deepEqual(parsePublicLearningPath('/learning/books/%'), { page: 'not-found' })
  assert.equal(parsePublicLearningPath('/join/EXAM01'), null)
  assert.equal(parsePublicLearningPath('/study'), null)
})
