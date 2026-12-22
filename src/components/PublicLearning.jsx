import { useEffect, useState } from 'react'
import { api, clearAuthToken, getAuthToken, learningApi } from '../lib/api'
import { groupLearningNodes } from '../lib/learningWeeks'
import { parsePublicLearningPath, publicBookUrl, publicTopicUrl } from '../lib/publicLearningRoutes'
import { Icon } from './Icons'
import { InstitutionsFooter } from './Brand'
import { ChapterText, TopicQuiz } from './ChapterText'
import '../public-learning-pages.css'

const route = parsePublicLearningPath(window.location.pathname)
const pathways = [
  { icon: 'file', label: 'Discover', title: 'Explore reviewed books', description: 'Find published material by subject, book and week.', href: '/learning/library', action: 'Browse books' },
  { icon: 'sparkles', label: 'Learn', title: 'Read week by week', description: 'Follow the chapters and topics organized by RLKG faculty.', href: '/learning/library', action: 'Explore book chapters' },
  { icon: 'results', label: 'Practice', title: 'Build lasting understanding', description: 'Use practice, revision and your own study plan in the student portal.', href: '/study', action: 'Open personal study' },
]

function ProfileMenu() {
  const [account, setAccount] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        if (learningApi.token()) {
          const user = await learningApi.student('/auth/me')
          if (active) setAccount({ type: 'learner', user })
        } else if (getAuthToken()) {
          const { user } = await api.authMe()
          if (active) setAccount({ type: 'staff', user })
        }
      } catch { if (active) setAccount(null) }
    }
    load()
    return () => { active = false }
  }, [])
  const signOut = async () => {
    setBusy(true)
    try {
      if (account?.type === 'learner') await learningApi.logout()
      else if (account?.type === 'staff') await api.authLogout()
    } catch { /* Local sign-out remains available if the server cannot be reached. */ }
    if (account?.type === 'learner') learningApi.setToken('')
    else clearAuthToken()
    setAccount(null); setBusy(false)
  }
  return <details className="pl-profile"><summary aria-label="User profile" title="User profile"><Icon name="user" size={20} /></summary><div className="pl-profile-menu">
    {account ? <><div className="pl-profile-identity"><strong>{account.user?.name || 'Your account'}</strong><small>{account.user?.email || ''}</small></div><a href={account.type === 'staff' ? '/admin/learning' : '/study/account'}>{account.type === 'staff' ? 'Learning management' : 'My account'}</a><a href={account.type === 'staff' ? '/' : '/study'}>{account.type === 'staff' ? 'Quiz workspace' : 'Personal study'}</a><button type="button" disabled={busy} onClick={signOut}>Sign out</button></> : <><span className="pl-profile-guest">You’re browsing as a guest</span><a href="/study">Learning sign in</a></>}
  </div></details>
}

function SiteShell({ children, search }) {
  return <div className="pl-page">
    <a className="pl-skip" href="#main-content">Skip to content</a>
    <header className="pl-header"><div className="pl-container pl-header-inner">
      <a className="pl-brand" href="/learning" aria-label="RLKG Learning home"><img src="/brand/rlk-logo-gold.png" alt="" /><span><strong>RLKG</strong><small>LEARNING</small></span></a>
      <nav className="pl-nav" aria-label="Learning navigation"><a href="/learning" aria-current={route.page === 'home' ? 'page' : undefined}>Home</a><a href="/learning/library" aria-current={['library', 'book', 'topic'].includes(route.page) ? 'page' : undefined}>Library</a><a href="/learning/about" aria-current={route.page === 'about' ? 'page' : undefined}>How it works</a></nav>
      <form className="pl-search" action="/learning/library" method="get"><Icon name="search" size={17} /><input name="q" type="search" aria-label="Search published books" placeholder="Search learning" defaultValue={search} /><button type="submit" aria-label="Search books"><Icon name="arrowRight" size={15} /></button></form>
      <ProfileMenu />
    </div></header>
    <main id="main-content">{children}</main>
    <div className="pl-institutions"><InstitutionsFooter /></div>
    <footer className="pl-footer"><div className="pl-container"><span>© {new Date().getFullYear()} Rashid Latif Khan Group</span><div><a href="/learning/library">Learning library</a><a href="/">Faculty workspace</a></div></div></footer>
  </div>
}

