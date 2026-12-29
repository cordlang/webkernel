import { test, expect } from "bun:test";
import { Volume } from "../web/fs.js";
import { pack, unpack } from "../web/storage/checkpoint.js";

test("rename subtrees, append and restore a binary checkpoint", async () => {
  const v = new Volume();
  v.apply([
    { op: "mkdir", path: "/a" },
    { op: "write", path: "/a/x", data: Uint8Array.of(0, 255) },
    { op: "append", path: "/a/x", data: "x" },
    { op: "rename", path: "/a", to: "/b" },
  ]);
  expect(() => v.apply([{ op: "rename", path: "/b", to: "/b/x/y" }])).toThrow(
    "EINVAL",
  );
  const file = pack(v, 2);
  const copy = await unpack(file);
  v.restore(copy.changes);
  expect(copy.revision).toBe(2);
  expect([...v.read("/b/x")]).toEqual([0, 255, 120]);
  expect(v.stat("/b/x").size).toBe(3);
  await expect(unpack(file.slice(0, -1))).rejects.toThrow("EIO");
});

test("byte accounting survives failed edits, restore and deletion", () => {
  const fs = new Volume();
  fs.apply([{ op: "write", path: "/x", data: "ñ" }]);
  const saved = fs.snapshot();
  expect(fs.usedBytes).toBe(2);
  expect(() =>
    fs.apply([{ op: "append", path: "/x", data: new Uint8Array(16777216) }]),
  ).toThrow("ENOSPC");
  expect(fs.usedBytes).toBe(2);
  fs.apply([{ op: "write", path: "/x", data: "abc" }]);
  expect(fs.usedBytes).toBe(3);
  fs.restore(saved);
  expect(fs.usedBytes).toBe(2);
  fs.apply([{ op: "remove", path: "/x" }]);
  expect(fs.usedBytes).toBe(0);
});

test("scoped edits cannot escape or remove the granted root", () => {
  const fs = new Volume();
  fs.apply([{ op: "mkdir", path: "/project" }]);
  const agent = fs.scope("/project", ["list", "write", "rename", "remove"]);
  agent.apply([{ op: "write", path: "a", data: "ok" }]);
  expect(agent.list()).toEqual(["a"]);
  expect(() => agent.read("a")).toThrow("EACCES");
  expect(() =>
    agent.apply([{ op: "rename", path: "a", to: "../other" }]),
  ).toThrow("EACCES");
  expect(() => agent.apply([{ op: "remove", path: "." }])).toThrow("EBUSY");
  expect(fs.text("/project/a")).toBe("ok");
});

import { seal, verify } from "../web/storage/integrity.js";
test("legacy migration and checksum failure on same-length damage", async () => {
  const v = new Volume();
  v.apply([{ op: "write", path: "/x", data: "value" }]);
  const manifest = new TextEncoder().encode(
    JSON.stringify({ format: 1, revision: 8, entries: [["/legacy", 5]] }),
  );
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, manifest.length, true);
  const legacy = await verify(
    new Blob([header, manifest, new TextEncoder().encode("value")]),
    true,
  );
  expect(legacy.revision).toBe(8);
  const migrated = new Volume();
  migrated.restore(legacy.changes);
  expect(migrated.text("/legacy")).toBe("value");
  const { blob } = await seal(v, 9);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  bytes[bytes.length - 1] ^= 1;
  await expect(verify(new Blob([bytes]))).rejects.toThrow("EIO");
});

test("volume watchers publish atomic path metadata with recursive and direct scopes", async () => {
  const fs = new Volume();
  fs.apply([{ op: "mkdir", path: "/work" }]);
  const events = [];
  const stop = fs.watch("/work", (event) => events.push(event), {
    recursive: false,
  });
  fs.apply([
    { op: "write", path: "/work/a", data: "a" },
    { op: "mkdir", path: "/work/sub" },
    { op: "write", path: "/work/sub/nested", data: "n" },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events).toHaveLength(1);
  expect(events[0].changes).toEqual([
    { op: "write", path: "/work/a" },
    { op: "mkdir", path: "/work/sub" },
  ]);
  expect(events[0].version).toBe(fs.version);
  expect(() =>
    fs.apply([{ op: "remove", path: "/work/a" }], fs.version - 1),
  ).toThrow("ESTALE");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events).toHaveLength(1);
  fs.restore(fs.snapshot());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events[1].changes).toEqual([{ op: "reset", path: "/" }]);
  stop();
  fs.apply([{ op: "remove", path: "/work/a" }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events).toHaveLength(2);
});

test("scoped watchers require their own right and do not reveal outside rename paths", async () => {
  const fs = new Volume();
  fs.apply([
    { op: "mkdir", path: "/project" },
    { op: "write", path: "/private", data: "secret" },
  ]);
  const denied = fs.scope("/project", []);
  expect(() => denied.watch("", () => {})).toThrow("EACCES");
  const scoped = fs.scope("/project", ["watch"]);
  const events = [];
  scoped.watch("", (event) => events.push(event));
  fs.apply([{ op: "rename", path: "/private", to: "/project/incoming" }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events).toHaveLength(1);
  expect(events[0].changes).toEqual([{ op: "rename", path: "incoming" }]);
});
