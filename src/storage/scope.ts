import type {
  VolumeRight,
  FileChange,
  VolumeEvent,
  VolumeWatcher,
  VolumeWatchOptions,
} from "../types.js";
import { pathOf } from "../fs.js";
// Pass this facade alone to a client that should not see the whole volume.
export function scope(
  fs: import("../fs.js").Volume,
  path: string,
  rights: VolumeRight[] = [],
) {
  const root = fs.resolve(path);
  if (fs.stat(root).type !== "directory") throw Error("ENOTDIR");
  const allowed = new Set(rights);
  const check = (op: VolumeRight) => {
    if (!allowed.has(op)) throw Error("EACCES");
  };
  function lexical(path: string) {
    if (
      typeof path !== "string" ||
      path.startsWith("/") ||
      path.includes("\\") ||
      path.includes("\0") ||
      path.split("/").includes("..")
    )
      throw Error("EACCES");
    const parts = path.split("/").filter((p) => p && p !== ".");
    return root === "/" ? "/" + parts.join("/") : root + "/" + parts.join("/");
  }
  const within = (path: string) =>
    root === "/" || path === root || path.startsWith(root + "/");
  function resolve(path: string, followLast = true) {
    const candidate = lexical(path);
    const resolved = fs.resolve(candidate, followLast);
    if (!within(resolved)) throw Error("EACCES");
    return resolved;
  }
  const access = (op: VolumeRight, path: string) => {
    check(op);
    return resolve(path);
  };
  return Object.freeze({
    get version() {
      return fs.version;
    },
    read: (path: string) => fs.read(access("read", path)),
    stat: (path: string) => fs.stat(access("stat", path)),
    list: (path = "") =>
      fs.list(access("list", path)).map((p) => p.slice(p.lastIndexOf("/") + 1)),
    watch(path: string, callback: VolumeWatcher, options?: VolumeWatchOptions) {
      check("watch");
      const watched = resolve(path);
      const underWatch = (value: string) =>
        value === watched || watched === "/" || value.startsWith(watched + "/");
      return fs.watch(
        watched,
        (event) => {
          const changes: VolumeEvent["changes"][number][] = [];
          for (const change of event.changes) {
            if (change.op === "reset") {
              changes.push({ op: "reset", path: "" });
              continue;
            }
            const fromInside = within(change.path) && underWatch(change.path);
            const toInside =
              change.to !== undefined &&
              within(change.to) &&
              underWatch(change.to);
            if (!fromInside && !toInside) continue;
            changes.push({
              op: change.op,
              path: fromInside ? relative(change.path) : relative(change.to!),
              ...(fromInside && toInside ? { to: relative(change.to!) } : {}),
            });
          }
          callback(
            Object.freeze({
              version: event.version,
              changes: Object.freeze(changes),
            }),
          );
        },
        options,
      );
    },
    apply(changes: FileChange[], expected?: number) {
      const ops: FileChange[] = [];
      for (const change of changes) {
        const { op, path, data, to } = change;
        check(op);
        const from = resolve(path, op === "write" || op === "append");
        if (from === resolve("")) throw Error("EBUSY");
        if (op === "rename") {
          const target = resolve(to, false);
          if (target === resolve("")) throw Error("EBUSY");
          ops.push({ op, path: from, to: target });
        } else if (op === "symlink") {
          if (typeof change.target !== "string" || !change.target)
            throw Error("EINVAL");
          const destination = change.target.startsWith("/")
            ? fs.resolve(change.target)
            : fs.resolve(
                pathOf(from).slice(0, pathOf(from).lastIndexOf("/")) +
                  "/" +
                  change.target,
              );
          if (!within(destination)) throw Error("EACCES");
          ops.push({ ...change, path: from });
        } else ops.push({ ...change, path: from });
      }
      return fs.apply(ops, expected);
    },
  });
  function relative(path: string) {
    return path === root
      ? ""
      : root === "/"
        ? path.slice(1)
        : path.slice(root.length + 1);
  }
}
