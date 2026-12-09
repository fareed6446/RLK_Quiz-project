import 'dotenv/config'
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import path from 'node:path'

const file = path.resolve(process.env.DATABASE_PATH || 'server/data/quizora.db')
if (!existsSync(file)) {
  console.error(`SQLite database not found: ${file}`)
  process.exitCode = 1
} else {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check
    const schemaVersion = db.prepare('PRAGMA user_version').get().user_version
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'legacy_%' OR name LIKE 'learning_%') ORDER BY name").all().map(row => row.name)
    const indexes = db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").get().count
    const counts = Object.fromEntries(tables.map(name => {
      if (!/^(legacy|learning)_[A-Za-z]+$/.test(name)) throw new Error(`Unexpected table name: ${name}`)
      return [name, db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get().count]
    }))
    console.log(JSON.stringify({ file, integrity, schemaVersion, indexes, counts }, null, 2))
    if (integrity !== 'ok' || schemaVersion !== 1 || tables.length !== 31 || indexes < 47) process.exitCode = 1
  } finally { db.close() }
}
