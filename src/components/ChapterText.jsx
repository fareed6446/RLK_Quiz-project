import '../chapter-text.css'

export function ChapterText({ pages = [] }) {
  if (!pages.length) return null
  return <section className="chapter-text" aria-label="Complete chapter text"><div className="chapter-text-heading"><h2>Complete chapter text</h2><p>Extracted from the authorized book PDF · physical pages {pages[0].number}–{pages.at(-1).number}</p></div>{pages.map(page => <section className="chapter-text-page" key={page.number} id={`source-page-${page.number}`}><h3>Physical page {page.number}</h3><p>{page.text}</p></section>)}</section>
}
