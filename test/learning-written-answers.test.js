import test from 'node:test'
import assert from 'node:assert/strict'
import { persistWrittenDrafts } from '../src/lib/learningWrittenAnswers.js'

test('written drafts save sequentially and submission receives the final revision', async () => {
  let latest = { id: 'attempt-1', revision: 3, items: [{ id: 'one', type: 'WRITTEN', answer: '' }, { id: 'two', type: 'WRITTEN', answer: 'old' }, { id: 'three', type: 'MCQ', answer: null }] }
  const saved = []
  const request = async (_path, method, body) => {
    if (method === 'PATCH') {
      assert.equal(body.revision, latest.revision)
      saved.push(body.itemId)
      latest = { ...latest, revision: latest.revision + 1, items: latest.items.map(item => item.id === body.itemId ? { ...item, answer: body.text } : item) }
      return { revision: latest.revision }
    }
    return latest
  }
  const ready = await persistWrittenDrafts(latest, { one: 'first answer', two: 'revised answer', three: 'ignored' }, request)
  assert.deepEqual(saved, ['one', 'two'])
  assert.equal(ready.revision, 5)
  assert.equal(ready.items[1].answer, 'revised answer')
  await persistWrittenDrafts(ready, { one: 'first answer', two: 'revised answer' }, request)
  assert.equal(saved.length, 2)
})
