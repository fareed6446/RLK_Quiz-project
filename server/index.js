import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { createApiApp } from './app.js'

const port = Number(process.env.PORT || 3001)
if (process.env.NODE_ENV === 'production' && (!process.env.SECRET_KEY || process.env.SECRET_KEY === 'replace-for-production')) {
  console.error('SECRET_KEY must be configured before starting Quizora in production.')
  process.exit(1)
}
const app = await createApiApp(process.env)
const distDirectory = path.resolve('dist')

// Production mode serves the compiled Vite SPA and the API from one origin.
app.use(express.static(distDirectory))
app.use((request, response, next) => {
  if (request.method === 'GET' && !request.path.startsWith('/api') && !request.path.startsWith('/uploads')) {
    return response.sendFile(path.join(distDirectory, 'index.html'))
  }
  return next()
})

const server = app.listen(port, () => console.log(`Quizora API listening on http://localhost:${port}`))
if (process.env.LEARNING_ENABLED !== 'false') {
  const refresh = () => app.locals.refreshLearningEvidence().catch(error => console.error('Learning evidence refresh failed:', error))
  refresh()
  const evidenceTimer = setInterval(refresh, 60 * 60 * 1000)
  evidenceTimer.unref()
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