function BookCards({ books }) {
  if (!books.length) return <div className="pl-empty"><div className="pl-empty-mark"><Icon name="file" size={36} /></div><div><p className="pl-overline">THE LIBRARY IS GROWING</p><h3>No published books are available yet</h3><p>Faculty published and reviewed lessons appear here automatically.</p></div></div>
  return <div className="pl-book-grid">{books.map((book, index) => <a className="pl-book-card" key={book.id} href={publicBookUrl(book.id)}><span className="pl-book-visual"><span>RLKG<br />LEARNING</span><span className="pl-book-index">{String(index + 1).padStart(2, '0')}</span></span><span className="pl-book-info"><span className="pl-overline">{book.subject || 'LEARNING RESOURCE'}</span><strong>{book.title}</strong>{book.author && <span>By {book.author}</span>}<span className="pl-book-meta">{book.weekCount > 0 && `${book.weekCount} ${book.weekCount === 1 ? 'week' : 'weeks'} · `}{book.lessonCount} {book.lessonCount === 1 ? 'lesson' : 'lessons'} <Icon name="arrowRight" size={17} /></span></span></a>)}</div>
}

function CallToStudy() {
  return <section className="pl-cta"><div className="pl-container pl-cta-inner"><div><p className="pl-overline">YOUR NEXT STEP</p><h2>Make learning part of every day.</h2><p>Sign in to your personal study space for practice, revision and your own progress.</p></div><a className="pl-button pl-button-light" href="/study">Go to personal study <Icon name="arrowRight" size={18} /></a></div></section>
}

function HomePage({ books }) {
  return <>
    <section className="pl-hero" aria-labelledby="pl-hero-title"><div className="pl-container pl-hero-inner"><div className="pl-hero-copy"><p className="pl-kicker"><span /> LEARNING ACROSS RLKG</p><h1 id="pl-hero-title">Knowledge can <em>move us forward.</em></h1><p className="pl-hero-text">Discover trusted learning material, follow your books week by week, and keep growing across the Rashid Latif Khan Group.</p><div className="pl-hero-actions"><a className="pl-button" href="/learning/library">Explore the library <Icon name="arrowRight" size={18} /></a><a className="pl-text-link" href="/study">Open personal study <Icon name="arrowRight" size={16} /></a></div></div><div className="pl-hero-art" aria-hidden="true"><div className="pl-orbit pl-orbit-one" /><div className="pl-orbit pl-orbit-two" /><div className="pl-art-halo" /><div className="pl-art-sheet pl-art-sheet-back" /><div className="pl-art-sheet pl-art-sheet-front"><div className="pl-art-rule" /><img src="/brand/rlk-logo-gold.png" alt="" /><strong>Learning<br />that lasts.</strong><span>READ · PRACTICE · REVISE</span><div className="pl-art-lines"><i /><i /><i /></div></div><div className="pl-art-tab pl-art-tab-one">01 <span>Discover</span></div><div className="pl-art-tab pl-art-tab-two">02 <span>Understand</span></div><div className="pl-art-tab pl-art-tab-three">03 <span>Grow</span></div></div></div></section>
    <section className="pl-pathways"><div className="pl-container"><div className="pl-section-heading"><div><p className="pl-overline">THE RLKG LEARNING JOURNEY</p><h2>One place to keep learning</h2></div><p>Public lessons are open to everyone. Personal practice and progress live in the student portal.</p></div><div className="pl-pathway-grid">{pathways.map((path, index) => <article className="pl-pathway" key={path.label}><div className="pl-pathway-top"><span className="pl-pathway-icon"><Icon name={path.icon} size={25} /></span><span className="pl-pathway-number">0{index + 1}</span></div><p className="pl-overline">{path.label}</p><h3>{path.title}</h3><p>{path.description}</p><a href={path.href}>{path.action} <Icon name="arrowRight" size={16} /></a></article>)}</div></div></section>
    <section className="pl-library"><div className="pl-container"><div className="pl-section-heading"><div><p className="pl-overline">PUBLISHED LEARNING</p><h2>From the library</h2></div><a className="pl-text-link" href="/learning/library">View all books <Icon name="arrowRight" size={16} /></a></div><BookCards books={books.slice(0, 3)} /></div></section><CallToStudy />
  </>
}

