import { test } from 'bun:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Volume } from '../web/fs.js'
import { streams } from '../web/wasi.js'

test('FIFO, PID ownership and cumulative quota', async () => {
  const {
    instance: { exports: k },
  } = await WebAssembly.instantiate(readFileSync('web/kernel.wasm'))
  assert.equal(k.claim(16, 1, 8), 0)
  assert.equal(k.claim(0, 1, 8), 1)
  assert.equal(k.claim(0, 2, 8), 0)
  assert.equal(k.release(0, 2), 0)
  assert.equal(k.reserve(0, 2, 1), 0)
  const buf = new Uint8Array(k.memory.buffer, k.reserve(0, 1, 4), 4)
  buf.set([1, 2, 3, 4])
  assert.equal(k.consume(0, 1, 5), 0)
  assert.equal(k.consume(0, 1, 2), 1)
  assert.deepEqual([...buf.slice(0, 2)], [3, 4])
  assert.equal(k.reserve(0, 1, 5), 0)
  assert.equal(k.reserve(0, 1, 4), 65538)
  assert.equal(k.release(0, 1), 1)
  assert.equal(k.claim(0, 3, 1), 1)
  assert.equal(k.reserve(0, 1, 1), 0)
})
test('atomic edits, normalized paths, stale versions and snapshots', () => {
  const v = new Volume()
  const write = (path, data) => ({ op: 'write', path, data })
  v.apply([{ op: 'mkdir', path: '/d' }, write('/d/x', 'abc')])
  const snap = v.snapshot()
  v.read('/d/x').fill(0)
  assert.throws(
    () => v.apply([write('/d/x', 'bad'), { op: 'remove', path: '/d' }]),
    /ENOTEMPTY/,
  )
  assert.equal(v.text('/d/./x'), 'abc')
  assert.throws(() => v.apply([write('/../bad', '')]), /EACCES/)
  assert.throws(() => v.apply([write('/bad\0path', '')]), /EINVAL/)
  assert.throws(
    () => v.apply([{ op: 'symlink', path: '/d/link', target: 'bad\0target' }]),
    /EINVAL/,
  )
  assert.throws(() => v.apply([], 0), /ESTALE/)
  v.apply([write('/d/x', 'changed')])
  v.restore(snap)
  assert.deepEqual(v.list('/d'), ['/d/x'])
  assert.equal(v.text('/d/x'), 'abc')
})
test('WASI scatter/gather, EOF, descriptors and exit', () => {
  const memory = new WebAssembly.Memory({ initial: 1 })
  const words = new Uint32Array(memory.buffer)
  words.set([32, 1, 40, 3])
  const result = []
  const w = streams(Uint8Array.of(1, 2, 3, 4), (fd, b) => result.push(fd, ...b))
  assert.equal(
    w.start({
      memory,
      _start() {
        assert.equal(w.imports.fd_read(0, 0, 2, 16), 0)
        assert.equal(words[4], 4)
        assert.equal(w.imports.fd_write(0, 0, 2, 16), 8)
        w.imports.fd_write(2, 0, 2, 16)
        w.imports.fd_read(0, 0, 2, 16)
        assert.equal(words[4], 0)
        w.imports.proc_exit(7)
      },
    }),
    7,
  )
  assert.deepEqual(result, [2, 1, 2, 2, 3, 4])
})
