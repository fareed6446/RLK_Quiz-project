// Admin hierarchy and scope rules.
//
// Roles
//   main        – full access (created on the server with create-admin.js)
//   department  – limited to the scope lines the main admin assigns
//
// A scope line is { department, session, semester, section }. Department is required;
// a blank session / semester / section means "all".
//
// A quiz audience is { departments[], sessions[], semesters[], sections[] }.
// An empty list means "any value" for that field. (Older quizzes stored single
// values: { department, session, semester } — normalizeAudience converts them.)

const ANY = Symbol('any')

export function clean(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

export function isMainAdmin(admin) {
  return Boolean(admin) && admin.role !== 'department'
}

export function normalizeScopes(scopes) {
  if (!Array.isArray(scopes)) return []
  return scopes
    .map(line => ({
      department: String(line?.department ?? '').trim(),
      session: String(line?.session ?? '').trim(),
      semester: String(line?.semester ?? '').trim(),
      section: String(line?.section ?? '').trim(),
    }))
    .filter(line => line.department)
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

function lineCovers(line, field, value) {
  if (!line[field]) return true // blank on the scope line = all values
  if (value === ANY) return false // audience says "all", but this line is limited
  return clean(line[field]) === clean(value)
}

// Is this student inside the admin's scope?
export function studentInScope(admin, student) {
  if (isMainAdmin(admin)) return true
  return normalizeScopes(admin.scopes).some(line =>
    clean(line.department) === clean(student.department)
    && lineCovers(line, 'session', student.session)
    && lineCovers(line, 'semester', student.semester)
    && lineCovers(line, 'section', student.section),
  )
}

// Is the WHOLE audience inside the admin's scope? (Every combination it allows must be covered.)
export function audienceWithinScope(admin, audience) {
  if (isMainAdmin(admin)) return true
  const a = normalizeAudience(audience)
  if (!a.departments.length) return false
  const lines = normalizeScopes(admin.scopes)
  const values = list => (list.length ? list : [ANY])
  for (const department of a.departments) {
    for (const session of values(a.sessions)) {
      for (const semester of values(a.semesters)) {
        for (const section of values(a.sections)) {
          const covered = lines.some(line =>
            clean(line.department) === clean(department)
            && lineCovers(line, 'session', session)
            && lineCovers(line, 'semester', semester)
            && lineCovers(line, 'section', section),
          )
          if (!covered) return false
        }
      }
    }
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
