import type { DirectoryGrant } from "../types.js";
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
  pathCreateDirectory: 512n,
  createFile: 1024n,
  linkSource: 2048n,
  linkTarget: 4096n,
  open: 8192n,
  list: 16384n,
  readlink: 32768n,
  renameSource: 65536n,
  renameTarget: 131072n,
  pathStat: 262144n,
  pathSize: 524288n,
  pathTimes: 1048576n,
  stat: 2097152n,
  size: 4194304n,
  times: 8388608n,
  symlink: 16777216n,
  removeDirectory: 33554432n,
  unlink: 67108864n,
  poll: 134217728n,
};
export const fileBase =
  R.seek | R.flags | R.tell | R.stat | R.size | R.advise | R.poll;
export const readOnly = fileBase | R.read;
export function directoryRights({ rights }: DirectoryGrant) {
  let base = R.stat,
    inherit = 0n;
  if (rights.includes("list")) base |= R.list;
  if (rights.includes("stat")) base |= R.pathStat;
  if (rights.includes("read")) {
    base |= R.open;
    inherit |= readOnly;
  }
  if (rights.includes("create")) {
    base |= R.open | R.pathCreateDirectory | R.createFile;
    inherit |=
      R.createFile |
      R.dataSync |
      R.read |
      R.seek |
      R.flags |
      R.sync |
      R.tell |
      R.write |
      R.advise |
      R.allocate |
      R.stat |
      R.size |
      R.times |
      R.poll;
  }
  if (rights.includes("write")) {
    base |=
      R.open |
      R.createFile |
      R.pathCreateDirectory |
      R.unlink |
      R.removeDirectory |
      R.renameSource |
      R.renameTarget |
      R.pathSize |
      R.pathTimes |
      R.linkSource |
      R.linkTarget;
    inherit |=
      fileBase | R.read | R.write | R.dataSync | R.sync | R.allocate | R.times;
  }
  if (rights.includes("symlink")) base |= R.readlink | R.symlink;
  return { base, inherit };
}
