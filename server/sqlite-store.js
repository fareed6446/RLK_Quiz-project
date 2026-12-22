import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Each collection has its own table. The JSON payload preserves flexible exam and
// learning fields; scalar columns make the frequent relationships searchable.
const legacy = {
  quizzes: 'id', attempts: 'id', documents: 'id', jobs: 'id',
  admins: 'id', students: 'id', verificationChallenges: 'token',
}
const learning = {
  departments: 'id', programs: 'id', cohorts: 'id', subjects: 'id', books: 'id', versions: 'id', curricula: 'id',
  nodes: 'id', teachingAssignments: 'id', sources: 'id', resources: 'id',
  questions: 'id', blueprints: 'id', enrollments: 'id', accounts: 'studentId',
  attempts: 'id', progress: 'id', preferences: 'studentId', tasks: 'id',
  reviews: 'id', flashcards: 'id', flashcardProgress: 'id', notes: 'id',
  bookmarks: 'id', jobs: 'id', audit: 'id',
}
const table = (scope, name) => `${scope}_${name}`
const fields = {
  quiz_id: 'quizId', student_id: 'studentId', book_id: 'bookId',
  version_id: 'versionId', node_id: 'nodeId', parent_id: 'parentId',
  cohort_id: 'cohortId', subject_id: 'subjectId', admin_id: 'adminId',
  source_id: 'sourceId', blueprint_id: 'blueprintId', card_id: 'cardId',
  logical_question_id: 'logicalQuestionId', program_id: 'programId', department_id: 'departmentId',
  actor_id: 'actorId', status: 'status', email: 'email',
  roll_number: 'rollNumber', department: 'department', session: 'session',
  semester: 'semester', section: 'section', updated_at: 'updatedAt',
  expires_at: 'expiresAt',
}
const columns = Object.keys(fields)
const indexes = {
  legacy_quizzes: [['status']],
  legacy_attempts: [['quiz_id'], ['quiz_id', 'roll_number'], ['quiz_id', 'email'], ['student_id']],
  legacy_documents: [['updated_at']], legacy_jobs: [['status']],
  legacy_admins: [['email']], legacy_students: [['roll_number'], ['email'], ['department', 'session', 'semester']],
  learning_departments: [['department']], learning_programs: [['department_id']],
  legacy_verificationChallenges: [['quiz_id'], ['student_id'], ['expires_at']],
  learning_cohorts: [['program_id'], ['department', 'session', 'semester']],
  learning_subjects: [['cohort_id']], learning_books: [['subject_id']],
  learning_versions: [['book_id']], learning_nodes: [['version_id'], ['parent_id']],
  learning_curricula: [['version_id'], ['book_id', 'status']],
  learning_teachingAssignments: [['admin_id'], ['subject_id']],
  learning_sources: [['version_id']], learning_resources: [['node_id']],
  learning_questions: [['version_id', 'node_id'], ['logical_question_id']],
  learning_blueprints: [['book_id'], ['version_id']],
  learning_enrollments: [['student_id', 'book_id'], ['book_id']],
  learning_accounts: [['student_id'], ['email']],
  learning_attempts: [['student_id', 'status'], ['book_id'], ['blueprint_id']],
  learning_progress: [['student_id', 'node_id']], learning_preferences: [['student_id']],
  learning_tasks: [['student_id', 'node_id']], learning_reviews: [['student_id', 'node_id']],
  learning_flashcards: [['version_id', 'node_id']],
  learning_flashcardProgress: [['student_id', 'card_id']],
  learning_notes: [['student_id', 'version_id']],
  learning_bookmarks: [['student_id', 'version_id']],
  learning_jobs: [['version_id', 'status'], ['source_id']],
  learning_audit: [['actor_id']],
}
const collectionEntries = [
  ...Object.entries(legacy).map(([name, key]) => ({ scope: 'legacy', name, key, table: table('legacy', name) })),
  ...Object.entries(learning).map(([name, key]) => ({ scope: 'learning', name, key, table: table('learning', name) })),
]

function rowId(row, key, collection) {
  const value = row?.[key]
  if (typeof value !== 'string' || !value) throw new Error(`Missing ${key} in ${collection}; database import stopped.`)
  return value
}

