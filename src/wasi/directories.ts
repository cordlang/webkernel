import type { View, Mount } from '../types.js'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const READ = 2n,
  SEEK = 4n,
  TELL = 32n,
  OPEN = 8192n,
  LIST = 16384n,
  PATH_STAT = 262144n,
  STAT = 2097152n
const allRead = READ | SEEK | TELL | STAT
function stat(v: DataView, ptr: number, type: number, size: number) {
  new Uint8Array(v.buffer, ptr, 64).fill(0)
  v.setUint8(ptr + 16, type)
  v.setBigUint64(ptr + 24, 1n, true)
  v.setBigUint64(ptr + 32, BigInt(size), true)
  return 0
}
function child(view: View, dir: Mount[1], ptr: number, len: number) {
  const name = decoder.decode(new Uint8Array(view().buffer, ptr, len))
  if (!name || name === '.' || name === '..' || /[\/\\\0]/.test(name))
    return null
  return dir.entries.get(name)
}
export function directoryCalls(
  view: View,
  open: Map<number, Uint8Array | null>,
  positions: Map<number, number>,
  mounts: Mount[] = [],
) {
  const dirs = new Map(mounts)
  const grants = new Map<number, bigint>()
  const allowed = (fd: number, right: bigint) =>
    !grants.has(fd) || Boolean(grants.get(fd)! & right)
  const calls = {
    fd_close(fd: number) {
      grants.delete(fd)
      positions.delete(fd)
      return dirs.delete(fd) || open.delete(fd) ? 0 : 8
    },
    fd_prestat_get(fd: number, ptr: number) {
      const dir = dirs.get(fd)
      if (!dir) return 8
      view().setUint32(ptr, 0, true)
      view().setUint32(ptr + 4, encoder.encode(dir.path).length, true)
      return 0
    },
    fd_prestat_dir_name(fd: number, ptr: number, len: number) {
      const dir = dirs.get(fd)
      if (!dir) return 8
      const bytes = encoder.encode(dir.path)
      if (len < bytes.length) return 37
      new Uint8Array(view().buffer, ptr, bytes.length).set(bytes)
      return 0
    },
    path_open(
      fd: number,
      flags: number,
      ptr: number,
      len: number,
      oflags: number,
      rights: bigint,
      inherit: bigint,
      fdflags: number,
      out: number,
    ) {
      const dir = dirs.get(fd)
      if (!dir) return 8
      if (
        !dir.rights.includes('read') ||
        oflags ||
        fdflags ||
        inherit ||
        rights & ~allRead
      )
        return 76
      const file = child(view, dir, ptr, len)
      if (file === null) return 76
      if (!file) return 44
      if (!file.data) return 31
      let id = 35
      while (open.has(id)) id++
      if (id >= 291) return 33
      view().setUint32(out, id, true)
      open.set(id, file.data)
      grants.set(id, rights)
      return 0
    },
    path_filestat_get(
      fd: number,
      flags: number,
      ptr: number,
      len: number,
      out: number,
    ) {
      const dir = dirs.get(fd)
      if (!dir) return 8
      if (!dir.rights.includes('stat')) return 76
      const file = child(view, dir, ptr, len)
      if (file === null) return 76
      if (!file) return 44
      return stat(view(), out, file.type === 'directory' ? 3 : 4, file.size)
    },
    fd_filestat_get(fd: number, out: number) {
      if (!allowed(fd, STAT)) return 76
      if (dirs.has(fd)) return stat(view(), out, 3, 0)
      if (!open.has(fd)) return 8
      return stat(view(), out, fd < 3 ? 2 : 4, open.get(fd)?.length ?? 0)
    },
    fd_fdstat_get(fd: number, out: number) {
      const dir = dirs.get(fd)
      if (!dir && !open.has(fd)) return 8
      const v = view()
      new Uint8Array(v.buffer, out, 24).fill(0)
      v.setUint8(out, dir ? 3 : fd < 3 ? 2 : 4)
      let base =
        grants.get(fd) ?? (fd < 3 ? (fd === 0 ? READ : 64n) | STAT : allRead)
      if (dir) {
        base =
          (dir.rights.includes('list') ? LIST : 0n) |
          (dir.rights.includes('stat') ? PATH_STAT : 0n)
        if (dir.rights.includes('read')) {
          base |= OPEN
          v.setBigUint64(out + 16, allRead, true)
        }
      }
      v.setBigUint64(out + 8, base, true)
      return 0
    },
    fd_readdir(
      fd: number,
      ptr: number,
      len: number,
      cookie: bigint,
      out: number,
    ) {
      const dir = dirs.get(fd)
      if (!dir) return 8
      if (!dir.rights.includes('list')) return 76
      if (cookie < 0n || cookie > BigInt(dir.entries.size)) return 28
      const target = new Uint8Array(view().buffer, ptr, len)
      let i = 0,
        used = 0
      for (const [name, entry] of dir.entries) {
        if (++i <= Number(cookie)) continue
        if (used === len) break
        const bytes = encoder.encode(name)
        const record = new Uint8Array(24 + bytes.length)
        const header = new DataView(record.buffer)
        header.setBigUint64(0, BigInt(i), true)
        header.setUint32(16, bytes.length, true)
        header.setUint8(20, entry.type === 'directory' ? 3 : 4)
        record.set(bytes, 24)
        const part = record.subarray(0, len - used)
        target.set(part, used)
        used += part.length
      }
      view().setUint32(out, used, true)
      return 0
    },
  }
  return {
    calls,
    canRead: (fd: number) => allowed(fd, READ),
    canSeek: (fd: number) => allowed(fd, SEEK),
    canTell: (fd: number) => allowed(fd, TELL),
  }
}
