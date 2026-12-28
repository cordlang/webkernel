// Map guest descriptor numbers to explicit copies, never expose the volume.
export function guestContext(fs, args, env, files) {
  if (
    !Array.isArray(args) ||
    args.length > 256 ||
    Object.keys(env).length > 256
  )
    throw Error('E2BIG')
  const environment = Object.entries(env).map(([key, value]) => {
    if (!key || key.includes('=') || typeof value !== 'string')
      throw Error('EINVAL')
    return key + '=' + value
  })
  let size = 0
  const encode = (value) => {
    if (typeof value !== 'string' || value.includes('\0')) throw Error('EINVAL')
    size += value.length + 1
    if (size > 16384) throw Error('E2BIG')
    return new TextEncoder().encode(value + '\0')
  }
  const descriptors = []
  let total = 0
  for (const [key, path] of Object.entries(files)) {
    const fd = Number(key)
    if (!Number.isInteger(fd) || fd < 3 || fd > 34 || String(fd) !== key)
      throw Error('EBADF')
    total += fs.stat(path).size
    if (total > 1048576) throw Error('EFBIG')
    descriptors.push([fd, fs.read(path)])
  }
  return { args: args.map(encode), env: environment.map(encode), descriptors }
}