function values(row, selectedColumns) {
  return selectedColumns.map(column => {
    const value = row[fields[column]]
    if (value == null) return null
    if (['email', 'roll_number'].includes(column)) return String(value).trim().toLowerCase()
    return typeof value === 'string' || typeof value === 'number' ? value : null
  })
}

function syncCollection(db, entry, rows) {
  if (!Array.isArray(rows)) throw new Error(`${entry.scope}.${entry.name} must be an array.`)
  const existing = new Map(db.prepare(`SELECT id, position, payload FROM ${entry.table}`).all().map(row => [row.id, row]))
  const selectedColumns = entry.table === 'learning_programs' || entry.table === 'learning_departments' ? columns : columns.filter(column => column !== 'department_id')
  const placeholders = Array(selectedColumns.length + 3).fill('?').join(', ')
  const names = ['id', 'position', 'payload', ...selectedColumns]
  const updates = names.slice(1).map(name => `${name}=excluded.${name}`).join(', ')
  const upsert = db.prepare(`INSERT INTO ${entry.table} (${names.join(', ')}) VALUES (${placeholders}) ON CONFLICT(id) DO UPDATE SET ${updates}`)
  const remove = db.prepare(`DELETE FROM ${entry.table} WHERE id=?`)
  const seen = new Set()
  rows.forEach((row, position) => {
    const id = rowId(row, entry.key, `${entry.scope}.${entry.name}`)
    if (seen.has(id)) throw new Error(`Duplicate ${entry.key} in ${entry.scope}.${entry.name}; database import stopped.`)
    seen.add(id)
    const payload = JSON.stringify(row)
    const old = existing.get(id)
    if (!old || old.payload !== payload || old.position !== position) upsert.run(id, position, payload, ...values(row, selectedColumns))
    existing.delete(id)
  })
  for (const id of existing.keys()) remove.run(id)
}

function syncState(db, state, initial, emptyLearning) {
  for (const entry of collectionEntries) {
    const source = entry.scope === 'legacy' ? state : state.learning || emptyLearning()
    syncCollection(db, entry, source[entry.name] === undefined ? [] : source[entry.name])
  }
  const meta = { ...state }
  for (const name of Object.keys(legacy)) delete meta[name]
  delete meta.learning
  meta.__learning_present = state.learning !== null && state.learning !== undefined
  if (state.learning) {
    const extras = { ...state.learning }
    for (const name of Object.keys(learning)) delete extras[name]
    meta.__learning_extra = extras
  }
  const existing = new Set(db.prepare('SELECT key FROM app_meta').all().map(row => row.key))
  const upsert = db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
  const remove = db.prepare('DELETE FROM app_meta WHERE key=?')
  for (const [key, value] of Object.entries(meta)) { upsert.run(key, JSON.stringify(value)); existing.delete(key) }
  for (const key of existing) remove.run(key)
}

function readCollection(db, entry) {
  return db.prepare(`SELECT payload FROM ${entry.table} ORDER BY position`).all().map(row => JSON.parse(row.payload))
}

function readState(db, initial, emptyLearning) {
  const state = structuredClone(initial)
  const meta = Object.fromEntries(db.prepare('SELECT key, value FROM app_meta').all().map(row => [row.key, JSON.parse(row.value)]))
  const learningPresent = meta.__learning_present
  const learningExtras = meta.__learning_extra || {}
  delete meta.__learning_present; delete meta.__learning_extra
  Object.assign(state, meta)
  for (const entry of collectionEntries.filter(item => item.scope === 'legacy')) state[entry.name] = readCollection(db, entry)
  state.learning = learningPresent ? { ...emptyLearning(), ...learningExtras } : null
  if (state.learning) for (const entry of collectionEntries.filter(item => item.scope === 'learning')) state.learning[entry.name] = readCollection(db, entry)
  return state
}

