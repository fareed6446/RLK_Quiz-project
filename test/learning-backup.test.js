import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLearningBackup, restoreLearningBackup, verifyLearningBackup } from '../server/backup-learning.js'

test('SQLite and source files survive a checked backup and isolated restore', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rlkg-backup-test-'))
  try {
    const databasePath = path.join(root, 'original.db')
    const sourcesDirectory = path.join(root, 'sources')
    const uploadsDirectory = path.join(root, 'uploads')
    const outputDirectory = path.join(root, 'backup')
    const targetDirectory = path.join(root, 'restored')
    const db = new DatabaseSync(databasePath)
    db.exec("CREATE TABLE legacy_quizzes (id TEXT); INSERT INTO legacy_quizzes VALUES ('exam-1'); CREATE TABLE learning_books (id TEXT); INSERT INTO learning_books VALUES ('book-1');")
    db.close()
    await mkdir(path.join(sourcesDirectory, 'nested'), { recursive: true })
    await mkdir(uploadsDirectory)
    await writeFile(path.join(sourcesDirectory, 'nested', 'chapter.txt'), 'approved source')
    await writeFile(path.join(uploadsDirectory, 'exam.txt'), 'exam upload')
    const manifest = await createLearningBackup({ databasePath, sourcesDirectory, uploadsDirectory, outputDirectory })
    assert.equal(manifest.database.counts.legacy_quizzes, 1)
    assert.equal(manifest.database.counts.learning_books, 1)
    await verifyLearningBackup(outputDirectory)
    await restoreLearningBackup(outputDirectory, targetDirectory)
    assert.equal(await readFile(path.join(targetDirectory, 'learning-sources', 'nested', 'chapter.txt'), 'utf8'), 'approved source')
    assert.equal(await readFile(path.join(targetDirectory, 'uploads', 'exam.txt'), 'utf8'), 'exam upload')
    assert.equal(await readFile(path.join(targetDirectory, 'quizora.db'), 'binary').then(x => x.length) > 0, true)
    await assert.rejects(restoreLearningBackup(outputDirectory, targetDirectory), /already exists/)
    await writeFile(path.join(outputDirectory, 'learning-sources', 'nested', 'chapter.txt'), 'tampered')
    await assert.rejects(verifyLearningBackup(outputDirectory), /checksum mismatch/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
