import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

test('corrupt legacy JSON or SQLite is never silently reset', async () => {
  const previous = process.cwd(), dir = await mkdtemp(path.join(os.tmpdir(), 'quizora-store-'))
  process.chdir(dir)
  const file = path.join(dir, 'server', 'data', 'quizora.json')
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, '{not valid json', 'utf8')
  const { updateLearning, readLearning } = await import('../server/store.js')
  try {
    await assert.rejects(updateLearning(db => db.programs.push({ id: 'unsafe' })))
    assert.equal(await readFile(file, 'utf8'), '{not valid json')
    await writeFile(file, JSON.stringify({ admins: [], quizzes: [], students: [], attempts: [] }), 'utf8')
    await updateLearning(db => db.programs.push({ id: 'safe' }))
    assert.equal((await readLearning()).programs[0].id, 'safe')
    await writeFile(path.join(dir, 'server', 'data', 'quizora.db'), 'not a sqlite database')
    await assert.rejects(readLearning())
  } finally {
    process.chdir(previous)
    await rm(dir, { recursive: true, force: true })
  }
})
