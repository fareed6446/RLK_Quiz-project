function localSimilarity(question, answer) {
  const promptWords = new Set((`${question.prompt} ${question.guidanceHint || question.guidance || ''}`.toLowerCase().match(/[a-z][a-z-]{3,}/g) || []))
  const answerWords = new Set((answer.toLowerCase().match(/[a-z][a-z-]{3,}/g) || []))
  if (!answerWords.size) return 0
  const overlap = [...promptWords].filter(word => answerWords.has(word)).length
  return Math.min(100, Math.round((overlap / Math.max(promptWords.size, 1)) * 100) + 25)
}

export function createGeminiService(apiKey, model = 'gemini-3.1-flash-lite') {
  return {
    configured: Boolean(apiKey),
    async extractTopics(text) {
      if (!apiKey) return []
      const schema = { type: 'object', properties: { topics: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, subtopics: { type: 'array', items: { type: 'string' } } }, required: ['title', 'subtopics'] } } }, required: ['topics'] }
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify({ contents: [{ parts: [{ text: `Extract 3-8 educational topics and 2-5 subtopics for each. Use only this source text.\n\n${text.slice(0, 90000)}` }] }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema } }) })
      if (!response.ok) throw new Error(`Gemini request failed (${response.status})`)
      const data = await response.json()
      const generated = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('')
      const parsed = JSON.parse(generated)
      return parsed.topics.map((topic, index) => ({ id: `topic-${index + 1}`, title: topic.title, selected: true, sourceElementIds: [], subtopics: topic.subtopics.map((title, subIndex) => ({ id: `topic-${index + 1}-sub-${subIndex + 1}`, title, selected: true })) }))
    },
    async gradeWrittenAnswers(questions, answers) {
      const written = questions.filter(question => question.type === 'written' && answers[question.id]?.trim())
      if (!written.length) return []
      if (!apiKey) return written.map(question => ({ questionId: question.id, similarity: localSimilarity(question, answers[question.id]), feedback: 'Scored with local keyword comparison (AI grading unavailable). Score reflects concept overlap with the question.' }))
      const schema = { type: 'object', properties: { evaluations: { type: 'array', items: { type: 'object', properties: { questionId: { type: 'string' }, similarity: { type: 'number' }, feedback: { type: 'string' } }, required: ['questionId', 'similarity', 'feedback'] } } }, required: ['evaluations'] }
      const prompt = `Evaluate student written answers for conceptual correctness. Do not require exact wording — students write in their own words, not from a textbook. Compare each answer with the question and guidance, award a similarity score from 0 to 100 based on how well the student demonstrates understanding of the concepts, and give brief feedback explaining what was correct or missing. Return one evaluation for every item.\n\n${JSON.stringify(written.map(question => ({ questionId: question.id, question: question.prompt, markingGuidance: question.guidanceHint || question.guidance || 'Use the scientifically correct concepts implied by the question.', studentAnswer: answers[question.id] })))} `
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0.1 } }) })
      if (!response.ok) throw new Error(`Gemini written grading failed (${response.status})`)
      const data = await response.json()
      const generated = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('')
      const parsed = JSON.parse(generated)
      return (parsed.evaluations || []).map(item => ({ ...item, similarity: Math.max(0, Math.min(100, Math.round(Number(item.similarity) || 0))) }))
    },
  }
}
