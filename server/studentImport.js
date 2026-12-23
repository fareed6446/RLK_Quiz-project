// Reads a student list from an Excel (.xlsx) or CSV file.
// Expected header row (order does not matter, case and spaces ignored):
//   Roll Number | Name | Email | Section | Department | Session | Semester
import { strFromU8, unzipSync } from 'fflate'

const HEADER_ALIASES = {
  rollNumber: ['rollnumber', 'rollno', 'roll', 'rollnum', 'registrationno', 'regno'],
  name: ['name', 'studentname', 'fullname'],
  email: ['email', 'emailaddress', 'mail'],
  section: ['section', 'sec'],
  department: ['department', 'dept', 'program', 'programme'],
  session: ['session', 'batch'],
  semester: ['semester', 'sem', 'year'],
}
const REQUIRED = ['rollNumber', 'name', 'email', 'department', 'session', 'semester']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function normalizeHeader(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

function decodeXml(text) {
  return String(text || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}

function textOf(xml) {
  // Joins every <t>…</t> run (rich text cells are split into several runs).
  const parts = []
  for (const match of String(xml).matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) parts.push(decodeXml(match[1]))
  return parts.join('')
}

function columnIndex(ref) {
  const letters = String(ref || '').replace(/[^A-Z]/gi, '').toUpperCase()
  let index = 0
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64)
  return index - 1
}

function cleanNumber(raw) {
  const number = Number(raw)
  if (!Number.isFinite(number)) return String(raw)
  return Number.isInteger(number) ? String(number) : String(raw)
}

function readXlsxRows(buffer) {
  let files
  try {
    files = unzipSync(new Uint8Array(buffer))
  } catch {
    throw new Error('This file is not a valid Excel (.xlsx) file.')
  }
  const read = name => (files[name] ? strFromU8(files[name]) : '')

  // Locate the first worksheet listed in the workbook.
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const firstSheet = read('xl/workbook.xml').match(/<sheet\b[^>]*\br:id="([^"]+)"/)
  if (firstSheet) {
    const rels = read('xl/_rels/workbook.xml.rels')
    for (const rel of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = rel[0].match(/\bId="([^"]+)"/)?.[1]
      const target = rel[0].match(/\bTarget="([^"]+)"/)?.[1]
      if (id === firstSheet[1] && target) {
        sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
      }
    }
  }
  const sheetXml = read(sheetPath)
  if (!sheetXml) throw new Error('Could not find a worksheet in this Excel file.')

  const sharedStrings = []
  for (const item of read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)) sharedStrings.push(textOf(item[1]))

  const rows = []
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = []
    for (const cell of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cell[1]
      const body = cell[2] || ''
      const ref = attributes.match(/\br="([^"]+)"/)?.[1]
      const type = attributes.match(/\bt="([^"]+)"/)?.[1] || 'n'
      const rawValue = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let value = ''
      if (type === 's') value = sharedStrings[Number(rawValue)] ?? ''
      else if (type === 'inlineStr') value = textOf(body)
      else if (type === 'str' || type === 'b') value = decodeXml(rawValue ?? '')
      else if (rawValue != null) value = cleanNumber(decodeXml(rawValue))
      const index = ref ? columnIndex(ref) : row.length
      row[index] = String(value).trim()
    }
    rows.push(Array.from(row, value => value ?? ''))
  }
  return rows
}

function readCsvRows(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const input = String(text).replace(/^﻿/, '')
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i += 1 }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(field.trim()); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1
      row.push(field.trim()); rows.push(row); row = []; field = ''
    } else field += char
  }
  if (field || row.length) { row.push(field.trim()); rows.push(row) }
  return rows
}

export function readSpreadsheetRows(buffer, fileName = '') {
  if (/\.csv$/i.test(fileName)) return readCsvRows(Buffer.from(buffer).toString('utf8'))
  if (/\.xlsx$/i.test(fileName)) return readXlsxRows(buffer)
  throw new Error('Please upload an Excel (.xlsx) or CSV (.csv) file.')
}

// Returns { records: [{ row, rollNumber, … }], skipped: [{ row, reason }] }
export function parseStudentFile(buffer, fileName = '') {
  const isCsv = /\.csv$/i.test(fileName)
  const isXlsx = /\.xlsx$/i.test(fileName)
  if (!isCsv && !isXlsx) throw new Error('Please upload an Excel (.xlsx) or CSV (.csv) file.')

  const rows = readSpreadsheetRows(buffer, fileName)
    .map((cells, index) => ({ cells, rowNumber: index + 1 }))
    .filter(({ cells }) => cells.some(cell => String(cell || '').trim()))
  if (!rows.length) throw new Error('The file is empty.')

  const header = rows[0].cells.map(normalizeHeader)
  const columns = {}
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = header.findIndex(cell => aliases.includes(cell))
    if (index >= 0) columns[field] = index
  }
  const missing = REQUIRED.filter(field => columns[field] == null)
  if (missing.length) {
    throw new Error(`Header row is missing: ${missing.join(', ')}. Please use the template.`)
  }

  const records = []
  const skipped = []
  const seen = new Map()
  for (const { cells, rowNumber } of rows.slice(1)) {
    const record = { row: rowNumber }
    for (const [field, index] of Object.entries(columns)) record[field] = String(cells[index] ?? '').trim()
    const empty = REQUIRED.filter(field => !record[field])
    if (empty.length) {
      skipped.push({ row: rowNumber, rollNumber: record.rollNumber, reason: `Missing ${empty.join(', ')}` })
      continue
    }
    if (!EMAIL_PATTERN.test(record.email)) {
      skipped.push({ row: rowNumber, rollNumber: record.rollNumber, reason: `Invalid email "${record.email}"` })
      continue
    }
    const key = record.rollNumber.toLowerCase()
    if (seen.has(key)) {
      skipped.push({ row: rowNumber, rollNumber: record.rollNumber, reason: `Duplicate roll number (also on row ${seen.get(key)})` })
      continue
    }
    seen.set(key, rowNumber)
    records.push(record)
  }
  return { records, skipped }
}
