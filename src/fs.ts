import type {
  Bytes,
  Snapshot,
  FileChange,
  VolumeRight,
  VolumeEvent,
  VolumeWatcher,
  VolumeWatchOptions,
} from "./types.js";
import { scope } from "./storage/scope.js";
export function pathOf(path: string) {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.length > 4096 ||
    path.includes("\0")
  )
    throw Error("EINVAL");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") {
      if (!parts.pop()) throw Error("EACCES");
    } else if (part && part !== ".") parts.push(part);
  }
  return "/" + parts.join("/");
}
type Link = { kind: "symlink"; target: string };
type Value = Bytes | null | Link;
const isLink = (v: Value | undefined): v is Link =>
  Boolean(v && !(v instanceof Uint8Array) && "kind" in v);
const parent = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
const bytes = (s: string) => new TextEncoder().encode(s);

function resolveTree(
  tree: Map<string, Value>,
  path: string,
  followLast = true,
  seen = new Set<string>(),
  depth = 0,
): string {
  if (depth > 40) throw Error("ELOOP");
  const clean = pathOf(path),
    parts = clean.split("/").filter(Boolean);
  let current = "";
  for (let i = 0; i < parts.length; i++) {
    current += "/" + parts[i];
    const value = tree.get(current);
    if (isLink(value) && (followLast || i < parts.length - 1)) {
      if (seen.has(current)) throw Error("ELOOP");
      const next = new Set(seen);
      next.add(current);
      const destination = value.target.startsWith("/")
        ? pathOf(value.target)
        : pathOf(parent(current) + "/" + value.target);
      return resolveTree(
        tree,
        destination +
          (parts.length > i + 1 ? "/" + parts.slice(i + 1).join("/") : ""),
        followLast,
        next,
        depth + 1,
      );
    }
    if (i < parts.length - 1) {
      if (!tree.has(current)) throw Error("ENOENT");
      if (tree.get(current) !== null) throw Error("ENOTDIR");
    }
  }
  return current || "/";
}

