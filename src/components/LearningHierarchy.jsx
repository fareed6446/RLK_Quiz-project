import { publicTopicUrl } from '../lib/publicLearningRoutes'
import '../learning-hierarchy.css'

const labels = { CHAPTER: 'Chapter', TOPIC: 'Topic', SUBTOPIC: 'Subtopic', CONCEPT: 'Concept', SECTION: 'Section' }

export function LearningHierarchy({ book, academic = {}, nodes = [], resources = [], cards = [], blueprints = [], onSelect, publicView = false }) {
  const currentVersionId = book.draftVersionId || book.activeVersionId
  const publishedAssessment = kind => blueprints.some(row => row.assessmentKind === kind && row.active && (!currentVersionId || row.versionId === currentVersionId))
  const children = new Map()
  for (const node of nodes) children.set(node.parentId || null, [...(children.get(node.parentId || null) || []), node])
  for (const rows of children.values()) rows.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
  const asset = (node, kind, approved, drafts = 0) => <li key={`${node.id}-${kind}`} className="lh-asset"><span>{kind}</span><small>{[approved ? `${approved} ${publicView ? 'published' : 'approved'}` : '', !publicView && drafts ? `${drafts} awaiting review` : ''].filter(Boolean).join(' · ') || 'Not published'}</small></li>
  const render = (node, ancestors = new Set()) => {
    if (ancestors.has(node.id)) return null
    const next = new Set(ancestors); next.add(node.id)
    const rows = children.get(node.id) || []
    const nodeResources = resources.filter(row => row.nodeId === node.id)
    const nodeCards = cards.filter(row => row.nodeId === node.id)
    const approvedResources = nodeResources.filter(row => row.status === 'APPROVED')
    const draftResources = nodeResources.filter(row => row.status === 'DRAFT')
    const nodeAssessments = blueprints.filter(row => row.nodeId === node.id && row.active)
    const practiceQuizzes = nodeAssessments.filter(row => row.assessmentKind === 'PRACTICE_QUIZ' || !row.assessmentKind && row.purpose === 'PRACTICE')
    const tests = nodeAssessments.filter(row => row.assessmentKind === 'CHAPTER_TEST' || !row.assessmentKind && row.purpose !== 'PRACTICE')
    const claims = (items, kind) => items.flatMap(row => row.claimEvidence || []).filter(row => row.kind === kind).length
    const link = publicView ? <a href={publicTopicUrl(book.id, node.id)}>{node.title}</a> : <button type="button" onClick={() => onSelect?.(node.id)}>{node.title}</button>
    return <li key={node.id} className={`lh-node lh-${node.type.toLowerCase()}`}><details open={node.type === 'CHAPTER'}><summary><span className="lh-kind">{labels[node.type] || node.type}</span>{link}<small>{node.weekNumber ? `Week ${node.weekNumber}` : ''}</small></summary><ul>
      {rows.map(child => render(child, next))}
      {node.type !== 'CHAPTER' && nodeResources.length > 0 && rows.length > 0 && asset(node, 'Reading material', approvedResources.length, draftResources.length)}
      {node.type === 'CHAPTER' || node.type === 'SUBTOPIC' || node.type === 'CONCEPT' || !rows.length ? <>
        {asset(node, 'Concepts', claims(approvedResources, 'KEY_CONCEPT'), claims(draftResources, 'KEY_CONCEPT'))}
        {asset(node, 'Reading material', approvedResources.length, draftResources.length)}
        {asset(node, 'Examples', claims(approvedResources, 'EXAMPLE'), claims(draftResources, 'EXAMPLE'))}
        {asset(node, 'Flashcards', nodeCards.filter(row => row.status === 'APPROVED').length, nodeCards.filter(row => row.status === 'DRAFT').length)}
        {asset(node, 'Practice quiz', practiceQuizzes.length)}
      </> : null}
      {['TOPIC', 'CHAPTER'].includes(node.type) && asset(node, node.type === 'TOPIC' ? 'Topic test' : 'Chapter test', tests.length)}
    </ul></details></li>
  }
  return <section className="lh-tree" aria-label="Learning hierarchy"><h2>Learning hierarchy</h2><p>Open a chapter to explore its topics and materials. {publicView ? 'This view shows the current published version. New AI materials appear after faculty review and publication.' : 'This editor shows approved content and drafts awaiting faculty review in the selected version.'}</p><ol className="lh-roots">
    <li><strong>Academic program</strong> <span>{academic.program || 'Unassigned'}</span><ol><li><strong>Class / semester</strong> <span>{academic.cohort || 'Unassigned'}</span><ol><li><strong>Subject</strong> <span>{academic.subject || 'Unassigned'}</span><ol><li><strong>Book</strong> <span>{book.title}</span><ol>{(children.get(null) || []).map(node => render(node))}<li className="lh-asset"><span>Book assessment</span><small>{publishedAssessment('BOOK_ASSESSMENT') ? 'Available in personal study' : 'Not published'}</small></li></ol></li><li className="lh-asset"><span>Subject assessment</span><small>{publishedAssessment('SUBJECT_ASSESSMENT') ? 'Available in personal study' : 'Not published'}</small></li></ol></li></ol></li></ol></li>
  </ol></section>
}
