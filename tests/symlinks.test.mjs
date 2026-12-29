import { test, expect } from "bun:test";
import { Volume } from "../web/fs.js";
import { pack, unpack } from "../web/storage/checkpoint.js";
import { guestContext } from "../web/wasi/context.js";
import { streams } from "../web/wasi.js";
import { commit } from "../web/storage/commit.js";

test("volume links resolve safely, preserve copies and survive checkpoints", async () => {
  const fs = new Volume();
  const original = new TextEncoder().encode("hello");
  fs.apply([
    { op: "mkdir", path: "/work" },
    { op: "write", path: "/work/file", data: original },
    { op: "symlink", path: "/work/link", target: "file" },
    { op: "symlink", path: "/work/loop-a", target: "loop-b" },
    { op: "symlink", path: "/work/loop-b", target: "loop-a" },
  ]);
  original.fill(0);
  expect(fs.text("/work/link")).toBe("hello");
  expect(fs.lstat("/work/link").type).toBe("symlink");
  expect(fs.readlink("/work/link")).toBe("file");
  expect(fs.stat("/work/link").type).toBe("file");
  expect(() => fs.read("/work/loop-a")).toThrow("ELOOP");
  const saved = await unpack(pack(fs, 3));
  const restored = new Volume();
  restored.restore(saved.changes);
  expect(restored.text("/work/link")).toBe("hello");
  expect(restored.readlink("/work/link")).toBe("file");
});

test("scoped and WASI grants cannot follow a link outside their root", () => {
  const fs = new Volume();
  fs.apply([
    { op: "mkdir", path: "/project" },
    { op: "write", path: "/outside", data: "private" },
    { op: "symlink", path: "/project/escape", target: "/outside" },
  ]);
  const scoped = fs.scope("/project", ["read", "stat"]);
  expect(() => scoped.read("escape")).toThrow("EACCES");
  expect(() =>
    guestContext(
      fs,
      [],
      {},
      {},
      {
        3: { path: "/project", rights: ["read", "list", "stat"] },
      },
    ),
  ).toThrow("EACCES");
});

test("WASI can create, inspect, read and publish a link inside its grant", () => {
  const fs = new Volume();
  fs.apply([
    { op: "mkdir", path: "/work" },
    { op: "mkdir", path: "/work/sub" },
    { op: "write", path: "/work/target", data: "ok" },
  ]);
  const version = fs.version;
  const context = guestContext(
    fs,
    [],
    {},
    {},
    {
      3: {
        path: "/work",
        rights: ["read", "write", "create", "list", "stat", "symlink"],
      },
    },
  );
  const wasi = streams(new Uint8Array(), () => {}, context);
  const memory = new WebAssembly.Memory({ initial: 1 });
  const view = new DataView(memory.buffer);
  const bytes = new Uint8Array(memory.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode("../target"), 0);
  bytes.set(encoder.encode("sub/alias"), 16);
  bytes.set(encoder.encode("sub/escape"), 32);
  bytes.set(encoder.encode("../../outside"), 48);
  let fd;
  wasi.start({
    memory,
    _start() {
      expect(wasi.imports.path_symlink(0, 9, 3, 16, 9)).toBe(0);
      expect(wasi.imports.path_symlink(48, 13, 3, 32, 10)).toBe(76);
      expect(wasi.imports.path_filestat_get(3, 0, 16, 9, 128)).toBe(0);
      expect(view.getUint8(144)).toBe(7);
      expect(wasi.imports.path_filestat_get(3, 1, 16, 9, 128)).toBe(0);
      expect(view.getUint8(144)).toBe(4);
      expect(wasi.imports.path_readlink(3, 16, 9, 160, 16, 200)).toBe(0);
      expect(view.getUint32(200, true)).toBe(9);
      expect(new TextDecoder().decode(bytes.subarray(160, 169))).toBe(
        "../target",
      );
      expect(wasi.imports.path_open(3, 0, 16, 9, 0, 2n, 0n, 0, 208)).toBe(62);
      expect(wasi.imports.path_open(3, 1, 16, 9, 0, 2n, 0n, 0, 208)).toBe(0);
      fd = view.getUint32(208, true);
      view.setUint32(216, 256, true);
      view.setUint32(220, 2, true);
      expect(wasi.imports.fd_read(fd, 216, 1, 224)).toBe(0);
      expect(view.getUint32(224, true)).toBe(2);
      expect(new TextDecoder().decode(bytes.subarray(256, 258))).toBe("ok");
    },
  });
  const changes = wasi.changes();
  expect(changes).toEqual([
    { mount: 3, name: "sub/alias", op: "symlink", target: "../target" },
  ]);
  commit(fs, version, context.mounts, changes);
  expect(fs.text("/work/sub/alias")).toBe("ok");
});

test("host rejects forged links and moves outside the mount", () => {
  const fs = new Volume();
  fs.apply([{ op: "mkdir", path: "/work" }]);
  const context = guestContext(
    fs,
    [],
    {},
    {},
    {
      3: { path: "/work", rights: ["write", "create", "symlink"] },
    },
  );
  expect(() =>
    commit(fs, fs.version, context.mounts, [
      { mount: 3, name: "escape", op: "symlink", target: "../outside" },
    ]),
  ).toThrow("EACCES");
  expect(fs.list("/work")).toEqual([]);
});