export class Volume {
  #tree = new Map<string, Value>([["/", null]]);
  #size = 0;
  #version = 0;
  #watchers = new Map<
    number,
    { path: string; recursive: boolean; callback: VolumeWatcher }
  >();
  #watcherId = 0;
  get usedBytes() {
    return this.#size;
  }
  get version() {
    return this.#version;
  }
  #resolve(
    path: string,
    followLast = true,
    seen = new Set<string>(),
    depth = 0,
  ): string {
    return resolveTree(this.#tree, path, followLast, seen, depth);
  }
  resolve(path: string, followLast = true) {
    return this.#resolve(path, followLast);
  }
  #entry(path: string, followLast = true) {
    const key = this.#resolve(path, followLast);
    const value = this.#tree.get(key);
    if (value === undefined) throw Error("ENOENT");
    return { path: key, value };
  }
  stat(path: string, follow = true) {
    const { value } = this.#entry(path, follow);
    if (isLink(value))
      return { type: "symlink" as const, size: bytes(value.target).length };
    return {
      type: value === null ? ("directory" as const) : ("file" as const),
      size: value?.length ?? 0,
    };
  }
  lstat(path: string) {
    const { value } = this.#entry(path, false);
    return {
      type: isLink(value)
        ? ("symlink" as const)
        : value === null
          ? ("directory" as const)
          : ("file" as const),
      size:
        value === null
          ? 0
          : isLink(value)
            ? bytes(value.target).length
            : value.length,
    };
  }
  readlink(path: string) {
    const { value } = this.#entry(path, false);
    if (!isLink(value)) throw Error("EINVAL");
    return value.target;
  }
  read(path: string) {
    const { value } = this.#entry(path);
    if (value === null) throw Error("EISDIR");
    if (isLink(value)) throw Error("EIO");
    return value.slice();
  }
  text(path: string) {
    return new TextDecoder().decode(this.read(path));
  }
  list(path = "/") {
    const p = this.#resolve(path);
    const value = this.#tree.get(p);
    if (value !== null) throw Error("ENOTDIR");
    return [...this.#tree.keys()]
      .filter((k) => k !== p && parent(k) === p)
      .sort();
  }
  watch(
    path: string,
    callback: VolumeWatcher,
    { recursive = true }: VolumeWatchOptions = {},
  ) {
    if (typeof callback !== "function" || typeof recursive !== "boolean")
      throw Error("EINVAL");
    const root = this.#resolve(path);
    if (this.#tree.get(root) !== null) throw Error("ENOTDIR");
    const id = ++this.#watcherId;
    this.#watchers.set(id, { path: root, recursive, callback });
    return () => this.#watchers.delete(id);
  }
  #publish(changes: VolumeEvent["changes"]) {
    if (!changes.length || !this.#watchers.size) return;
    const version = this.#version;
    for (const [id, watcher] of this.#watchers) {
      const matches = (path: string) =>
        path === watcher.path ||
        (watcher.recursive
          ? watcher.path === "/" || path.startsWith(watcher.path + "/")
          : parent(path) === watcher.path);
      const selected = changes.filter(
        (change) =>
          change.op === "reset" ||
          matches(change.path) ||
          (change.to !== undefined && matches(change.to)),
      );
      if (!selected.length) continue;
      const event: VolumeEvent = Object.freeze({
        version,
        changes: Object.freeze(
          selected.map((change) => Object.freeze({ ...change })),
        ),
      });
      queueMicrotask(() => {
        if (this.#watchers.has(id)) watcher.callback(event);
      });
    }
  }
  apply(changes: FileChange[], expected = this.version) {
    if (expected !== this.version) throw Error("ESTALE");
    const next = new Map(this.#tree);
    let size = this.#size;
    const changed: VolumeEvent["changes"][number][] = [];
    const resolve = (path: string, follow = true) =>
      resolveTree(next, path, follow);
    for (const change of changes) {
      const { op, path } = change;
      const raw = pathOf(path);
      if (raw === "/") throw Error("EBUSY");
      let p = resolve(raw, op === "write" || op === "append");
      const parentPath = resolve(parent(raw));
      if (!next.has(parentPath)) throw Error("ENOENT");
      if (next.get(parentPath) !== null) throw Error("ENOTDIR");
      let toPath: string | undefined;
      switch (op) {
        case "mkdir":
          p = resolve(raw, false);
          if (next.has(p)) throw Error("EEXIST");
          next.set(p, null);
          break;
        case "symlink": {
          p = resolve(raw, false);
          if (next.has(p)) throw Error("EEXIST");
          if (
            typeof change.target !== "string" ||
            !change.target ||
            change.target.length > 4096 ||
            change.target.includes("\0")
          )
            throw Error("EINVAL");
          const targetBytes = bytes(change.target);
          size += targetBytes.length;
          if (size > 16777216) throw Error("ENOSPC");
          next.set(p, { kind: "symlink", target: change.target });
          break;
        }
        case "rename": {
          p = resolve(raw, false);
          const targetPath = pathOf(change.to);
          if (targetPath === p || targetPath.startsWith(p + "/"))
            throw Error("EINVAL");
          const target = resolve(targetPath, false);
          if (!next.has(p)) throw Error("ENOENT");
          if (next.has(target)) throw Error("EEXIST");
          if (target.startsWith(p + "/")) throw Error("EINVAL");
          if (!next.has(parent(target))) throw Error("ENOENT");
          if (next.get(parent(target)) !== null) throw Error("ENOTDIR");
          toPath = target;
          for (const [key, value] of [...next])
            if (key === p || key.startsWith(p + "/")) {
              const moved = target + key.slice(p.length);
              if (moved.length > 4096) throw Error("ENAMETOOLONG");
              next.delete(key);
              next.set(moved, value);
            }
          break;
        }
        case "append":
        case "write": {
          if (next.get(p) === null) throw Error("EISDIR");
          if (isLink(next.get(p)!)) throw Error("EIO");
          const value =
            typeof change.data === "string" ? bytes(change.data) : change.data;
          if (!(value instanceof Uint8Array)) throw Error("EINVAL");
          const previous =
            op === "append" ? (next.get(p) as Bytes | undefined) : undefined;
          const offset = previous?.length ?? 0;
          const old = next.get(p);
          const oldSize =
            old instanceof Uint8Array
              ? old.length
              : isLink(old)
                ? bytes(old.target).length
                : 0;
          size += offset + value.length - oldSize;
          if (size > 16777216) throw Error("ENOSPC");
          const buffer = new Uint8Array(offset + value.length);
          if (previous) buffer.set(previous);
          buffer.set(value, offset);
          next.set(p, buffer.slice());
          break;
        }
        case "remove": {
          p = resolve(raw, false);
          if (!next.has(p)) throw Error("ENOENT");
          if ([...next.keys()].some((k) => parent(k) === p))
            throw Error("ENOTEMPTY");
          const value = next.get(p)!;
          size -=
            value instanceof Uint8Array
              ? value.length
              : isLink(value)
                ? bytes(value.target).length
                : 0;
          next.delete(p);
          break;
        }
        default:
          throw Error("EINVAL");
      }
      changed.push({
        op,
        path: p,
        ...(toPath === undefined ? {} : { to: toPath }),
      });
      if (next.size > 4096) throw Error("ENOSPC");
    }
    this.#size = size;
    this.#tree = next;
    const version = ++this.#version;
    this.#publish(changed);
    return version;
  }
  snapshot(): Snapshot {
    return [...this.#tree]
      .slice(1)
      .map(([path, value]) =>
        value === null
          ? { op: "mkdir", path }
          : isLink(value)
            ? { op: "symlink", path, target: value.target }
            : { op: "write", path, data: value.slice() },
      );
  }
  restore(snapshot: FileChange[], expected = this.version) {
    const fresh = new Volume();
    fresh.apply(snapshot);
    if (expected !== this.version) throw Error("ESTALE");
    this.#size = fresh.#size;
    this.#tree = fresh.#tree;
    const version = ++this.#version;
    this.#publish([{ op: "reset", path: "/" }]);
    return version;
  }
  scope(path: string, rights: VolumeRight[]) {
    return scope(this, this.#resolve(path), rights);
  }
}
