import type { Result, SpawnOptions } from '../types.js'
// FIFO for callers that prefer waiting over spawn's immediate EAGAIN.
// Snapshot mutable input at submission. File capabilities resolve at dispatch.
export class RunQueue {
  #pending: {
    module: Uint8Array
    options: SpawnOptions
    size: number
    cancel: () => void
    resolve: (r: Promise<Result>) => void
    reject: (e: unknown) => void
  }[] = []
  #kernel
  #queuedBytes = 0
  constructor(kernel: import('../kernel.js').Kernel) {
    this.#kernel = kernel
    kernel.addEventListener('exit', () => this.#drain())
  }
  get length() {
    return this.#pending.length
  }
  submit(module: Uint8Array, options: SpawnOptions = {}): Promise<Result> {
    if (options.signal?.aborted) return Promise.reject(Error('ECANCELED'))
    const available = this.#kernel.available(options)
    if (!this.length && available)
      return this.#kernel.spawn(module, options).done
    if (!(module instanceof Uint8Array)) throw Error('EINVAL')
    const stdin = options.stdin ?? ''
    if (typeof stdin !== 'string' && !(stdin instanceof Uint8Array))
      throw Error('EINVAL')
    const size = module.length + stdin.length * 2
    if (this.length >= 64 || this.#queuedBytes + size > 16 * 1024 * 1024)
      throw Error('EAGAIN')
    const { signal } = options
    if (signal && !(signal instanceof AbortSignal)) throw Error('EINVAL')
    const snapshot = {
      ...options,
      stdin: typeof stdin === 'string' ? stdin : new Uint8Array(stdin),
      args: [...(options.args ?? [])],
      env: { ...options.env },
      files: { ...options.files },
      directories: structuredClone(options.directories ?? {}),
    }
    return new Promise<Result>((resolve, reject) => {
      const item = {
        cancel: () => {},
        module: new Uint8Array(module),
        options: snapshot,
        resolve,
        reject,
        size,
      }
      item.cancel = () => {
        const i = this.#pending.indexOf(item)
        if (i < 0) return
        this.#remove(i)
        reject(Error('ECANCELED'))
        queueMicrotask(() => this.#drain())
      }
      signal?.addEventListener('abort', item.cancel, { once: true })
      this.#pending.push(item)
      this.#queuedBytes += size
    })
  }
  clear() {
    while (this.length) this.#pending[0].cancel()
  }
  #remove(i: number) {
    const [item] = this.#pending.splice(i, 1)
    item.options.signal?.removeEventListener('abort', item.cancel)
    this.#queuedBytes -= item.size
    return item
  }
  #drain() {
    while (this.length && this.#kernel.available(this.#pending[0].options)) {
      const item = this.#remove(0)
      try {
        item.resolve(this.#kernel.spawn(item.module, item.options).done)
      } catch (e) {
        item.reject(e)
      }
    }
  }
}
