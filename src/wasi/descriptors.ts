import type { View, Emit, Bytes, Context } from '../types.js'
import { directoryCalls } from './directories.js'
import { reader } from '../runtime/ipc.js'
export function descriptors(
  view: View,
  input: Uint8Array,
  emit: Emit,
  files: [number, Bytes][] = [],
  context: Context = {},
) {
  const receive = context.channel ? reader(context.channel) : null
  const open = new Map<number, Uint8Array | null>([
    [0, input],
    [1, null],
    [2, null],
    ...files,
  ])
  const positions = new Map<number, number>()
  const access = directoryCalls(view, open, positions, context.mounts)
  function transfer(
    read: boolean,
    fd: number,
    iov: number,
    count: number,
    result: number,
  ) {
    const source = open.get(fd)
    if (read && !access.canRead(fd)) return 76
    if (source === undefined || read !== (source !== null)) return 8
    if (count < 0 || count > 1024) return 28
    const v = view()
    let total = 0
    for (let i = 0; i < count; i++) {
      const ptr = v.getUint32(iov + i * 8, true)
      const size = v.getUint32(iov + i * 8 + 4, true)
      const buffer = new Uint8Array(v.buffer, ptr, size)
      if (read && fd === 0 && receive && size) {
        const n = receive(buffer, total === 0)
        total += n
        if (n < size) break
      } else if (read) {
        const cursor = positions.get(fd) ?? 0
        const chunk = source!.subarray(cursor, cursor + size)
        buffer.set(chunk)
        positions.set(fd, cursor + chunk.length)
        total += chunk.length
        if (chunk.length < size) break
      } else {
        emit(fd, buffer)
        total += size
      }
    }
    v.setUint32(result, total, true)
    return 0
  }
  return {
    fd_read: (...args: [number, number, number, number]) =>
      transfer(true, ...args),
    fd_write: (...args: [number, number, number, number]) =>
      transfer(false, ...args),
    ...access.calls,
    fd_seek(fd: number, offset: bigint, whence: number, ptr: number) {
      if (!access.canSeek(fd)) return 76
      if (!open.has(fd)) return 8
      if (fd < 3) return 70
      const base = [0, positions.get(fd) ?? 0, open.get(fd)!.length][whence]
      if (base === undefined) return 28
      const pos = BigInt(base) + offset
      if (pos < 0n || pos > 0xffffffffn) return 28
      view().setBigUint64(ptr, pos, true)
      positions.set(fd, Number(pos))
      return 0
    },
    fd_tell(fd: number, ptr: number) {
      if (!access.canTell(fd)) return 76
      if (!open.has(fd)) return 8
      if (fd < 3) return 70
      view().setBigUint64(ptr, BigInt(positions.get(fd) ?? 0), true)
      return 0
    },
  }
}
