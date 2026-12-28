// Worker-local cache. Compare actual bytes so mutations never reuse stale code.
const entries = []
export async function compile(bytes) {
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
  const module = await WebAssembly.compile(bytes)
  if (bytes.length <= 262144) {
    entries.unshift({ bytes, module })
    if (entries.length > 4) entries.pop()
  }
  return module
}
