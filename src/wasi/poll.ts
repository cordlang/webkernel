import type { View } from '../types.js'
import type { Table } from './table.js'
import { R } from './rights.js'

const now = (clock: number) =>
  clock === 0
    ? BigInt(Date.now()) * 1000000n
    : BigInt(Math.floor(performance.now() * 1e6))
type Subscription = {
  user: bigint
  type: number
  value: number
  deadline: bigint
}
type Ready = { error: number; bytes: number; flags: number }
const ready = (bytes = 0, flags = 0, error = 0): Ready => ({
  error,
  bytes,
  flags,
})

export function clocks(view: View, table: Table, channel?: SharedArrayBuffer) {
  const state = channel ? new Int32Array(channel, 0, 1) : null
  function readiness({ type, value, deadline }: Subscription) {
    if (type === 0) return now(value) >= deadline ? ready() : null
    const h = table.handles.get(value)
    if (!h) return ready(0, 0, 8)
    const right = type === 1 ? R.read : R.write
    if (!(h.base & R.poll) || !(h.base & right)) return ready(0, 0, 76)
    if (type === 2) return ready()
    if (state && h.kind === 'in') {
      const n = Atomics.load(state, 0)
      return n === 0 ? null : n === -1 ? ready(0, 1) : ready(n)
    }
    return ready(Math.max(0, (h.entry?.size ?? 0) - h.offset))
  }
  return {
    clock_res_get(id: number, ptr: number) {
      if (id !== 0 && id !== 1) return 28
      view().setBigUint64(ptr, id === 0 ? 1000000n : 100000n, true)
      return 0
    },
    clock_time_get(id: number, _precision: bigint, ptr: number) {
      if (id !== 0 && id !== 1) return 28
      view().setBigUint64(ptr, now(id), true)
      return 0
    },
    sched_yield() {
      return 0
    },
    poll_oneoff(input: number, output: number, count: number, result: number) {
      if (count < 1 || count > 1024) return 28
      const v = view()
      const events = new DataView(v.buffer, output, count * 32)
      const total = new DataView(v.buffer, result, 4)
      const subscriptions: Subscription[] = []
      let watchesInput = false
      for (let i = 0; i < count; i++) {
        const ptr = input + 48 * i
        const user = v.getBigUint64(ptr, true)
        const type = v.getUint8(ptr + 8)
        const value = v.getUint32(ptr + 16, true)
        if (type > 2) return 28
        let deadline = 0n
        if (type === 0) {
          const flags = v.getUint16(ptr + 40, true)
          if (value > 1 || flags > 1) return 28
          deadline = v.getBigUint64(ptr + 24, true) + (flags ? 0n : now(value))
        } else if (type === 1 && value === 0 && state) watchesInput = true
        subscriptions.push({ user, type, value, deadline })
      }
      // Atomics.wait is used only inside the guest Worker. Compare against zero
      // to avoid losing a write between the readiness check and the wait.
      let sleeper = watchesInput ? state : null
      for (;;) {
        let n = 0,
          wait = Infinity
        for (const item of subscriptions) {
          const event = readiness(item)
          if (!event) {
            if (!item.type)
              wait = Math.min(
                wait,
                Number(item.deadline - now(item.value)) / 1e6,
              )
            continue
          }
          const ptr = n++ * 32
          new Uint8Array(events.buffer, output + ptr, 32).fill(0)
          events.setBigUint64(ptr, item.user, true)
          events.setUint16(ptr + 8, event.error, true)
          events.setUint8(ptr + 10, item.type)
          events.setBigUint64(ptr + 16, BigInt(event.bytes), true)
          events.setUint16(ptr + 24, event.flags, true)
        }
        if (n) {
          total.setUint32(0, n, true)
          return 0
        }
        if (typeof SharedArrayBuffer === 'undefined') return 58
        sleeper ??= new Int32Array(new SharedArrayBuffer(4))
        try {
          Atomics.wait(sleeper, 0, 0, Math.max(0, wait))
        } catch {
          return 58
        }
      }
    },
  }
}
