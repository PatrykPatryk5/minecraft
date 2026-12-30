;; Szablon modułu WebAssembly dla Minecraft R3F — WASM API v7
;; Kompilacja np. przez wat2wasm: wat2wasm example-mod.wat -o example-mod.wasm
;; Nazwa pliku .wasm musi odpowiadać nazwie pliku manifestu .json!

(module
  ;; Wersja API musi dokładnie odpowiadać "wasmApiVersion" w manifeście JSON.
  (func (export "mod_api_version") (result i32)
    i32.const 7)

  ;; API v1: deterministyczne przesunięcie wysokości chunka w zakresie -8..8.
  (func (export "chunk_height_offset") (param $cx i32) (param $cz i32) (param $seed i32) (result i32)
    i32.const 0)

  ;; API v2: nadpisanie bloku powierzchni (0 = bez zmian, albo ID bloku stałego 1..4095).
  (func (export "surface_block_override") (param $x i32) (param $z i32) (param $biome_id i32) (param $block_id i32) (result i32)
    i32.const 0)

  ;; API v3: nadpisanie kandydata na rudę (0 = bez zmian, albo ID bloku stałego 1..4095).
  (func (export "ore_block_override") (param $x i32) (param $y i32) (param $z i32) (param $ore_block_id i32) (result i32)
    i32.const 0)

  ;; API v4: przesunięcie gęstości drzew w zakresie -25..25 (+ = mniej, - = więcej).
  (func (export "tree_density_offset") (param $x i32) (param $z i32) (param $biome_id i32) (result i32)
    i32.const 0)

  ;; API v5: przesunięcie gęstości jaskiń w zakresie -25..25 (+ = więcej, - = mniej).
  (func (export "cave_density_offset") (param $x i32) (param $y i32) (param $z i32) (result i32)
    i32.const 0)

  ;; API v6: przesunięcie gęstości flory (trawa, kwiaty) w zakresie -25..25.
  (func (export "flora_density_offset") (param $x i32) (param $z i32) (param $biome_id i32) (result i32)
    i32.const 0)

  ;; API v7: przesunięcie gęstości struktur w regionach w zakresie -25..25.
  (func (export "structure_density_offset") (param $cx i32) (param $cz i32) (param $biome_id i32) (result i32)
    i32.const 0))
