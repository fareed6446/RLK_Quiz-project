import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'
import { chapterTopicSteps, flashcardsForTopics } from '../lib/chapterTopics'
import '../chapter-text.css'

export function TopicQuiz({ meta, onStartQuiz, onComplete, autoStart = false }) {
  const [quiz, setQuiz] = useState(null)
  const [answers, setAnswers] = useState({})
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const start = async () => {
    setBusy(true); setError(''); setResult(null)
    try { setQuiz(await learningApi.public(`/topic-quizzes/${meta.id}`)); setAnswers({}) }
    catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (autoStart) start() }, [autoStart, meta.id])
  const submit = async event => {
    event.preventDefault(); setBusy(true); setError('')
    try { setResult(await learningApi.public(`/topic-quizzes/${meta.id}/submit`, 'POST', { answers })); onComplete(meta.id) }
    catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  return <div className="chapter-quiz-action"><span>{meta.questionCount} source-backed {meta.questionCount === 1 ? 'question' : 'questions'} about {meta.topicTitle}</span>
    {!quiz && (autoStart && !error ? <p role="status">Opening quiz…</p> : <button type="button" onClick={onStartQuiz ? () => onStartQuiz(meta.id) : start} disabled={busy}>{busy ? 'Opening quiz…' : autoStart ? 'Try opening quiz again' : 'Start quiz'}</button>)}
    {quiz && <form onSubmit={submit}><h4>{quiz.title}</h4>{quiz.questions.map((question, index) => {
      const feedback = result?.results.find(row => row.id === question.id)
      return <fieldset key={question.id} disabled={busy || Boolean(result)}><legend>{index + 1}. {question.prompt}</legend>{question.options.map(option => <label key={option.id}><input type="radio" name={question.id} checked={answers[question.id] === option.id} onChange={() => setAnswers(current => ({ ...current, [question.id]: option.id }))} />{option.text}</label>)}{feedback && <p className={feedback.correct ? 'is-correct' : 'is-incorrect'}>{feedback.correct ? 'Correct' : `Correct answer: ${question.options.find(option => option.id === feedback.correctOptionId)?.text || ''}`}{feedback.explanation && ` · ${feedback.explanation}`}</p>}</fieldset>
    })}{result ? <div role="status"><strong>{result.correct} of {result.total} correct</strong> <button type="button" onClick={start} disabled={busy}>Try again</button></div> : <button type="submit" disabled={busy || quiz.questions.some(question => !answers[question.id])}>{busy ? 'Checking…' : 'Submit answers'}</button>}</form>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function TopicFlashcards({ cards }) {
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  if (!cards.length) return null
  const card = cards[index]
  return <section className="chapter-flashcards" aria-label="Topic flashcards"><p className="chapter-quick-quiz-label">REVIEW THIS TOPIC</p><h3>Flashcards</h3><p className="chapter-flashcard-count">Card {index + 1} of {cards.length}</p><button type="button" className={`chapter-flashcard${revealed ? ' is-flipped' : ''}`} aria-label={revealed ? 'Hide flashcard answer' : 'Reveal flashcard answer'} aria-pressed={revealed} onClick={() => setRevealed(value => !value)}><span className="chapter-flashcard-inner"><span className="chapter-flashcard-face chapter-flashcard-front" aria-hidden={revealed}><small>QUESTION</small><strong>{card.front}</strong><span className="chapter-flashcard-hint">Click to reveal answer</span></span><span className="chapter-flashcard-face chapter-flashcard-back" aria-hidden={!revealed}><small>ANSWER</small><strong>{card.back}</strong><span className="chapter-flashcard-hint">Click to see question</span></span></span></button><div className="chapter-flashcard-actions"><button type="button" onClick={() => setRevealed(value => !value)}>{revealed ? 'Show question' : 'Show answer'}</button><button type="button" onClick={() => { setIndex((index + 1) % cards.length); setRevealed(false) }}>{index + 1 === cards.length ? 'Start over' : 'Next card →'}</button></div></section>
}

export function ChapterText({ pages = [], title = '', topicQuizzes = [], flashcards = [], onStartQuiz, completedQuizIds = [], nextChapterHref, onNextChapter, bookHref, initialTopicIndex = 0, selectedTopicIndex, onTopicChange }) {
  const [internalTopicIndex, setInternalTopicIndex] = useState(initialTopicIndex)
  const topicIndex = selectedTopicIndex ?? internalTopicIndex
  const setTopicIndex = onTopicChange || setInternalTopicIndex
  const [completed, setCompleted] = useState(() => new Set(completedQuizIds))
  if (!pages.length) return null
  const steps = chapterTopicSteps(pages, title, topicQuizzes)
  const flashcardsByTopic = flashcardsForTopics(steps, flashcards)
  const currentIndex = Math.min(topicIndex, steps.length - 1)
  const step = steps[currentIndex]
  if (!step) return null
  const canContinue = !step.quiz || completed.has(step.quiz.id) || completedQuizIds.includes(step.quiz.id)
  const nextTopic = () => { setTopicIndex(currentIndex + 1); document.querySelector('.chapter-text')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const chapterDestination = nextChapterHref || bookHref
  const readingBlocks = step.blocks.filter(block => block.kind !== 'quiz')
  const quizBlock = step.blocks.find(block => block.kind === 'quiz')
  return <section className="chapter-text" aria-label="Chapter reading">
    <div className="chapter-text-heading"><p className="chapter-topic-progress">TOPIC {currentIndex + 1} OF {steps.length}</p><h2>{step.title}</h2><p>{title} · PDF pages {pages[0].number}–{pages.at(-1).number}</p></div>
    <div className="chapter-topic-step" key={currentIndex}>
      {readingBlocks.map((block, index) => <div key={`${block.pageNumber}-${index}`} className="chapter-topic-block">
        {index === 0 || readingBlocks[index - 1].pageNumber !== block.pageNumber ? <div className="chapter-page-label">Page {block.pageNumber}</div> : null}
        {block.kind === 'heading' ? <h3>{block.text}</h3> : <p>{block.text}</p>}
      </div>)}
      <TopicFlashcards key={currentIndex} cards={flashcardsByTopic[currentIndex] || []} />
      {quizBlock && <section className="chapter-quick-quiz" aria-label="Quick Quiz"><p className="chapter-quick-quiz-label">CHECK YOUR UNDERSTANDING</p><h3>Quick Quiz</h3>{quizBlock.quiz && <TopicQuiz meta={quizBlock.quiz} onStartQuiz={onStartQuiz ? id => onStartQuiz(id, currentIndex, steps.length) : undefined} onComplete={id => setCompleted(previous => new Set([...previous, id]))} />}</section>}
    </div>
    {!canContinue && <p className="chapter-topic-hint">Submit this topic’s quiz to continue.</p>}
    <nav className="chapter-topic-nav" aria-label="Reading progress">
      {currentIndex > 0 && <button type="button" className="chapter-topic-back" onClick={() => setTopicIndex(currentIndex - 1)}>Previous topic</button>}
      {currentIndex < steps.length - 1 ? <button type="button" onClick={nextTopic} disabled={!canContinue}>Next topic →</button> : chapterDestination ? onNextChapter ? <button type="button" onClick={onNextChapter} disabled={!canContinue}>{nextChapterHref ? 'Next chapter →' : 'Back to book →'}</button> : <a className={!canContinue ? 'is-disabled' : ''} aria-disabled={!canContinue} tabIndex={canContinue ? undefined : -1} href={canContinue ? chapterDestination : undefined}>{nextChapterHref ? 'Next chapter →' : 'Back to book →'}</a> : null}
    </nav>
  </section>
}
