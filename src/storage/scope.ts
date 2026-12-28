import type { VolumeRight, FileChange } from '../types.js'
// Pass this facade alone to a client that should not see the whole volume.
export function scope(
  fs: import('../fs.js').Volume,
  root: string,
  rights: VolumeRight[] = [],
) {
  if (fs.stat(root).type !== 'directory') throw Error('ENOTDIR')
  const allowed = new Set(rights)
  const check = (op: VolumeRight) => {
    if (!allowed.has(op)) throw Error('EACCES')
  }
  function resolve(path: string) {
    if (
      typeof path !== 'string' ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.includes('\0') ||
      path.split('/').includes('..')
    )
      throw Error('EACCES')
    const parts = path.split('/').filter((p) => p && p !== '.')
    return root.replace(/\/$/, '') + '/' + parts.join('/')
  }
  const access = (op: VolumeRight, path: string) => {
    check(op)
    return resolve(path)
  }
  return Object.freeze({
    get version() {
      return fs.version
    },
    read: (path: string) => fs.read(access('read', path)),
    stat: (path: string) => fs.stat(access('stat', path)),
    list: (path = '') =>
      fs.list(access('list', path)).map((p) => p.slice(p.lastIndexOf('/') + 1)),
    apply(changes: FileChange[], expected?: number) {
      const ops: FileChange[] = []
      for (const change of changes) {
        const { op, path, data, to } = change
        const from = access(op, path)
        if (from === resolve('')) throw Error('EBUSY')
        if (op === 'rename') {
          const target = resolve(to)
          if (target === resolve('')) throw Error('EBUSY')
          ops.push({ op, path: from, to: target })
        } else ops.push({ ...change, path: from })
      }
      return fs.apply(ops, expected)
    },
  })
}
