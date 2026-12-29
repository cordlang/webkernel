import type { Job, Result, RunOptions } from '../types.js'
import type { Resources } from './resources.js'
import { footprint, prepare, type Task } from './prepare.js'
import type { Volume } from '../fs.js'

interface Entry {
  task: Task
  size: number
  priority: number
  skipped: number
  since: number
  deadline: number
  timer?: number
  cancel: () => void
  resolve: (result: Promise<Result>) => void
  reject: (err: Error) => void
}
const MAX_BYPASSES = 4

// Scheduling is non-preemptive. A blocked group cannot reserve capacity for itself.
export class RunQueue {
  #pending: Entry[] = []
  #bytes = 0
  #draining = false
  #expired = 0
  #bypasses = 0
  #dispatched = 0
  #resources: Resources
  #start: (task: Task, waitMs: number) => Job
  constructor(
    resources: Resources,
    start: (task: Task, waitMs: number) => Job,
  ) {
    this.#resources = resources
    this.#start = start
  }
  get length() {
    return this.#pending.length
  }
  stats() {
    return {
      bytes: this.#bytes,
      expired: this.#expired,
      bypasses: this.#bypasses,
      dispatched: this.#dispatched,
      oldestMs: this.length ? performance.now() - this.#pending[0].since : 0,
    }
  }
  submit(
    fs: Volume,
    module: Uint8Array,
    options: RunOptions = {},
  ): Promise<Result> {
    const { signal, priority = 1, queueTimeout = 0 } = options
    if (
      options.ipc ||
      !Number.isInteger(priority) ||
      priority < 0 ||
      priority > 3 ||
      !Number.isInteger(queueTimeout) ||
      queueTimeout < 0 ||
      queueTimeout > 60000
    )
      throw Error('EINVAL')
    if (signal?.aborted) throw Error('ECANCELED')
    if (this.#resources.fits(options) && !this.length)
      return this.#start(prepare(fs, module, options), 0).done
    if (this.length >= 64) throw Error('EAGAIN')
    const task = prepare(fs, module, options, true)
    const size = footprint(task)
    if (this.#bytes + size > 16 * 1024 * 1024) throw Error('EAGAIN')
    return new Promise<Result>((resolve, reject) => {
      const since = performance.now()
      const item: Entry = {
        task,
        size,
        priority,
        skipped: 0,
        since,
        deadline: queueTimeout ? since + queueTimeout : Infinity,
        resolve,
        reject,
        cancel: () => this.#cancel(item, 'ECANCELED'),
      }
      this.#pending.push(item)
      this.#bytes += size
      signal?.addEventListener('abort', item.cancel, { once: true })
      if (queueTimeout)
        item.timer = setTimeout(
          () => this.#cancel(item, 'ETIMEDOUT'),
          queueTimeout,
        )
      this.drain()
    })
  }
  clear() {
    while (this.length) this.#remove(0).reject(Error('ECANCELED'))
  }
  #cancel(item: Entry, error: string) {
    const i = this.#pending.indexOf(item)
    if (i < 0) return
    if (error === 'ETIMEDOUT') this.#expired++
    this.#remove(i).reject(Error(error))
    this.drain()
  }
  #remove(i: number) {
    const [item] = this.#pending.splice(i, 1)
    clearTimeout(item.timer)
    item.task.signal?.removeEventListener('abort', item.cancel)
    this.#bytes -= item.size
    return item
  }
  #choose() {
    let best = -1
    for (let i = 0; i < this.length; i++) {
      const item = this.#pending[i]
      if (this.#resources.groupFull(item.task.group)) continue
      if (item.skipped >= MAX_BYPASSES) {
        if (best >= 0) return best
        return this.#resources.fits(item.task) ? i : -1
      }
      if (
        (best < 0 || item.priority > this.#pending[best].priority) &&
        this.#resources.fits(item.task)
      )
        best = i
    }
    return best
  }
  drain() {
    if (this.#draining) return
    this.#draining = true
    try {
      while (this.length) {
        const now = performance.now()
        for (let i = this.length - 1; i >= 0; i--)
          if (this.#pending[i].deadline <= now)
            this.#cancel(this.#pending[i], 'ETIMEDOUT')
        const i = this.#choose()
        if (i < 0) break
        for (let j = 0; j < i; j++) this.#pending[j].skipped++
        if (i > 0) this.#bypasses++
        const entry = this.#remove(i)
        try {
          const job = this.#start(entry.task, now - entry.since)
          this.#dispatched++
          entry.resolve(job.done)
        } catch (e) {
          entry.reject(e instanceof Error ? e : Error('EWORKER'))
        }
      }
    } finally {
      this.#draining = false
    }
  }
}
