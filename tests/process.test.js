import { test, expect } from 'bun:test'
import { interactive } from './interactive.js'
import { Kernel } from '../web/kernel.js'
test('persistent IPC, partial reads, EOF and live output', interactive)
test('group signals and global reservations', async () => {
  const k = await Kernel.boot({
    limits: { pages: 512, output: 131072, processes: 3 },
  })
  const mod = new Uint8Array(await Bun.file('web/echo.wasm').arrayBuffer())
  try {
    const a = k.spawn(mod, { ipc: true, group: 7 })
    const b = k.spawn(mod, { ipc: true, group: 7 })
    expect(k.members(7)).toEqual([a.pid, b.pid])
    expect(() => k.spawn(mod)).toThrow('EAGAIN')
    expect(() => k.spawn(mod, { maxPages: 513 })).toThrow('EDQUOT')
    const queued = k.run(mod, { stdin: 'ok' })
    expect(k.stats().queued).toBe(1)
    expect(k.signalGroup(7, 'INT')).toBe(2)
    expect((await a.done).code).toBe(130)
    expect((await b.done).error).toBe('SIGINT')
    expect((await queued).code).toBe(0)
    expect(k.stats().resources.pages).toBe(0)
  } finally {
    k.close()
  }
})

test('IPC rejects competing writes, times out on idle read and releases all capacity', async () => {
  const k = await Kernel.boot({ limits: { processes: 1 } })
  const echo = new Uint8Array(await Bun.file('web/echo.wasm').arrayBuffer())
  try {
    const job = k.spawn(echo, { ipc: true, timeout: 250 })
    const pending = job.port.write('ready')
    await expect(job.port.write('again')).rejects.toThrow('EAGAIN')
    await pending
    expect((await job.done).code).toBe(124)
    await expect(job.port.write('late')).rejects.toThrow('EPIPE')
    expect(k.stats().resources.output).toBe(0)
    expect((await k.run(echo, { stdin: 'ok' })).code).toBe(0)
  } finally {
    k.close()
  }
})
