import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { createApiApp } from './server/app.js'

function embeddedApiPlugin(env) {
  let apiAppPromise
  return {
    name: 'quizora-embedded-api',
    configureServer(server) {
      apiAppPromise = apiAppPromise || createApiApp(env)
      server.middlewares.use(async (request, response, next) => {
        const url = request.url || ''
        if (!url.startsWith('/api') && !url.startsWith('/uploads')) {
          return next()
        }
        try {
          const app = await apiAppPromise
          return app(request, response, next)
        } catch (error) {
          return next(error)
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), embeddedApiPlugin(env)],
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      allowedHosts: ['.ngrok-free.dev', '.ngrok-free.app', '.ngrok.io'],
    },
  }
})
