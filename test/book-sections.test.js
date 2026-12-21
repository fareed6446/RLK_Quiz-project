import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestBookSections } from '../server/learning-outline.js'

test('numbered book sections nest under evidenced chapters without accepting prose or other chapters', () => {
  const source = { id: 'source', pages: [
    { text: '1-1 How People Make Decisions\n1-1a Principle 1: People Face Trade-offs\n2-1 Wrong chapter heading\nChapter 1 is that people face trade-offs.', pageNumber: 1 },
    { text: '1-1a Principle 1: People Face Trade-offs\n1-2 How People Interact\n1-2a Trade Can Make Everyone Better Off', pageNumber: 2 },
  ] }
  const chapters = [{ id: 'chapter', nodeKey: 'chapter-1', type: 'CHAPTER', sourceRefs: [{ sourceId: 'source', pageStart: 1, pageEnd: 2 }] }]
  const result = suggestBookSections(source, chapters)
  assert.deepEqual(result.map(row => row.key), ['chapter-1-topic-1', 'chapter-1-topic-1-subtopic-a', 'chapter-1-topic-2', 'chapter-1-topic-2-subtopic-a'])
  assert.equal(result[1].parentKey, result[0].key)
  assert.equal(result[1].sourceRefs[0].pageStart, 1)
  assert.equal(result[3].sourceRefs[0].pageStart, 2)
})
