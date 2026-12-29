;; A Preview 1 command: open /out/result through preopen 3 and copy stdin.
;; The host publishes the transaction after EOF and a zero exit code.
(module
 (import "wasi_snapshot_preview1" "path_open" (func $open (param i32 i32 i32 i32 i32 i64 i64 i32 i32) (result i32)))
 (import "wasi_snapshot_preview1" "poll_oneoff" (func $poll (param i32 i32 i32 i32) (result i32)))
 (import "wasi_snapshot_preview1" "fd_read" (func $read (param i32 i32 i32 i32) (result i32)))
 (import "wasi_snapshot_preview1" "fd_write" (func $write (param i32 i32 i32 i32) (result i32)))
 (import "wasi_snapshot_preview1" "fd_close" (func $close (param i32) (result i32)))
 (import "wasi_snapshot_preview1" "proc_exit" (func $exit (param i32)))
 (memory (export "memory") 1 1)
 (data (i32.const 32) "result")
 (func $check (param $err i32) (if (local.get $err) (then (call $exit (local.get $err)))))
 (func (export "_start")
  (local $fd i32)
  ;; CREAT | TRUNC, FD_WRITE
  (call $check (call $open (i32.const 3) (i32.const 0) (i32.const 32) (i32.const 6)
    (i32.const 9) (i64.const 4194368) (i64.const 0) (i32.const 0) (i32.const 16)))
  (local.set $fd (i32.load (i32.const 16)))
  (i32.store (i32.const 0) (i32.const 256))
  ;; subscription at 64, FD_READ on stdin. Result event at 128.
  (i32.store8 (i32.const 72) (i32.const 1))
  (block $done
   (loop $copy
    (call $check (call $poll (i32.const 64) (i32.const 128) (i32.const 1) (i32.const 12)))
    (call $check (i32.load16_u (i32.const 136)))
    (i32.store (i32.const 4) (i32.const 8192))
    (call $check (call $read (i32.const 0) (i32.const 0) (i32.const 1) (i32.const 8)))
    (br_if $done (i32.eqz (i32.load (i32.const 8))))
    (i32.store (i32.const 4) (i32.load (i32.const 8)))
    (call $check (call $write (local.get $fd) (i32.const 0) (i32.const 1) (i32.const 12)))
    (br $copy)))
  (call $check (call $close (local.get $fd)))))
