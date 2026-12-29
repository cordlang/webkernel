// Worker-local cache. Compare actual bytes so mutations never reuse stale code.
const entries: { bytes: Uint8Array; module: WebAssembly.Module }[] = []
function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
export async function compile(bytes: Uint8Array) {
  const index = entries.findIndex((e) => equal(e.bytes, bytes))
  if (index >= 0) {
    const [hit] = entries.splice(index, 1)
    entries.unshift(hit)
    return hit.module
  }
  const module = await WebAssembly.compile(bytes as Uint8Array<ArrayBuffer>)
  if (bytes.length <= 262144) {
    entries.unshift({ bytes, module })
    if (entries.length > 4) entries.pop()
  }
  return module
}
