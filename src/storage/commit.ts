import type { Volume } from "../fs.js";
import { pathOf } from "../fs.js";
import type { FileOutput, Mount, FileChange } from "../types.js";
import { maxBytes, maxChanges } from "../wasi/journal.js";

// The supervisor resolves guest names against the original grants, never a guest path.
export function commit(
  fs: Volume,
  version: number,
  mounts: Mount[] = [],
  output: FileOutput[],
) {
  if (!output.length) return;
  if (output.length > maxChanges) throw Error("ENOSPC");
  const dirs = new Map(mounts);
  const seen = new Set<string>();
  const edits: FileChange[] = [];
  let total = 0;
  const join = (root: string, name: string) =>
    root === "/" ? "/" + name : root + "/" + name;
  const safeName = (name: string) =>
    typeof name === "string" &&
    Boolean(name) &&
    !name.startsWith("/") &&
    !name.includes("\\") &&
    !name.includes("\0") &&
    name.length <= 4096 &&
    !name.split("/").some((part) => !part || part === "." || part === "..");
  const inside = (root: string, path: string) =>
    root === "/" || path === root || path.startsWith(root + "/");
  for (const change of output) {
    const { mount, name, op, data, to, target } = change;
    const dir = dirs.get(mount);
    if (!dir || !safeName(name)) throw Error("EACCES");
    const path = join(dir.path, name);
    if (seen.has(path)) throw Error("EINVAL");
    seen.add(path);
    const found = dir.entries.get(name);
    const entry = found?.original === false ? undefined : found;
    if (op === "write") {
      if (
        !dir.rights.includes("write") ||
        !(data instanceof Uint8Array) ||
        (entry ? entry.type !== "file" : !dir.rights.includes("create"))
      )
        throw Error("EACCES");
      total += data.length;
      if (total > maxBytes) throw Error("ENOSPC");
      edits.push({ op: "write", path, data });
    } else if (op === "mkdir") {
      if (!dir.rights.includes("create") || entry) throw Error("EACCES");
      edits.push({ op: "mkdir", path });
    } else if (op === "symlink") {
      if (
        !dir.rights.includes("symlink") ||
        entry ||
        typeof target !== "string" ||
        !target ||
        target.startsWith("/") ||
        target.includes("\\") ||
        target.includes("\0") ||
        target.length > 4096
      )
        throw Error("EACCES");
      let resolved: string;
      try {
        resolved = pathOf(
          pathOf(path).slice(0, pathOf(path).lastIndexOf("/")) + "/" + target,
        );
      } catch {
        throw Error("EACCES");
      }
      if (!inside(dir.path, resolved)) throw Error("EACCES");
      edits.push({ op: "symlink", path, target });
    } else if (op === "remove") {
      if (!dir.rights.includes("write") || !entry) throw Error("EACCES");
      edits.push({ op: "remove", path });
    } else {
      if (!dir.rights.includes("write") || !entry || !to || !safeName(to))
        throw Error("EACCES");
      const destination = join(dir.path, to);
      if (
        destination === path ||
        destination.startsWith(path + "/") ||
        seen.has(destination)
      )
        throw Error("EINVAL");
      seen.add(destination);
      edits.push({ op: "rename", path, to: destination });
    }
  }
  fs.apply(edits, version);
}
