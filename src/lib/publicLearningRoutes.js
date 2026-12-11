export function parsePublicLearningPath(pathname) {
  const parts = pathname.split('/').filter(Boolean)
  const decode = value => { try { return decodeURIComponent(value) } catch { return null } }
  if (parts[0] !== 'learning') return null
  if (parts.length === 1) return { page: 'home' }
  if (parts.length === 2 && parts[1] === 'library') return { page: 'library' }
  if (parts.length === 2 && parts[1] === 'about') return { page: 'about' }
  if (parts[1] === 'books' && parts.length === 3 && parts[2]) return decode(parts[2]) ? { page: 'book', bookId: decode(parts[2]) } : { page: 'not-found' }
  if (parts[1] === 'books' && parts[3] === 'topics' && parts.length === 5 && parts[2] && parts[4]) return decode(parts[2]) && decode(parts[4]) ? { page: 'topic', bookId: decode(parts[2]), nodeId: decode(parts[4]) } : { page: 'not-found' }
  return { page: 'not-found' }
}

export const publicBookUrl = bookId => `/learning/books/${encodeURIComponent(bookId)}`
export const publicTopicUrl = (bookId, nodeId) => `${publicBookUrl(bookId)}/topics/${encodeURIComponent(nodeId)}`
