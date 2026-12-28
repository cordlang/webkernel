// Worker-local cache. Compare actual bytes so mutations never reuse stale code.
const entries: { bytes: Uint8Array; module: WebAssembly.Module }[] = []
export async function compile(bytes: Uint8Array) {
  const index = entries.findIndex(
    (e) =>
      e.bytes.length === bytes.length &&
      e.bytes.every((b, i) => bytes[i] === b),
  )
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
