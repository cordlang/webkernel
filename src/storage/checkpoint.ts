import type { FileChange, Bytes } from '../types.js'
// Single-file format: little-endian header length, UTF-8 manifest, raw payloads.
export function pack(volume: import('../fs.js').Volume, revision: number) {
  const entries: [string, number | null][] = [],
    chunks: Bytes[] = []
  for (const { path, data } of volume.snapshot()) {
    entries.push([path, data?.length ?? null])
    if (data) chunks.push(data)
  }
  const manifest = new TextEncoder().encode(
    JSON.stringify({ format: 1, revision, entries }),
  )
  const prefix = new DataView(new ArrayBuffer(4))
  prefix.setUint32(0, manifest.length, true)
  return new Blob([prefix, manifest, ...chunks])
}
export async function unpack(blob: Blob) {
  if (blob.size < 4 || blob.size > 128 * 1024 * 1024) throw Error('EIO')
  const bytes = await blob.arrayBuffer()
  const length = new DataView(bytes).getUint32(0, true)
  const json = new TextDecoder('utf-8', { fatal: true }).decode(
    new Uint8Array(bytes, 4, length),
  )
  const { format, revision, entries } = JSON.parse(json)
  if (
    format !== 1 ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Array.isArray(entries) ||
    entries.length > 4095
  )
    throw Error('EIO')
  let pos = 4 + length
  const changes: FileChange[] = entries.map(
    ([path, n]: [string, number | null]) => {
      if (n === null) return { op: 'mkdir', path }
      if (!Number.isSafeInteger(n) || n < 0 || pos + n > bytes.byteLength)
        throw Error('EIO')
      const data = new Uint8Array(bytes, pos, n)
      pos += n
      return { op: 'write', path, data }
    },
  )
  if (pos !== bytes.byteLength) throw Error('EIO')
  return { revision, changes }
}
