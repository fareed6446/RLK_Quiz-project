// Small activity log. Writes to the console (docker compose logs) and to server/data/app.log,
// which lives on the mounted data folder so it survives container rebuilds.
// The file is rotated to app.log.1 when it passes about 5 MB.
import { appendFile, rename, stat } from 'node:fs/promises'
import path from 'node:path'

const LOG_FILE = path.resolve(process.env.DATA_DIR || 'server/data', 'app.log')
const MAX_BYTES = 5 * 1024 * 1024
let queue = Promise.resolve()

function write(line) {
  queue = queue
    .then(async () => {
      try {
        if ((await stat(LOG_FILE)).size > MAX_BYTES) await rename(LOG_FILE, `${LOG_FILE}.1`)
      } catch {
        // no file yet
      }
      await appendFile(LOG_FILE, `${line}\n`)
    })
    .catch(() => {})
}

export function logEvent(event, details = {}) {
  const parts = Object.entries(details)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${String(value).replace(/\s+/g, ' ')}`)
  const line = `${new Date().toISOString()} ${event} ${parts.join(' ')}`.trim()
  console.log(line)
  write(line)
}
