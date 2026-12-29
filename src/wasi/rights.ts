import type { DirectoryGrant } from '../types.js'
// WASI preview1 rights bitmap. A descriptor can lose rights but never add them.
export const R = {
  dataSync: 1n,
  read: 2n,
  seek: 4n,
  flags: 8n,
  sync: 16n,
  tell: 32n,
  write: 64n,
  advise: 128n,
  allocate: 256n,
  create: 1024n,
  open: 8192n,
  list: 16384n,
  pathStat: 262144n,
  pathSize: 524288n,
  stat: 2097152n,
  size: 4194304n,
  poll: 134217728n,
}
export const fileBase = R.seek | R.tell | R.stat | R.advise | R.poll
export const readOnly = fileBase | R.read
export function directoryRights({ rights }: DirectoryGrant) {
  let base = R.stat,
    inherit = 0n
  if (rights.includes('list')) base |= R.list
  if (rights.includes('stat')) base |= R.pathStat
  if (rights.includes('read')) {
    base |= R.open
    inherit |= readOnly
  }
  if (rights.includes('create')) base |= R.create
  if (rights.includes('write')) {
    base |= R.open | R.pathSize
    inherit |=
      fileBase | R.write | R.size | R.sync | R.dataSync | R.allocate | R.flags
  }
  return { base, inherit }
}
