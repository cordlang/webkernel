import { seal, verify } from './integrity.js'
import { Volume } from '../fs.js'

async function candidate(
  dir: FileSystemDirectoryHandle,
  key: string,
  index: number,
) {
  let file
  try {
    file = await (await dir.getFileHandle(key)).getFile()
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null
    throw e
  }
  try {
    const image = await verify(file, index === 0)
    // Validate paths and quotas before choosing a revision for recovery.
    new Volume().restore(image.changes)
    return { ...image, index, invalid: false as const }
  } catch (e) {
    if (e instanceof DOMException) throw e
    return { invalid: true as const, index }
  }
}

export async function mount(volume: Volume, name: string) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(name))
    throw Error('EINVAL')
  if (
    !globalThis.navigator?.storage?.getDirectory ||
    !navigator.locks ||
    !crypto.subtle
  )
    throw Error('ENOTSUP')
  const dir = await navigator.storage.getDirectory()
  const key = 'cord-' + name + '.wk'
  const keys = [key, key + '.b']
  const locked = <T>(fn: () => Promise<T>) => navigator.locks.request(key, fn)
  async function read() {
    const slots = await Promise.all(
      keys.map((path, i) => candidate(dir, path, i)),
    )
    const valid = slots
      .filter((x) => x !== null && x.invalid === false)
      .sort((a, b) => b.revision - a.revision)
    if (valid.length)
      return { ...valid[0], recovered: slots.some((x) => x?.invalid) }
    if (slots.some(Boolean)) throw Error('EIO')
    return {
      revision: 0,
      token: undefined,
      changes: [],
      index: 1,
      recovered: false,
    }
  }
  const initial = await locked(read)
  volume.restore(initial.changes)
  let { token, revision, index } = initial
  return {
    recovered: initial.recovered,
    save: () =>
      locked(async () => {
        const current = await read()
        if (current.token !== token || current.revision !== revision)
          throw Error('ESTALE')
        const version = volume.version
        const next = 1 - index
        const image = await seal(volume, revision + 1)
        const handle = await dir.getFileHandle(keys[next], { create: true })
        const stream = await handle.createWritable()
        try {
          await stream.write(image.blob)
          await stream.close()
        } catch (e) {
          await stream.abort().catch(() => {})
          throw e
        }
        token = image.token
        index = next
        return { revision: ++revision, version }
      }),
  }
}
