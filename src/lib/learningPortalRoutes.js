const decode = value => {
  try { return decodeURIComponent(value) } catch { return null }
}

const staffPaths = {
  overview: '', curriculum: 'curriculum', team: 'team', books: 'books', content: 'content', access: 'enrollment',
  assessments: 'assessments', reviews: 'reviews', analytics: 'reporting',
}
const studentPaths = {
  dashboard: '', library: 'library', practice: 'practice', plan: 'plan',
  revision: 'revision', flashcards: 'flashcards', notes: 'notes', progress: 'progress',
  account: 'account',
}

export function parseStaffLearningPath(pathname) {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] !== 'admin' || parts[1] !== 'learning') return null
  if (parts.length === 2) return { page: 'overview' }
  if (parts.length === 5 && parts[2] === 'books' && parts[4] === 'edit') {
    const bookId = decode(parts[3])
    return bookId ? { page: 'edit', bookId } : { page: 'not-found' }
  }
  const page = Object.keys(staffPaths).find(key => staffPaths[key] === parts[2])
  return parts.length === 3 && page ? { page } : { page: 'not-found' }
}

export function staffLearningUrl(page = 'overview', bookId) {
  if (page === 'edit') return bookId ? `/admin/learning/books/${encodeURIComponent(bookId)}/edit` : '/admin/learning/books'
  const segment = staffPaths[page]
  return segment === undefined ? '/admin/learning' : `/admin/learning${segment ? `/${segment}` : ''}`
}

export function parseStudentLearningPath(pathname) {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] !== 'study') return null
  if (parts.length === 1) return { page: 'dashboard' }
  if (parts[1] === 'books' && parts.length === 3) {
    const bookId = decode(parts[2])
    return bookId ? { page: 'book', bookId } : { page: 'not-found' }
  }
  if (parts[1] === 'books' && parts[3] === 'topics' && parts.length === 5) {
    const bookId = decode(parts[2]), nodeId = decode(parts[4])
    return bookId && nodeId ? { page: 'topic', bookId, nodeId } : { page: 'not-found' }
  }
  const page = Object.keys(studentPaths).find(key => studentPaths[key] === parts[1])
  return parts.length === 2 && page ? { page } : { page: 'not-found' }
}

export function studentLearningUrl(page = 'dashboard', bookId, nodeId) {
  if (page === 'book' || page === 'topic') {
    if (!bookId) return '/study/library'
    const book = `/study/books/${encodeURIComponent(bookId)}`
    return page === 'topic' && nodeId ? `${book}/topics/${encodeURIComponent(nodeId)}` : book
  }
  const segment = studentPaths[page]
  return segment === undefined ? '/study' : `/study${segment ? `/${segment}` : ''}`
}
