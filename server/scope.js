// Admin hierarchy and scope rules.
//
// Roles
//   main        – full access (created on the server with create-admin.js)
//   department  – limited to the scope lines the main admin assigns
//
// A scope is { departments[], sessions[], semesters[], sections[] } (see normalizeScopeInput).
//
// A quiz audience is { departments[], sessions[], semesters[], sections[] }.
// An empty list means "any value" for that field. (Older quizzes stored single
// values: { department, session, semester } — normalizeAudience converts them.)

export function clean(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

export function isMainAdmin(admin) {
  return Boolean(admin) && (!admin.role || admin.role === 'main')
}

// Scope = four lists. Departments is required; an empty sessions / semesters / sections list means "all".
//   { departments: ['DPT', 'MIT'], sessions: [], semesters: ['3', '5'], sections: [] }
const SCOPE_FIELDS = ['departments', 'sessions', 'semesters', 'sections']

function uniqueList(values) {
  const seen = new Map()
  for (const value of values || []) {
    const text = String(value ?? '').trim()
    if (text && !seen.has(clean(text))) seen.set(clean(text), text)
  }
  return [...seen.values()]
}

export function normalizeScopeInput(scope) {
  const source = scope && typeof scope === 'object' ? scope : {}
  return Object.fromEntries(SCOPE_FIELDS.map(field => [field, uniqueList(Array.isArray(source[field]) ? source[field] : [])]))
}

// Reads an admin's scope. Admins saved with the older "scope lines" are converted.
export function adminScope(admin) {
  if (admin?.scope && typeof admin.scope === 'object') return normalizeScopeInput(admin.scope)
  const lines = Array.isArray(admin?.scopes) ? admin.scopes.filter(line => String(line?.department || '').trim()) : []
  const merge = field => (lines.some(line => !String(line[field] || '').trim()) ? [] : uniqueList(lines.map(line => line[field])))
  return {
    departments: uniqueList(lines.map(line => line.department)),
    sessions: merge('session'),
    semesters: merge('semester'),
    sections: merge('section'),
  }
}

function toList(value) {
  if (Array.isArray(value)) return value.map(item => String(item ?? '').trim()).filter(Boolean)
  const single = String(value ?? '').trim()
  return single ? [single] : []
}

export function normalizeAudience(audience = {}) {
  const source = audience || {}
  return {
    departments: toList(source.departments ?? source.department),
    sessions: toList(source.sessions ?? source.session),
    semesters: toList(source.semesters ?? source.semester),
    sections: toList(source.sections ?? source.section),
  }
}

export function audienceIsEmpty(audience) {
  const a = normalizeAudience(audience)
  return !a.departments.length && !a.sessions.length && !a.semesters.length && !a.sections.length
}

function listMatches(list, value) {
  return !list.length || list.some(item => clean(item) === clean(value))
}

// Can this student take a quiz with this audience?
export function studentMatchesAudience(audience, student) {
  const a = normalizeAudience(audience)
  return listMatches(a.departments, student.department)
    && listMatches(a.sessions, student.session)
    && listMatches(a.semesters, student.semester)
    && listMatches(a.sections, student.section)
}

// Is this student inside the admin's scope?
export function studentInScope(admin, student) {
  if (isMainAdmin(admin)) return true
  const scope = adminScope(admin)
  if (!scope.departments.length) return false
  return listMatches(scope.departments, student.department)
    && listMatches(scope.sessions, student.session)
    && listMatches(scope.semesters, student.semester)
    && listMatches(scope.sections, student.section)
}

// Is the WHOLE audience inside the admin's scope?
export function audienceWithinScope(admin, audience) {
  if (isMainAdmin(admin)) return true
  const scope = adminScope(admin)
  const a = normalizeAudience(audience)
  if (!a.departments.length || !scope.departments.length) return false
  const within = (wanted, allowed) => wanted.every(value => allowed.some(item => clean(item) === clean(value)))
  if (!within(a.departments, scope.departments)) return false
  for (const field of ['sessions', 'semesters', 'sections']) {
    if (!scope[field].length) continue // admin covers all values of this field
    if (!a[field].length || !within(a[field], scope[field])) return false // audience "all" is wider than the admin's list
  }
  return true
}

// Department admins see a quiz they created, or one whose whole audience is in their scope.
export function canAccessQuiz(admin, quiz) {
  if (!admin || !quiz) return false
  if (isMainAdmin(admin)) return true
  if (quiz.createdBy && quiz.createdBy === admin.id) return true
  return !audienceIsEmpty(quiz.audience) && audienceWithinScope(admin, quiz.audience)
}
