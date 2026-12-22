import { staffLearningUrl, studentLearningUrl } from '../lib/learningPortalRoutes'
import { Icon } from './Icons'

const staffItems = [
  ['overview', 'Overview'], ['curriculum', 'Academic structure'], ['team', 'Staff accounts'], ['books', 'Book library'],
  ['content', 'Content and questions'], ['access', 'Enrollment'], ['assessments', 'Assessments'],
  ['reviews', 'Written reviews'], ['analytics', 'Reporting'],
]
const staffIcons = { overview: 'overview', curriculum: 'cap', team: 'users', books: 'file', content: 'edit', access: 'user', assessments: 'results', reviews: 'check', analytics: 'list' }
const studentItems = [
  ['dashboard', 'Home'], ['library', 'Library'], ['practice', 'Practice'],
  ['plan', 'Study plan'], ['revision', 'Revision'], ['flashcards', 'Flashcards'],
  ['notes', 'Notes'], ['progress', 'Progress'],
  ['account', 'Account'],
]

export function StaffLearningNavigation({ page, bookId, onNavigate, canManageTeam = false }) {
  return <nav className="learning-admin-nav" aria-label="Learning Management"><p>Workspace</p>{staffItems.filter(([key]) => key !== 'team' || canManageTeam).map(([key, label]) => <a key={key} href={staffLearningUrl(key, bookId)} aria-current={(page === key || page === 'edit' && key === 'content') ? 'page' : undefined} onClick={event => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onNavigate(key) }}><Icon name={staffIcons[key]} size={17} /><span>{label}</span></a>)}</nav>
}

export function StudentLearningNavigation({ page, onNavigate }) {
  const current = ['book', 'topic'].includes(page) ? 'library' : page
  return <nav className="learning-tabs" aria-label="Learning">{studentItems.map(([key, label]) => <a key={key} href={studentLearningUrl(key)} aria-current={current === key ? 'page' : undefined} onClick={event => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onNavigate(key) }}>{label}</a>)}</nav>
}
