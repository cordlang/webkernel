import type {
  Context,
  DirectoryGrant,
  Mount,
  DirectoryEntry,
  Bytes,
} from "../types.js";
// Map guest descriptor numbers to explicit copies, never expose the volume.
export function guestContext(
  fs: import("../fs.js").Volume,
  args: string[],
  env: Record<string, string>,
  files: Record<number, string>,
  directories: Record<number, DirectoryGrant> = {},
): Context {
  if (
    !Array.isArray(args) ||
    args.length > 256 ||
    Object.keys(env).length > 256
  )
    throw Error("E2BIG");
  const environment = Object.entries(env).map(([key, value]) => {
    if (!key || key.includes("=") || typeof value !== "string")
      throw Error("EINVAL");
    return key + "=" + value;
  });
  let size = 0;
  const encode = (value: string) => {
    if (typeof value !== "string" || value.includes("\0"))
      throw Error("EINVAL");
    size += value.length + 1;
    if (size > 16384) throw Error("E2BIG");
    return new TextEncoder().encode(value + "\0");
  };
  const descriptors: [number, Bytes][] = [];
  let total = 0;
  for (const [key, path] of Object.entries(files)) {
    const fd = Number(key);
    if (!Number.isInteger(fd) || fd < 3 || fd > 34 || String(fd) !== key)
      throw Error("EBADF");
    total += fs.stat(path).size;
    if (total > 1048576) throw Error("EFBIG");
    descriptors.push([fd, fs.read(path)]);
  }
  const mounts: Mount[] = [];
  const roots = new Map<string, boolean>();
  let count = 0;
  for (const [key, { path, rights = [] }] of Object.entries(directories)) {
    const fd = Number(key);
    if (
      !Number.isInteger(fd) ||
      fd < 3 ||
      fd > 34 ||
      String(fd) !== key ||
      Object.hasOwn(files, key)
    )
      throw Error("EBADF");
    if (
      !Array.isArray(rights) ||
      rights.some(
        (r) =>
          !["read", "list", "stat", "write", "create", "symlink"].includes(r),
      )
    )
      throw Error("EINVAL");
    if (rights.includes("create") && !rights.includes("write"))
      throw Error("EINVAL");
    const root = fs.resolve(path);
    const writable = rights.includes("write");
    for (const [existing, isWritable] of roots) {
      if (
        (existing === root ||
          root.startsWith(existing.replace(/\/$/, "") + "/") ||
          existing.startsWith(root.replace(/\/$/, "") + "/")) &&
        (writable || isWritable)
      )
        throw Error("EINVAL");
    }
    roots.set(root, writable);
    const entries = new Map<string, DirectoryEntry>();
    const visit = (absolute: string, relative: string) => {
      for (const child of fs.list(absolute)) {
        if (++count > 4096) throw Error("E2BIG");
        const name = child.slice(child.lastIndexOf("/") + 1);
        const local = relative ? relative + "/" + name : name;
        const info = fs.lstat(child);
        total += new TextEncoder().encode(name).length;
        const copy =
          (rights.includes("read") || writable) && info.type === "file";
        if (copy) total += info.size;
        if (total > 1048576) throw Error("EFBIG");
        const entry: DirectoryEntry = {
          type: info.type,
          size: info.size,
          data: copy ? fs.read(child) : null,
          mount: fd,
          name: local,
          original: true,
        };
        if (info.type === "symlink") {
          entry.target = fs.readlink(child);
          const resolved = fs.resolve(child);
          if (
            resolved !== root &&
            root !== "/" &&
            !resolved.startsWith(root + "/")
          )
            throw Error("EACCES");
          entry.resolved =
            resolved === root
              ? ""
              : resolved.slice(root === "/" ? 1 : root.length + 1);
        }
        entries.set(local, entry);
        if (info.type === "directory") visit(child, local);
      }
    };
    visit(root, "");
    mounts.push([fd, { path: root, rights: [...rights], entries }]);
  }
  return {
    mounts,
    args: args.map(encode),
    env: environment.map(encode),
    descriptors,
  };
}
