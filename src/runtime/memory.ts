// Parse the resource declarations before compiling. The engine still validates
// the complete binary. Only local wasm32 memory and MVP reference tables are admitted.
export function checkMemory(
  bytes: Uint8Array,
  maxPages: number,
  maxTableElements = 65536,
) {
  let offset = 8,
    end = bytes.length
  function byte() {
    if (offset >= end) throw Error('ENOEXEC')
    return bytes[offset++]
  }
  function u32() {
    let value = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = byte()
      if (shift === 28 && b > 15) throw Error('ENOEXEC')
      value += (b & 127) * 2 ** shift
      if (b < 128) return value
    }
    throw Error('ENOEXEC')
  }
  function limits(cap: number) {
    if (u32() !== 1) throw Error('ENOMEM')
    const min = u32(),
      max = u32()
    if (min > max || max > cap) throw Error('ENOMEM')
    return max
  }
  let tables = maxTableElements
  while (offset < bytes.length) {
    const id = byte()
    const length = u32()
    end = offset + length
    if (end > bytes.length) throw Error('ENOEXEC')
    if (id === 4) {
      const count = u32()
      if (count > 16) throw Error('ENOMEM')
      for (let i = 0; i < count; i++) {
        const type = byte()
        if (type !== 0x70 && type !== 0x6f) throw Error('ENOTSUP')
        tables -= limits(tables)
      }
    } else if (id === 5) {
      const count = u32()
      if (count > 1) throw Error('ENOMEM')
      if (count) limits(maxPages)
    }
    offset = end
    end = bytes.length
  }
}
