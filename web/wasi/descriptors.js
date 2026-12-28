export function descriptors(view, input, emit, files = []) {
  const open = new Map([[0, input], [1, null], [2, null], ...files])
  const positions = new Map()
  function transfer(read, fd, iov, count, result) {
    const source = open.get(fd)
    if (source === undefined || read !== (source !== null)) return 8
    if (count < 0 || count > 1024) return 28
    const v = view()
    let total = 0
    for (let i = 0; i < count; i++) {
      const ptr = v.getUint32(iov + i * 8, true)
      const size = v.getUint32(iov + i * 8 + 4, true)
      const buffer = new Uint8Array(v.buffer, ptr, size)
      if (read) {
        const cursor = positions.get(fd) ?? 0
        const chunk = source.subarray(cursor, cursor + size)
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
    fd_read: (...args) => transfer(true, ...args),
    fd_write: (...args) => transfer(false, ...args),
    fd_close: (fd) => (open.delete(fd) ? 0 : 8),
    fd_seek(fd, offset, whence, ptr) {
      if (!open.has(fd)) return 8
      if (fd < 3) return 70
      const base = [0, positions.get(fd) ?? 0, open.get(fd).length][whence]
      if (base === undefined) return 28
      const pos = BigInt(base) + offset
      if (pos < 0n || pos > 0xffffffffn) return 28
      view().setBigUint64(ptr, pos, true)
      positions.set(fd, Number(pos))
      return 0
    },
    fd_tell(fd, ptr) {
      if (!open.has(fd)) return 8
      if (fd < 3) return 70
      view().setBigUint64(ptr, BigInt(positions.get(fd) ?? 0), true)
      return 0
    },
  }
}
