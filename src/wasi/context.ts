import { pathOf } from '../fs.js'
import type {
  Context,
  DirectoryGrant,
  Mount,
  DirectoryEntry,
  Bytes,
} from '../types.js'
// Map guest descriptor numbers to explicit copies, never expose the volume.
export function guestContext(
  fs: import('../fs.js').Volume,
  args: string[],
  env: Record<string, string>,
  files: Record<number, string>,
  directories: Record<number, DirectoryGrant> = {},
): Context {
  if (
    !Array.isArray(args) ||
    args.length > 256 ||
    Object.keys(env).length > 256
  )
    throw Error('E2BIG')
  const environment = Object.entries(env).map(([key, value]) => {
    if (!key || key.includes('=') || typeof value !== 'string')
      throw Error('EINVAL')
    return key + '=' + value
  })
  let size = 0
  const encode = (value: string) => {
    if (typeof value !== 'string' || value.includes('\0')) throw Error('EINVAL')
    size += value.length + 1
    if (size > 16384) throw Error('E2BIG')
    return new TextEncoder().encode(value + '\0')
  }
  const descriptors: [number, Bytes][] = []
  let total = 0
  for (const [key, path] of Object.entries(files)) {
    const fd = Number(key)
    if (!Number.isInteger(fd) || fd < 3 || fd > 34 || String(fd) !== key)
      throw Error('EBADF')
    total += fs.stat(path).size
    if (total > 1048576) throw Error('EFBIG')
    descriptors.push([fd, fs.read(path)])
  }
  const mounts: Mount[] = []
  const roots = new Map<string, boolean>()
  let count = 0
  for (const [key, { path, rights = [] }] of Object.entries(directories)) {
    const fd = Number(key)
    if (
      !Number.isInteger(fd) ||
      fd < 3 ||
      fd > 34 ||
      String(fd) !== key ||
      Object.hasOwn(files, key)
    )
      throw Error('EBADF')
    if (
      !Array.isArray(rights) ||
      rights.some(
        (r) => !['read', 'list', 'stat', 'write', 'create'].includes(r),
      )
    )
      throw Error('EINVAL')
    if (rights.includes('create') && !rights.includes('write'))
      throw Error('EINVAL')
    const root = pathOf(path)
    const writable = rights.includes('write')
    if (roots.has(root) && (writable || roots.get(root))) throw Error('EINVAL')
    roots.set(root, writable)
    const entries = new Map<string, DirectoryEntry>()
    for (const child of fs.list(path)) {
      if (++count > 4096) throw Error('E2BIG')
      const name = child.slice(child.lastIndexOf('/') + 1)
      const info = fs.stat(child)
      total += new TextEncoder().encode(name).length
      const copy =
        (rights.includes('read') || rights.includes('write')) &&
        info.type === 'file'
      if (copy) total += info.size
      if (total > 1048576) throw Error('EFBIG')
      entries.set(name, { ...info, data: copy ? fs.read(child) : null })
    }
    mounts.push([fd, { path: root, rights: [...rights], entries }])
  }
  return {
    mounts,
    args: args.map(encode),
    env: environment.map(encode),
    descriptors,
  }
}
