import { test, expect } from 'bun:test'
import wabt from 'wabt'
import { Kernel } from '../web/kernel.js'
import { guestContext } from '../web/wasi/context.js'
import { Volume } from '../web/fs.js'
test('nested directory capabilities list, create, move and remove subtrees atomically', async () => {
  const k = await Kernel.boot()
  try {
    k.fs.apply([
      { op: 'mkdir', path: '/root' },
      { op: 'mkdir', path: '/root/sub' },
      { op: 'write', path: '/root/sub/a', data: 'old' },
    ])
    const context = guestContext(
      k.fs,
      [],
      {},
      {},
      {
        3: {
          path: '/root',
          rights: ['read', 'list', 'stat', 'write', 'create'],
        },
      },
    )
    const entries = context.mounts[0][1].entries
    expect([...entries.keys()]).toEqual(['sub', 'sub/a'])
    expect(entries.get('sub/a').data[0]).toBe(111)
    expect(k.fs.list('/root')).toEqual(['/root/sub'])
    const assembler = await wabt()
    const mod = assembler.parseWat(
      'nested.wat',
      `(module
   (import "wasi_snapshot_preview1" "path_open" (func $open(param i32 i32 i32 i32 i32 i64 i64 i32 i32)(result i32)))
   (import "wasi_snapshot_preview1" "path_rename" (func $rename(param i32 i32 i32 i32 i32 i32)(result i32)))
   (import "wasi_snapshot_preview1" "path_unlink_file" (func $unlink(param i32 i32 i32)(result i32)))
   (import "wasi_snapshot_preview1" "fd_write" (func $write(param i32 i32 i32 i32)(result i32)))
   (import "wasi_snapshot_preview1" "path_create_directory" (func $mkdir(param i32 i32 i32)(result i32)))
   (memory(export "memory") 1 1)
   (data(i32.const 100)"sub/new")
   (data(i32.const 120)"renamed")
   (data(i32.const 140)"empty")
   (data(i32.const 160)"new")
   (data(i32.const 200)"sub/a")
   (func(export "_start")
    (if(call $mkdir(i32.const 3)(i32.const 140)(i32.const 5))(then unreachable))
    (if(call $open(i32.const 3)(i32.const 0)(i32.const 100)(i32.const 7)(i32.const 1)(i64.const 64)(i64.const 0)(i32.const 0)(i32.const 16))(then unreachable))
    (i32.store(i32.const 180)(i32.const 160))
    (i32.store(i32.const 184)(i32.const 3))
    (if(call $write(i32.load(i32.const 16))(i32.const 180)(i32.const 1)(i32.const 188))(then unreachable))
    (if(call $rename(i32.const 3)(i32.const 100)(i32.const 7)(i32.const 3)(i32.const 120)(i32.const 7))(then unreachable))
    (if(call $unlink(i32.const 3)(i32.const 200)(i32.const 5))(then unreachable))))`,
    )
    const result = await k.run(mod.toBinary({}).buffer, {
      directories: {
        3: {
          path: '/root',
          rights: ['read', 'list', 'stat', 'write', 'create'],
        },
      },
    })
    expect(result.code).toBe(0, result.error)
    expect(k.fs.list('/root')).toEqual(['/root/empty', '/root/renamed', '/root/sub'])
    expect(k.fs.list('/root/sub')).toEqual([])
    expect(k.fs.text('/root/renamed')).toBe('new')
    expect(k.fs.stat('/root/empty').type).toBe('directory')
  } finally {
    k.close()
  }
})
test('nested preopens are rejected when either overlapping grant is writable', () => {
  const fs = new Volume()
  fs.apply([
    { op: 'mkdir', path: '/a' },
    { op: 'mkdir', path: '/a/b' },
  ])
  expect(() =>
    guestContext(
      fs,
      [],
      {},
      {},
      {
        3: { path: '/a', rights: ['write'] },
        4: { path: '/a/b', rights: ['read'] },
      },
    ),
  ).toThrow('EINVAL')
})
