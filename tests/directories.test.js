import { test, expect } from 'bun:test'
import wabt from 'wabt'
import { Volume } from '../web/fs.js'
import { streams } from '../web/wasi.js'
import { guestContext } from '../web/wasi/context.js'
import { Kernel } from '../web/kernel.js'

function setup(fs) {
  fs.apply([
    { op: 'mkdir', path: '/src' },
    { op: 'write', path: '/src/a', data: 'hello' },
  ])
}

test('directory capabilities, metadata, partial listing and descriptor reuse', () => {
  const fs = new Volume()
  setup(fs)
  const context = guestContext(
    fs,
    [],
    {},
    {},
    {
      3: { path: '/src', rights: ['list', 'stat'] },
      4: { path: '/src', rights: ['read'] },
    },
  )
  const wasi = streams(new Uint8Array(), () => {}, context)
  const w = wasi.imports
  const memory = new WebAssembly.Memory({ initial: 1 })
  const bytes = new Uint8Array(memory.buffer)
  const view = new DataView(memory.buffer)
  const open = (fd, len, rights) =>
    w.path_open(fd, 0, 0, len, 0, rights, 0n, 0, 64)
  wasi.start({
    memory,
    _start() {
      bytes.set(new TextEncoder().encode('../a'))
      expect(open(4, 4, 2n)).toBe(76)
      bytes[0] = 97
      expect(open(3, 1, 2n)).toBe(76)
      expect(open(4, 1, 64n)).toBe(76)
      expect(w.path_filestat_get(3, 0, 0, 1, 128)).toBe(0)
      expect(view.getBigUint64(160, true)).toBe(5n)
      expect(w.fd_readdir(4, 128, 25, 0n, 64)).toBe(76)
      expect(w.fd_readdir(3, 128, 25, 0n, 64)).toBe(0)
      expect(bytes[152]).toBe(97)
      expect(open(4, 1, 2n)).toBe(0)
      const id = view.getUint32(64, true)
      expect(w.fd_seek(id, 0n, 0, 80)).toBe(76)
      expect(w.fd_close(id)).toBe(0)
      expect(w.fd_read(id, 0, 0, 64)).toBe(8)
      expect(w.fd_close(4)).toBe(0)
      expect(open(4, 1, 2n)).toBe(8)
    },
  })
})

test('a Wasm command opens a granted file through preview1', async () => {
  const assembler = await wabt()
  const source = assembler.parseWat(
    'cat.wat',
    `(module
 (import "wasi_snapshot_preview1" "path_open" (func $open (param i32 i32 i32 i32 i32 i64 i64 i32 i32)(result i32)))
 (import "wasi_snapshot_preview1" "fd_read" (func $read (param i32 i32 i32 i32)(result i32)))
 (import "wasi_snapshot_preview1" "fd_write" (func $write (param i32 i32 i32 i32)(result i32)))
 (memory (export "memory") 1 1)
 (data (i32.const 128) "a")
 (func (export "_start")
  (if (call $open (i32.const 3)(i32.const 0)(i32.const 128)(i32.const 1)(i32.const 0)(i64.const 2)(i64.const 0)(i32.const 0)(i32.const 32)) (then unreachable))
  (i32.store (i32.const 0)(i32.const 64))
  (i32.store (i32.const 4)(i32.const 16))
  (drop (call $read (i32.load (i32.const 32))(i32.const 0)(i32.const 1)(i32.const 4)))
  (drop (call $write (i32.const 1)(i32.const 0)(i32.const 1)(i32.const 8)))))`,
  )
  const k = await Kernel.boot()
  try {
    setup(k.fs)
    const module = source.toBinary({}).buffer
    const r = await k.run(module, {
      directories: { 3: { path: '/src', rights: ['read'] } },
    })
    expect(new TextDecoder().decode(r.stdout)).toBe('hello')
    expect((await k.run(module)).code).toBe(126)
  } finally {
    source.destroy()
    k.close()
  }
})
