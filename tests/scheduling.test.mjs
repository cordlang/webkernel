import { test, expect } from 'bun:test'
import { Kernel } from '../web/kernel.js'
const echo = new Uint8Array(await Bun.file('web/echo.wasm').arrayBuffer())
const upper = new Uint8Array(await Bun.file('web/upper.wasm').arrayBuffer())

test('priority and FIFO ties, with a hard limit on bypasses', async () => {
  const k = await Kernel.boot({ limits: { processes: 1 } })
  try {
    const hold = k.spawn(echo, { ipc: true })
    const order = []
    const queue = (group, priority) =>
      k.run(upper, { group, priority }).then((r) => {
        order.push(r.group)
        expect(r.waitMs).toBeGreaterThan(0)
      })
    const all = [
      queue(10, 0),
      queue(11, 2),
      queue(12, 3),
      queue(13, 3),
      queue(14, 3),
      queue(15, 3),
      queue(16, 3),
    ]
    hold.kill()
    await Promise.all(all)
    expect(order).toEqual([12, 13, 14, 15, 10, 11, 16])
    expect(k.stats().scheduler.bytes).toBe(0)
  } finally {
    k.close()
  }
})
test('small jobs can use residual capacity without starving a large reservation', async () => {
  const k = await Kernel.boot({ limits: { pages: 4 } })
  try {
    const hold = k.spawn(echo, { ipc: true, maxPages: 3 })
    const big = k.run(upper, { maxPages: 4 })
    for (let i = 0; i < 4; i++)
      expect((await k.run(upper, { maxPages: 1 })).code).toBe(0)
    const last = k.run(upper, { maxPages: 1 })
    expect(k.stats().queued).toBe(2)
    hold.kill()
    expect((await big).pid).toBeLessThan((await last).pid)
    expect(k.stats().scheduler.bypasses).toBe(4)
  } finally {
    k.close()
  }
})
test('group admission, queue deadline and abort release reservations', async () => {
  const k = await Kernel.boot({ limits: { processes: 2, perGroup: 1 } })
  try {
    const hold = k.spawn(echo, { ipc: true, group: 10 })
    expect(() => k.spawn(upper, { group: 10 })).toThrow('EAGAIN')
    const expired = k.run(upper, { group: 10, queueTimeout: 60 })
    const other = k.run(upper, { group: 11 })
    await expect(expired).rejects.toThrow('ETIMEDOUT')
    expect((await other).code).toBe(0)
    expect(k.stats().scheduler.expired).toBe(1)
    expect(k.ps()).toEqual([hold.pid])
    expect(k.stats().queued).toBe(0)
  } finally {
    k.close()
  }
})
test('isolation policy is applied even when a compiled module is cached', async () => {
  const k = await Kernel.boot()
  try {
    expect((await k.run(echo, { stdin: 'ok' })).code).toBe(0)
    expect((await k.run(echo, { allowImports: ['fd_read'] })).error).toBe(
      'ENOTCAPABLE',
    )
    await k.run(upper)
    const before = k.stats()
    await k.run(upper, { freshWorker: true, allowImports: [] })
    expect(k.stats().created).toBe(before.created + 1)
    expect(k.stats().idle).toBe(before.idle)
  } finally {
    k.close()
  }
})

test('a restricted runner fixes its tools, import policy and group, and can be revoked', async () => {
  const k = await Kernel.boot({ limits: { processes: 1 } })
  try {
    const allowImports = []
    const source = upper.slice()
    const { client, revoke } = k.runner({
      group: 71,
      programs: { echo, upper: source },
      allowImports,
      maxPending: 1,
    })
    allowImports.push('fd_read', 'fd_write')
    source.fill(0)
    const permitted = await client.run('upper', { stdin: 'agent', group: 8 })
    expect(permitted.group).toBe(71)
    expect(new TextDecoder().decode(permitted.stdout)).toBe('AGENT')
    const denied = await client.run('echo', {
      allowImports: ['fd_read', 'fd_write'],
    })
    expect(denied.error).toBe('ENOTCAPABLE')
    await expect(client.run('other')).rejects.toThrow('EACCES')
    const blocker = k.spawn(echo, { ipc: true })
    const waiting = client.run('upper')
    await expect(client.run('upper')).rejects.toThrow('EAGAIN')
    revoke()
    await expect(waiting).rejects.toThrow('ECANCELED')
    await expect(client.run('upper')).rejects.toThrow('ECANCELED')
    expect(k.ps()).toEqual([blocker.pid])
    expect(k.stats().queued).toBe(0)
  } finally {
    k.close()
  }
})

test('revoking a live runner stops its Worker and releases the slot', async () => {
  const k = await Kernel.boot()
  try {
    const { client, revoke } = k.runner({ programs: { upper }, group: 82 })
    const active = client.run('upper')
    revoke()
    expect((await active).code).toBe(137)
    expect(k.stats().resources.pages).toBe(0)
    expect(k.stats().active).toBe(0)
  } finally {
    k.close()
  }
})
