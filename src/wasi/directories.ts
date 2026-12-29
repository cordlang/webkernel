import type { View, DirectoryEntry, FileOutput } from "../types.js";
import { fileHandle, type Table, type Handle } from "./table.js";
import { R } from "./rights.js";
import { validName } from "./journal.js";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export function stat(v: DataView, ptr: number, type: number, size: number) {
  new Uint8Array(v.buffer, ptr, 64).fill(0);
  v.setUint8(ptr + 16, type);
  v.setBigUint64(ptr + 24, 1n, true);
  v.setBigUint64(ptr + 32, BigInt(size), true);
  return 0;
}
function path(view: View, ptr: number, len: number) {
  if (len < 0 || len > 16384) return 37;
  let raw: string;
  try {
    raw = decoder.decode(new Uint8Array(view().buffer, ptr, len));
  } catch {
    return 25;
  }
  if (raw.startsWith("/") || raw.includes("\\") || raw.includes("\0"))
    return 76;
  const parts: string[] = [];
  for (const item of raw.split("/")) {
    if (!item || item === ".") continue;
    if (item === "..") {
      if (!parts.length) return 76;
      parts.pop();
      continue;
    }
    if (!validName(item)) return 37;
    parts.push(item);
  }
  return parts.join("/");
}
function linkTarget(view: View, ptr: number, len: number) {
  if (len < 1 || len > 4096) return 37;
  let target: string;
  try {
    target = decoder.decode(new Uint8Array(view().buffer, ptr, len));
  } catch {
    return 25;
  }
  return target.startsWith("/") ||
    target.includes("\\") ||
    target.includes("\0")
    ? 76
    : target;
}
const join = (a: string, b: string) => (a ? (b ? a + "/" + b : a) : b);
function resolveEntry(
  view: View,
  dir: NonNullable<Handle["directory"]>,
  base: string,
  ptr: number,
  len: number,
  followLast = false,
) {
  const name = path(view, ptr, len);
  if (typeof name === "number") return name;
  let full = join(base, name);
  const seen = new Set<string>();
  for (let depth = 0; depth <= 40; depth++) {
    const parts = full ? full.split("/") : [];
    let current = "",
      restart = false;
    for (let i = 0; i < parts.length; i++) {
      current = join(current, parts[i]);
      const entry = dir.entries.get(current);
      const last = i === parts.length - 1;
      if (entry?.type === "symlink" && (!last || followLast)) {
        if (seen.has(current)) return 32;
        if (entry.resolved === undefined) return 44;
        seen.add(current);
        full = join(entry.resolved, parts.slice(i + 1).join("/"));
        restart = true;
        break;
      }
      if (!last && entry?.type !== "directory") return entry ? 54 : 44;
    }
    if (restart) continue;
    const slash = full.lastIndexOf("/");
    return {
      name: full,
      entry: dir.entries.get(full),
      parent: slash < 0 ? "" : full.slice(0, slash),
    };
  }
  return 32;
}

function targetName(parent: string, target: string) {
  if (
    typeof target !== "string" ||
    !target ||
    target.startsWith("/") ||
    target.includes("\\") ||
    target.includes("\0") ||
    target.length > 4096
  )
    return 76;
  const parts = parent ? parent.split("/") : [];
  for (const item of target.split("/")) {
    if (!item || item === ".") continue;
    if (item === "..") {
      if (!parts.length) return 76;
      parts.pop();
    } else if (!validName(item)) return 37;
    else parts.push(item);
  }
  return parts.join("/");
}

const fileType = (type: DirectoryEntry["type"]) =>
  type === "directory" ? 3 : type === "symlink" ? 7 : 4;
function output(journal: Table["journal"], entry: FileOutput) {
  return journal.record(entry);
}

