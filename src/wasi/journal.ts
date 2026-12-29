import type { DirectoryEntry, FileOutput, Mount } from '../types.js'
export const maxChanges = 256,
  maxBytes = 1048576
export function validName(name: string) {
  return (
    Boolean(name) &&
    name !== '.' &&
    name !== '..' &&
    name.length <= 4096 &&
    !/[\/\\\0]/.test(name)
  )
}
// Process-local buffers. Multiple descriptors opened on a file share one entry.
export class Journal {
  #dirty = new Set<DirectoryEntry>()
  #bytes = 0
  resize(entry: DirectoryEntry, length: number) {
    if (length < 0 || length > maxBytes) return 27
    const known = this.#dirty.has(entry)
    const total = this.#bytes + length - (known ? entry.size : 0)
    if (total > maxBytes || (!known && this.#dirty.size >= maxChanges))
      return 51
    const previous = entry.data!
    if (length > previous.byteLength) {
      const next = new Uint8Array(
        Math.min(maxBytes, Math.max(length, previous.length * 2)),
      )
      next.set(previous.subarray(0, entry.size))
      entry.data = next
    } else if (length < entry.size) entry.data = previous.slice(0, length)
    entry.size = length
    this.#bytes = total
    this.#dirty.add(entry)
    return 0
  }
  collect(mounts: Mount[] = []) {
    const result: FileOutput[] = []
    if (this.#dirty.size)
      for (const [mount, dir] of mounts)
        for (const [name, entry] of dir.entries)
          if (this.#dirty.has(entry))
            result.push({
              mount,
              name,
              data: entry.data!.subarray(0, entry.size),
            })
    return result
  }
}
