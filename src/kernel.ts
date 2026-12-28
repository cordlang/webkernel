import type {
  BootOptions,
  SpawnOptions,
  PipelineOptions,
  Job,
  Result,
  Exit,
  SignalName,
  Input,
  KernelExports,
  Reply,
  Request,
} from './types.js'
import { Resources } from './runtime/resources.js'
import { mailbox } from './runtime/ipc.js'
import { RunQueue } from './runtime/queue.js'
import { plan, execute, chunks } from './runtime/pipeline.js'
import { mount } from './storage/opfs.js'
import { guestContext } from './wasi/context.js'
import { WorkerPool } from './runtime/pool.js'
import { Volume } from './fs.js'

const empty = () => new Uint8Array()
const asBytes = (x: Input) =>
  typeof x === 'string' ? new TextEncoder().encode(x) : x
export class Kernel extends EventTarget {
  fs = new Volume()
  #resources!: Resources
  #pool!: WorkerPool
  #save?: Awaited<ReturnType<typeof mount>>
  async save() {
    if (!this.#save) throw Error('ENOTSUP')
    return this.#save.save()
  }
  #core!: KernelExports
  #active = new Map<number, (exit: Exit) => boolean>()
  #pid = 0
  #queue = new RunQueue(this)
  async run(module: Uint8Array, options?: SpawnOptions) {
    if (options?.ipc) throw Error('EINVAL')
    return this.#queue.submit(module, options)
  }

  static async boot({ poolSize = 2, storage, limits }: BootOptions = {}) {
    const response = await fetch(new URL('./kernel.wasm', import.meta.url))
    if (!response.ok) throw Error('Run bun run build first')
    const { instance } = await WebAssembly.instantiate(
      await response.arrayBuffer(),
    )
    const kernel = new Kernel()
    kernel.#resources = new Resources(limits)
    kernel.#pool = new WorkerPool(poolSize)
    kernel.#core = instance.exports as KernelExports
    if (storage !== undefined) kernel.#save = await mount(kernel.fs, storage)
    return kernel
  }
  stats() {
    return {
      ...this.#pool.stats(),
      resources: this.#resources.usage(),
      recovered: this.#save?.recovered ?? false,
      queued: this.#queue.length,
      active: this.#active.size,
    }
  }
  ps() {
    return [...this.#active.keys()]
  }
  available(options: SpawnOptions = {}) {
    return this.#resources.fits(options)
  }
  members(group: number) {
    return this.#resources.members(group)
  }
  signal(pid: number, name: SignalName = 'TERM') {
    const code = new Map([
      ['INT', 130],
      ['TERM', 143],
      ['KILL', 137],
    ]).get(name)
    if (!code) throw Error('EINVAL')
    return this.#active.get(pid)?.({ code, error: 'SIG' + name }) ?? false
  }
  signalGroup(group: number, name: SignalName = 'TERM') {
    return this.members(group).filter((pid) => this.signal(pid, name)).length
  }
  kill(pid: number) {
    return this.#active.get(pid)?.({ code: 137, error: 'ECANCELED' }) ?? false
  }
  close() {
    this.#queue.clear()
    for (const pid of this.ps()) this.kill(pid)
    this.#pool.clear()
  }

  spawn(
    module: Uint8Array,
    {
      stdin = '',
      timeout = 3000,
      limit = 65536,
      maxPages = 256,
      args = [],
      env = {},
      files = {},
      directories = {},
      group,
      ipc = false,
      signal,
    }: SpawnOptions = {},
  ): Job {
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
    if (group !== undefined && (!Number.isSafeInteger(group) || group < 1))
      throw Error('EINVAL')
    if (!this.available({ maxPages, limit })) throw Error('EAGAIN')
    if (ipc && input.length) throw Error('EINVAL')
    const context = guestContext(this.fs, args, env, files, directories)
    const channel = ipc ? mailbox() : null
    if (channel) context.channel = channel.buffer
    const core = this.#core
    if (this.#pid === 0xffffffff) throw Error('EOVERFLOW')
    const pid = ++this.#pid
    let slot = 0
    while (slot < 16 && !core.claim(slot, pid, limit)) slot++
    if (slot === 16) throw Error('EAGAIN')

    group ??= pid
    this.#resources.add(pid, group, maxPages, limit)
    let resolve!: (r: Result) => void,
      worker: Worker | undefined,
      timer: number | undefined
    const done = new Promise<Result>((r) => {
      resolve = r
    })
    const cancel = () => this.kill(pid)
    const started = performance.now()
    const finish = ({
      code,
      error,
      stdout = empty(),
      stderr = empty(),
    }: Exit) => {
      if (!this.#active.delete(pid)) return false
      signal?.removeEventListener('abort', cancel)
      clearTimeout(timer)
      channel?.close()
      this.#resources.remove(pid)
      this.#pool.release(worker, !error)
      const addr = core.reserve(slot, pid, stdout.length + stderr.length)
      if (!addr) {
        code = 126
        error = 'EFBIG'
        stdout = stderr = empty()
      } else {
        // The Worker already transferred ownership. Account without copying payloads.
        core.consume(slot, pid, stdout.length + stderr.length)
      }
      core.release(slot, pid)
      const elapsed = performance.now() - started
      resolve({ pid, group, code, error, stdout, stderr, elapsed })
      this.dispatchEvent(
        new CustomEvent('exit', {
          detail: { pid, group, code, error, elapsed },
        }),
      )
      return true
    }
    this.#active.set(pid, finish)
    try {
      if (signal?.aborted) {
        cancel()
        return { pid, group, done, kill: cancel, port: channel?.port }
      }
      signal?.addEventListener('abort', cancel, { once: true })
      worker = this.#pool.take()
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if ('kind' in data) channel?.receive(data)
        else finish(data)
      }
      worker.onmessageerror = worker.onerror = () =>
        finish({ code: 126, error: 'EWORKER' })
      timer = setTimeout(
        () => finish({ code: 124, error: 'ETIMEDOUT' }),
        timeout,
      )
      worker.postMessage({
        module,
        input,
        limit,
        maxPages,
        context,
      } satisfies Request)
      this.dispatchEvent(new CustomEvent('spawn', { detail: { pid, group } }))
    } catch (e) {
      finish({ code: 126, error: e instanceof Error ? e.message : 'EWORKER' })
    }
    return { pid, group, done, kill: cancel, port: channel?.port }
  }

  async pipeline(
    paths: string[],
    { stdin = '', out, ...options }: PipelineOptions = {},
  ) {
    if (options.ipc) throw Error('EINVAL')
    const version = this.fs.version
    const result = await execute(this, plan(this.fs, paths), stdin, options)
    if (result.code === 0 && out !== undefined)
      this.fs.apply([{ op: 'write', path: out, data: result.stdout }], version)
    return result
  }
  stream(
    paths: string[],
    source: Iterable<Input> | AsyncIterable<Input>,
    options: PipelineOptions = {},
  ) {
    return chunks(this, paths, source, options)
  }
}
