import { test, expect } from 'bun:test'
import { streams } from '../web/wasi.js'
import { guestContext } from '../web/wasi/context.js'
import { Volume } from '../web/fs.js'
test('explicit read-only descriptors, seek, argv and environment', () => {
  const fs = new Volume()
  fs.apply([{ op: 'write', path: '/x', data: 'hello' }])
  const ctx = guestContext(fs, ['cmd'], { A: 'b' }, { 3: '/x' })
  fs.apply([{ op: 'remove', path: '/x' }])
  const w = streams(new Uint8Array(), () => {}, ctx)
  const memory = new WebAssembly.Memory({ initial: 1 })
  const words = new Uint32Array(memory.buffer)
  const bytes = new Uint8Array(memory.buffer)
  const sys = w.imports
  w.start({
    memory,
    _start() {
      sys.args_sizes_get(0, 4)
      expect([...words.slice(0, 2)]).toEqual([1, 4])
      sys.args_get(0, 32)
      sys.environ_get(4, 36)
      expect(new TextDecoder().decode(bytes.slice(32, 40))).toBe('cmd\0A=b\0')
      words.set([64, 5])
      expect(sys.fd_read(4, 0, 1, 8)).toBe(8)
      expect(sys.fd_write(3, 0, 1, 8)).toBe(76) // valid descriptor, no write right
      expect(sys.fd_seek(3, -2n, 2, 16)).toBe(0)
      expect(sys.fd_read(3, 0, 1, 8)).toBe(0)
      expect(words[2]).toBe(2)
      expect(bytes[64]).toBe(108)
      expect(sys.fd_close(3)).toBe(0)
      expect(sys.fd_read(3, 0, 1, 8)).toBe(8)
    },
  })
})
