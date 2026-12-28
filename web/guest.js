import { compile } from './runtime/modules.js'
import { checkMemory } from './runtime/memory.js'
import { streams } from './wasi.js'

self.onmessage = async ({
  data: { module, input, limit, maxPages, context },
}) => {
  let remaining = limit
  const output = [null, new Uint8Array(limit), new Uint8Array(limit)]
  const used = [0, 0, 0]
  function emit(fd, data) {
    if (data.length > remaining) throw Error('EFBIG')
    output[fd].set(data, used[fd])
    used[fd] += data.length
    remaining -= data.length
  }
  try {
    checkMemory(module, maxPages)
    const wasi = streams(input, emit, context)
    const instance = await WebAssembly.instantiate(await compile(module), {
      wasi_snapshot_preview1: wasi.imports,
    })
    const api = instance.exports
    let code = 0
    if (api._start) code = wasi.start(api)
    else {
      new Uint8Array(api.memory.buffer).set(input)
      const length = api.filter(input.length)
      emit(1, new Uint8Array(api.memory.buffer, 0, length))
    }
    const stdout = output[1].slice(0, used[1]),
      stderr = output[2].slice(0, used[2])
    postMessage({ code, stdout, stderr }, [stdout.buffer, stderr.buffer])
  } catch (e) {
    postMessage({ code: 126, error: e.message })
  }
}
