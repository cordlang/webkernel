(module
 (memory (export "memory") 17 17)
 ;; 16 slots. Header page stores PID, output bytes and remaining budget.
 ;; Each slot has one 64 KiB FIFO. Only the trusted supervisor calls these exports.
 (func (export "claim") (param i32 i32 i32) (result i32) (local i32)
  local.get 0 i32.const 15 i32.gt_u if i32.const 0 return end
  local.get 1 i32.eqz if i32.const 0 return end
  local.get 0 i32.const 16 i32.mul local.tee 3 i32.load if i32.const 0 return end
  local.get 3 local.get 1 i32.store
  local.get 3 i32.const 4 i32.add i32.const 0 i32.store
  local.get 3 i32.const 8 i32.add local.get 2 i32.store
  i32.const 1)
 (func (export "release") (param i32 i32) (result i32) (local i32)
  local.get 0 i32.const 15 i32.gt_u if i32.const 0 return end
  local.get 0 i32.const 16 i32.mul local.tee 2 i32.load local.get 1 i32.ne if i32.const 0 return end
  local.get 2 i32.const 0 i32.store i32.const 1)
 ;; Reserve bytes atomically within the supervisor's event loop. Return destination.
 (func (export "reserve") (param i32 i32 i32) (result i32) (local i32 i32 i32)
  local.get 0 i32.const 15 i32.gt_u if i32.const 0 return end
  local.get 1 i32.eqz if i32.const 0 return end
  local.get 0 i32.const 16 i32.mul local.tee 3 i32.load local.get 1 i32.ne if i32.const 0 return end
  local.get 3 i32.const 4 i32.add i32.load local.set 4
  local.get 3 i32.const 8 i32.add i32.load local.set 5
  local.get 2 local.get 5 i32.gt_u if i32.const 0 return end
  local.get 2 i32.const 65536 local.get 4 i32.sub i32.gt_u if i32.const 0 return end
  local.get 3 i32.const 4 i32.add local.get 4 local.get 2 i32.add i32.store
  local.get 3 i32.const 8 i32.add local.get 5 local.get 2 i32.sub i32.store
  local.get 0 i32.const 1 i32.add i32.const 65536 i32.mul local.get 4 i32.add)
 (func (export "consume") (param i32 i32 i32) (result i32) (local i32 i32 i32)
  local.get 0 i32.const 15 i32.gt_u if i32.const 0 return end
  local.get 1 i32.eqz if i32.const 0 return end
  local.get 0 i32.const 16 i32.mul local.tee 3 i32.load local.get 1 i32.ne if i32.const 0 return end
  local.get 3 i32.const 4 i32.add i32.load local.set 4
  local.get 2 local.get 4 i32.gt_u if i32.const 0 return end
  local.get 0 i32.const 1 i32.add i32.const 65536 i32.mul local.set 5
  local.get 5 local.get 5 local.get 2 i32.add local.get 4 local.get 2 i32.sub memory.copy
  local.get 3 i32.const 4 i32.add local.get 4 local.get 2 i32.sub i32.store
  i32.const 1))
