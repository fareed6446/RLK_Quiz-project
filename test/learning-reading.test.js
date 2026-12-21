import test from 'node:test'
import assert from 'node:assert/strict'
import { chapterPagesFor } from '../server/learning-reading.js'

test('authorized chapter returns every readable physical page in source order', () => {
  const source = { id: 's', versionId: 'v', status: 'SUCCEEDED', mediaType: 'application/pdf', pages: [
    { text: 'Chapter heading\nFirst page\nCopyright 2018 Cengage Learning. All Rights Reserved. Footer' },
    { text: 'Second page' },
    { text: 'Copyright 2018 Cengage Learning. All Rights Reserved. Footer' },
  ] }
  const node = { type: 'CHAPTER', versionId: 'v', sourceRefs: [{ sourceId: 's', pageStart: 1, pageEnd: 3 }] }
  const db = { sources: [source] }
  assert.deepEqual(chapterPagesFor(db, { rightsStatus: 'AUTHORIZED' }, node), [
    { number: 1, text: 'Chapter heading\nFirst page' }, { number: 2, text: 'Second page' },
  ])
  assert.deepEqual(chapterPagesFor(db, { rightsStatus: 'UNKNOWN' }, node), [])
  assert.deepEqual(chapterPagesFor(db, { rightsStatus: 'AUTHORIZED' }, { ...node, type: 'TOPIC' }), [])
})
