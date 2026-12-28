import { pack, unpack } from './checkpoint.js'
export async function mount(volume, name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(name))
    throw Error('EINVAL')
  if (!globalThis.navigator?.storage?.getDirectory || !navigator.locks)
    throw Error('ENOTSUP')
  const dir = await navigator.storage.getDirectory()
  const key = 'cord-' + name + '.wk'
  const locked = (fn) => navigator.locks.request(key, fn)
  async function read() {
    try {
      const handle = await dir.getFileHandle(key)
      const file = await handle.getFile()
      if (file.size) return await unpack(file)
    } catch (e) {
      if (e.name !== 'NotFoundError') throw e
    }
    return { revision: 0, changes: [] }
  }
  const initial = await locked(read)
  volume.restore(initial.changes)
  let revision = initial.revision
  return () =>
    locked(async () => {
      if ((await read()).revision !== revision) throw Error('ESTALE')
      const version = volume.version
      const blob = pack(volume, revision + 1)
      const handle = await dir.getFileHandle(key, { create: true })
      const stream = await handle.createWritable()
      try {
        await stream.write(blob)
        await stream.close()
      } catch (e) {
        await stream.abort().catch(() => {})
        throw e
      }
      return { revision: ++revision, version }
    })
}
