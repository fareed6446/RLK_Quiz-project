const STOP_WORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'among', 'because', 'before',
  'being', 'below', 'between', 'could', 'during', 'every', 'first', 'found',
  'their', 'there', 'these', 'thing', 'think', 'those', 'through', 'under',
  'using', 'where', 'which', 'while', 'would', 'should', 'explain', 'define',
  'describe', 'question', 'answer', 'concept', 'within', 'without',
])

const BLOOM_MARKS = {
  Remember: { difficulty: 'Easy', marks: 1 },
  Understand: { difficulty: 'Easy', marks: 1 },
  Apply: { difficulty: 'Medium', marks: 2 },
  Analyze: { difficulty: 'Hard', marks: 3 },
  Evaluate: { difficulty: 'Hard', marks: 3 },
  Create: { difficulty: 'Expert', marks: 4 },
}

function tokenize(text) {
  return (String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) || []).filter(
    word => !STOP_WORDS.has(word),
  )
}

function localConceptGrade(question, studentAnswer) {
  const answer = String(studentAnswer || '').trim()
  const reference = question.referenceAnswer || question.guidanceHint || question.guidance || ''
  const keyConcepts = Array.isArray(question.keyConcepts) ? question.keyConcepts : []
  if (!answer) {
    return {
      questionId: question.id,
      similarity: 0,
      matchedConcepts: [],
      missingConcepts: keyConcepts,
      referenceAnswer: reference,
      feedback: 'No answer was submitted for this question.',
    }
  }

  const refTokens = new Set(tokenize(`${reference} ${keyConcepts.join(' ')} ${question.prompt}`))
  const ansTokens = new Set(tokenize(answer))
  if (!ansTokens.size || !refTokens.size) {
    return {
      questionId: question.id,
      similarity: 0,
      matchedConcepts: [],
      missingConcepts: keyConcepts,
      referenceAnswer: reference,
      feedback: 'Your answer did not contain recognizable key concepts from the expected answer.',
    }
  }

  const matchedTokens = [...refTokens].filter(word => ansTokens.has(word))
  const ratio = matchedTokens.length / Math.max(Math.min(refTokens.size, 18), 1)
  const similarity = Math.max(10, Math.min(95, Math.round(ratio * 100)))

  const matchedConcepts = []
  const missingConcepts = []
  for (const concept of keyConcepts) {
    const cTokens = tokenize(concept)
    const hit = cTokens.some(t => ansTokens.has(t))
    if (hit) matchedConcepts.push(concept)
    else missingConcepts.push(concept)
  }

  return {
    questionId: question.id,
    similarity,
    matchedConcepts,
    missingConcepts,
    referenceAnswer: reference,
    feedback: `Local keyword analysis found ${similarity}% concept overlap with the reference answer (AI service unavailable).`,
  }
}

async function callGeminiJson({ apiKey, model, prompt, schema, temperature = 0.2, timeoutMs = 45000 }) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
          temperature,
        },
      }),
    },
  )

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`Gemini request failed (${response.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`)
  }

  const data = await response.json()
  const generated = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('')
  if (!generated) throw new Error('Gemini returned an empty response.')
  return JSON.parse(generated)
}

