import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { createApiApp } from './app.js'
import { flushDatabase, pruneVerificationChallenges, watchDatabaseFile } from './store.js'

const port = Number(process.env.PORT || 3001)
if (process.env.NODE_ENV === 'production' && (!process.env.SECRET_KEY || process.env.SECRET_KEY === 'replace-for-production')) {
  console.error('SECRET_KEY must be configured before starting Quizora in production.')
  process.exit(1)
}
const app = await createApiApp(process.env)
const distDirectory = path.resolve('dist')

// Production mode serves the compiled Vite SPA and the API from one origin.
// Browser caching: files in /assets have a content hash in their name (a new build = a new name),
// so browsers may keep them for a year. index.html must always be re-checked so students get the newest build.
app.use(
  '/assets',
  express.static(path.join(distDirectory, 'assets'), { immutable: true, maxAge: '365d', fallthrough: false }),
)
app.use(
  express.static(distDirectory, {
    maxAge: '1d',
    setHeaders: (response, filePath) => {
      if (filePath.endsWith('.html')) response.setHeader('Cache-Control', 'no-cache')
    },
  }),
)
app.use((request, response, next) => {
  if (request.method === 'GET' && !request.path.startsWith('/api') && !request.path.startsWith('/uploads')) {
    response.setHeader('Cache-Control', 'no-cache')
    return response.sendFile(path.join(distDirectory, 'index.html'))
  }
  return next()
})

const server = app.listen(port, () => console.log(`Quizora API listening on http://localhost:${port}`))
// Keep connections open a little longer than Caddy's, so reused connections aren't cut mid-request.
server.keepAliveTimeout = 65_000
server.headersTimeout = 66_000

watchDatabaseFile()
// Old verification codes are cleaned up every 5 minutes.
setInterval(() => pruneVerificationChallenges().catch(() => {}), 5 * 60 * 1000).unref()

// On `docker stop` / restart: stop taking requests, write any unsaved changes, then exit.
let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    server.close()
    setTimeout(() => process.exit(0), 8000).unref()
    try {
      await flushDatabase()
    } finally {
      process.exit(0)
    }
  })
}
