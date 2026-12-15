;; Build with wat2wasm tools/price-simd.wat -o price-simd.wasm
;; Float32 layout: 193 x 64 weights, 64 biases, 193 inputs, 64 outputs.
(module
  (memory (export "memory") 1)
  (func (export "hidden")
    (local $column i32) (local $row i32) (local $sum v128)
    (loop $columns
      (local.set $sum (v128.load offset=49408 (local.get $column)))
      (local.set $row (i32.const 0))
      (loop $rows
        (local.set $sum (f32x4.add (local.get $sum)
          (f32x4.mul
            (v128.load32_splat offset=49664 (local.get $row))
            (v128.load (i32.add (local.get $column)
              (i32.shl (local.get $row) (i32.const 6)))))))
        (local.set $row (i32.add (local.get $row) (i32.const 4)))
        (br_if $rows (i32.lt_u (local.get $row) (i32.const 772))))
      (v128.store offset=50448 (local.get $column)
        (f32x4.max (local.get $sum) (f32x4.splat (f32.const 0))))
      (local.set $column (i32.add (local.get $column) (i32.const 16)))
      (br_if $columns (i32.lt_u (local.get $column) (i32.const 256))))))
