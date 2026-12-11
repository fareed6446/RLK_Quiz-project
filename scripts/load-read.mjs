// Read-only local or staging baseline. Never sends exam submissions.
const base = process.env.LOAD_BASE_URL || 'http://127.0.0.1:3001'
const endpoint = process.env.LOAD_PATH || '/api/learning/public/books'
const concurrency = Number(process.env.LOAD_CONCURRENCY || 20)
const requests = Number(process.env.LOAD_REQUESTS || 200)
if (!/^https?:\/\//.test(base) || !endpoint.startsWith('/') || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 200 || !Number.isInteger(requests) || requests < 1 || requests > 100000) throw new Error('Invalid load settings')

const durations = []
const statuses = {}
let next = 0
async function worker() {
  while (next < requests) {
    next++
    const start = performance.now()
    try {
      const response = await fetch(new URL(endpoint, base), { signal: AbortSignal.timeout(10000) })
      await response.arrayBuffer()
      statuses[response.status] = (statuses[response.status] || 0) + 1
    } catch (error) { statuses[error.name] = (statuses[error.name] || 0) + 1 }
    durations.push(performance.now() - start)
  }
}
const started = performance.now()
await Promise.all(Array.from({ length: Math.min(concurrency, requests) }, worker))
durations.sort((a, b) => a - b)
const result = { url: new URL(endpoint, base).toString(), concurrency, requests, elapsedMs: Math.round(performance.now() - started), p50Ms: Math.round(durations[Math.ceil(requests * .5) - 1]), p95Ms: Math.round(durations[Math.ceil(requests * .95) - 1]), statuses }
console.log(JSON.stringify(result, null, 2))
if (Object.keys(statuses).some(status => status !== '200')) process.exitCode = 1
