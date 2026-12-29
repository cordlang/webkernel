import type { Bytes, Input, LiveEvent } from '../types.js'
// Single producer / consumer mailbox. Only the Worker can block.
// State is the unread byte count, 0 for empty and -1 for EOF.
export function mailbox() {
  if (typeof SharedArrayBuffer === 'undefined') throw Error('ENOTSUP')
  const buffer = new SharedArrayBuffer(65540)
  const state = new Int32Array(buffer, 0, 1)
  let pending: { resolve: () => void; reject: (e: Error) => void } | null =
      null,
    ended = false,
    closed = false
  const listeners = new Set<(data: Bytes, fd: number) => void>()
  function publish(n: number) {
    Atomics.store(state, 0, n)
    Atomics.notify(state, 0)
  }
  return {
    buffer,
    port: {
      async write(data: Input) {
        if (ended || closed) throw Error('EPIPE')
        if (pending) throw Error('EAGAIN')
        if (typeof data === 'string') data = new TextEncoder().encode(data)
        if (!(data instanceof Uint8Array)) throw Error('EINVAL')
        if (data.length > 65536) throw Error('EFBIG')
        if (!data.length) return
        new Uint8Array(buffer, 4).set(data)
        const promise=new Promise<void>((resolve,reject)=>{
          pending={resolve,reject}
          publish(data.length)
        })
        // A supervisor may terminate the job while a producer is waiting.
        void promise.catch(()=>{})
        return promise
      },
      end() {
        ended = true
        if (!pending && !closed) publish(-1)
      },
      onData(listener: (data: Bytes, fd: number) => void) {
        if (typeof listener !== 'function' || closed) throw Error('EINVAL')
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    receive(event: LiveEvent) {
      const { kind } = event
      if (kind === 'ack') {
        pending?.resolve()
        pending = null
        if (ended) publish(-1)
      } else if (kind === 'data') {
        for (const fn of listeners) fn(event.data, event.fd)
      }
    },
    close() {
      closed = true
      publish(-1)
      const waiting=pending
      pending=null
      waiting?.reject(Error('EPIPE'))
      listeners.clear()
    },
  }
}

export function reader(buffer: SharedArrayBuffer) {
  const state = new Int32Array(buffer, 0, 1)
  let offset = 0
  return (target: Uint8Array, wait: boolean) => {
    let n = Atomics.load(state, 0)
    while (n === 0 && wait) {
      Atomics.wait(state, 0, 0)
      n = Atomics.load(state, 0)
    }
    if (n <= 0) return 0
    const size = Math.min(n, target.length)
    target.set(new Uint8Array(buffer, 4 + offset, size))
    offset += size
    if (n === size) {
      offset = 0
      Atomics.store(state, 0, 0)
      postMessage({ kind: 'ack' })
    } else Atomics.store(state, 0, n - size)
    return size
  }
}
