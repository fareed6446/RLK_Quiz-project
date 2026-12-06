import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { createApiApp } from './app.js'

const port = Number(process.env.PORT || 3001)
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

app.listen(port, () => console.log(`Quizora API listening on http://localhost:${port}`))
