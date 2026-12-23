import { randomUUID } from 'node:crypto'
import { readSpreadsheetRows } from './studentImport.js'
import { adminScope, studentInScope } from './scope.js'

const headers = ['Department Code', 'Program Code', 'Program Name', 'Cohort Code', 'Cohort Name', 'Session', 'Semester', 'Section', 'Subject Code', 'Subject Name', 'Teacher Email']
const required = headers.filter(value => !['Section', 'Teacher Email'].includes(value))
const normalize = value => String(value ?? '').trim()
const key = value => normalize(value).toUpperCase()
const same = (a, b) => normalize(a).toLocaleLowerCase() === normalize(b).toLocaleLowerCase()
const column = value => key(value).replace(/[^A-Z0-9]/g, '')
const fail = (row, message) => ({ row, message })

export function parseAcademicFile(buffer, fileName) {
  const rows = readSpreadsheetRows(buffer, fileName).map((cells, index) => ({ row: index + 1, cells })).filter(item => item.cells.some(value => normalize(value)))
  if (rows.length < 2) throw Object.assign(new Error('Add at least one data row to the template.'), { status: 400 })
  if (rows.length > 1001) throw Object.assign(new Error('Import at most 1,000 rows at a time.'), { status: 400 })
  const header = rows[0].cells.map(column)
  const positions = Object.fromEntries(headers.map(name => [name, header.indexOf(column(name))]))
  const missing = required.filter(name => positions[name] < 0)
  if (missing.length) throw Object.assign(new Error(`Missing columns: ${missing.join(', ')}. Download the example template.`), { status: 400 })
  return rows.slice(1).map(({ row, cells }) => ({
    row,
    ...Object.fromEntries(headers.map(name => [name, normalize(cells[positions[name]])])),
  }))
}

export function planAcademicImport(db, admins, actor, rows) {
  const programs = db.programs.map(value => ({ ...value }))
  const cohorts = db.cohorts.map(value => ({ ...value }))
  const subjects = db.subjects.map(value => ({ ...value }))
  const assignments = db.teachingAssignments.map(value => ({ ...value }))
  const create = { programs: [], cohorts: [], subjects: [], assignments: [] }
  const errors = []
  const preview = []
  const main = actor.role === 'main'
  if (!main && actor.role !== 'hod') throw Object.assign(new Error('HOD access required.'), { status: 403 })
  for (const item of rows) {
    const row = item.row
    const value = name => item[name]
    const missing = required.filter(name => !value(name))
    if (missing.length) { errors.push(fail(row, `Missing ${missing.join(', ')}.`)); continue }
    const tooLong = headers.find(name => value(name).length > (name.endsWith('Code') ? 30 : 200))
    if (tooLong) { errors.push(fail(row, `${tooLong} is too long.`)); continue }
    const department = db.departments.find(dept => key(dept.code) === key(value('Department Code')))
    if (!department?.active) { errors.push(fail(row, 'Department code is not active or does not exist.')); continue }
    if (!main && (department.hodAdminId !== actor.id || !adminScope(actor).departments.some(code => key(code) === key(department.code)))) { errors.push(fail(row, 'This department is not assigned to this HOD.')); continue }
    let program = programs.find(entry => key(entry.code) === key(value('Program Code')))
    if (program && (program.departmentId !== department.id || !same(program.name, value('Program Name')) || !program.active)) { errors.push(fail(row, 'Program code is already used by a different or inactive program.')); continue }
    const steps = []
    if (!program) {
      program = { id: randomUUID(), departmentId: department.id, name: value('Program Name'), code: key(value('Program Code')), active: true, revision: 0 }
      programs.push(program); create.programs.push(program); steps.push('Create program')
    }
    let cohort = cohorts.find(entry => key(entry.code) === key(value('Cohort Code')))
    if (cohort && (cohort.programId !== program.id || !same(cohort.name, value('Cohort Name')) || !same(cohort.department, department.code) || !same(cohort.session, value('Session')) || !same(cohort.semester, value('Semester')) || !same(cohort.section, value('Section')) || !cohort.active)) { errors.push(fail(row, 'Cohort code is already used with different details or is inactive.')); continue }
    if (!cohort) {
      cohort = { id: randomUUID(), programId: program.id, name: value('Cohort Name'), code: key(value('Cohort Code')), department: department.code, session: value('Session'), semester: value('Semester'), section: value('Section'), active: true, revision: 0 }
      cohorts.push(cohort); create.cohorts.push(cohort); steps.push('Create cohort')
    }
    let subject = subjects.find(entry => entry.cohortId === cohort.id && key(entry.code) === key(value('Subject Code')))
    if (subject && (!same(subject.name, value('Subject Name')) || !subject.active)) { errors.push(fail(row, 'Subject code is already used with a different name or is inactive.')); continue }
    if (!subject) {
      subject = { id: randomUUID(), cohortId: cohort.id, name: value('Subject Name'), code: key(value('Subject Code')), active: true, revision: 0 }
      subjects.push(subject); create.subjects.push(subject); steps.push('Create subject')
    }
    if (value('Teacher Email')) {
      const teacher = admins.find(admin => same(admin.email, value('Teacher Email')) && admin.role === 'teacher' && admin.active !== false)
      if (!teacher || !studentInScope(teacher, cohort)) { errors.push(fail(row, 'Teacher email must belong to an active teacher whose scope includes this cohort.')); continue }
      if (!assignments.some(entry => entry.adminId === teacher.id && entry.subjectId === subject.id && entry.active)) {
        const assignment = { id: randomUUID(), adminId: teacher.id, subjectId: subject.id, active: true, assignedBy: actor.id }
        assignments.push(assignment); create.assignments.push(assignment); steps.push('Assign teacher')
      }
    }
    preview.push({ row, department: department.code, program: program.code, cohort: cohort.code, subject: subject.code, teacherEmail: value('Teacher Email'), action: steps.length ? steps.join(', ') : 'Already mapped' })
  }
  return { valid: errors.length === 0, errors, rows: preview, counts: Object.fromEntries(Object.entries(create).map(([name, values]) => [name, values.length])), create }
}