function LibraryPage({ books, initialQuery }) {
  const [query, setQuery] = useState(initialQuery)
  const [subject, setSubject] = useState('')
  const subjects = [...new Set(books.map(book => book.subject).filter(Boolean))].sort()
  const matches = books.filter(book => (!subject || book.subject === subject) && `${book.title} ${book.author} ${book.subject}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="pl-library pl-inner-page"><div className="pl-container"><p className="pl-overline">RLKG LEARNING LIBRARY</p><h1>Explore published books</h1><p className="pl-page-lead">Browse reviewed material by subject and continue into each book’s weekly chapters and topics.</p><div className="pl-filter-row"><label>Find a book<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Title, author or subject" /></label><label>Subject<select value={subject} onChange={event => setSubject(event.target.value)}><option value="">All subjects</option>{subjects.map(value => <option key={value} value={value}>{value}</option>)}</select></label></div><p className="pl-count" role="status">{matches.length} {matches.length === 1 ? 'book' : 'books'}</p>{matches.length ? <BookCards books={matches} /> : books.length ? <div className="pl-empty"><div><h3>No books match those filters</h3><p>Try another title or subject.</p></div><button type="button" onClick={() => { setQuery(''); setSubject('') }}>Clear filters</button></div> : <BookCards books={[]} />}</div></section>
}

function Breadcrumb({ items }) {
  return <nav className="pl-breadcrumb" aria-label="Breadcrumb"><a href="/learning">Home</a>{items.map((item, index) => <span key={index}><span aria-hidden="true">/</span>{item.href ? <a href={item.href}>{item.title}</a> : <span aria-current="page">{item.title}</span>}</span>)}</nav>
}

function BookPage({ structure }) {
  const { book, weeks, nodes } = structure
  const byId = new Map(nodes.map(node => [node.id, node]))
  const finalAssessments = structure.blueprints.filter(row => ['BOOK_ASSESSMENT', 'SUBJECT_ASSESSMENT'].includes(row.assessmentKind))
  return <section className="pl-inner-page"><div className="pl-container"><Breadcrumb items={[{ title: 'Library', href: '/learning/library' }, { title: book.title }]} /><div className="pl-book-landing"><div><p className="pl-overline">PUBLISHED BOOK</p><h1>{book.title}</h1>{book.author && <p>By {book.author}</p>}<p className="pl-page-lead">{weeks.length} {weeks.length === 1 ? 'week' : 'weeks'} · {nodes.length} {nodes.length === 1 ? 'learning unit' : 'learning units'}. Follow the weekly plan below.</p></div><div className="pl-book-landing-mark" aria-hidden="true">RLKG<br />LEARNING</div></div><div className="pl-week-list">{groupLearningNodes(weeks, nodes).map(group => {
    const review = (group.assignments || []).filter(item => item.kind === 'REVIEW').map(item => byId.get(item.nodeId)).filter(Boolean)
    return <section className="pl-week-card" key={group.number ?? 'unassigned'}><div><p className="pl-overline">{group.number ? `WEEK ${group.number}` : 'BOOK CONTENTS'}</p><h2>{group.title}</h2>{group.description && <p>{group.description}</p>}</div>{review.length > 0 && <p>Review earlier chapters:</p>}<ul>{[...group.nodes, ...review].map((node, index) => <li key={`${node.id}-${index}`}><a href={publicTopicUrl(book.id, node.id)}>{node.parentId && <span aria-hidden="true">↳ </span>}{node.title}<Icon name="arrowRight" size={16} /></a></li>)}{group.kind === 'FINAL' && finalAssessments.map(row => <li key={row.assessmentKind}><a href="/study/practice">{row.assessmentKind === 'BOOK_ASSESSMENT' ? 'Book assessment' : 'Subject assessment'} · Sign in to take<Icon name="arrowRight" size={16} /></a></li>)}</ul></section>
  })}</div></div></section>
}

function TopicPage({ structure, lesson }) {
  const { book, weeks, nodes } = structure
  const groups = groupLearningNodes(weeks, nodes), order = groups.flatMap(group => group.nodes)
  const index = order.findIndex(node => node.id === lesson.node.id)
  const activeWeek = groups.find(group => group.nodes.some(node => node.id === lesson.node.id))
  const [openWeek, setOpenWeek] = useState(String(activeWeek?.number ?? 'contents'))
  const [openChapter, setOpenChapter] = useState(lesson.node.parentId || lesson.node.id)
  const requestedTopic = Number(new URLSearchParams(window.location.search).get('topic'))
  const [topicIndex, setTopicIndex] = useState(Number.isInteger(requestedTopic) && requestedTopic > 0 ? requestedTopic - 1 : 0)
  const [activeQuiz, setActiveQuiz] = useState(null)
  const [completedQuizzes, setCompletedQuizzes] = useState(() => new Set())
  const jumpToTopic = position => {
    setTopicIndex(position)
    document.querySelector('.chapter-text')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  if (index < 0) return <NotFoundPage />
  if (activeQuiz) return <section className="pl-inner-page"><div className="pl-container"><div className="chapter-quiz-screen"><button type="button" className="chapter-quiz-return" onClick={() => setActiveQuiz(null)}>← Back to topic</button><p className="pl-overline">{lesson.node.title}</p><h1>Quick Quiz</h1><p>Answer the questions for {activeQuiz.topicTitle}, then return to your reading.</p><TopicQuiz key={activeQuiz.id} meta={activeQuiz} autoStart onComplete={id => setCompletedQuizzes(previous => new Set([...previous, id]))} /></div></div></section>
  return <section className="pl-inner-page"><div className="pl-container"><Breadcrumb items={[{ title: 'Library', href: '/learning/library' }, { title: book.title, href: publicBookUrl(book.id) }, { title: lesson.node.title }]} /><div className="pl-reader pl-topic-reader"><aside className="pl-contents" aria-label="Book contents"><h2><a href={publicBookUrl(book.id)}>{book.title}</a></h2>{groups.map(group => {
    const weekKey = String(group.number ?? 'contents')
    const expanded = openWeek === weekKey
    const roots = group.nodes.filter(node => !node.parentId || !group.nodes.some(parent => parent.id === node.parentId))
    return <div className="pl-week-group" key={weekKey}><button type="button" className="pl-week-toggle" aria-expanded={expanded} onClick={() => setOpenWeek(expanded ? '' : weekKey)}><span>{group.number ? `Week ${group.number}` : group.title}<small>{group.number ? group.title : ''}</small></span><span aria-hidden="true">{expanded ? '−' : '+'}</span></button>{expanded && <div className="pl-week-contents">{roots.map(node => {
      const chapterOpen = openChapter === node.id
      const childNodes = group.nodes.filter(child => child.parentId === node.id)
      const checkpointTopics = structure.blueprints.filter(row => row.assessmentKind === 'TOPIC_QUIZ' && row.nodeId === node.id).sort((a, b) => a.pageNumber - b.pageNumber)
      return <div className="pl-chapter-group" key={node.id}><div className="pl-chapter-row"><a className="pl-contents-link" aria-current={node.id === lesson.node.id ? 'page' : undefined} href={publicTopicUrl(book.id, node.id)}>{node.title}</a>{(checkpointTopics.length > 0 || childNodes.length > 0) && <button type="button" aria-label={`${chapterOpen ? 'Collapse' : 'Expand'} ${node.title}`} aria-expanded={chapterOpen} onClick={() => setOpenChapter(chapterOpen ? '' : node.id)}>{chapterOpen ? '−' : '+'}</button>}</div>{chapterOpen && <div className="pl-chapter-topics">{childNodes.map(child => <a key={child.id} className="pl-topic-link" aria-current={child.id === lesson.node.id ? 'page' : undefined} href={publicTopicUrl(book.id, child.id)}>{child.title}</a>)}{checkpointTopics.map((topic, position) => node.id === lesson.node.id ? <button type="button" key={`${topic.pageNumber}-${position}`} className="pl-topic-link" aria-current={topicIndex === position ? 'step' : undefined} onClick={() => jumpToTopic(position)}>{position + 1}. {topic.topicTitle}</button> : <a key={`${topic.pageNumber}-${position}`} className="pl-topic-link" href={`${publicTopicUrl(book.id, node.id)}?topic=${position + 1}`}>{position + 1}. {topic.topicTitle}</a>)}</div>}</div>
    })}</div>}</div>
  })}</aside><article className="pl-lesson"><p className="pl-overline">LESSON {index + 1} OF {order.length}</p><h1>{lesson.node.title}</h1>{lesson.node.objectives?.length > 0 && <div className="pl-objectives"><strong>Learning objectives</strong><ul>{lesson.node.objectives.map(objective => <li key={objective}>{objective}</li>)}</ul></div>}{!lesson.chapterPages?.length && lesson.resources.map(resource => <section key={resource.id}>{resource.sections?.length ? resource.sections.map((part, partIndex) => <section className="learning-lesson-section" key={partIndex}><h2>{part.kind?.replaceAll('_', ' ')}</h2><p className="learning-text">{part.text}</p></section>) : <p className="learning-text">{resource.body}</p>}{resource.sourcePages.map((ref, refIndex) => <small key={refIndex}>Source pages {ref.pageStart}–{ref.pageEnd}{refIndex < resource.sourcePages.length - 1 ? ', ' : ''}</small>)}</section>)}<ChapterText key={lesson.node.id} pages={lesson.chapterPages} title={lesson.node.title} topicQuizzes={lesson.topicQuizzes} flashcards={lesson.flashcards} completedQuizIds={[...completedQuizzes]} onStartQuiz={id => { const quiz = lesson.topicQuizzes.find(row => row.id === id); if (quiz) { setActiveQuiz(quiz); window.scrollTo(0, 0) } }} selectedTopicIndex={topicIndex} onTopicChange={setTopicIndex} nextChapterHref={index < order.length - 1 ? publicTopicUrl(book.id, order[index + 1].id) : null} bookHref={publicBookUrl(book.id)} /></article></div></div></section>
}

function AboutPage() {
  return <><section className="pl-inner-page"><div className="pl-container"><Breadcrumb items={[{ title: 'How it works' }]} /><p className="pl-overline">HOW RLKG LEARNING WORKS</p><h1>Read, practice, and revisit</h1><p className="pl-page-lead">RLKG faculty organize approved books into weeks, chapters and topics. Public lessons are free to read; enrolled students can sign in for personal learning tools.</p><div className="pl-pathway-grid pl-about-grid">{pathways.map((path, index) => <article className="pl-pathway" key={path.label}><div className="pl-pathway-top"><span className="pl-pathway-icon"><Icon name={path.icon} size={25} /></span><span className="pl-pathway-number">0{index + 1}</span></div><p className="pl-overline">{path.label}</p><h2>{path.title}</h2><p>{path.description}</p><a href={path.href}>{path.action} <Icon name="arrowRight" size={16} /></a></article>)}</div><div className="pl-about-note"><h2>What is public?</h2><p>Only published, reviewed lessons appear in the public library. Your practice answers, study plan, notes and progress belong to your personal study account.</p><a className="pl-button" href="/learning/library">Browse public lessons <Icon name="arrowRight" size={18} /></a></div></div></section><CallToStudy /></>
}

function NotFoundPage() {
  return <section className="pl-inner-page"><div className="pl-container pl-not-found"><p className="pl-overline">PAGE UNAVAILABLE</p><h1>This learning page could not be found.</h1><p>The book or topic may have been unpublished or moved to a newer version.</p><a className="pl-button" href="/learning/library">Browse the library <Icon name="arrowRight" size={18} /></a></div></section>
}

function LoadErrorPage({ message }) {
  return <section className="pl-inner-page"><div className="pl-container pl-not-found" role="alert"><p className="pl-overline">COULD NOT LOAD LEARNING</p><h1>Learning content is temporarily unavailable.</h1><p>{message}</p><button className="pl-button" type="button" onClick={() => window.location.reload()}>Try again <Icon name="arrowRight" size={18} /></button></div></section>
}

export function PublicLearning() {
  const [books, setBooks] = useState([]), [structure, setStructure] = useState(null), [lesson, setLesson] = useState(null)
  const [loading, setLoading] = useState(true), [error, setError] = useState('')
  const search = new URLSearchParams(window.location.search).get('q') || ''
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        if (['home', 'library'].includes(route.page)) {
          const result = await learningApi.public('/books')
          if (active) setBooks(result.items)
        } else if (['book', 'topic'].includes(route.page)) {
          const book = await learningApi.public(`/books/${encodeURIComponent(route.bookId)}/structure`)
          if (active) setStructure(book)
          if (route.page === 'topic') {
            if (!book.nodes.some(node => node.id === route.nodeId)) throw new Error('This topic is unavailable in the published book.')
            const content = await learningApi.public(`/nodes/${encodeURIComponent(route.nodeId)}/content`)
            if (active) setLesson(content)
          }
        }
      } catch (failure) { if (active) setError(failure.message) }
      finally { if (active) setLoading(false) }
    }
    load()
    return () => { active = false }
  }, [])
  useEffect(() => {
    document.title = route.page === 'topic' && lesson ? `${lesson.node.title} — RLKG Learning` : route.page === 'book' && structure ? `${structure.book.title} — RLKG Learning` : route.page === 'library' ? 'Learning Library — RLKG' : route.page === 'about' ? 'How RLKG Learning Works' : 'RLKG Learning — Rashid Latif Khan Group'
  }, [structure, lesson])
  const content = error ? <LoadErrorPage message={error} /> : loading && !['about', 'not-found'].includes(route.page) ? <div className="pl-container pl-loading" role="status">Loading learning content…</div> : route.page === 'home' ? <HomePage books={books} /> : route.page === 'library' ? <LibraryPage books={books} initialQuery={search} /> : route.page === 'book' && structure ? <BookPage structure={structure} /> : route.page === 'topic' && structure && lesson ? <TopicPage structure={structure} lesson={lesson} /> : route.page === 'about' ? <AboutPage /> : <NotFoundPage />
  return <SiteShell search={search}>{content}</SiteShell>
}
