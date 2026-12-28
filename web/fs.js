function pathOf(path) {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.length > 4096 ||
    path.includes('\0')
  )
    throw Error('EINVAL')
  const parts = []
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.pop()) throw Error('EACCES')
    } else if (part && part !== '.') parts.push(part)
  }
  return '/' + parts.join('/')
}
const parent = (p) => p.slice(0, p.lastIndexOf('/')) || '/'
const bytes = (s) => new TextEncoder().encode(s)
export class Volume {
  #tree = new Map([['/', null]])
  #size = 0
  get usedBytes() {
    return this.#size
  }
  #version = 0
  get version() {
    return this.#version
  }
  #entry(path) {
    const value = this.#tree.get(pathOf(path))
    if (value === undefined) throw Error('ENOENT')
    return value
  }
  stat(path) {
    const value = this.#entry(path)
    return {
      type: value === null ? 'directory' : 'file',
      size: value?.length ?? 0,
    }
  }
  read(path) {
    const data = this.#entry(path)
    if (!data) throw Error('EISDIR')
    return data.slice()
  }
  text(path) {
    return new TextDecoder().decode(this.read(path))
  }
  list(path = '/') {
    const p = pathOf(path)
    if (this.#entry(p) !== null) throw Error('ENOTDIR')
    return [...this.#tree.keys()]
      .filter((k) => k !== p && parent(k) === p)
      .sort()
  }
  // Immutable file buffers make a shallow map copy sufficient for rollback.
  apply(changes, expected = this.version) {
    if (expected !== this.version) throw Error('ESTALE')
    const next = new Map(this.#tree)
    let size = this.#size
    for (const { op, path, data, to } of changes) {
      const p = pathOf(path)
      if (p === '/') throw Error('EBUSY')
      if (next.get(parent(p)) !== null) throw Error('ENOTDIR')
      switch (op) {
        case 'mkdir':
          if (next.has(p)) throw Error('EEXIST')
          next.set(p, null)
          break
        case 'rename': {
          const target = pathOf(to)
          if (!next.has(p)) throw Error('ENOENT')
          if (next.has(target)) throw Error('EEXIST')
          if (target.startsWith(p + '/')) throw Error('EINVAL')
          if (next.get(parent(target)) !== null) throw Error('ENOTDIR')
          for (const [key, value] of [...next]) {
            if (key === p || key.startsWith(p + '/')) {
              const moved = target + key.slice(p.length)
              if (moved.length > 4096) throw Error('ENAMETOOLONG')
              next.delete(key)
              next.set(moved, value)
            }
          }
          break
        }
        case 'append':
        case 'write': {
          if (next.get(p) === null) throw Error('EISDIR')
          const value = typeof data === 'string' ? bytes(data) : data
          if (!(value instanceof Uint8Array)) throw Error('EINVAL')
          const previous = op === 'append' ? next.get(p) : undefined
          const offset = previous?.length ?? 0
          size += offset + value.length - (next.get(p)?.length ?? 0)
          if (size > 16777216) throw Error('ENOSPC')
          const buffer = new Uint8Array(offset + value.length)
          if (previous) buffer.set(previous)
          buffer.set(value, offset)
          next.set(p, buffer)
          break
        }
        case 'remove':
          if (!next.has(p)) throw Error('ENOENT')
          if ([...next.keys()].some((k) => parent(k) === p))
            throw Error('ENOTEMPTY')
          size -= next.get(p)?.length ?? 0
          next.delete(p)
          break
        default:
          throw Error('EINVAL')
      }
      if (next.size > 4096) throw Error('ENOSPC')
    }
    this.#size = size
    this.#tree = next
    return ++this.#version
  }
  snapshot() {
    return [...this.#tree]
      .slice(1)
      .map(([path, data]) =>
        data
          ? { op: 'write', path, data: data.slice() }
          : { op: 'mkdir', path },
      )
  }
  restore(snapshot, expected = this.version) {
    const fresh = new Volume()
    fresh.apply(snapshot)
    if (expected !== this.version) throw Error('ESTALE')
    this.#size = fresh.#size
    this.#tree = fresh.#tree
    return ++this.#version
  }
}
