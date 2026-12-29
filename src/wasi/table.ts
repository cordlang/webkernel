import type { Bytes, DirectoryEntry, Mount } from '../types.js'
import { directoryRights, R, readOnly } from './rights.js'
import { Journal } from './journal.js'
export interface Handle {
  kind: 'in' | 'out' | 'file' | 'directory'
  base: bigint
  inherit: bigint
  offset: number
  flags: number
  entry?: DirectoryEntry
  directory?: Mount[1]
  mount?: number
  relative?: string
}
const handle = (kind: Handle['kind'], base: bigint): Handle => ({
  kind,
  base,
  inherit: 0n,
  offset: 0,
  flags: 0,
})
export function fileHandle(
  entry: DirectoryEntry,
  rights: bigint,
  flags = 0,
): Handle {
  return { ...handle('file', rights), entry, flags }
}
export function table(
  input: Bytes,
  files: [number, Bytes][],
  mounts: Mount[],
  journal: Journal,
) {
  const handles = new Map<number, Handle>()
  const stdin = handle('in', R.read | R.stat | R.poll)
  stdin.entry = { type: 'file', data: input, size: input.length }
  handles.set(0, stdin)
  for (const fd of [1, 2])
    handles.set(fd, handle('out', R.write | R.stat | R.poll))
  for (const [fd, data] of files)
    handles.set(
      fd,
      fileHandle({ type: 'file', data, size: data.length }, readOnly),
    )
  for (const [fd, directory] of mounts) {
    const { base, inherit } = directoryRights(directory)
    handles.set(fd, {
      ...handle('directory', base),
      directory,
      inherit,
      mount: fd,
      relative: '',
    })
  }
  return { handles, journal }
}
export type Table = ReturnType<typeof table>
