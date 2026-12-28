// Inspect only the memory section. The engine validates the complete binary.
// No memory imports are supplied. Refuse unbounded, shared and memory64 guests.
export function checkMemory(bytes: Uint8Array, maxPages: number) {
  let offset = 8
  function u32() {
    let value = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = bytes[offset++]
      if (b === undefined || (shift === 28 && b > 15)) throw Error('ENOEXEC')
      value += (b & 127) * 2 ** shift
      if (b < 128) return value
    }
    throw Error('ENOEXEC')
  }
  while (offset < bytes.length) {
    const id = bytes[offset++]
    const length = u32()
    const end = offset + length
    if (end > bytes.length) throw Error('ENOEXEC')
    if (id === 5) {
      if (u32() > 1) throw Error('ENOMEM')
      if (offset < end) {
        if (u32() !== 1) throw Error('ENOMEM')
        const min = u32(),
          max = u32()
        if (min > max || max > maxPages) throw Error('ENOMEM')
      }
    }
    offset = end
  }
}
