import { Kernel } from '../web/kernel.js'
const echo = new Uint8Array(await Bun.file('web/echo.wasm').arrayBuffer())
const filter = new Uint8Array(await Bun.file('web/upper.wasm').arrayBuffer())
const k = await Kernel.boot({ limits: { processes: 2, pages: 4 } })
try {
  const hold = k.spawn(echo, { maxPages: 3, ipc: true })
  const large = k.run(filter, { maxPages: 4 })
  const start = performance.now()
  let completed = 0
  const work = Array.from({ length: 4 }, () =>
    k.run(filter, { maxPages: 1, stdin: 'abc' }).then((result) => {
      if (result.stdout[0] !== 65) throw Error('unexpected output')
      completed++
      return performance.now() - start
    }),
  )
  await Bun.sleep(150)
  const early = completed
  hold.port.end()
  const ms = await Promise.all(work)
  if ((await hold.done).code || (await large).code) throw Error('job failed')
  console.log({ early, latencies: ms.map((x) => +x.toFixed(2)) })
} finally {
  k.close()
}
