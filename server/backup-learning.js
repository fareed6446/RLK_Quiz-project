import 'dotenv/config'
import { backup, DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const databaseName = 'quizora.db'
const hashFile = async file => createHash('sha256').update(await readFile(file)).digest('hex')

async function listFiles(directory, prefix = '') {
  if (!existsSync(directory)) return []
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not supported in backups: ${entry.name}`)
    const relative = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) files.push(...await listFiles(path.join(directory, entry.name), relative))
    else if (entry.isFile()) files.push(relative)
  }
  return files
}

function databaseSummary(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check
    if (integrity !== 'ok') throw new Error(`SQLite integrity check failed: ${integrity}`)
    const schemaVersion = db.prepare('PRAGMA user_version').get().user_version
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'legacy_%' OR name LIKE 'learning_%') ORDER BY name").all().map(row => row.name)
    const counts = Object.fromEntries(tables.map(name => {
      if (!/^(legacy|learning)_[A-Za-z]+$/.test(name)) throw new Error(`Unexpected table: ${name}`)
      return [name, db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get().count]
    }))
    return { integrity, schemaVersion, counts }
  } finally { db.close() }
}

function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Unsafe backup path')
  const absolute = path.resolve(root, ...relative.split('/'))
  if (!absolute.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error('Unsafe backup path')
  return absolute
}

export async function verifyLearningBackup(backupDirectory) {
  const manifest = JSON.parse(await readFile(path.join(backupDirectory, 'manifest.json'), 'utf8'))
  if (manifest.format !== 1 || !Array.isArray(manifest.files)) throw new Error('Unsupported backup manifest')
  const expected = new Set(manifest.files.map(file => file.path))
  if (!expected.has(databaseName) || expected.size !== manifest.files.length) throw new Error('Incomplete or duplicate backup manifest')
  for (const file of manifest.files) {
    const location = safeFile(backupDirectory, file.path)
    if ((await stat(location)).size !== file.bytes || await hashFile(location) !== file.sha256) throw new Error(`Backup checksum mismatch: ${file.path}`)
  }
  const actual = databaseSummary(path.join(backupDirectory, databaseName))
  if (JSON.stringify(actual) !== JSON.stringify(manifest.database)) throw new Error('Backup table counts or schema changed')
  return manifest
}

export async function createLearningBackup({ databasePath, sourcesDirectory, uploadsDirectory, outputDirectory }) {
  if (!existsSync(databasePath)) throw new Error(`Database not found: ${databasePath}`)
  if (existsSync(outputDirectory)) throw new Error(`Backup target already exists: ${outputDirectory}`)
  await mkdir(outputDirectory, { recursive: true })
  try {
    const db = new DatabaseSync(databasePath, { readOnly: true })
    try { await backup(db, path.join(outputDirectory, databaseName)) } finally { db.close() }
    const files = [databaseName]
    for (const [directory, source] of [['learning-sources', sourcesDirectory], ['uploads', uploadsDirectory]]) {
      for (const relative of await listFiles(source)) {
        const name = `${directory}/${relative}`
        const destination = safeFile(outputDirectory, name)
        await mkdir(path.dirname(destination), { recursive: true })
        await copyFile(safeFile(source, relative), destination)
        files.push(name)
      }
    }
    const manifest = {
      format: 1,
      createdAt: new Date().toISOString(),
      database: databaseSummary(path.join(outputDirectory, databaseName)),
      files: await Promise.all(files.map(async name => {
        const location = safeFile(outputDirectory, name)
        return { path: name, bytes: (await stat(location)).size, sha256: await hashFile(location) }
      })),
    }
    await writeFile(path.join(outputDirectory, 'manifest.json'), JSON.stringify(manifest, null, 2))
    await verifyLearningBackup(outputDirectory)
    return manifest
  } catch (error) {
    await rm(outputDirectory, { recursive: true, force: true })
    throw error
  }
}

export async function restoreLearningBackup(backupDirectory, targetDirectory) {
  const manifest = await verifyLearningBackup(backupDirectory)
  if (existsSync(targetDirectory)) throw new Error(`Restore target already exists: ${targetDirectory}`)
  await mkdir(targetDirectory, { recursive: true })
  try {
    for (const file of manifest.files) {
      const destination = safeFile(targetDirectory, file.path)
      await mkdir(path.dirname(destination), { recursive: true })
      await copyFile(safeFile(backupDirectory, file.path), destination)
    }
    const restored = databaseSummary(path.join(targetDirectory, databaseName))
    if (JSON.stringify(restored) !== JSON.stringify(manifest.database)) throw new Error('Restored database differs from backup')
    return manifest
  } catch (error) {
    await rm(targetDirectory, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  const databasePath = path.resolve(process.env.DATABASE_PATH || 'server/data/quizora.db')
  const sourcesDirectory = path.resolve('server/data/learning-sources')
  const uploadsDirectory = path.resolve(process.env.STORAGE_PATH || 'server/uploads')
  const outputDirectory = process.argv[3] && path.resolve(process.argv[3])
  try {
    if (!outputDirectory) throw new Error('Usage: node server/backup-learning.js create|verify|drill <backup-directory>')
    if (command === 'create') await createLearningBackup({ databasePath, sourcesDirectory, uploadsDirectory, outputDirectory })
    else if (command === 'verify') await verifyLearningBackup(outputDirectory)
    else if (command === 'drill') {
      const temporary = await mkdtemp(path.join(os.tmpdir(), 'rlkg-restore-drill-'))
      try { await restoreLearningBackup(outputDirectory, path.join(temporary, 'restored')) } finally { await rm(temporary, { recursive: true, force: true }) }
    } else throw new Error('Usage: node server/backup-learning.js create|verify|drill <backup-directory>')
    console.log(`${command} passed: ${outputDirectory}`)
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
