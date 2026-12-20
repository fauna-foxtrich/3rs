# 3rs submit spike (2026-12-19), branch spike/submit

Question: can Rust make the per-draw decisions of WebGLRenderer's submit loop for a whole list and hand JS a command buffer?
Report: `3rs/reports/submit-spike.md`. Code: `3rs/kernel/src/submit.rs`, `src/wasm/submit.js`, bench in `3rs/bench-submit/`.

- 16:10 read setProgram / setMaterial / bindingStates. Per continuation draw (same material as previous) stock's only possible GL
  calls are: receiveShadow uniform, 3 matrix uniforms (cache-compared), frontFace, bindVertexArray, draw. Decided to build exactly that
  and send run heads through three's own renderObject as a STOCK command. No descriptors needed.
- 16:25 kernel module + glue + bench page. First identity run on static:1000: identical.
- 16:40 identity on all scenes: mv, cmd identical everywhere incl. `mixed`; cmdT (geometry trust) differs on mixed at the
  setDrawRange frame, as it should. Found the runner was serving cached modules (max-age) across runs: switched to no-store, reran all.
- 16:44 first timing, block-interleaved: unusable, machine load 7-10 from sibling agents (stock 28 ms vs 16 ms in the same page).
  Switched to changing mode every frame and reporting paired ratios. Ratios then repeat within 0.04 between runs.
- 17:00 profile of `unique` (material per draw): setProgram self 26%, refresh 12%. The fast path wins nothing there; ceiling 0.13.
- 17:15 added `jsc` control (same skip in pure JS): 0.54-0.63 vs cmd 0.38-0.43. Most of the win is not deciding.
- 17:30 final runs: results/timing-run2.json, results/identity.json (9 frames), unit 1978/4/1 = trunk.

Dead ends / notes
- Sharing three's uniform caches with Rust as typed-array views is unnecessary for runs (previous item is the cache) and unsafe
  as a blanket change (setValueV1i compares to booleans).
- Recording for the ceiling patches WebGL2RenderingContext.prototype for one frame; control numbers before/after show no lasting cost.
- Lists > 65536 draws are chunked but that path never ran.
