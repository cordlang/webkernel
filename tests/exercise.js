import { Kernel } from '../web/kernel.js'
const check = (v, msg) => {
  if (!v) throw Error(msg)
}
export async function exercise() {
  const k = await Kernel.boot()
  const mod = new Uint8Array(
    await (
      await fetch(new URL('../web/upper.wasm', import.meta.url))
    ).arrayBuffer(),
  )
  const write = (path, data) => ({ op: 'write', path, data })
  k.fs.apply([write('/upper', mod)])
  const run = () =>
    k.pipeline(['/upper', '/upper'], { stdin: 'hola ñ', out: '/out' })
  check((await run()).code === 0 && k.fs.text('/out') === 'HOLA ñ', 'pipe')
  const pending = run()
  k.fs.apply([write('/out', 'new')])
  check(
    (await pending.then(
      () => false,
      (e) => e.message === 'ESTALE',
    )) && k.fs.text('/out') === 'new',
    'conflict',
  )
  const busy = Array.from({ length: 16 }, () => k.spawn(mod))
  try {
    k.spawn(mod)
    throw Error('overflow')
  } catch (e) {
    check(e.message === 'EAGAIN', 'capacity')
  }
  k.close()
  check(
    (await Promise.all(busy.map((p) => p.done))).every((r) => r.code === 137),
    'cancel',
  )
  check(
    (await k.spawn(mod, { limit: 1, stdin: 'ab' }).done).error === 'EFBIG',
    'quota',
  )
  check((await k.spawn(new Uint8Array()).done).code === 126, 'invalid')
  // (module (func (export "_start") loop br 0 end))
  const loop = Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 10, 1, 6, 95,
    115, 116, 97, 114, 116, 0, 0, 10, 9, 1, 7, 0, 3, 64, 12, 0, 11, 11,
  ])
  check(WebAssembly.validate(loop), 'loop fixture')
  check((await k.spawn(loop, { timeout: 200 }).done).code === 124, 'timeout')
  check(!k.ps().length, 'leak')
  const times = []
  for (let i = 0; i < 20; i++) {
    const r = await k.spawn(mod, { stdin: 'abc' }).done
    check(r.code === 0 && r.stdout[0] === 65, 'benchmark')
    times.push(r.elapsed)
  }
  times.sort((a, b) => a - b)
  k.close()
  return 'PASS · 20 spawns · p50 ' + times[9] + ' ms · p95 ' + times[18] + ' ms'
}
