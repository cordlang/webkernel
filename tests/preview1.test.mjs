import { test, expect } from 'bun:test'
import { transactions } from './transactions.js'
import { Volume } from '../web/fs.js'
import { streams } from '../web/wasi.js'
import { guestContext } from '../web/wasi/context.js'
import { Kernel } from '../web/kernel.js'
import { commit } from '../web/storage/commit.js'
import wabt from 'wabt'

test(
  'WASI copy waits on IPC and commits only on a successful, current transaction',
  transactions,
)
function withFile(run) {
  const fs = new Volume()
  fs.apply([{ op: 'write', path: '/x', data: 'abc' }])
  const context = guestContext(
    fs,
    [],
    {},
    {},
    { 3: { path: '/', rights: ['read', 'write'] } },
  )
  const wasi = streams(new Uint8Array(), () => {}, context)
  const memory = new WebAssembly.Memory({ initial: 1 })
  const v = new DataView(memory.buffer)
  const w = wasi.imports
  wasi.start({
    memory,
    _start() {
      v.setUint8(0, 120)
      const rights = 2n | 4n | 8n | 32n | 64n | 4194304n
      expect(w.path_open(3, 0, 0, 1, 0, rights, 0n, 0, 4)).toBe(0)
      v.setUint32(8, 64, true)
      v.setUint32(12, 1, true)
      run(w, v, v.getUint32(4, true), rights)
    },
  })
  return wasi.changes()
}
test('positional I/O keeps offsets, supports append, truncation and zero extension', () => {
  const changes = withFile((w, v, fd) => {
    expect(w.fd_seek(fd, 1n, 0, 40)).toBe(0)
    expect(w.fd_pread(fd, 8, 1, 2n, 16)).toBe(0)
    expect(v.getUint8(64)).toBe(99)
    expect(w.fd_pwrite(fd, 8, 1, 0n, 16)).toBe(0)
    expect(w.fd_tell(fd, 40)).toBe(0)
    expect(v.getBigUint64(40, true)).toBe(1n)
    expect(w.fd_filestat_set_size(fd, 2n)).toBe(0)
    expect(w.fd_filestat_set_size(fd, 3n)).toBe(0)
    expect(w.fd_fdstat_set_flags(fd, 1)).toBe(0)
    expect(w.fd_write(fd, 8, 1, 16)).toBe(0)
  })
  expect([...changes[0].data]).toEqual([99, 98, 0, 99])
})
test('rights can only shrink, invalid memory returns EFAULT before any write', () => {
  const changes = withFile((w, v, fd, rights) => {
    v.setUint32(16, 65535, true)
    v.setUint32(20, 2, true)
    expect(w.fd_write(fd, 8, 2, 24)).toBe(21)
    expect(w.fd_write(fd, 8, 1, 65535)).toBe(21)
    expect(w.fd_fdstat_set_rights(fd, 2n, 0n)).toBe(0)
    expect(w.fd_fdstat_set_rights(fd, rights, 0n)).toBe(76)
    expect(w.fd_write(fd, 8, 1, 24)).toBe(76)
    expect(w.fd_pread(fd, 8, 1, 0n, 24)).toBe(76)
  })
  expect(changes.length).toBe(0)
})
test('host revalidates capability and path before publishing a batch', () => {
  const fs = new Volume()
  fs.apply([{ op: 'mkdir', path: '/work' }])
  const ctx = guestContext(
    fs,
    [],
    {},
    {},
    { 3: { path: '/work', rights: ['write', 'create'] } },
  )
  const ok = { mount: 3, name: 'x', data: Uint8Array.of(1) }
  expect(() =>
    commit(fs, fs.version, ctx.mounts, [ok, { ...ok, name: '../other' }]),
  ).toThrow('EACCES')
  expect(fs.list('/work')).toEqual([])
})
test('poll preserves userdata and distinguishes ready stdin, bad fd and timers', () => {
  const w = streams(Uint8Array.of(1, 2), () => {})
  const memory = new WebAssembly.Memory({ initial: 1 })
  const v = new DataView(memory.buffer)
  w.start({
    memory,
    _start() {
      v.setBigUint64(0, 35n, true)
      v.setUint8(8, 1)
      v.setUint8(56, 2)
      v.setUint32(64, 99, true)
      v.setUint8(104, 0)
      v.setBigUint64(120, 1000000000n, true)
      expect(w.imports.poll_oneoff(0, 160, 3, 256)).toBe(0)
      expect(v.getUint32(256, true)).toBe(2)
      expect(v.getBigUint64(160, true)).toBe(35n)
      expect(v.getBigUint64(176, true)).toBe(2n)
      expect(v.getUint16(200, true)).toBe(8)
      expect(w.imports.poll_oneoff(0, 160, 0, 256)).toBe(28)
      expect(w.imports.poll_oneoff(65530, 160, 1, 256)).toBe(21)
      expect(w.imports.clock_res_get(1, 65534)).toBe(21)
    },
  })
})
test('compiled guest timer waits in Worker, while supervisor can run another job', async () => {
  const assembler = await wabt()
  const source = assembler.parseWat(
    'clock.wat',
    `(module
 (import "wasi_snapshot_preview1" "poll_oneoff" (func $poll (param i32 i32 i32 i32)(result i32)))
 (memory (export "memory") 1 1)
 (func (export "_start")
   (i32.store (i32.const 16)(i32.const 1))
   (i64.store (i32.const 24)(i64.const 30000000))
   (if (call $poll (i32.const 0)(i32.const 48)(i32.const 1)(i32.const 88))(then unreachable))))`,
  )
  const k = await Kernel.boot()
  try {
    const pending = k.run(source.toBinary({}).buffer)
    const r = await k.run(
      new Uint8Array(await Bun.file('web/upper.wasm').arrayBuffer()),
    )
    expect(r.code).toBe(0)
    const timer = await pending
    expect(timer.code).toBe(0)
    expect(timer.elapsed).toBeGreaterThanOrEqual(29)
  } finally {
    source.destroy()
    k.close()
  }
})
