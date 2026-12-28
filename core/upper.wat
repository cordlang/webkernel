(module
 (memory (export "memory") 1 1)
 ;; Cord filter ABI v1. In-place ASCII uppercase, preserve UTF-8.
 (func (export "filter") (param i32) (result i32) (local i32 i32)
  local.get 0 i32.eqz if i32.const 0 return end
  loop
   local.get 1 i32.load8_u local.tee 2 i32.const 97 i32.sub i32.const 26 i32.lt_u
   if local.get 1 local.get 2 i32.const 32 i32.sub i32.store8 end
   local.get 1 i32.const 1 i32.add local.tee 1 local.get 0 i32.lt_u br_if 0
  end
  local.get 0))
