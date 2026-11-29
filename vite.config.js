import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

function geminiAnalysisPlugin(key, model = 'gemini-3.1-flash-lite') {
  return {
    name: 'gemini-document-analysis',
    configureServer(server) {
      server.middlewares.use('/api/analyze-document', async (request, response) => {
        if (request.method !== 'POST') { response.statusCode = 405; response.end(); return }
        if (!key) { response.statusCode = 503; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ message: 'Gemini is not configured. Add GEMINI_API_KEY to .env.local and restart the server.' })); return }
        let raw = ''
        for await (const chunk of request) raw += chunk
        try {
          const { fileName, text } = JSON.parse(raw)
          const schema = { type: 'object', properties: { topics: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, subtopics: { type: 'array', items: { type: 'string' } } }, required: ['title', 'subtopics'] } } }, required: ['topics'] }
          const prompt = `Analyze this study material named ${fileName}. Return 3 to 8 concise learning topics. Each topic needs 2 to 5 specific subtopics. Use only concepts that appear in the material.\n\n${text}`
          const gemini = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema } }),
          })
          if (!gemini.ok) throw new Error(`Gemini request failed (${gemini.status})`)
          const result = await gemini.json()
          const textResponse = result.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('')
          const analysis = JSON.parse(textResponse)
          if (!Array.isArray(analysis.topics) || !analysis.topics.length) throw new Error('Gemini did not return topics.')
          response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(analysis))
        } catch (error) {
          response.statusCode = 502; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ message: error.message || 'Gemini analysis failed.' }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
  plugins: [react(), geminiAnalysisPlugin(env.GEMINI_API_KEY || env.GOOGLE_API_KEY, env.GEMINI_MODEL || 'gemini-3.1-flash-lite')],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: ['.ngrok-free.dev'],
    proxy: { '/api': 'http://localhost:3001' },
  },
  }
})
