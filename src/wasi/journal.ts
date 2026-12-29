import type { DirectoryEntry, FileOutput, Mount } from "../types.js";
export const maxChanges = 256,
  maxBytes = 1048576;
export function validName(name: string) {
  return (
    Boolean(name) &&
    name !== "." &&
    name !== ".." &&
    name.length <= 4096 &&
    !/[\/\\\0]/.test(name)
  );
}
// Process-local buffers. Multiple descriptors opened on a file share one entry.
export class Journal {
  #dirty = new Set<DirectoryEntry>();
  #bytes = 0;
  #ops = new Map<string, FileOutput>();
  resize(entry: DirectoryEntry, length: number) {
    if (length < 0 || length > maxBytes) return 27;
    const known = this.#dirty.has(entry);
    const total = this.#bytes + length - (known ? entry.size : 0);
    if (total > maxBytes || (!known && this.#dirty.size >= maxChanges))
      return 51;
    const previous = entry.data!;
    if (length > previous.byteLength) {
      const next = new Uint8Array(
        Math.min(maxBytes, Math.max(length, previous.length * 2)),
      );
      next.set(previous.subarray(0, entry.size));
      entry.data = next;
    } else if (length < entry.size) entry.data = previous.slice(0, length);
    entry.size = length;
    this.#bytes = total;
    this.#dirty.add(entry);
    if (entry.mount !== undefined && entry.name !== undefined)
      this.#ops.set(entry.mount + ":" + entry.name, {
        mount: entry.mount,
        name: entry.name,
        op: "write",
        data: entry.data!.subarray(0, entry.size),
      });
    return 0;
  }
  record(output: FileOutput) {
    const key = output.mount + ":" + output.name;
    if (this.#ops.size >= maxChanges && !this.#ops.has(key)) return 51;
    this.#ops.set(key, output);
    return 0;
  }
  remove(entry: DirectoryEntry) {
    if (entry.mount === undefined || entry.name === undefined) return 28;
    const key = entry.mount + ":" + entry.name;
    if (entry.original === false) {
      this.#ops.delete(key);
      return 0;
    }
    return this.record({ mount: entry.mount, name: entry.name, op: "remove" });
  }
  rename(mount: number, from: string, to: string, entries: DirectoryEntry[]) {
    const affected = [...this.#ops].filter(
      ([key]) =>
        key === mount + ":" + from || key.startsWith(mount + ":" + from + "/"),
    );
    const root = entries.find((entry) => entry.name === from);
    if (!root) return 28;
    const newOps = affected.map(([, item]) => ({
      ...item,
      name: to + item.name.slice(from.length),
      to: item.to === undefined ? undefined : to + item.to.slice(from.length),
    }));
    const keep = this.#ops.size - affected.length;
    const extra = root.original ? 1 : 1;
    if (keep + Math.max(extra, newOps.length) > maxChanges) return 51;
    for (const [key] of affected) this.#ops.delete(key);
    if (root.original === false) {
      this.#ops.set(mount + ":" + to, {
        mount,
        name: to,
        op:
          root.type === "directory"
            ? "mkdir"
            : root.type === "symlink"
              ? "symlink"
              : "write",
        ...(root.type === "file"
          ? { data: root.data!.subarray(0, root.size) }
          : root.type === "symlink"
            ? { target: root.target }
            : {}),
      });
    } else
      this.#ops.set(mount + ":" + from, {
        mount,
        name: from,
        op: "rename",
        to,
      });
    for (const item of newOps) {
      // A pre-existing file modified before a subtree move needs its final bytes
      // written after the host renames the directory.
      this.#ops.set(mount + ":" + item.name, item);
    }
    return 0;
  }
  collect(_mounts: Mount[] = []) {
    return [...this.#ops.values()];
  }
}
