import type { Volume } from '../fs.js'
import type { Request, SpawnOptions } from '../types.js'
import { guestContext } from '../wasi/context.js'

const encoder = new TextEncoder()
function bounded(data: Uint8Array, max: number, copy: boolean) {
  if (!(data instanceof Uint8Array) || !(data.buffer instanceof ArrayBuffer))
    throw Error('EINVAL')
  if (data.byteLength > max) throw Error('EFBIG')
  // Structured cloning a subarray would otherwise copy the entire backing store.
  return copy || data.buffer.byteLength !== data.byteLength
    ? new Uint8Array(data)
    : data
}

export function prepare(
  fs: Volume,
  bytes: Uint8Array,
  options: SpawnOptions,
  queued = false,
) {
  const {
    timeout = 3000,
    maxPages = 256,
    limit = 65536,
    signal,
    group,
    ipc = false,
    maxTableElements = 65536,
    freshWorker = false,
    stdin = '',
    args = [],
    env = {},
    files = {},
    directories = {},
  } = options
  if (signal !== undefined && !(signal instanceof AbortSignal))
    throw Error('EINVAL')
  if (
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 60000 ||
    !Number.isInteger(maxTableElements) ||
    maxTableElements < 0 ||
    maxTableElements > 65536 ||
    (group !== undefined && (!Number.isSafeInteger(group) || group < 1)) ||
    typeof ipc !== 'boolean' ||
    typeof freshWorker !== 'boolean'
  )
    throw Error('EINVAL')
  if (typeof stdin === 'string' && stdin.length > 65536) throw Error('EFBIG')
  const input = bounded(
    typeof stdin === 'string' ? encoder.encode(stdin) : stdin,
    65536,
    queued && typeof stdin !== 'string',
  )
  if (ipc && input.length) throw Error('EINVAL')
  const module = bounded(bytes, 8388608, queued)
  const context = guestContext(fs, args, env, files, directories)
  const { allowImports } = options
  if (
    allowImports !== undefined &&
    (!Array.isArray(allowImports) ||
      allowImports.length > 128 ||
      allowImports.some((s) => typeof s !== 'string' || s.length > 100))
  )
    throw Error('EINVAL')
  const request: Request = {
    input,
    module,
    context,
    maxPages,
    limit,
    maxTableElements,
    allowImports: allowImports?.slice(),
  }
  // Volume.read returns private copies. Moving those buffers never detaches
  // the caller's module/input or the volume. Only grant metadata is used at commit.
  const transfer: ArrayBuffer[] = []
  if (queued) {
    transfer.push(module.buffer as ArrayBuffer)
    if (input.length) transfer.push(input.buffer as ArrayBuffer)
  }
  for (const [, data] of context.descriptors ?? []) transfer.push(data.buffer)
  for (const [, dir] of context.mounts ?? [])
    for (const entry of dir.entries.values())
      if (entry.data) transfer.push(entry.data.buffer)
  return {
    request,
    transfer,
    timeout,
    signal,
    group,
    ipc,
    freshWorker,
    maxPages,
    limit,
    version: fs.version,
  }
}
export type Task = ReturnType<typeof prepare>

export function footprint({
  request: { module, input, context, allowImports },
}: Task) {
  let size = module.length + input.length
  for (const name of allowImports ?? []) size += name.length * 2
  for (const arg of [...(context.args ?? []), ...(context.env ?? [])])
    size += arg.length
  for (const [, data] of context.descriptors ?? []) size += data.length
  for (const [, dir] of context.mounts ?? []) {
    size += dir.path.length * 2
    for (const [name, entry] of dir.entries)
      size += name.length * 2 + 64 + (entry.data?.length ?? 0)
  }
  return size
}
