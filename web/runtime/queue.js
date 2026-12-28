// FIFO for callers that prefer waiting over spawn's immediate EAGAIN.
// Snapshot mutable input at submission. File capabilities resolve at dispatch.
export class RunQueue {
  #pending = []
  #kernel
  #queuedBytes = 0
  constructor(kernel) {
    this.#kernel = kernel
    kernel.addEventListener('exit', () => this.#drain())
  }
  get length() {
    return this.#pending.length
  }
  submit(module, options = {}) {
    if (options.signal?.aborted) return Promise.reject(Error('ECANCELED'))
    if (!this.length && this.#kernel.ps().length < 16)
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
    }
    return new Promise((resolve, reject) => {
      const item = {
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
      }
      signal?.addEventListener('abort', item.cancel, { once: true })
      this.#pending.push(item)
      this.#queuedBytes += size
    })
  }
  clear() {
    while (this.length) this.#pending[0].cancel()
  }
  #remove(i) {
    const [item] = this.#pending.splice(i, 1)
    item.options.signal?.removeEventListener('abort', item.cancel)
    this.#queuedBytes -= item.size
    return item
  }
  #drain() {
    while (this.length && this.#kernel.ps().length < 16) {
      const item = this.#remove(0)
      try {
        item.resolve(this.#kernel.spawn(item.module, item.options).done)
      } catch (e) {
        item.reject(e)
      }
    }
  }
}
