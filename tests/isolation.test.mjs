import { test, expect } from 'bun:test'
import wabt from 'wabt'
import { Kernel } from '../web/kernel.js'
const assembler = await wabt()
function wat(source) {
  const module = assembler.parseWat('fixture.wat', '(module ' + source + ')')
  try {
    return module.toBinary({}).buffer
  } finally {
    module.destroy()
  }
}
test('table budgets, import namespaces and inherited names are checked before linking', async () => {
  const k = await Kernel.boot()
  try {
    const tables = wat('(table 1 2 funcref) (func (export "_start"))')
    expect((await k.run(tables, { maxTableElements: 1 })).error).toBe('ENOMEM')
    expect((await k.run(tables, { maxTableElements: 2 })).code).toBe(0)
    const unbounded = wat('(table 1 funcref) (func (export "_start"))')
    expect((await k.run(unbounded)).error).toBe('ENOMEM')
    for (const [ns, name] of [
      ['env', 'fd_read'],
      ['wasi_snapshot_preview1', 'toString'],
    ]) {
      const guest = wat(
        `(import "${ns}" "${name}" (func)) (func (export "_start"))`,
      )
      expect((await k.run(guest)).error).toBe('ENOTCAPABLE')
    }
  } finally {
    k.close()
  }
})
test('queue snapshots granted bytes and options before the host mutates them', async () => {
  const k = await Kernel.boot({ limits: { processes: 1 } })
  const echo = new Uint8Array(await Bun.file('web/echo.wasm').arrayBuffer())
  const read = wat(`
 (import "wasi_snapshot_preview1" "fd_read" (func $r (param i32 i32 i32 i32)(result i32)))
 (import "wasi_snapshot_preview1" "fd_write" (func $w (param i32 i32 i32 i32)(result i32)))
 (memory (export "memory") 1 1)
 (func (export "_start")
   (i32.store (i32.const 0)(i32.const 64))
   (i32.store (i32.const 4)(i32.const 3))
   (drop(call $r(i32.const 3)(i32.const 0)(i32.const 1)(i32.const 8)))
   (drop(call $w(i32.const 1)(i32.const 0)(i32.const 1)(i32.const 8))))`)
  try {
    const blocker = k.spawn(echo, { ipc: true })
    k.fs.apply([{ op: 'write', path: '/file', data: 'old' }])
    const allowImports = ['fd_read', 'fd_write']
    const result = k.run(read, { files: { 3: '/file' }, allowImports })
    k.fs.apply([{ op: 'write', path: '/file', data: 'new' }])
    allowImports.length = 0
    blocker.kill()
    expect(new TextDecoder().decode((await result).stdout)).toBe('old')
    expect(new TextDecoder().decode((await k.run(read)).stdout)).toBe('\0\0\0')
  } finally {
    k.close()
  }
})
test('memory and mutable globals reset between invocations of cached code', async () => {
  const mod = wat(`(memory (export "memory") 1 1)
 (global $counter (mut i32)(i32.const 0))
 (func (export "filter")(param i32)(result i32)
   (global.set $counter(i32.add(global.get $counter)(i32.const 1)))
   (i32.store8(i32.const 0)(i32.add(i32.load8_u(i32.const 0))(global.get $counter)))
   (i32.const 1))`)
  const k = await Kernel.boot({ poolSize: 1 })
  try {
    for (let i = 0; i < 5; i++) expect((await k.run(mod)).stdout[0]).toBe(1)
    expect(k.stats().reused).toBe(4)
  } finally {
    k.close()
  }
})

test('one writable grant per canonical directory, even with aliases', async () => {
  const k = await Kernel.boot()
  const mod = wat('(func (export "_start"))')
  try {
    const directories = {
      3: { path: '/', rights: ['write'] },
      4: { path: '/./', rights: ['read'] },
    }
    await expect(k.run(mod, { directories })).rejects.toThrow('EINVAL')
    expect(k.ps()).toEqual([])
  } finally {
    k.close()
  }
})
