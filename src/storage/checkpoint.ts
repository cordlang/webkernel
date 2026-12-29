import type { FileChange, Bytes } from "../types.js";
// Single-file format: little-endian header length, UTF-8 manifest, raw payloads.
export function pack(volume: import("../fs.js").Volume, revision: number) {
  const entries: [
      string,
      "file" | "directory" | "symlink",
      number | string | null,
    ][] = [],
    chunks: Bytes[] = [];
  for (const change of volume.snapshot()) {
    if (change.op === "mkdir") entries.push([change.path, "directory", null]);
    else if (change.op === "symlink")
      entries.push([change.path, "symlink", change.target]);
    else {
      entries.push([change.path, "file", change.data.length]);
      chunks.push(change.data);
    }
  }
  const manifest = new TextEncoder().encode(
    JSON.stringify({ format: 2, revision, entries }),
  );
  const prefix = new DataView(new ArrayBuffer(4));
  prefix.setUint32(0, manifest.length, true);
  return new Blob([prefix, manifest, ...chunks]);
}
export async function unpack(blob: Blob) {
  if (blob.size < 4 || blob.size > 128 * 1024 * 1024) throw Error("EIO");
  const bytes = await blob.arrayBuffer();
  const length = new DataView(bytes).getUint32(0, true);
  if (length > bytes.byteLength - 4) throw Error("EIO");
  let manifest: unknown;
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(bytes, 4, length),
    );
    manifest = JSON.parse(json);
  } catch {
    throw Error("EIO");
  }
  if (!manifest || typeof manifest !== "object") throw Error("EIO");
  const { format, revision, entries } = manifest as {
    format: unknown;
    revision: unknown;
    entries: unknown;
  };
  if (
    (format !== 1 && format !== 2) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Array.isArray(entries) ||
    entries.length > 4095
  )
    throw Error("EIO");
  let pos = 4 + length;
  const changes: FileChange[] = entries.map((entry: unknown) => {
    if (!Array.isArray(entry)) throw Error("EIO");
    if (format === 1) {
      const [path, n] = entry as [string, number | null];
      if (typeof path !== "string") throw Error("EIO");
      if (n === null) return { op: "mkdir", path };
      if (!Number.isSafeInteger(n) || n < 0 || pos + n > bytes.byteLength)
        throw Error("EIO");
      const data = new Uint8Array(bytes, pos, n);
      pos += n;
      return { op: "write", path, data };
    }
    const [path, type, value] = entry as [
      string,
      string,
      number | string | null,
    ];
    if (typeof path !== "string") throw Error("EIO");
    if (type === "directory" && value === null) return { op: "mkdir", path };
    if (type === "symlink" && typeof value === "string")
      return { op: "symlink", path, target: value };
    if (
      type !== "file" ||
      !Number.isSafeInteger(value) ||
      (value as number) < 0 ||
      pos + (value as number) > bytes.byteLength
    )
      throw Error("EIO");
    const data = new Uint8Array(bytes, pos, value as number);
    pos += value as number;
    return { op: "write", path, data };
  });
  if (pos !== bytes.byteLength) throw Error("EIO");
  return { revision, changes };
}
