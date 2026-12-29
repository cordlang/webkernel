import type { Kernel } from '../kernel.js'
import type { Input, RunOptions } from '../types.js'

export type RunnerPolicy = Omit<
  RunOptions,
  'stdin' | 'ipc' | 'signal' | 'args' | 'group' | 'freshWorker'
> & {
  group: number
  programs: Record<string, Uint8Array>
  maxPending?: number
}
interface Invocation {
  stdin?: Input
  args?: string[]
  signal?: AbortSignal
}

// A host-defined tool list, never a reference to Kernel, Volume or a raw spawn API.
export function runner(kernel: Kernel, policy: RunnerPolicy) {
  const {
    programs,
    maxPending = 8,
    group,
    allowImports = [],
    files = {},
    directories = {},
    env = {},
    limit,
    maxPages,
    maxTableElements,
    priority,
    queueTimeout,
    timeout,
  } = policy
  if (
    !Number.isInteger(maxPending) ||
    maxPending < 1 ||
    maxPending > 64 ||
    !Number.isSafeInteger(group) ||
    group < 1
  )
    throw Error('EINVAL')
  const tools = new Map<string, Uint8Array>()
  let total = 0
  for (const [name, bytes] of Object.entries(programs)) {
    if (
      !name ||
      !(bytes instanceof Uint8Array) ||
      !(bytes.buffer instanceof ArrayBuffer)
    )
      throw Error('EINVAL')
    total += bytes.length
    if (bytes.length > 8388608 || total > 16777216 || tools.size === 64)
      throw Error('EFBIG')
    tools.set(name, new Uint8Array(bytes))
  }
  const options = structuredClone({
    group,
    allowImports,
    files,
    directories,
    env,
    limit,
    maxPages,
    maxTableElements,
    priority,
    queueTimeout,
    timeout,
  })
  const lifetime = new AbortController()
  let pending = 0
  const client = Object.freeze({
    async run(name: string, { stdin, args, signal }: Invocation = {}) {
      if (lifetime.signal.aborted) throw Error('ECANCELED')
      const program = tools.get(name)
      if (!program) throw Error('EACCES')
      if (pending >= maxPending) throw Error('EAGAIN')
      pending++
      try {
        return await kernel.run(program, {
          ...options,
          freshWorker: true,
          stdin,
          args,
          signal: signal
            ? AbortSignal.any([signal, lifetime.signal])
            : lifetime.signal,
        })
      } finally {
        pending--
      }
    },
  })
  return Object.freeze({
    client,
    revoke() {
      lifetime.abort()
      tools.clear()
    },
  })
}
