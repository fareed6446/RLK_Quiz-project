import { staffLearningUrl, studentLearningUrl } from '../lib/learningPortalRoutes'

const staffItems = [
  ['overview', 'Overview'], ['curriculum', 'Academic structure'], ['books', 'Book library'],
  ['edit', 'Content and questions'], ['access', 'Enrollment'], ['assessments', 'Assessments'],
  ['reviews', 'Written reviews'], ['analytics', 'Reporting'],
]
const studentItems = [
  ['dashboard', 'Home'], ['library', 'Library'], ['practice', 'Practice'],
  ['plan', 'Study plan'], ['revision', 'Revision'], ['flashcards', 'Flashcards'],
  ['notes', 'Notes'], ['progress', 'Progress'],
]

export function StaffLearningNavigation({ page, bookId, onNavigate }) {
  return <nav className="learning-tabs" aria-label="Learning Management">{staffItems.map(([key, label]) => <a key={key} href={staffLearningUrl(key, bookId)} aria-current={page === key ? 'page' : undefined} onClick={event => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onNavigate(key) }}>{label}</a>)}</nav>
}

export function StudentLearningNavigation({ page, onNavigate }) {
  const current = ['book', 'topic'].includes(page) ? 'library' : page
  return <nav className="learning-tabs" aria-label="Learning">{studentItems.map(([key, label]) => <a key={key} href={studentLearningUrl(key)} aria-current={current === key ? 'page' : undefined} onClick={event => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onNavigate(key) }}>{label}</a>)}</nav>
}
