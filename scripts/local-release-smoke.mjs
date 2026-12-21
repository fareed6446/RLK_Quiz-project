// Production-mode route rehearsal against disposable data. Requires `npm run build` first.
import { spawn } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'

await stat('dist/index.html')
const root = await mkdtemp(path.join(os.tmpdir(), 'rlkg-release-smoke-'))
async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  await once(server, 'close')
  return port
}

async function check(enabled) {
  const port = await freePort()
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), SECRET_KEY: 'disposable-local-release-smoke-secret', LEARNING_ENABLED: String(enabled), DATABASE_PATH: path.join(root, 'quizora.db'), STORAGE_PATH: path.join(root, 'uploads') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const base = `http://127.0.0.1:${port}`
  try {
    let ready = false
    for (let attempt = 0; attempt < 50; attempt++) {
      if (child.exitCode !== null) throw new Error(`Server exited: ${output}`)
      try { const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) }); if (response.ok) { ready = true; break } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (!ready) throw new Error(`Production-mode server did not become ready: ${output}`)
    const health = await (await fetch(`${base}/api/health`)).json()
    if (health.learningEnabled !== enabled) throw new Error('Learning feature flag mismatch')
    const learning = await fetch(`${base}/api/learning/public/books`)
    if (learning.status !== (enabled ? 200 : 404)) throw new Error(`Learning route returned ${learning.status}`)
    const exam = await fetch(`${base}/join/smoke-test`)
    if (exam.status !== 200 || !(await exam.text()).includes('<div id="root">')) throw new Error('Exam join SPA route unavailable')
    const site = await fetch(`${base}/learning`)
    if (site.status !== 200 || !(await site.text()).includes('<div id="root">')) throw new Error('Learning SPA route unavailable')
    for (const route of ['/study/library', '/study/books/smoke/topics/lesson', '/admin/learning/books', '/admin/learning/books/smoke/edit']) {
      const page = await fetch(`${base}${route}`)
      if (page.status !== 200 || !(await page.text()).includes('<div id="root">')) throw new Error(`Learning deep link unavailable: ${route}`)
    }
    return { learningEnabled: enabled, health: 200, publicLearning: learning.status, examJoin: exam.status, learningPage: site.status, authenticatedSpaLinks: 4 }
  } finally {
    child.kill()
    if (child.exitCode === null) await once(child, 'exit')
  }
}

try { console.log(JSON.stringify([await check(true), await check(false)], null, 2)) }
finally { await rm(root, { recursive: true, force: true }) }
