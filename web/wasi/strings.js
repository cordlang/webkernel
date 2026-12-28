export function stringTable(view, values) {
  return {
    sizes(count, size) {
      const v = view()
      v.setUint32(count, values.length, true)
      v.setUint32(
        size,
        values.reduce((n, b) => n + b.length, 0),
        true,
      )
      return 0
    },
    get(table, ptr) {
      const v = view()
      for (const value of values) {
        v.setUint32(table, ptr, true)
        new Uint8Array(v.buffer, ptr, value.length).set(value)
        ptr += value.length
        table += 4
      }
      return 0
    },
  }
}
