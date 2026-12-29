// Cache workers only after a normal reply. Traps, timeout and kill discard them.
export class WorkerPool {
  #idle: Worker[] = []
  #capacity
  created = 0
  reused = 0
  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > 16)
      throw Error('EINVAL')
    this.#capacity = capacity
  }
  take(fresh = false) {
    const worker = fresh ? undefined : this.#idle.pop()
    if (worker) {
      this.reused++
      return worker
    }
    this.created++
    return new Worker(new URL('../guest.js', import.meta.url), {
      type: 'module',
    })
  }
  release(worker: Worker | undefined, healthy: boolean) {
    if (!worker) return
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    if (!healthy || this.#idle.length >= this.#capacity) worker.terminate()
    else this.#idle.push(worker)
  }
  clear() {
    for (const worker of this.#idle.splice(0)) worker.terminate()
  }
  stats() {
    return {
      created: this.created,
      reused: this.reused,
      idle: this.#idle.length,
    }
  }
}
