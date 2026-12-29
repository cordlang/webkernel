import type { Input, PipelineOptions } from '../types.js'
export function plan(fs: import('../fs.js').Volume, paths: string[]) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 64)
    throw Error('EINVAL')
  const modules = new Map<string, Uint8Array>()
  return paths.map((path) => {
    if (!modules.has(path)) modules.set(path, fs.read(path))
    return modules.get(path)!
  })
}
export async function execute(
  kernel: import('../kernel.js').Kernel,
  modules: Uint8Array[],
  stdin: Input,
  options: PipelineOptions,
) {
  if (
    Object.values(options.directories ?? {}).some((dir) =>
      dir.rights.includes('write'),
    )
  )
    throw Error('EINVAL')
  let result
  for (const module of modules) {
    result = await kernel.run(module, { ...options, stdin })
    if (result.code !== 0) return result
    stdin = result.stdout
  }
  return result!
}
// Only request another input chunk after the consumer accepts this result.
// For stateless filters: each chunk receives a new instance and fresh descriptors.
export async function* chunks(
  kernel: import('../kernel.js').Kernel,
  paths: string[],
  source: Iterable<Input> | AsyncIterable<Input>,
  options: PipelineOptions,
) {
  if (options.ipc) throw Error('EINVAL')
  const modules = plan(kernel.fs, paths)
  if (options.out !== undefined) throw Error('EINVAL')
  for await (const input of source) {
    const result = await execute(kernel, modules, input, options)
    yield result
    if (result.code !== 0 || options.signal?.aborted) return
  }
}
