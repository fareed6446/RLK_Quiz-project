import { useEffect, useState } from 'react'

export function createEmptyQuiz() {
  return {
  id: globalThis.crypto?.randomUUID?.().slice(0, 8).toUpperCase() || `QUIZ-${Date.now()}`,
  title: '',
  materialName: '',
  mcqCount: 0,
  writtenCount: 0,
  minutesPerQuestion: 1,
  status: 'draft',
  topics: [],
  questions: [],
  createdAt: new Date().toISOString(),
  }
}

export const defaultQuiz = createEmptyQuiz()

function sanitizeStoredQuiz(parsed) {
  if (!parsed || !Array.isArray(parsed.topics)) return parsed
  return {
    ...parsed,
    topics: parsed.topics.map((topic, index) => ({
      ...topic,
      id: topic.id || `topic-${index}`,
      title: typeof topic.title === 'string' ? topic.title : String(topic.title?.title || `Topic ${index + 1}`),
      subtopics: Array.isArray(topic.subtopics)
        ? topic.subtopics.map((sub, subIndex) => ({
            id: (typeof sub === 'object' && sub?.id) || `topic-${index}-sub-${subIndex}`,
            title: typeof sub === 'string' ? sub : String(sub?.title?.title || sub?.title || `Subtopic ${subIndex + 1}`),
            selected: typeof sub === 'object' && sub?.selected !== undefined ? Boolean(sub.selected) : true,
          }))
        : [],
    })),
  }
}

export function useLocalState(key, fallback) {
  const [value, setValue] = useState(() => {
    try {
      if (localStorage.getItem('quizora:storage-version') !== '2') {
        localStorage.removeItem('quizora:quiz')
        localStorage.removeItem('quizora:attempts')
        localStorage.setItem('quizora:storage-version', '2')
      }
      const stored = localStorage.getItem(key)
      if (!stored) return fallback
      const parsed = JSON.parse(stored)
      return key === 'quizora:quiz' ? sanitizeStoredQuiz(parsed) : parsed
    } catch { return fallback }
  })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(value)) }, [key, value])
  return [value, setValue]
}
