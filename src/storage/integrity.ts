import { pack, unpack } from './checkpoint.js'
const magic = Uint8Array.of(87, 75, 48, 51)
async function digest(blob: Blob) {
  return new Uint8Array(
    await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
  )
}
export async function seal(
  volume: import('../fs.js').Volume,
  revision: number,
) {
  const payload = pack(volume, revision)
  const hash = await digest(payload)
  return { blob: new Blob([magic, hash, payload]), token: hash.join('.') }
}
export async function verify(file: Blob, legacy = false) {
  if (file.size > 128 * 1024 * 1024 || file.size < 4) throw Error('EIO')
  const header = new Uint8Array(await file.slice(0, 36).arrayBuffer())
  const sealed = magic.every((b, i) => header[i] === b)
  if (!sealed && !legacy) throw Error('EIO')
  const payload = sealed ? file.slice(36) : file
  const hash = await digest(payload)
  if (sealed && !hash.every((b, i) => header[i + 4] === b)) throw Error('EIO')
  return { ...(await unpack(payload)), token: hash.join('.') }
}
