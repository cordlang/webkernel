import { RunQueue } from './runtime/queue.js'
import { plan, execute, chunks } from './runtime/pipeline.js'
import { mount } from './storage/opfs.js'
import { guestContext } from './wasi/context.js'
import { WorkerPool } from './runtime/pool.js'
import { Volume } from './fs.js'

const empty = () => new Uint8Array()
const asBytes = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : x)
export class Kernel extends EventTarget {
  fs = new Volume()
  #pool
  #save
  async save() {
    if (!this.#save) throw Error('ENOTSUP')
    return this.#save()
  }
  #core
  #active = new Map()
  #pid = 0
  #queue = new RunQueue(this)
  async run(module, options) {
    return this.#queue.submit(module, options)
  }

  static async boot({ poolSize = 2, storage } = {}) {
    const response = await fetch(new URL('./kernel.wasm', import.meta.url))
    if (!response.ok) throw Error('Run bun run build first')
    const { instance } = await WebAssembly.instantiate(
      await response.arrayBuffer(),
    )
    const kernel = new Kernel()
    kernel.#pool = new WorkerPool(poolSize)
    kernel.#core = instance.exports
    if (storage !== undefined) kernel.#save = await mount(kernel.fs, storage)
    return kernel
  }
  stats() {
    return {
      ...this.#pool.stats(),
      queued: this.#queue.length,
      active: this.#active.size,
    }
  }
  ps() {
    return [...this.#active.keys()]
  }
  kill(pid) {
    return this.#active.get(pid)?.({ code: 137, error: 'ECANCELED' }) ?? false
  }
  close() {
    this.#queue.clear()
    for (const pid of this.ps()) this.kill(pid)
    this.#pool.clear()
  }

  spawn(
    module,
    {
      stdin = '',
      timeout = 3000,
      limit = 65536,
      maxPages = 256,
      args = [],
      env = {},
      files = {},
      signal,
    } = {},
  ) {
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1024)
      throw Error('EINVAL')
    if (signal && !(signal instanceof AbortSignal)) throw Error('EINVAL')
    const input = asBytes(stdin)
    if (
      typeof SharedArrayBuffer !== 'undefined' &&
      (module?.buffer instanceof SharedArrayBuffer ||
        input?.buffer instanceof SharedArrayBuffer)
    )
      throw Error('EINVAL')
    if (!(module instanceof Uint8Array) || !(input instanceof Uint8Array))
      throw Error('EINVAL')
    if (
      !Number.isInteger(timeout) ||
      timeout < 1 ||
      timeout > 60000 ||
      !Number.isInteger(limit) ||
      limit < 0 ||
      limit > 65536
    )
      throw Error('EINVAL')
    if (input.length > 65536 || module.length > 8388608) throw Error('EFBIG')
    const context = guestContext(this.fs, args, env, files)
    const core = this.#core
    if (this.#pid === 0xffffffff) throw Error('EOVERFLOW')
    const pid = ++this.#pid
    let slot = 0
    while (slot < 16 && !core.claim(slot, pid, limit)) slot++
    if (slot === 16) throw Error('EAGAIN')

    let resolve, worker, timer
    const done = new Promise((r) => {
      resolve = r
    })
    const cancel = () => this.kill(pid)
    const started = performance.now()
    const finish = ({ code, error, stdout = empty(), stderr = empty() }) => {
      if (!this.#active.delete(pid)) return false
      signal?.removeEventListener('abort', cancel)
      clearTimeout(timer)
      this.#pool.release(worker, !error)
      const addr = core.reserve(slot, pid, stdout.length + stderr.length)
      if (!addr) {
        code = 126
        error = 'EFBIG'
        stdout = stderr = empty()
      } else {
        const fifo = new Uint8Array(
          core.memory.buffer,
          addr,
          stdout.length + stderr.length,
        )
        fifo.set(stdout)
        fifo.set(stderr, stdout.length)
        core.consume(slot, pid, fifo.length)
      }
      core.release(slot, pid)
      const elapsed = performance.now() - started
      resolve({ pid, code, error, stdout, stderr, elapsed })
      this.dispatchEvent(
        new CustomEvent('exit', { detail: { pid, code, error, elapsed } }),
      )
      return true
    }
    this.#active.set(pid, finish)
    try {
      if (signal?.aborted) {
        cancel()
        return { pid, done, kill: cancel }
      }
      signal?.addEventListener('abort', cancel, { once: true })
      worker = this.#pool.take()
      worker.onmessage = (e) => finish(e.data)
      worker.onmessageerror = worker.onerror = () =>
        finish({ code: 126, error: 'EWORKER' })
      timer = setTimeout(
        () => finish({ code: 124, error: 'ETIMEDOUT' }),
        timeout,
      )
      worker.postMessage({ module, input, limit, maxPages, context })
      this.dispatchEvent(new CustomEvent('spawn', { detail: { pid } }))
    } catch (e) {
      finish({ code: 126, error: e.message })
    }
    return { pid, done, kill: () => this.kill(pid) }
  }

  async pipeline(paths, { stdin = '', out, ...options } = {}) {
    const version = this.fs.version
    const result = await execute(this, plan(this.fs, paths), stdin, options)
    if (result.code === 0 && out !== undefined)
      this.fs.apply([{ op: 'write', path: out, data: result.stdout }], version)
    return result
  }
  stream(paths, source, options = {}) {
    return chunks(this, paths, source, options)
  }
}
