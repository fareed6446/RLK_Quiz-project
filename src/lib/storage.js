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

export function useLocalState(key, fallback) {
  const [value, setValue] = useState(() => {
    try {
      if (localStorage.getItem('quizora:storage-version') !== '2') {
        localStorage.removeItem('quizora:quiz')
        localStorage.removeItem('quizora:attempts')
        localStorage.setItem('quizora:storage-version', '2')
      }
      const stored = localStorage.getItem(key)
      return stored ? JSON.parse(stored) : fallback
    } catch { return fallback }
  })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(value)) }, [key, value])
  return [value, setValue]
}
