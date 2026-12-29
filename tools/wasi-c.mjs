// Optional interop test. Bun orchestrates Zig's C frontend, with no native
// compiler or generated binaries required for the normal build.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Kernel } from '../web/kernel.js'
const zig = process.env.ZIG ?? Bun.which('zig')
if (!zig) throw Error('Install Zig 0.13.0 or set ZIG to the compiler path')
const tmp = await mkdtemp(join(tmpdir(), 'cord-wasi-'))
const kernel = await Kernel.boot()
try {
  const target = join(tmp, 'roundtrip.wasm')
  const cc = Bun.spawn(
    [
      zig,
      'cc',
      '-target',
      'wasm32-wasi',
      '-Os',
      '-Wl,--max-memory=0x2000000',
      'tests/fixtures/roundtrip.c',
      '-o',
      target,
    ],
    { stderr: 'inherit' },
  )
  if (await cc.exited) throw Error('WASI compilation failed')
  const binary = new Uint8Array(await Bun.file(target).arrayBuffer())
  kernel.fs.apply([{ op: 'mkdir', path: '/work' }])
  const args = ['probe', '/work/out']
  const env = { LABEL: 'cord' }
  const options = { maxPages: 512, args, env }
  const denied = await kernel.run(binary, options)
  assert.equal(denied.code, 3)
  assert.deepEqual(kernel.fs.list('/work'), [])
  const result = await kernel.run(binary, {
    ...options,
    directories: { 3: { path: '/work', rights: ['read', 'write', 'create'] } },
  })
  assert.equal(
    result.code,
    0,
    result.error ?? new TextDecoder().decode(result.stderr),
  )
  assert.equal(new TextDecoder().decode(result.stdout), 'cord:/work/out\n')
  assert.equal(kernel.fs.text('/work/out'), 'cord:/work/out\n')
  console.log(
    'PASS · wasi-libc · denied without mount · fopen / fprintf / fclose / fgets',
  )
} finally {
  kernel.close()
  await rm(tmp, { recursive: true, force: true })
}
