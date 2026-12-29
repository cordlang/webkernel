import type { View, Emit, Context } from '../types.js'
import { directoryCalls, stat } from './directories.js'
import { reader } from '../runtime/ipc.js'
import { R } from './rights.js'
import type { Handle, Table } from './table.js'
const typeOf = (h: Handle) =>
  h.kind === 'file' ? 4 : h.kind === 'directory' ? 3 : 2

export function descriptors(
  view: View,
  emit: Emit,
  table: Table,
  context: Context,
) {
  const { handles, journal } = table
  const receive = context.channel ? reader(context.channel) : null
  function transfer(
    read: boolean,
    fd: number,
    iov: number,
    count: number,
    result: number,
    at?: bigint,
  ) {
    const h = handles.get(fd)
    if (
      !h ||
      h.kind === 'directory' ||
      (read && h.kind === 'out') ||
      (!read && h.kind === 'in')
    )
      return 8
    if (!(h.base & (read ? R.read : R.write))) return 76
    if (at !== undefined) {
      if (h.kind !== 'file') return 70
      if (!(h.base & R.seek)) return 76
      if (at < 0n || at > 0xffffffffn) return 61
    }
    if (count < 0 || count > 1024) return 28
    const v = view()
    const dst = new DataView(v.buffer, result, 4)
    // Decode the complete vector first, so a bad later pointer can't publish a prefix.
    const buffers: Uint8Array[] = []
    let length = 0
    for (let i = 0; i < count; i++) {
      const ptr = v.getUint32(iov + i * 8, true)
      const size = v.getUint32(iov + i * 8 + 4, true)
      if (size) buffers.push(new Uint8Array(v.buffer, ptr, size))
      length += size
    }
    let pos =
      at !== undefined
        ? Number(at)
        : !read && h.flags & 1
          ? h.entry!.size
          : h.offset
    let total = 0
    if (!read && h.entry && length) {
      const err = journal.resize(h.entry, Math.max(h.entry.size, pos + length))
      if (err) return err
    }
    for (const buffer of buffers) {
      if (read) {
        let n
        if (h.kind === 'in' && receive) n = receive(buffer, total === 0)
        else {
          const entry = h.entry!
          const chunk = entry.data!.subarray(
            pos,
            Math.min(pos + buffer.length, entry.size),
          )
          buffer.set(chunk)
          n = chunk.length
        }
        pos += n
        total += n
        if (n < buffer.length) break
      } else {
        if (h.entry) h.entry.data!.set(buffer, pos)
        else emit(fd, buffer)
        pos += buffer.length
        total += buffer.length
      }
    }
    if (at === undefined && total) h.offset = pos
    dst.setUint32(0, total, true)
    return 0
  }
  function regular(fd: number, right: bigint) {
    const h = handles.get(fd)
    return !h ? 8 : h.kind !== 'file' ? 28 : !(h.base & right) ? 76 : 0
  }
  return {
    ...directoryCalls(view, table),
    fd_read: (fd: number, i: number, n: number, out: number) =>
      transfer(true, fd, i, n, out),
    fd_write: (fd: number, i: number, n: number, out: number) =>
      transfer(false, fd, i, n, out),
    fd_pread: (fd: number, i: number, n: number, offset: bigint, out: number) =>
      transfer(true, fd, i, n, out, offset),
    fd_pwrite: (
      fd: number,
      i: number,
      n: number,
      offset: bigint,
      out: number,
    ) => transfer(false, fd, i, n, out, offset),
    fd_close: (fd: number) => (handles.delete(fd) ? 0 : 8),
    fd_seek(fd: number, offset: bigint, whence: number, ptr: number) {
      const h = handles.get(fd)
      if (!h) return 8
      if (h.kind !== 'file') return 70
      if (
        !(h.base & R.seek) &&
        !(whence === 1 && offset === 0n && h.base & R.tell)
      )
        return 76
      const base = [0, h.offset, h.entry!.size][whence]
      if (base === undefined) return 28
      const pos = BigInt(base) + offset
      if (pos < 0n || pos > 0xffffffffn) return 28
      view().setBigUint64(ptr, pos, true)
      h.offset = Number(pos)
      return 0
    },
    fd_tell(fd: number, ptr: number) {
      const h = handles.get(fd)
      if (!h) return 8
      if (h.kind !== 'file') return 70
      if (!(h.base & R.tell)) return 76
      view().setBigUint64(ptr, BigInt(h.offset), true)
      return 0
    },
    fd_fdstat_get(fd: number, out: number) {
      const h = handles.get(fd)
      if (!h) return 8
      const v = view()
      new Uint8Array(v.buffer, out, 24).fill(0)
      v.setUint8(out, typeOf(h))
      v.setUint16(out + 2, h.flags, true)
      v.setBigUint64(out + 8, h.base, true)
      v.setBigUint64(out + 16, h.inherit, true)
      return 0
    },
    fd_fdstat_set_rights(fd: number, base: bigint, inherit: bigint) {
      const h = handles.get(fd)
      if (!h) return 8
      if (base & ~h.base || inherit & ~h.inherit) return 76
      h.base = base
      h.inherit = inherit
      return 0
    },
    fd_fdstat_set_flags(fd: number, flags: number) {
      const err = regular(fd, R.flags)
      if (err) return err
      if (flags & ~1) return 28
      handles.get(fd)!.flags = flags
      return 0
    },
    fd_filestat_get(fd: number, out: number) {
      const h = handles.get(fd)
      if (!h) return 8
      if (!(h.base & R.stat)) return 76
      return stat(view(), out, typeOf(h), h.entry?.size ?? 0)
    },
    fd_filestat_set_size(fd: number, size: bigint) {
      const err = regular(fd, R.size)
      return err || journal.resize(handles.get(fd)!.entry!, Number(size))
    },
    fd_allocate(fd: number, offset: bigint, len: bigint) {
      const err = regular(fd, R.allocate)
      if (err) return err
      if (offset < 0n || len < 0n) return 61
      const file = handles.get(fd)!.entry!
      return offset + len <= BigInt(file.size)
        ? 0
        : journal.resize(file, Number(offset + len))
    },
    fd_advise(fd: number, offset: bigint, len: bigint, advice: number) {
      if (advice < 0 || advice > 5 || offset < 0n || len < 0n) return 28
      return regular(fd, R.advise)
    },
    // Changes already live in the transaction. Persistence remains host-controlled.
    fd_datasync: (fd: number) => regular(fd, R.dataSync),
    fd_sync: (fd: number) => regular(fd, R.sync),
  }
}
