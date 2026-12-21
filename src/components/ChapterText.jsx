import '../chapter-text.css'
import { formatBookPage } from '../lib/bookText'

export function ChapterText({ pages = [], title = '' }) {
  if (!pages.length) return null
  return <section className="chapter-text" aria-label="Complete chapter text"><div className="chapter-text-heading"><h2>Read the chapter</h2><p>From the authorized book · PDF pages {pages[0].number}–{pages.at(-1).number}</p></div>{pages.map((page, pageIndex) => <section className="chapter-text-page" key={page.number} id={`source-page-${page.number}`}><div className="chapter-page-label">Page {page.number}</div>{formatBookPage(page.text, { chapterTitle: title, firstPage: pageIndex === 0 }).map((block, index) => block.kind === 'heading' ? <h3 key={index}>{block.text}</h3> : <p key={index}>{block.text}</p>)}</section>)}</section>
}
