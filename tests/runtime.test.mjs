import { test } from 'bun:test'
import { exercise } from './exercise.js'
test('end-to-end supervisor with Bun Workers', async () =>
  console.log(await exercise()))

import { expect } from 'bun:test'
import { Kernel } from '../web/kernel.js'
const mod = new Uint8Array(await Bun.file('web/upper.wasm').arrayBuffer())
test('memory caps, reuse, abort, chunk backpressure', async () => {
  const k = await Kernel.boot()
  try {
    const big = mod.slice()
    const index = big.findIndex(
      (b, i) => b === 5 && big[i + 1] === 4 && big[i + 2] === 1,
    )
    big[index + 5] = 2
    expect(WebAssembly.validate(big)).toBe(true)
    expect((await k.spawn(big, { maxPages: 1 }).done).error).toBe('ENOMEM')
    const ctrl = new AbortController()
    const job = k.spawn(mod, { signal: ctrl.signal })
    ctrl.abort()
    expect((await job.done).code).toBe(137)
    k.fs.apply([{ op: 'write', path: '/filter', data: mod }])
    let count = 0
    async function* inputs() {
      for (const x of ['one', 'two']) {
        count++
        yield x
      }
    }
    const iterator = k.stream(['/filter'], inputs())
    for (const [i, expected] of ['ONE', 'TWO'].entries()) {
      const { value } = await iterator.next()
      expect(new TextDecoder().decode(value.stdout)).toBe(expected)
      expect(count).toBe(i + 1)
    }
    expect(k.stats().reused).toBeGreaterThan(0)
    expect((await iterator.next()).done).toBe(true)
  } finally {
    k.close()
  }
})

test('FIFO dispatch, queued input snapshot, abort and cleanup', async () => {
  const k = await Kernel.boot()
  try {
    const jobs = Array.from({ length: 16 }, () => k.spawn(mod))
    const input = Uint8Array.of(97)
    const queued = k.run(mod, { stdin: input })
    input[0] = 98
    const abort = new AbortController()
    const canceled = k.run(mod, { signal: abort.signal })
    expect(k.stats().queued).toBe(2)
    abort.abort()
    jobs[0].kill()
    expect(k.stats().queued).toBe(0)
    await expect(canceled).rejects.toThrow('ECANCELED')
    expect((await queued).stdout[0]).toBe(65)
  } finally {
    k.close()
  }
  expect(k.stats().active).toBe(0)
})
