# LAB NOTES: parse (finishing round)

- 2026-12-19 21:00 start finishing round from 620ee8d. Merged trunk 8a7f8c0 (conflict only in 3rs/build.sh: took trunk's, added parse).
- 21:05 parse.rs + parse_pow5.rs moved into 3rs/kernel as feature `parse` (window 4, 0x170000..0x1b0000); 3rs/kernel-addons removed.
  Fusion notes applied: per-function `#[target_feature(enable="simd128")]` dropped (crate-wide), local sqrt -> crate::exact::sqrt.
  Output examples/jsm/wasm/parse.wasm.js (build.sh `module` got an optional output dir). Module imports only `memory`.
  Memory decision: own memory, not the shared one (addons resolve `three` to the build, so they cannot reach slab without a new export; and wasm memory never shrinks). Recorded for the report.