export function createGeminiService(apiKey, model = 'gemini-3.1-flash-lite') {
  return {
    configured: Boolean(apiKey),
    model,

    async testConnection() {
      if (!apiKey) throw new Error('No Gemini API key is configured.')
      const schema = {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      }
      await callGeminiJson({
        apiKey,
        model,
        prompt: 'Respond with {"ok": true}.',
        schema,
        temperature: 0,
        timeoutMs: 15000,
      })
      return { ok: true, model }
    },

    async extractTopics(text, fileName = 'Study Material') {
      if (!apiKey) return []
      const schema = {
        type: 'object',
        properties: {
          topics: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                subtopics: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'subtopics'],
            },
          },
        },
        required: ['topics'],
      }
      const prompt = `Analyze this study material named "${fileName}". Extract 3 to 8 concise educational topics, each with 2 to 5 specific subtopics. Use only concepts that actually appear in the text.\n\nSOURCE TEXT:\n${String(text || '').slice(0, 45000)}`
      const parsed = await callGeminiJson({ apiKey, model, prompt, schema, temperature: 0.15 })
      if (!Array.isArray(parsed.topics) || !parsed.topics.length) {
        throw new Error('Gemini did not return any topics.')
      }
      return parsed.topics.map((topic, index) => ({
        id: `topic-${index}`,
        title: topic.title,
        selected: true,
        sourceElementIds: [],
        subtopics: (topic.subtopics || []).map((title, subIndex) => ({
          id: `topic-${index}-sub-${subIndex}`,
          title,
          selected: true,
        })),
      }))
    },

    async generateQuiz({ title, topics, text, questionPlan = {}, level = 'advanced', levelMix = { easy: 30, medium: 30, hard: 40 }, mcqMarks, writtenMarks }) {
      if (!apiKey) throw new Error('Gemini API key is not configured.')
      const selectedTopics = (topics || []).filter(t => t.selected)
      if (!selectedTopics.length) throw new Error('Select at least one topic before generating questions.')

      const planLines = selectedTopics.map(t => {
        const subs = (t.subtopics || []).filter(s => s.selected).map(s => s.title)
        const mcq = Math.max(0, Number(questionPlan[t.id]?.mcq ?? 3))
        const written = Math.max(0, Number(questionPlan[t.id]?.written ?? 1))
        return `- Topic "${t.title}" (subtopics: ${subs.join(', ') || t.title}): generate EXACTLY ${mcq} MCQ(s) and EXACTLY ${written} short-answer written concept question(s).`
      })

      const totalExpected = selectedTopics.reduce((sum, t) => {
        return sum + Math.max(0, Number(questionPlan[t.id]?.mcq ?? 3)) + Math.max(0, Number(questionPlan[t.id]?.written ?? 1))
      }, 0)
      if (totalExpected === 0) throw new Error('Set at least 1 question in the question plan.')

      const mixTotal = Math.max(
        1,
        Number(levelMix?.easy || 0) + Number(levelMix?.medium || 0) + Number(levelMix?.hard || 0),
      )
      const easyPct = Math.round((Number(levelMix?.easy || 0) / mixTotal) * 100)
      const mediumPct = Math.round((Number(levelMix?.medium || 0) / mixTotal) * 100)
      const hardPct = Math.max(0, 100 - easyPct - mediumPct)
      const hardCount = Math.round((hardPct / 100) * totalExpected)
      const mediumCount = Math.round((mediumPct / 100) * totalExpected)
      const easyCount = Math.max(0, totalExpected - hardCount - mediumCount)

      const rigor =
        level === 'standard'
          ? 'Difficulty profile — STANDARD: Focus on clear conceptual understanding, definitions, units, and direct recall/comprehension (Bloom Remember & Understand).'
          : level === 'mixed'
            ? `Difficulty profile — MIXED (${easyPct}% Basic, ${mediumPct}% Mid-level, ${hardPct}% Advanced): Across the ${totalExpected} total questions, generate approximately ${easyCount} Basic/Easy questions (Bloom Remember/Understand: definitions, units, direct facts), ${mediumCount} Mid-level/Medium questions (Bloom Apply: standard calculations and practical examples), and ${hardCount} Advanced/Hard questions (Bloom Analyze/Evaluate: multi-step reasoning, comparisons, and deeper analysis).`
            : 'Difficulty profile — ADVANCED: Focus on rigorous exam-level reasoning, real-world application, calculations/laws where present, and conceptual analysis (Bloom Apply, Analyze, Evaluate).'

      const schema = {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                topic: { type: 'string' },
                type: { type: 'string', enum: ['mcq', 'written'] },
                bloom: { type: 'string', enum: ['Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate'] },
                prompt: { type: 'string' },
                options: { type: 'array', items: { type: 'string' } },
                correct: { type: 'string' },
                explanation: { type: 'string' },
                referenceAnswer: { type: 'string' },
                keyConcepts: { type: 'array', items: { type: 'string' } },
              },
              required: ['topic', 'type', 'bloom', 'prompt'],
            },
          },
        },
        required: ['questions'],
      }

      const prompt = `You are an expert subject educator creating a professional assessment titled "${title || 'Assessment'}" strictly from the provided study material.

${rigor}

Required distribution:
${planLines.join('\n')}

Rules for EVERY MCQ ("type": "mcq"):
1. Must test real facts, formulas, definitions, laws, or problem-solving from the SOURCE TEXT — never generic meta-questions about topic names.
2. Provide exactly 4 plausible, distinct options in "options", similar in length and style. Never use "All of the above" or "None of the above".
3. "correct" MUST match one of the 4 strings in "options" verbatim.
4. Provide a concise 1-2 sentence "explanation" grounded in the material.
5. Set "referenceAnswer" to "" and "keyConcepts" to [].

Rules for EVERY Written Concept Question ("type": "written"):
1. Ask a clear conceptual or short-explanation question grounded in the SOURCE TEXT (students will answer in their own words).
2. Provide "referenceAnswer": the complete, accurate textbook/model answer (2-4 sentences) derived directly from the SOURCE TEXT.
3. Provide "keyConcepts": 2 to 4 essential concepts or facts that a student answer should include to earn 100% similarity.
4. Set "options" to [] and "correct" to "".

Do not duplicate questions. Base everything strictly on the SOURCE TEXT below.

SOURCE TEXT:
${String(text || '').slice(0, 40000)}`

      const parsed = await callGeminiJson({ apiKey, model, prompt, schema, temperature: 0.25, timeoutMs: 60000 })
      if (!Array.isArray(parsed.questions) || !parsed.questions.length) {
        throw new Error('Gemini did not return any questions.')
      }

      return parsed.questions.map((q, index) => {
        const meta = BLOOM_MARKS[q.bloom] || { difficulty: 'Medium', marks: 2 }
        if (q.type === 'written') {
          const referenceAnswer = String(q.referenceAnswer || q.explanation || '').trim()
          const keyConcepts = Array.isArray(q.keyConcepts) ? q.keyConcepts.filter(Boolean) : []
          return {
            id: `ai-written-${index + 1}`,
            type: 'written',
            topic: q.topic || selectedTopics[0]?.title || 'General',
            bloom: q.bloom || 'Understand',
            difficulty: meta.difficulty,
            marks: Math.max(1, Number(writtenMarks ?? Math.max(3, meta.marks + 1))),
            prompt: q.prompt,
            referenceAnswer,
            keyConcepts,
            guidanceHint: referenceAnswer
              ? `Expected answer: ${referenceAnswer}`
              : 'Evaluated by AI on conceptual similarity to the study material.',
            correct: null,
          }
        }

        const options = Array.isArray(q.options) && q.options.length >= 2
          ? q.options.slice(0, 4)
          : ['Option A', 'Option B', 'Option C', 'Option D']
        const matchedCorrect =
          options.find(opt => opt === q.correct) ||
          options.find(opt => opt.trim().toLowerCase() === String(q.correct || '').trim().toLowerCase()) ||
          options[0]

        return {
          id: `ai-mcq-${index + 1}`,
          type: 'mcq',
          topic: q.topic || selectedTopics[0]?.title || 'General',
          bloom: q.bloom || 'Understand',
          difficulty: meta.difficulty,
          marks: Math.max(1, Number(mcqMarks ?? meta.marks)),
          prompt: q.prompt,
          options,
          correct: matchedCorrect,
          explanation: q.explanation || '',
        }
      })
    },

    async gradeWrittenAnswers(questions, answers) {
      const written = (questions || []).filter(question => question.type === 'written')
      if (!written.length) return []

      const nonEmpty = written.filter(question => String(answers?.[question.id] || '').trim())
      const emptyGrades = written
        .filter(question => !String(answers?.[question.id] || '').trim())
        .map(question => localConceptGrade(question, ''))

      if (!nonEmpty.length) return emptyGrades

      if (!apiKey) {
        return written.map(question => localConceptGrade(question, answers?.[question.id]))
      }

      const schema = {
        type: 'object',
        properties: {
          evaluations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                questionId: { type: 'string' },
                similarity: { type: 'number' },
                matchedConcepts: { type: 'array', items: { type: 'string' } },
                missingConcepts: { type: 'array', items: { type: 'string' } },
                feedback: { type: 'string' },
              },
              required: ['questionId', 'similarity', 'matchedConcepts', 'missingConcepts', 'feedback'],
            },
          },
        },
        required: ['evaluations'],
      }

      const itemsPayload = nonEmpty.map(question => ({
        questionId: question.id,
        question: question.prompt,
        correctReferenceAnswer: question.referenceAnswer || question.guidanceHint || question.guidance || '',
        keyConcepts: question.keyConcepts || [],
        studentAnswer: answers[question.id],
      }))

      const prompt = `You are an expert academic grader evaluating written student responses.
Students write concepts in their own words rather than memorizing exact textbook sentences.
Compare each student's answer conceptually against the question, the Correct Reference Answer, and the Key Concepts.

Scoring guidelines for "similarity" (0 to 100):
- 85-100: Expresses the core concept(s) accurately and completely in their own words.
- 60-84: Captures the main idea accurately, with minor details missing or slightly imprecise phrasing.
- 30-59: Shows partial understanding, missing important concepts or mixing up terms.
- 0-29: Incorrect, irrelevant, or contradicts the reference answer.

For each item, return:
- "questionId": exact ID from input
- "similarity": integer 0-100
- "matchedConcepts": short phrases for concepts the student explained correctly
- "missingConcepts": short phrases for key concepts from the reference answer that were omitted or incorrect
- "feedback": 1-2 clear, constructive sentences explaining the similarity percentage.

Items to evaluate:
${JSON.stringify(itemsPayload)}`

      const parsed = await callGeminiJson({ apiKey, model, prompt, schema, temperature: 0.1 })
      const byId = new Map((parsed.evaluations || []).map(ev => [ev.questionId, ev]))

      return written.map(question => {
        if (!String(answers?.[question.id] || '').trim()) {
          return localConceptGrade(question, '')
        }
        const ev = byId.get(question.id)
        if (!ev) return localConceptGrade(question, answers[question.id])
        return {
          questionId: question.id,
          similarity: Math.max(0, Math.min(100, Math.round(Number(ev.similarity) || 0))),
          matchedConcepts: Array.isArray(ev.matchedConcepts) ? ev.matchedConcepts : [],
          missingConcepts: Array.isArray(ev.missingConcepts) ? ev.missingConcepts : [],
          referenceAnswer: question.referenceAnswer || '',
          feedback: ev.feedback || 'Evaluated by AI concept analyzer.',
        }
      })
    },
  }
}