export function directoryCalls(view: View, table: Table) {
  const { handles, journal } = table;
  const calls = {
    fd_prestat_get(fd: number, ptr: number) {
      const dir = handles.get(fd)?.directory;
      if (!dir) return 8;
      view().setUint32(ptr, 0, true);
      view().setUint32(ptr + 4, encoder.encode(dir.path).length, true);
      return 0;
    },
    fd_prestat_dir_name(fd: number, ptr: number, len: number) {
      const dir = handles.get(fd)?.directory;
      if (!dir) return 8;
      const bytes = encoder.encode(dir.path);
      if (len < bytes.length) return 37;
      new Uint8Array(view().buffer, ptr, bytes.length).set(bytes);
      return 0;
    },
    path_open(
      fd: number,
      flags: number,
      ptr: number,
      len: number,
      oflags: number,
      rights: bigint,
      inherit: bigint,
      fdflags: number,
      out: number,
    ) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (flags & ~1 || oflags & ~15 || fdflags & ~1) return 28;
      if (!(h.base & R.open) || rights & ~h.inherit || inherit & ~h.inherit)
        return 76;
      const create = Boolean(oflags & 1),
        directory = Boolean(oflags & 2),
        exclusive = Boolean(oflags & 4),
        truncate = Boolean(oflags & 8);
      if (create && (!(h.base & R.createFile) || !(rights & R.write)))
        return 76;
      if (truncate && !(rights & R.size)) return 76;
      if (fdflags && !(rights & R.flags)) return 76;
      if (rights & ~h.inherit || inherit & ~h.inherit) return 76;
      const found = resolveEntry(
        view,
        h.directory,
        h.relative ?? "",
        ptr,
        len,
        Boolean(flags & 1),
      );
      if (typeof found === "number") return found;
      const { name } = found;
      let file = h.directory.entries.get(name);
      if (file && create && exclusive) return 20;
      if (!file && !create) return 44;
      if (file?.type === "symlink") return 62;
      if (directory && file?.type !== "directory") return 54;
      if (file?.type === "directory" && !directory) return 31;
      let id = 35;
      while (handles.has(id)) id++;
      if (id >= 291) return 33;
      const dst = new DataView(view().buffer, out, 4);
      if (!file) {
        file = {
          type: directory ? "directory" : "file",
          size: 0,
          data: directory ? null : new Uint8Array(),
          mount: h.mount,
          name,
          original: false,
        };
        h.directory.entries.set(name, file);
        const error = output(journal, {
          mount: h.mount!,
          name,
          op: directory ? "mkdir" : "write",
          ...(directory ? {} : { data: file.data! }),
        });
        if (error) {
          h.directory.entries.delete(name);
          return error;
        }
      } else if (truncate && file.type === "file") {
        const error = journal.resize(file, 0);
        if (error) return error;
      }
      const opened = file!;
      const next: Handle = {
        kind: directory ? "directory" : "file",
        base: rights,
        inherit,
        directory: directory ? h.directory : undefined,
        relative: directory ? name : undefined,
        entry: opened.type === "file" ? opened : undefined,
        offset: 0,
        flags: fdflags,
      };
      handles.set(id, next);
      dst.setUint32(0, id, true);
      return 0;
    },
    path_create_directory(fd: number, ptr: number, len: number) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.pathCreateDirectory)) return 76;
      const found = resolveEntry(view, h.directory, h.relative ?? "", ptr, len);
      if (typeof found === "number") return found;
      if (!found.name) return 28;
      if (found.entry) return 20;
      const entry: DirectoryEntry = {
        type: "directory",
        size: 0,
        data: null,
        mount: h.mount,
        name: found.name,
        original: false,
      };
      const error = output(journal, {
        mount: h.mount!,
        name: found.name,
        op: "mkdir",
      });
      if (error) return error;
      h.directory.entries.set(found.name, entry);
      return 0;
    },
    path_symlink(
      oldptr: number,
      oldlen: number,
      fd: number,
      newptr: number,
      newlen: number,
    ) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.symlink)) return 76;
      const oldlenPath = linkTarget(view, oldptr, oldlen);
      if (typeof oldlenPath === "number") return oldlenPath;
      const found = resolveEntry(
        view,
        h.directory,
        h.relative ?? "",
        newptr,
        newlen,
      );
      if (typeof found === "number") return found;
      if (!found.name) return 28;
      if (found.entry) return 20;
      const resolved = targetName(found.parent, oldlenPath);
      if (typeof resolved === "number") return resolved;
      const entry: DirectoryEntry = {
        type: "symlink",
        size: encoder.encode(oldlenPath).length,
        data: null,
        target: oldlenPath,
        resolved,
        mount: h.mount,
        name: found.name,
        original: false,
      };
      const error = output(journal, {
        mount: h.mount!,
        name: found.name,
        op: "symlink",
        target: oldlenPath,
      });
      if (error) return error;
      h.directory.entries.set(found.name, entry);
      return 0;
    },
    path_readlink(
      fd: number,
      ptr: number,
      len: number,
      buffer: number,
      bufferLen: number,
      used: number,
    ) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.readlink)) return 76;
      const found = resolveEntry(view, h.directory, h.relative ?? "", ptr, len);
      if (typeof found === "number") return found;
      if (!found.entry) return 44;
      if (found.entry.type !== "symlink") return 28;
      const target = encoder.encode(found.entry.target ?? "");
      const count = Math.min(target.length, bufferLen);
      new Uint8Array(view().buffer, buffer, count).set(
        target.subarray(0, count),
      );
      view().setUint32(used, count, true);
      return 0;
    },
    path_unlink_file(fd: number, ptr: number, len: number) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.unlink)) return 76;
      const found = resolveEntry(view, h.directory, h.relative ?? "", ptr, len);
      if (typeof found === "number") return found;
      if (!found.entry) return 44;
      if (found.entry.type === "directory") return 31;
      const error = journal.remove(found.entry);
      if (error) return error;
      h.directory.entries.delete(found.name);
      return 0;
    },
    path_remove_directory(fd: number, ptr: number, len: number) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.removeDirectory)) return 76;
      const found = resolveEntry(view, h.directory, h.relative ?? "", ptr, len);
      if (typeof found === "number") return found;
      if (!found.entry) return 44;
      if (found.entry.type !== "directory") return 54;
      const prefix = found.name + "/";
      if ([...h.directory.entries.keys()].some((x) => x.startsWith(prefix)))
        return 55;
      const error = journal.remove(found.entry);
      if (error) return error;
      h.directory.entries.delete(found.name);
      return 0;
    },
    path_rename(
      fd: number,
      ptr: number,
      len: number,
      tofd: number,
      toptr: number,
      tolen: number,
    ) {
      const h = handles.get(fd),
        target = handles.get(tofd);
      if (!h?.directory || !target?.directory) return !h || !target ? 8 : 54;
      if (!(h.base & R.renameSource) || !(target.base & R.renameTarget))
        return 76;
      if (h.directory !== target.directory) return 76;
      const from = resolveEntry(view, h.directory, h.relative ?? "", ptr, len);
      const to = resolveEntry(
        view,
        target.directory,
        target.relative ?? "",
        toptr,
        tolen,
      );
      if (typeof from === "number") return from;
      if (typeof to === "number") return to;
      if (!from.entry) return 44;
      if (to.entry) return 20;
      if (
        from.entry.type === "directory" &&
        to.name.startsWith(from.name + "/")
      )
        return 28;
      const prefix = from.name + "/";
      const moved = [...h.directory.entries].filter(
        ([key]) => key === from.name || key.startsWith(prefix),
      );
      const links = new Map<DirectoryEntry, string>();
      for (const [old, entry] of moved) {
        if (entry.type !== "symlink" || entry.target?.startsWith("/")) continue;
        const nextName = to.name + old.slice(from.name.length);
        const slash = nextName.lastIndexOf("/");
        const resolved = targetName(
          slash < 0 ? "" : nextName.slice(0, slash),
          entry.target ?? "",
        );
        if (typeof resolved === "number") return resolved;
        links.set(entry, resolved);
      }
      const error = journal.rename(
        h.mount!,
        from.name,
        to.name,
        moved.map(([, entry]) => entry),
      );
      if (error) return error;
      for (const [old, entry] of moved) {
        h.directory.entries.delete(old);
        entry.name = to.name + old.slice(from.name.length);
        const resolved = links.get(entry);
        if (resolved !== undefined) entry.resolved = resolved;
        h.directory.entries.set(entry.name, entry);
      }
      return 0;
    },
    path_filestat_get(
      fd: number,
      flags: number,
      ptr: number,
      len: number,
      out: number,
    ) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.pathStat)) return 76;
      if (flags & ~1) return 28;
      const found = resolveEntry(
        view,
        h.directory,
        h.relative ?? "",
        ptr,
        len,
        Boolean(flags & 1),
      );
      if (typeof found === "number") return found;
      if (!found.entry) return 44;
      return stat(view(), out, fileType(found.entry.type), found.entry.size);
    },
    fd_readdir(
      fd: number,
      ptr: number,
      len: number,
      cookie: bigint,
      out: number,
    ) {
      const h = handles.get(fd);
      if (!h?.directory) return h ? 54 : 8;
      if (!(h.base & R.list)) return 76;
      const prefix = h.relative ? h.relative + "/" : "";
      const children = new Map<string, DirectoryEntry>();
      for (const [name, entry] of h.directory.entries) {
        if (!name.startsWith(prefix)) continue;
        const rest = name.slice(prefix.length);
        if (!rest || rest.includes("/")) continue;
        children.set(rest, entry);
      }
      if (cookie < 0n || cookie > BigInt(children.size)) return 28;
      const target = new Uint8Array(view().buffer, ptr, len);
      let index = 0,
        used = 0;
      for (const [name, entry] of children) {
        if (++index <= Number(cookie)) continue;
        if (used === len) break;
        const bytes = encoder.encode(name),
          record = new Uint8Array(24 + bytes.length);
        const header = new DataView(record.buffer);
        header.setBigUint64(0, BigInt(index), true);
        header.setUint32(16, bytes.length, true);
        header.setUint8(20, fileType(entry.type));
        record.set(bytes, 24);
        const part = record.subarray(0, len - used);
        target.set(part, used);
        used += part.length;
      }
      view().setUint32(out, used, true);
      return 0;
    },
  };
  return calls;
}
