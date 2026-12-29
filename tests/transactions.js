import { Kernel } from '../web/kernel.js'
const check = (ok, label) => {
  if (!ok) throw Error(label)
}
export async function transactions() {
  const k = await Kernel.boot()
  const module = new Uint8Array(
    await (
      await fetch(new URL('../web/copy.wasm', import.meta.url))
    ).arrayBuffer(),
  )
  const directories = { 3: { path: '/out', rights: ['write', 'create'] } }
  const path = '/out/result'
  try {
    k.fs.apply([{ op: 'mkdir', path: '/out' }])
    const denied = await k.run(module, {
      directories: { 3: { path: '/out', rights: ['read'] } },
    })
    check(
      denied.code === 76 && !k.fs.list('/out').length,
      'write without grant',
    )
    const copy = k.spawn(module, { ipc: true, directories })
    await copy.port.write(new Uint8Array(9000).fill(7))
    await copy.port.write('ok')
    check(!k.fs.list('/out').length, 'dirty read')
    copy.port.end()
    const result = await copy.done
    check(result.code === 0, result.error ?? 'copy failed')
    const bytes = k.fs.read(path)
    check(
      bytes.length === 9002 && bytes[8999] === 7 && bytes[9001] === 107,
      'copy output',
    )
    const canceled = k.spawn(module, { ipc: true, directories })
    await canceled.port.write('discard')
    canceled.kill()
    check(
      (await canceled.done).code === 137 && k.fs.stat(path).size === 9002,
      'rollback',
    )
    const stale = k.spawn(module, { ipc: true, directories })
    await stale.port.write('discard')
    k.fs.apply([{ op: 'write', path, data: 'host' }])
    stale.port.end()
    check(
      (await stale.done).error === 'ESTALE' && k.fs.text(path) === 'host',
      'conflict',
    )
    const tooLarge = k.spawn(module, { ipc: true, directories })
    for (let i = 0; i < 16; i++)
      await tooLarge.port.write(new Uint8Array(65536))
    await tooLarge.port.write('!').catch(() => {})
    tooLarge.port.end()
    check(
      (await tooLarge.done).code === 27 && k.fs.text(path) === 'host',
      'quota rollback',
    )
  } finally {
    k.close()
  }
}
