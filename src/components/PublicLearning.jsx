import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { Icon } from './Icons'
import { InstitutionsFooter } from './Brand'
import { groupLearningNodes } from '../lib/learningWeeks'

const pathways = [
  { icon: 'file', label: 'Explore', title: 'Learn from reviewed material', description: 'Read published lessons organized by book and topic.', href: '#library', action: 'Browse the library' },
  { icon: 'sparkles', label: 'Practice', title: 'Put knowledge to work', description: 'Use diagnostic and practice assessments in your personal study space.', href: '/study', action: 'Go to personal study' },
  { icon: 'results', label: 'Progress', title: 'Keep moving forward', description: 'Revisit topics with a study plan, revision queue and flashcards.', href: '/study', action: 'View study tools' },
]

export function PublicLearning() {
  const [books, setBooks] = useState([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const [lesson, setLesson] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'RLKG Learning — Rashid Latif Khan Group'
    learningApi.public('/books').then(result => setBooks(result.items)).catch(err => setError(err.message)).finally(() => setLoading(false))
    return () => { document.title = previousTitle }
  }, [])

  const openBook = async bookId => {
    setBusy(true); setError('')
    try {
      setSelected(await learningApi.public(`/books/${bookId}/structure`))
      setLesson(null)
      document.getElementById('library')?.scrollIntoView({ behavior: 'smooth' })
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  const openLesson = async nodeId => {
    setBusy(true); setError('')
    try { setLesson(await learningApi.public(`/nodes/${nodeId}/content`)) }
    catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  const matches = books.filter(book => `${book.title} ${book.author} ${book.subject}`.toLowerCase().includes(query.trim().toLowerCase()))

  return <div className="pl-page">
    <a className="pl-skip" href="#main-content">Skip to content</a>
    <div className="pl-utility"><div className="pl-container pl-utility-inner"><span>Rashid Latif Khan Group</span><div><a href="/study">Personal study</a><a href="/">Faculty workspace</a></div></div></div>
    <header className="pl-header"><div className="pl-container pl-header-inner">
      <a className="pl-brand" href="/learning" aria-label="RLKG Learning home"><img src="/brand/rlk-logo-gold.png" alt="" /><span><strong>RLKG</strong><small>LEARNING</small></span></a>
      <nav className="pl-nav" aria-label="Learning navigation"><a href="#library">Learning library</a><a href="#approach">How it works</a><a href="#institutions">Our institutions</a></nav>
      <label className="pl-search"><Icon name="search" size={17} /><input type="search" aria-label="Search published books" placeholder="Search learning" value={query} onChange={event => { setQuery(event.target.value); setSelected(null) }} /></label>
    </div></header>

    <main id="main-content">
      <section className="pl-hero" aria-labelledby="pl-hero-title"><div className="pl-container pl-hero-inner"><div className="pl-hero-copy">
        <p className="pl-kicker"><span /> LEARNING ACROSS RLKG</p>
        <h1 id="pl-hero-title">Knowledge can <em>move us forward.</em></h1>
        <p className="pl-hero-text">A place to discover trusted learning material, strengthen understanding and keep growing across the Rashid Latif Khan Group.</p>
        <div className="pl-hero-actions"><a className="pl-button" href="#library">Explore the library <Icon name="arrowRight" size={18} /></a><a className="pl-text-link" href="/study">Open personal study <Icon name="arrowRight" size={16} /></a></div>
      </div><div className="pl-hero-art" aria-hidden="true"><div className="pl-orbit pl-orbit-one" /><div className="pl-orbit pl-orbit-two" /><div className="pl-art-halo" /><div className="pl-art-sheet pl-art-sheet-back" /><div className="pl-art-sheet pl-art-sheet-front"><div className="pl-art-rule" /><img src="/brand/rlk-logo-gold.png" alt="" /><strong>Learning<br />that lasts.</strong><span>READ · PRACTICE · REVISE</span><div className="pl-art-lines"><i /><i /><i /></div></div><div className="pl-art-tab pl-art-tab-one">01 <span>Discover</span></div><div className="pl-art-tab pl-art-tab-two">02 <span>Understand</span></div><div className="pl-art-tab pl-art-tab-three">03 <span>Grow</span></div></div></div></section>

      <section className="pl-pathways" id="approach" aria-labelledby="pl-pathways-title"><div className="pl-container"><div className="pl-section-heading"><div><p className="pl-overline">THE RLKG LEARNING JOURNEY</p><h2 id="pl-pathways-title">One place to keep learning</h2></div><p>Explore publicly available lessons, then use your personal study space for practice and progress.</p></div><div className="pl-pathway-grid">{pathways.map((path, index) => <article className="pl-pathway" key={path.label}><div className="pl-pathway-top"><span className="pl-pathway-icon"><Icon name={path.icon} size={25} /></span><span className="pl-pathway-number">0{index + 1}</span></div><p className="pl-overline">{path.label}</p><h3>{path.title}</h3><p>{path.description}</p><a href={path.href}>{path.action} <Icon name="arrowRight" size={16} /></a></article>)}</div></div></section>

      <section className="pl-library" id="library" aria-labelledby="pl-library-title"><div className="pl-container"><div className="pl-section-heading"><div><p className="pl-overline">PUBLISHED LEARNING</p><h2 id="pl-library-title">Explore the library</h2></div><p>Only reviewed, published lessons appear here.</p></div>
        {error && <p className="notice-banner error" role="alert">{error}</p>}
        {selected ? <div className="pl-book-detail"><button className="pl-back" type="button" onClick={() => { setSelected(null); setLesson(null) }}><Icon name="arrowLeft" size={17} /> All books</button><div className="pl-book-heading"><span className="pl-overline">PUBLISHED BOOK</span><h3>{selected.book.title}</h3>{selected.book.author && <p>By {selected.book.author}</p>}</div><div className="pl-reader"><aside className="pl-contents" aria-label="Book contents"><h4>Contents</h4>{groupLearningNodes(selected.weeks, selected.nodes).map(group => <div className="pl-week-group" key={group.number ?? 'contents'}><h5>{group.number ? `Week ${group.number}: ${group.title}` : group.title}</h5>{group.description && <p>{group.description}</p>}{group.nodes.map(node => <button type="button" key={node.id} aria-current={lesson?.node.id === node.id ? 'page' : undefined} disabled={busy} onClick={() => openLesson(node.id)}>{node.parentId ? '↳ ' : ''}{node.title}<Icon name="arrowRight" size={15} /></button>)}</div>)}</aside><article className="pl-lesson">{lesson ? <><p className="pl-overline">LESSON</p><h3>{lesson.node.title}</h3>{lesson.node.objectives.length > 0 && <p className="pl-objectives">Objectives: {lesson.node.objectives.join(', ')}</p>}{lesson.resources.map(resource => <section key={resource.id}>{resource.sections?.length ? resource.sections.map((part, index) => <section key={index} className="learning-lesson-section"><h4>{part.kind?.replaceAll('_', ' ')}</h4><p className="learning-text">{part.text}</p></section>) : <p className="learning-text">{resource.body}</p>}{resource.sourcePages.map((ref, index) => <small key={index}>Source pages {ref.pageStart}–{ref.pageEnd}{index < resource.sourcePages.length - 1 ? ', ' : ''}</small>)}</section>)}</> : <div className="pl-lesson-prompt"><Icon name="file" size={30} /><h3>Choose a lesson</h3><p>Select a topic from the contents to begin reading.</p></div>}</article></div></div> : loading ? <p role="status">Loading published books…</p> : matches.length ? <div className="pl-book-grid">{matches.map((book, index) => <button type="button" className="pl-book-card" key={book.id} disabled={busy} onClick={() => openBook(book.id)}><span className="pl-book-visual"><span>RLKG<br />LEARNING</span><span className="pl-book-index">{String(index + 1).padStart(2, '0')}</span></span><span className="pl-book-info"><span className="pl-overline">{book.subject || 'LEARNING RESOURCE'}</span><strong>{book.title}</strong>{book.author && <span>By {book.author}</span>}<span className="pl-book-meta">{book.weekCount > 0 && `${book.weekCount} ${book.weekCount === 1 ? 'week' : 'weeks'} · `}{book.lessonCount} {book.lessonCount === 1 ? 'lesson' : 'lessons'} <Icon name="arrowRight" size={17} /></span></span></button>)}</div> : <div className="pl-empty"><div className="pl-empty-mark"><Icon name="file" size={36} /></div><div><p className="pl-overline">THE LIBRARY IS GROWING</p><h3>{books.length ? 'No books match your search' : 'Published books are coming soon'}</h3><p>{books.length ? 'Try another title, subject or author.' : 'Faculty can publish reviewed lessons from the Learning Management workspace. They will appear here automatically.'}</p></div>{books.length > 0 && <button type="button" onClick={() => setQuery('')}>Clear search <Icon name="arrowRight" size={16} /></button>}</div>}
      </div></section>

      <section className="pl-cta"><div className="pl-container pl-cta-inner"><div><p className="pl-overline">YOUR NEXT STEP</p><h2>Make learning part of every day.</h2><p>Sign in to your personal study space for practice, revision and your own progress.</p></div><a className="pl-button pl-button-light" href="/study">Go to personal study <Icon name="arrowRight" size={18} /></a></div></section>
    </main>
    <div id="institutions" className="pl-institutions"><InstitutionsFooter /></div>
    <footer className="pl-footer"><div className="pl-container"><span>© {new Date().getFullYear()} Rashid Latif Khan Group</span><a href="/">Faculty workspace</a></div></footer>
  </div>
}
