import type { Request, Reply, GuestExports, Bytes } from './types.js'
import { compile } from './runtime/modules.js'
import { checkMemory } from './runtime/memory.js'
import { streams } from './wasi.js'

const host = globalThis as unknown as {
  postMessage: (message: Reply, transfer?: Transferable[]) => void
  onmessage: (event: MessageEvent<Request>) => void
}
host.onmessage = async ({
  data: { module, input, limit, maxPages, context },
}) => {
  let remaining = limit
  const output: Bytes[] = [new Uint8Array(), new Uint8Array(), new Uint8Array()]
  const used = [0, 0, 0]
  function emit(fd: number, data: Uint8Array) {
    if (data.length > remaining) throw Error('EFBIG')
    if (output[fd].length < used[fd] + data.length) {
      const grown = new Uint8Array(
        Math.min(
          limit,
          Math.max(used[fd] + data.length, output[fd].length * 2),
        ),
      )
      grown.set(output[fd])
      output[fd] = grown
    }
    output[fd].set(data, used[fd])
    used[fd] += data.length
    remaining -= data.length
    if (context.channel && data.length)
      host.postMessage({ kind: 'data', fd, data: data.slice() })
  }
  try {
    checkMemory(module, maxPages)
    const wasi = streams(input, emit, context)
    const instance = await WebAssembly.instantiate(await compile(module), {
      wasi_snapshot_preview1: wasi.imports,
    })
    const api = instance.exports as GuestExports
    let code = 0
    if ('_start' in api) code = wasi.start(api)
    else {
      if (context.channel) throw Error('ENOEXEC')
      new Uint8Array(api.memory.buffer).set(input)
      const length = api.filter(input.length)
      emit(1, new Uint8Array(api.memory.buffer, 0, length))
    }
    const stdout = output[1].subarray(0, used[1]),
      stderr = output[2].subarray(0, used[2])
    host.postMessage({ code, stdout, stderr }, [stdout.buffer, stderr.buffer])
  } catch (e) {
    host.postMessage({
      code: 126,
      error: e instanceof Error ? e.message : 'EWORKER',
    })
  }
}
