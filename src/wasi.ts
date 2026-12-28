import type { Context, CommandExports, Emit } from './types.js'
import { stringTable } from './wasi/strings.js'
import { descriptors } from './wasi/descriptors.js'

export function streams(input: Uint8Array, emit: Emit, context: Context = {}) {
  let memory: WebAssembly.Memory,
    status = 0
  const view = () => new DataView(memory.buffer)
  const exit = Symbol('exit')
  const args = stringTable(view, context.args ?? [])
  const env = stringTable(view, context.env ?? [])
  return {
    imports: {
      ...descriptors(view, input, emit, context.descriptors, context),
      args_get: args.get,
      args_sizes_get: args.sizes,
      environ_get: env.get,
      environ_sizes_get: env.sizes,
      clock_time_get(id: number, precision: bigint, ptr: number) {
        if (id !== 0 && id !== 1) return 28
        const ms = id === 0 ? Date.now() : performance.now()
        view().setBigUint64(ptr, BigInt(Math.floor(ms * 1e6)), true)
        return 0
      },
      random_get(ptr: number, length: number) {
        const data = new Uint8Array(memory.buffer, ptr, length)
        for (let i = 0; i < data.length; i += 65536)
          crypto.getRandomValues(data.subarray(i, i + 65536))
        return 0
      },
      proc_exit(code: number) {
        status = code
        throw exit
      },
    },
    start(exports: CommandExports) {
      memory = exports.memory
      try {
        exports._start()
      } catch (e) {
        if (e !== exit) throw e
      }
      return status
    },
  }
}
