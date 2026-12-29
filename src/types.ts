export type Bytes = Uint8Array<ArrayBuffer>;
export type Input = string | Uint8Array;
export type SignalName = "INT" | "TERM" | "KILL";
export type DirectoryRight =
  "list" | "stat" | "read" | "write" | "create" | "symlink";
export type DirectoryGrant = { path: string; rights: DirectoryRight[] };
export type FileChange =
  | { op: "write" | "append"; path: string; data: Input; to?: never }
  | {
      op: "mkdir" | "remove";
      path: string;
      data?: never;
      to?: never;
      target?: never;
    }
  | { op: "symlink"; path: string; target: string; data?: never; to?: never }
  | { op: "rename"; path: string; to: string; data?: never };
export type VolumeRight = FileChange["op"] | "read" | "list" | "stat" | "watch";
export interface VolumeEvent {
  readonly version: number;
  readonly changes: readonly Readonly<{
    op: FileChange["op"] | "reset";
    path: string;
    to?: string;
  }>[];
}
export type VolumeWatcher = (event: VolumeEvent) => void;
export interface VolumeWatchOptions {
  recursive?: boolean;
}
export interface Limits {
  processes: number;
  pages: number;
  output: number;
  perGroup: number;
}
export interface BootOptions {
  poolSize?: number;
  storage?: string;
  limits?: Partial<Limits>;
}
export interface HttpPolicy {
  origins: string[];
  methods?: string[];
  headers?: Record<string, string>;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  timeout?: number;
  concurrency?: number;
}
export interface HttpRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: Input;
  signal?: AbortSignal;
}
export interface HttpResponse {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: Bytes;
}
export interface HttpClient {
  request(url: string, options?: HttpRequest): Promise<HttpResponse>;
  stats(): { active: number; concurrency: number };
  close(): void;
}
export interface SpawnOptions {
  stdin?: Input;
  timeout?: number;
  limit?: number;
  maxPages?: number;
  args?: string[];
  env?: Record<string, string>;
  files?: Record<number, string>;
  directories?: Record<number, DirectoryGrant>;
  group?: number;
  ipc?: boolean;
  signal?: AbortSignal;
  freshWorker?: boolean;
  maxTableElements?: number;
  allowImports?: string[];
}
export interface RunOptions extends SpawnOptions {
  priority?: 0 | 1 | 2 | 3;
  queueTimeout?: number;
}
export type PipelineOptions = RunOptions & { out?: string };
export interface Result extends Exit {
  pid: number;
  group: number;
  elapsed: number;
  waitMs: number;
  stdout: Bytes;
  stderr: Bytes;
}
export interface Port {
  write(data: Input): Promise<void>;
  end(): void;
  onData(fn: (data: Bytes, fd: number) => void): () => void;
}
export interface Job {
  pid: number;
  group: number;
  done: Promise<Result>;
  kill: () => boolean;
  port?: Port;
}
export interface FileOutput {
  mount: number;
  name: string;
  op: "write" | "mkdir" | "remove" | "rename" | "symlink";
  data?: Bytes;
  to?: string;
  target?: string;
}
export interface Exit {
  changes?: FileOutput[];
  code: number;
  error?: string;
  stdout?: Bytes;
  stderr?: Bytes;
}
export type LiveEvent =
  { kind: "ack" } | { kind: "data"; fd: number; data: Bytes };
export type Reply = LiveEvent | Exit;
export interface KernelExports extends WebAssembly.Exports {
  claim(slot: number, pid: number, limit: number): number;
  reserve(slot: number, pid: number, n: number): number;
  consume(slot: number, pid: number, n: number): number;
  release(slot: number, pid: number): number;
}
export type CommandExports = { memory: WebAssembly.Memory; _start(): void };
export type GuestExports =
  CommandExports | { memory: WebAssembly.Memory; filter(n: number): number };
export type Snapshot = (
  | { op: "write"; path: string; data: Bytes }
  | { op: "mkdir"; path: string; data?: never }
  | { op: "symlink"; path: string; target: string; data?: never }
)[];
export type View = () => DataView<ArrayBuffer>;
export type Emit = (fd: number, data: Uint8Array) => void;
export interface DirectoryEntry {
  type: "file" | "directory" | "symlink";
  size: number;
  data: Bytes | null;
  target?: string;
  resolved?: string;
  mount?: number;
  name?: string;
  original?: boolean;
}
export type Mount = [
  number,
  DirectoryGrant & { entries: Map<string, DirectoryEntry> },
];
export interface Context {
  descriptors?: [number, Bytes][];
  mounts?: Mount[];
  channel?: SharedArrayBuffer;
  args?: Bytes[];
  env?: Bytes[];
}
export interface Request {
  module: Uint8Array;
  input: Uint8Array;
  limit: number;
  maxPages: number;
  maxTableElements: number;
  allowImports?: string[];
  context: Context;
}
