import { Kernel } from '../web/kernel.js'
export async function interactive() {
  const kernel = await Kernel.boot()
  try {
    const echo = new Uint8Array(
      await (
        await fetch(new URL('../web/echo.wasm', import.meta.url))
      ).arrayBuffer(),
    )
    const job = kernel.spawn(echo, { ipc: true })
    const seen = []
    const first = new Promise((resolve) =>
      job.port.onData((bytes, fd) => {
        if (fd === 1) {
          seen.push(...bytes)
          resolve()
        }
      }),
    )
    await job.port.write('abc')
    await Promise.race([
      first,
      job.done.then(() => {
        throw Error('no live output')
      }),
    ])
    await job.port.write(new Uint8Array(5000).fill(42))
    job.port.end()
    const r = await job.done
    if (r.code !== 0 || seen.length !== 5003 || r.stdout[5002] !== 42)
      throw Error('bad IPC')
  } finally {
    kernel.close()
  }
}
