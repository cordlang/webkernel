export function plan(fs, paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 64)
    throw Error('EINVAL')
  const modules = new Map()
  return paths.map((path) => {
    if (!modules.has(path)) modules.set(path, fs.read(path))
    return modules.get(path)
  })
}
export async function execute(kernel, modules, stdin, options) {
  let result
  for (const module of modules) {
    result = await kernel.spawn(module, { ...options, stdin }).done
    if (result.code !== 0) return result
    stdin = result.stdout
  }
  return result
}
// Only request another input chunk after the consumer accepts this result.
// For stateless filters: each chunk receives a new instance and fresh descriptors.
export async function* chunks(kernel, paths, source, options) {
  const modules = plan(kernel.fs, paths)
  if (options.out !== undefined) throw Error('EINVAL')
  for await (const input of source) {
    const result = await execute(kernel, modules, input, options)
    yield result
    if (result.code !== 0 || options.signal?.aborted) return
  }
}
