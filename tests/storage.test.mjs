import { test, expect } from 'bun:test'
import { Volume } from '../web/fs.js'
import { pack, unpack } from '../web/storage/checkpoint.js'

test('rename subtrees, append and restore a binary checkpoint', async () => {
  const v = new Volume()
  v.apply([
    { op: 'mkdir', path: '/a' },
    { op: 'write', path: '/a/x', data: Uint8Array.of(0, 255) },
    { op: 'append', path: '/a/x', data: 'x' },
    { op: 'rename', path: '/a', to: '/b' },
  ])
  expect(() => v.apply([{ op: 'rename', path: '/b', to: '/b/x/y' }])).toThrow(
    'EINVAL',
  )
  const file = pack(v, 2)
  const copy = await unpack(file)
  v.restore(copy.changes)
  expect(copy.revision).toBe(2)
  expect([...v.read('/b/x')]).toEqual([0, 255, 120])
  expect(v.stat('/b/x').size).toBe(3)
  await expect(unpack(file.slice(0, -1))).rejects.toThrow('EIO')
})

test('byte accounting survives failed edits, restore and deletion', () => {
  const fs = new Volume()
  fs.apply([{ op: 'write', path: '/x', data: 'ñ' }])
  const saved = fs.snapshot()
  expect(fs.usedBytes).toBe(2)
  expect(() =>
    fs.apply([{ op: 'append', path: '/x', data: new Uint8Array(16777216) }]),
  ).toThrow('ENOSPC')
  expect(fs.usedBytes).toBe(2)
  fs.apply([{ op: 'write', path: '/x', data: 'abc' }])
  expect(fs.usedBytes).toBe(3)
  fs.restore(saved)
  expect(fs.usedBytes).toBe(2)
  fs.apply([{ op: 'remove', path: '/x' }])
  expect(fs.usedBytes).toBe(0)
})

test('scoped edits cannot escape or remove the granted root', () => {
  const fs = new Volume()
  fs.apply([{ op: 'mkdir', path: '/project' }])
  const agent = fs.scope('/project', ['list', 'write', 'rename', 'remove'])
  agent.apply([{ op: 'write', path: 'a', data: 'ok' }])
  expect(agent.list()).toEqual(['a'])
  expect(() => agent.read('a')).toThrow('EACCES')
  expect(() =>
    agent.apply([{ op: 'rename', path: 'a', to: '../other' }]),
  ).toThrow('EACCES')
  expect(() => agent.apply([{ op: 'remove', path: '.' }])).toThrow('EBUSY')
  expect(fs.text('/project/a')).toBe('ok')
})

import { seal, verify } from '../web/storage/integrity.js'
test('legacy migration and checksum failure on same-length damage', async () => {
  const v = new Volume()
  v.apply([{ op: 'write', path: '/x', data: 'value' }])
  expect((await verify(pack(v, 8), true)).revision).toBe(8)
  const { blob } = await seal(v, 9)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  bytes[bytes.length - 1] ^= 1
  await expect(verify(new Blob([bytes]))).rejects.toThrow('EIO')
})
