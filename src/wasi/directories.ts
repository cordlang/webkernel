import type { View, DirectoryEntry } from '../types.js'
import { fileHandle, type Table } from './table.js'
import { R } from './rights.js'
import { validName } from './journal.js'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
export function stat(v: DataView, ptr: number, type: number, size: number) {
  new Uint8Array(v.buffer, ptr, 64).fill(0)
  v.setUint8(ptr + 16, type)
  v.setBigUint64(ptr + 24, 1n, true)
  v.setBigUint64(ptr + 32, BigInt(size), true)
  return 0
}
function child(view: View, ptr: number, len: number) {
  if (len < 0 || len > 16384) return 37
  const bytes = new Uint8Array(view().buffer, ptr, len)
  let name
  try {
    name = decoder.decode(bytes)
  } catch {
    return 25
  }
  if (name.startsWith('./')) name = name.slice(2)
  return validName(name) ? name : 76
}
export function directoryCalls(view: View, { handles, journal }: Table) {
  return {
    fd_prestat_get(fd: number, ptr: number) {
      const dir = handles.get(fd)?.directory
      if (!dir) return 8
      view().setUint32(ptr, 0, true)
      view().setUint32(ptr + 4, encoder.encode(dir.path).length, true)
      return 0
    },
    fd_prestat_dir_name(fd: number, ptr: number, len: number) {
      const dir = handles.get(fd)?.directory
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
      const h = handles.get(fd)
      if (!h?.directory) return h ? 54 : 8
      if (flags & ~1 || oflags & ~15 || fdflags & ~1) return 28
      if (!(h.base & R.open) || inherit & ~h.inherit || rights & ~h.inherit)
        return 76
      const create = oflags & 1,
        truncate = oflags & 8
      if (
        (create && !(h.base & R.create)) ||
        (truncate && !(h.base & R.pathSize)) ||
        ((truncate || fdflags) && !(rights & R.write))
      )
        return 76
      const name = child(view, ptr, len)
      if (typeof name === 'number') return name
      const entries = h.directory.entries
      let file = entries.get(name)
      if (file && create && oflags & 4) return 20
      if (!file && !create) return 44
      if (oflags & 2) return file?.type === 'directory' ? 58 : 54
      if (file?.type === 'directory') return 31
      let id = 35
      while (handles.has(id)) id++
      if (id >= 291) return 33
      // Validate output memory before changing the journal.
      const dst = new DataView(view().buffer, out, 4)
      if (!file || truncate) {
        file ??= { type: 'file', data: new Uint8Array(), size: 0 }
        const error = journal.resize(file, 0)
        if (error) return error
        entries.set(name, file)
      }
      handles.set(id, { ...fileHandle(file, rights, fdflags), inherit })
      dst.setUint32(0, id, true)
      return 0
    },
    path_filestat_get(
      fd: number,
      flags: number,
      ptr: number,
      len: number,
      out: number,
    ) {
      const h = handles.get(fd)
      if (!h?.directory) return h ? 54 : 8
      if (!(h.base & R.pathStat)) return 76
      if (flags & ~1) return 28
      const name = child(view, ptr, len)
      if (typeof name === 'number') return name
      const file = h.directory.entries.get(name)
      if (!file) return 44
      return stat(view(), out, file.type === 'directory' ? 3 : 4, file.size)
    },
    fd_readdir(
      fd: number,
      ptr: number,
      len: number,
      cookie: bigint,
      out: number,
    ) {
      const h = handles.get(fd)
      if (!h?.directory) return h ? 54 : 8
      if (!(h.base & R.list)) return 76
      const entries = h.directory.entries
      if (cookie < 0n || cookie > BigInt(entries.size)) return 28
      const target = new Uint8Array(view().buffer, ptr, len)
      let i = 0,
        used = 0
      for (const [name, entry] of entries) {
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
}