export function createSqliteStore(dbPath, initial, emptyLearning) {
  const dataDirectory = path.dirname(dbPath)
  const jsonPath = path.join(dataDirectory, 'quizora.json')
  function open() {
    mkdirSync(dataDirectory, { recursive: true })
    const db = new DatabaseSync(dbPath)
    try {
      db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;')
      const version = db.prepare('PRAGMA user_version').get().user_version
      if (version > 3) throw new Error(`Unsupported Quizora database version ${version}.`)
      if (version === 0) {
        db.exec('PRAGMA journal_mode=WAL; BEGIN IMMEDIATE;')
        try {
          if (db.prepare('PRAGMA user_version').get().user_version === 0) {
            const source = existsSync(jsonPath) ? JSON.parse(readFileSync(jsonPath, 'utf8')) : null
            const imported = source ? { ...structuredClone(initial), ...source } : structuredClone(initial)
            db.exec('CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
            for (const entry of collectionEntries) {
              db.exec(`CREATE TABLE ${entry.table} (id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), ${columns.map(column => `${column} TEXT`).join(', ')})`)
              for (const index of indexes[entry.table] || []) db.exec(`CREATE INDEX idx_${entry.table}_${index.join('_')} ON ${entry.table} (${index.join(', ')})`)
            }
            syncState(db, imported, initial, emptyLearning)
            db.exec('PRAGMA user_version=3;')
          }
          db.exec('COMMIT;')
        } catch (error) { db.exec('ROLLBACK'); throw error }
      }
      if (version === 1) {
        db.exec('BEGIN IMMEDIATE;')
        try {
          db.exec(`CREATE TABLE IF NOT EXISTS learning_curricula (id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), ${columns.map(column => `${column} TEXT`).join(', ')})`)
          for (const index of indexes.learning_curricula) db.exec(`CREATE INDEX IF NOT EXISTS idx_learning_curricula_${index.join('_')} ON learning_curricula (${index.join(', ')})`)
          db.exec('PRAGMA user_version=2; COMMIT;')
        } catch (error) { db.exec('ROLLBACK;'); throw error }
      }
      if (version === 2 || version === 1) {
        db.exec('BEGIN IMMEDIATE;')
        try {
          db.exec(`ALTER TABLE learning_programs ADD COLUMN department_id TEXT`)
          db.exec('CREATE INDEX idx_learning_programs_department_id ON learning_programs (department_id)')
          db.exec(`CREATE TABLE learning_departments (id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), ${columns.map(column => `${column} TEXT`).join(', ')})`)
          db.exec('CREATE INDEX idx_learning_departments_department ON learning_departments (department)')
          db.exec('PRAGMA user_version=3; COMMIT;')
        } catch (error) { db.exec('ROLLBACK;'); throw error }
      }
      return db
    } catch (error) { db.close(); throw error }
  }
  async function withDb(fn) {
    const db = open()
    try { return await fn(db) } finally { db.close() }
  }
  return {
    path: dbPath,
    read: () => withDb(db => {
      db.exec('BEGIN')
      try { const state = readState(db, initial, emptyLearning); db.exec('COMMIT'); return state }
      catch (error) { db.exec('ROLLBACK'); throw error }
    }),
    readLearning: () => withDb(db => {
      db.exec('BEGIN')
      try {
        const state = emptyLearning()
        for (const entry of collectionEntries.filter(item => item.scope === 'learning')) state[entry.name] = readCollection(db, entry)
        db.exec('COMMIT')
        return state
      } catch (error) { db.exec('ROLLBACK'); throw error }
    }),
    update: fn => withDb(async db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = readState(db, initial, emptyLearning)
        const result = await fn(state)
        syncState(db, state, initial, emptyLearning)
        db.exec('COMMIT')
        return result
      } catch (error) { db.exec('ROLLBACK'); throw error }
    }),
    getLegacy: (name, id) => withDb(db => {
      if (!legacy[name]) throw new Error('Unknown legacy collection.')
      const row = db.prepare(`SELECT payload FROM ${table('legacy', name)} WHERE id=?`).get(id)
      return row ? JSON.parse(row.payload) : null
    }),
    listLegacy: (name, where = '', params = []) => withDb(db => {
      if (!legacy[name] || (where && !/^(quiz_id|email|roll_number|student_id|status)=(\?)( AND (id|roll_number|email)=(\?))?$/.test(where))) throw new Error('Unsupported indexed query.')
      return db.prepare(`SELECT payload FROM ${table('legacy', name)}${where ? ` WHERE ${where}` : ''} ORDER BY position`).all(...params).map(row => JSON.parse(row.payload))
    }),
    hasLegacyAttempt: (quizId, roll, email) => withDb(db => Boolean(db.prepare('SELECT 1 FROM legacy_attempts WHERE quiz_id=? AND ((? <> \'\' AND roll_number=?) OR (? <> \'\' AND email=?)) LIMIT 1').get(quizId, roll, roll, email, email))),
  }
}
