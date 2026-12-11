// Runs async tasks with at most `concurrency` running at the same time; the rest wait in line.
// Used for AI marking and result emails, so a burst of 500 submissions can't overload
// the AI service, the mail server or this server's memory.
export function createQueue(concurrency) {
  let active = 0
  const waiting = []
  const next = () => {
    if (active >= concurrency || !waiting.length) return
    active += 1
    const { task, resolve, reject } = waiting.shift()
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        active -= 1
        next()
      })
  }
  return {
    run(task) {
      return new Promise((resolve, reject) => {
        waiting.push({ task, resolve, reject })
        next()
      })
    },
    get pending() {
      return waiting.length + active
    },
  }
}