export async function evaluateQuizAttempt({ questions = [], answers = {}, geminiService }) {
  const mcqs = questions.filter(q => q.type === 'mcq')
  const written = questions.filter(q => q.type === 'written')
  const mcqCorrect = mcqs.filter(q => answers?.[q.id] === q.correct).length

  let writtenGrading = []
  if (written.length) {
    try {
      writtenGrading = await geminiService.gradeWrittenAnswers(questions, answers)
    } catch {
      writtenGrading = written.map(q => localConceptGrade(q, answers?.[q.id]))
    }
  }

  const gradeById = new Map(writtenGrading.map(item => [item.questionId, item]))
  let earnedMarks = 0
  let totalMarks = 0

  for (const q of mcqs) {
    const m = Number(q.marks) || 1
    totalMarks += m
    if (answers?.[q.id] === q.correct) earnedMarks += m
  }

  for (const q of written) {
    const m = Number(q.marks) || 3
    totalMarks += m
    const sim = gradeById.get(q.id)?.similarity ?? 0
    earnedMarks += (sim / 100) * m
  }

  const writtenScore = writtenGrading.length
    ? Math.round(writtenGrading.reduce((sum, item) => sum + item.similarity, 0) / writtenGrading.length)
    : null
  const score = totalMarks > 0 ? Math.round((earnedMarks / totalMarks) * 100) : 0
  const feedbackParts = []
  if (mcqs.length) feedbackParts.push(`MCQs: ${mcqCorrect}/${mcqs.length} correct`)
  if (writtenGrading.length) feedbackParts.push(`Written concept match: ${writtenScore}%`)

  return {
    score,
    earnedMarks: Math.round(earnedMarks * 10) / 10,
    totalMarks,
    mcqCorrect,
    mcqTotal: mcqs.length,
    writtenScore,
    writtenGrading,
    feedback: feedbackParts.join(' · ') || 'Assessment graded',
    status: 'graded',
  }
}
