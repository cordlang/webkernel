import type { GuestExports } from '../types.js'

// Resolve own functions only. Re-check each job even on compilation cache hits.
export async function link(
  module: WebAssembly.Module,
  api: WebAssembly.ModuleImports,
  allowImports?: string[],
) {
  const imports: WebAssembly.ModuleImports = Object.create(null)
  for (const entry of WebAssembly.Module.imports(module)) {
    const { name } = entry
    if (
      entry.kind !== 'function' ||
      entry.module !== 'wasi_snapshot_preview1' ||
      !Object.hasOwn(api, name) ||
      typeof api[name] !== 'function' ||
      (allowImports && !allowImports.includes(name))
    )
      throw Error('ENOTCAPABLE')
    imports[name] = api[name]
  }
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: imports,
  })
  const guest = instance.exports
  if (
    typeof guest._start !== 'function' &&
    (typeof guest.filter !== 'function' ||
      !(guest.memory instanceof WebAssembly.Memory))
  )
    throw Error('ENOEXEC')
  return guest as GuestExports
}
