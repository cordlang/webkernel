import type { Volume } from '../fs.js'
import type { FileOutput, Mount, FileChange } from '../types.js'
import { maxBytes, maxChanges, validName } from '../wasi/journal.js'

// The supervisor resolves guest names against the original grants, never a guest path.
export function commit(
  fs: Volume,
  version: number,
  mounts: Mount[] = [],
  output: FileOutput[],
) {
  if (!output.length) return
  if (output.length > maxChanges) throw Error('ENOSPC')
  const dirs = new Map(mounts)
  const seen = new Set<string>()
  const edits: FileChange[] = []
  let total = 0
  for (const { mount, name, data } of output) {
    const dir = dirs.get(mount)
    if (
      !dir?.rights.includes('write') ||
      typeof name !== 'string' ||
      !validName(name) ||
      !(data instanceof Uint8Array)
    )
      throw Error('EACCES')
    const entry = dir.entries.get(name)
    if (entry ? entry.type !== 'file' : !dir.rights.includes('create'))
      throw Error('EACCES')
    const path = dir.path.replace(/\/$/, '') + '/' + name
    if (seen.has(path)) throw Error('EINVAL')
    seen.add(path)
    total += data.length
    if (total > maxBytes) throw Error('ENOSPC')
    edits.push({ op: 'write', path, data })
  }
  fs.apply(edits, version)
}
