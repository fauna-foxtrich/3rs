# What is still on the stock JS path (trunk b90e371, Mac, 2026-12-23)

**Question.** After parse, shape, cull, mv, shadow, anim, raycast, batched, skeleton and render S1–S7, where does a
frame's CPU go on the M1, and which organ is next? **Answer in one line:** on shared-material scenes three's JS is
95–99% off the stock path and the frame is now GL calls plus our own Rust and glue; on every other scene the largest
cost is the per-draw program and attribute-binding work that submit declines. That work, `setProgram` and
`bindingStates`, is the next port.

## Ranking of the next organs

Mac ceiling = trunk's stock-path three JS in that phase, in ms per frame (quiet rerun; GL calls excluded, since they stay).
Each ceiling is an upper bound. A Rust version costs something, and the S6 lesson holds: on the M1 a draw is mostly GL.

| # | candidate | Mac ceiling, ms/frame (scene: ceiling of trunk CPU) | difficulty | kind |
|---|---|---|---|---|
| 1 | **Attribute binding**: `WebGLBindingStates.setup` / `needsUpdate` from a (geometry, program) VAO key in Rust, for FAST and STOCK draws, main and shadow | multi 5.5 of 18.0 (30%); unique 4.9 of 29.2; unique-moving+shadow 6.5 of 48.3; mixed 0.25 | medium: facts are already in the geometry space; only `bindVertexArray` stays GL | port |
| 2 | **Program/material state**: `setProgram` (refreshMaterialUniforms, markUniformsLightsNeedsUpdate, uniform flatten/upload diff, program lookup) for draws that change material | unique 11.1 of 29.2 (38%); unique-moving+shadow 13.8 + 1.7 shadow of 48.3; mixed 1.2 | hard: needs the texture, light and program-key tables (RENDER-SEAM §9, now triggered); 1.8–5.5 ms of uniform GL stays | port |
| 3 | **Submit for the lists it declines**: modelView/normal (`getNormalMatrix`, `multiplyMatrices`), draw range and mode for STOCK draws (`renderObject` / `renderBufferDirect`) | unique-moving+shadow 4.5; unique 3.9; mixed 3.0 (of 13.4) | medium; full value needs #2 | port |
| 4 | **Shadow pass for distinct materials** (S7 declines: no fact sync for declined tables; point lights; local clipping) | unique-moving+shadow 5.7 (walk 1.4, setProgram 1.7, binding 2.6) | medium: extend cull's fact sync to shadow tables; binding shares #1 | port |
| 5 | **Cull coverage**: SkinnedMesh and mixed kinds still in stock `projectObject` / `collectCasters`; stock sort for declined lists | skin:50 0.67 of 2.13 (31%); mixed 0.64 + 0.88 sort | low–medium | port |
| 6 | **Glue overhead and one regression**: `cull.js:fill` resource sync (unique 3.1, unique+shadow 2.4, mixed 2.0, 50k 1.0–1.3); `shadow.js:cont` 2.3 (multi); `mvPublishFast` 1.4 (moving 50k); **slab-backed scratch Object3D in app code: inst 1.97 against stock 1.54 ms (×1.28 slower, rule 4)** | 1–3 ms per scene | low–medium | optimisation (fix the inst regression first: it is a decline case) |
| later | Rust itself: `submit_plan` 5.2 ms at 50k (105 ns/draw), `cull_run` 1.2–2.6 ms | up to 30% of trunk CPU on 50k shared scenes | medium | vicious optimisation, after port |

These are not candidates. The GL calls stay in JS whoever owns the loop: 8 ms of 17 on static 50k, and only
batching after fusion changes them. `Quaternion.setFromEuler` behind user rotation setters costs the same as
stock (1.5 against 2.0 ms per 5k setters), and it is the user's API. Load time is mostly texture upload and program
link waiting on the driver (see the load table). GLTFLoader's own JS is about 10 ms of 365.

**How much of three's per-frame JS runs in Rust now?** I have two honest numbers.
(a) The share of stock's three JS time that no longer runs as stock JS in trunk: **95–99% on the 7 shared-material
scenes, 17–21% on the 5 distinct-material ones, 44% mixed, 65% multi, and 4–60% on the 4 real examples (median
about 60% over 18 scenes)**. Weighted by time over the 14 synthetic scenes it is 52%, because unique 50k dominates.
(b) Of what trunk does on the three side (Rust plus glue plus stock JS, GL excluded), the Rust share: 58–74% on
shared scenes, where glue is the rest, and 1–9% elsewhere. In rough round numbers, **about half of three's frame
JS has left the stock path, and about a third of three's frame CPU now executes as wasm.** Confidence ±10 points:
the answer swings with the scene mix, which is the assumption it is most sensitive to.

**GPU.** Every synthetic scene is still CPU-bound, but the margin has closed. Static 10k (trunk 3.5 ms CPU, GPU side
3.2) and moving 10k (3.45 against 3.0) now sit at the GPU's level, so in a vsynced frame more CPU work saved there
buys little. The real examples are GPU-bound (glTF 0.4 ms CPU against 2.1, bloom 0.13 against 2.1, skin 1 0.1
against 1.5). skin:50 is close (2.1 against 3.7).

## Method

- summerhome, M1 Max, Chrome 159 headless, ANGLE Metal, 1280×720, `--disable-gpu-vsync --disable-frame-rate-limit`.
  Pristine r187 (`~/3rs/three-r187`) against trunk b90e371 (`~/3rs/wt-survey2`). Both loaded unbundled from `src/`
  (sync wasm). Each runs alone in a fresh browser (no shared inline caches). Mac lock held per scene.
- Per build and scene: CDP profile of build plus first frame (load); 60 warm frames; unprofiled timing of 60
  frames (CPU = mutate + render, median), 30 frames ending in a 1×1 `readPixels` (GPU side = waited − CPU), and
  rAF-to-rAF; then a 100 µs sampled CPU profile over K = 3000/CPU frames (40–300). Each leaf's self time goes to
  a category (Rust = `wasm://` frames; organ glue = `src/wasm/*.js`; three JS = other `src/` and addons; GL = native
  WebGL methods). It also goes to a phase (outermost renderer phase on the stack) and a sub-phase (deepest of
  setProgram, binding, renderObject, replay). Shares are scaled to the unprofiled CPU median. Profiling cost is
  about 4%.
- Scenes: the 15 whole-frame scenes (`3rs-bench-wholeframe/scenes.js`) plus four examples rebuilt in the
  harness: **skin** (webgl_animation_skinning_blending's Soldier, 1 and 50 clones, three blended clips each,
  shadowed sun); **inst** (webgl_instancing_dynamic, 10k instances, the app's per-instance decompose, compose and
  `setMatrixAt` plus `computeBoundingSphere`; colour tween off); **bloom** (webgl_postprocessing_unreal_bloom,
  EffectComposer with RenderPass, UnrealBloom and Output); **glTF** (Littlest Tokyo, as before). Harness:
  `3rs/bench-survey/` (`drive.mjs`, `page.js`, `scenes.js`, `analyze.mjs`, `tables.mjs`, `run-all.sh`, `rerun.sh`).
  Summaries are in `bench-survey/out/`. Raw `.cpuprofile` files are not committed (on the Mac under
  `~/3rs/survey2-bench/out/`).
- **Spotlight.** The full run (08:16–08:30) ran while Spotlight indexed `~/3rs` at about 150–190% CPU, so it is
  **provisional**. The ranking rows were rerun at 08:31–08:39 with Spotlight at 5.5–16.9% before each batch and
  3.4–6.6% after (`out/quiet.log`). The rerun matches the full run within about 3% on every row (unique 10k
  trunk 29.84 → 29.17, multi 17.50 → 18.04, mixed 13.15 → 13.35, inst 1.95 → 1.97).

## Caveats (read before trusting a cell)

- **GL is a lower bound where V8 uses fast API calls.** These calls do not appear as their own frames. Their time
  lands in the caller's self time. Stock's static 10k shows 1.06 ms of GL against trunk's 1.93, but a microbench
  (`bench-survey/ubench.html`, 10k mat4 + mat3 uploads) finds the `(data, srcOffset, srcLength)` overload that trunk
  uses no slower than the plain one (1.52–1.81 against 1.60 ms). So the gap is attribution, not a trunk cost. The
  same applies to load: texture upload and program link are inside `WebGLState.texSubImage2D` and `onFirstUse`.
- Inlining hides some frames. The app's `mutate` is often inlined into `step`, which is why "app-side" is taken
  from `step` and not from `mutate`. Single pages, no CIs: read ±5% on CPU ratios.
- First-frame times depend on run order (stock ran first, and ANGLE's shader cache then helps trunk). Compare
  build times only.

## Tables

### All 19 scenes, ms per frame (full run, provisional: Spotlight busy)

| scene | draws | stock CPU | trunk CPU | trunk/stock | GPU side (trunk) | Rust | organ glue JS | three JS still stock | app JS | GL calls | GC + native other |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| static:10000 | 10000 | 6.43 | 3.48 | 0.54 | 3.15 | 0.98 | 0.42 | 0.06 | 0 | 1.93 | 0.09 |
| static:50000 | 50000 | 37.71 | 16.88 | 0.45 | 7.72 | 6.47 | 1.99 | 0.29 | 0.01 | 7.97 | 0.14 |
| moving:10000 | 10000 | 7.41 | 3.45 | 0.47 | 3.03 | 1.40 | 0.56 | 0.27 | 0.01 | 1.11 | 0.10 |
| moving:50000 | 50000 | 45.18 | 20.49 | 0.45 | 7.11 | 8.77 | 2.97 | 1.83 | 0.01 | 6.77 | 0.14 |
| unique:10000 | 10000 | 29.99 | 29.84 | 0.99 | 10.69 | 0.26 | 3.68 | 20.71 | 0.01 | 4.93 | 0.26 |
| unique-moving:10000 | 10000 | 31.29 | 30.47 | 0.97 | 10.72 | 0.51 | 3.70 | 21.23 | 0.01 | 4.77 | 0.25 |
| unique-moving:50000 | 50000 | 168.64 | 165.46 | 0.98 | 53.41 | 3.03 | 10.95 | 117.64 | 0.02 | 32.88 | 0.94 |
| static:10000:shadow | 20001 | 13.10 | 7.28 | 0.56 | 3.81 | 1.84 | 0.94 | 0.12 | 0.01 | 4.23 | 0.15 |
| moving:10000:shadow | 20001 | 14.32 | 7.86 | 0.55 | 3.77 | 1.98 | 1.05 | 0.41 | 0.01 | 4.26 | 0.14 |
| moving:50000:shadow | 100001 | 78.38 | 42.87 | 0.55 | 9.94 | 11.88 | 5.90 | 1.97 | 0.02 | 22.96 | 0.15 |
| unique-moving:10000:shadow | 20001 | 48.61 | 47.62 | 0.98 | 12.99 | 0.97 | 3.25 | 30.67 | 0.01 | 12.27 | 0.45 |
| multi:10000 | 20001 | 19.86 | 17.50 | 0.88 | 7.00 | 2.67 | 3.98 | 5.70 | 0.01 | 4.91 | 0.23 |
| mixed:10000 | 12399 | 13.65 | 13.15 | 0.96 | 2.62 | 1.09 | 3.70 | 6.84 | 0.01 | 1.24 | 0.28 |
| gltf:1 | 79 | 0.40 | 0.41 | 1.02 | 2.07 | 0.01 | 0.01 | 0.09 | 0 | 0.25 | 0.06 |
| skin:1 | 5 | 0.10 | 0.11 | 1.10 | 1.52 | 0.03 | 0.01 | 0.04 | 0 | 0.01 | 0.03 |
| skin:50 | 201 | 2.67 | 2.09 | 0.78 | 3.79 | 0.77 | 0.11 | 0.97 | 0.01 | 0.11 | 0.13 |
| inst:10000 | 1 | 1.56 | 1.95 | 1.25 | 1.37 | 0.12 | 0.43 | 1.22 | 0.11 | 0.02 | 0.05 |
| bloom:1 | 1 | 0.08 | 0.13 | 1.56 | 2.14 | 0 | 0.01 | 0.02 | 0 | 0.07 | 0.02 |

| scene | stock: three JS ms | trunk: three JS still stock ms | trunk: organs (Rust + glue) ms | share of three's frame JS (stock) no longer on the stock path | share of trunk's three-side CPU (excl. GL) in Rust |
|---|---:|---:|---:|---:|---:|
| static:10000 | 5.26 | 0.06 | 1.40 | 99% | 67% |
| static:50000 | 32.12 | 0.29 | 8.46 | 99% | 74% |
| moving:10000 | 6.18 | 0.27 | 1.96 | 96% | 63% |
| moving:50000 | 39.57 | 1.83 | 11.74 | 95% | 65% |
| unique:10000 | 25.07 | 20.71 | 3.93 | 17% | 1% |
| unique-moving:10000 | 26.11 | 21.23 | 4.20 | 19% | 2% |
| unique-moving:50000 | 141.24 | 117.64 | 13.99 | 17% | 2% |
| static:10000:shadow | 11.23 | 0.12 | 2.78 | 99% | 63% |
| moving:10000:shadow | 12.46 | 0.41 | 3.03 | 97% | 58% |
| moving:50000:shadow | 69.51 | 1.97 | 17.78 | 97% | 60% |
| unique-moving:10000:shadow | 37.89 | 30.67 | 4.22 | 19% | 3% |
| multi:10000 | 16.98 | 5.70 | 6.65 | 66% | 22% |
| mixed:10000 | 12.25 | 6.84 | 4.78 | 44% | 9% |
| gltf:1 | 0.10 | 0.09 | 0.02 | 11% | 6% |
| skin:1 | 0.06 | 0.04 | 0.03 | 39% | 38% |
| skin:50 | 2.40 | 0.97 | 0.88 | 60% | 42% |
| inst:10000 | 1.29 | 1.22 | 0.55 | 5% | 7% |
| bloom:1 | 0.02 | 0.02 | 0.01 | -43% | 5% |

### Quiet rerun (Spotlight under 17%), ranking rows

| scene | draws | stock CPU | trunk CPU | trunk/stock | GPU side (trunk) | Rust | organ glue JS | three JS still stock | app JS | GL calls | GC + native other |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| static:50000 | 50000 | 36.74 | 16.98 | 0.46 | 8.02 | 6.44 | 2.00 | 0.30 | 0.01 | 8.08 | 0.14 |
| moving:50000 | 50000 | 44.37 | 20.38 | 0.46 | 7.53 | 8.58 | 2.98 | 1.86 | 0.01 | 6.81 | 0.14 |
| unique:10000 | 10000 | 29.92 | 29.17 | 0.97 | 10.89 | 0.27 | 3.21 | 20.86 | 0.01 | 4.56 | 0.24 |
| unique-moving:10000:shadow | 20001 | 48.80 | 48.25 | 0.99 | 13.09 | 0.93 | 3.45 | 30.94 | 0.03 | 12.40 | 0.51 |
| multi:10000 | 20001 | 20.08 | 18.04 | 0.90 | 7.20 | 2.69 | 4.02 | 5.92 | 0.01 | 5.16 | 0.24 |
| mixed:10000 | 12499 | 13.80 | 13.35 | 0.97 | 2.66 | 1.09 | 3.81 | 6.93 | 0.01 | 1.23 | 0.29 |
| skin:50 | 201 | 2.69 | 2.13 | 0.79 | 3.69 | 0.76 | 0.12 | 1.00 | 0.01 | 0.11 | 0.13 |
| inst:10000 | 1 | 1.54 | 1.97 | 1.28 | 1.38 | 0.13 | 0.45 | 1.20 | 0.11 | 0.02 | 0.07 |

| phase (trunk, three JS still stock, ms/frame) | static:50000 | moving:50000 | unique:10000 | unique-moving:10000:shadow | multi:10000 | mixed:10000 | skin:50 | inst:10000 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| main draws: setProgram | 0.01 | 0.01 | 11.08 | 13.78 | 0.10 | 1.17 | 0.05 | 0 |
| main draws: VAO/attribute binding | 0 | – | 4.90 | 3.89 | 2.93 | 0.25 | 0.03 | – |
| main draws: renderObject | 0.01 | 0.17 | 3.92 | 4.45 | 0.04 | 3.03 | 0.02 | 0 |
| shadow pass: VAO/attribute binding | – | – | – | 2.61 | 2.52 | – | 0.08 | – |
| project/cull | 0.24 | 0.02 | 0.54 | 1.97 | 0.01 | 0.64 | 0.41 | 0 |
| shadow pass: setProgram | – | – | – | 1.68 | 0 | – | 0.03 | – |
| app-side: user code and the three API it calls | 0 | 1.61 | 0 | 0.56 | – | 0.01 | 0 | 1.17 |
| shadow pass | – | 0 | – | 1.38 | 0.03 | – | 0.26 | – |
| sort | – | – | – | – | – | 0.88 | 0.01 | – |
| main draws | 0 | 0 | 0.16 | 0.12 | 0.01 | 0.73 | 0.01 | 0 |
| main draws: textures | – | – | 0.04 | 0.26 | 0.01 | – | 0.01 | – |
| other | – | 0 | 0.16 | 0.20 | 0.04 | 0.06 | 0.01 | 0.01 |
| shadow pass: replay | – | – | – | – | 0.15 | – | – | – |
| render(): rest | 0.02 | 0.02 | 0.03 | 0.03 | 0.02 | 0.10 | 0.01 | 0 |
| main draws: replay | – | – | – | – | 0.05 | 0.02 | – | – |
| shadow pass: textures | – | – | – | – | – | – | 0.04 | – |
| main draws: program/material init | – | – | – | – | – | 0.03 | – | – |

### Load: build plus first frame, ms (full run; "three JS" includes the driver waits hidden in its callers)

| scene | stock build+first frame ms | trunk | trunk load: Rust | glue | three JS | addons | GL | app |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| static:10000 | 119.95 | 114.60 | 1.74 | 29.81 | 78.22 | 0 | 0 | 3.57 |
| static:50000 | 214.13 | 283.58 | 5.85 | 91.46 | 157.18 | 0 | 0 | 7.56 |
| moving:10000 | 117.47 | 117.74 | 2.17 | 29.37 | 81.00 | 0 | 0 | 4.08 |
| moving:50000 | 239.71 | 294.27 | 5.84 | 91.56 | 170.63 | 0 | 0 | 7.13 |
| unique:10000 | 566.13 | 564.30 | 10.13 | 59.87 | 448.59 | 0 | 0 | 5.32 |
| unique-moving:10000 | 553.50 | 541.03 | 10.95 | 61.88 | 421.84 | 0 | 0 | 6.17 |
| unique-moving:50000 | 2510.92 | 2472.37 | 35.83 | 228.09 | 1980.84 | 0 | 0 | 11.92 |
| static:10000:shadow | 134.17 | 130.85 | 2.39 | 34.77 | 90.90 | 0 | 0 | 3.35 |
| moving:10000:shadow | 141.28 | 138.64 | 2.89 | 29.50 | 101.50 | 0 | 0 | 2.96 |
| moving:50000:shadow | 298.17 | 354.82 | 6.15 | 94.16 | 213.80 | 0 | 0 | 11.83 |
| unique-moving:10000:shadow | 626.59 | 637.64 | 9.89 | 67.92 | 511.05 | 0 | 0 | 7.56 |
| multi:10000 | 160.94 | 168.95 | 2.48 | 33.49 | 126.86 | 0 | 0 | 5.64 |
| mixed:10000 | 146.58 | 179.37 | 2.51 | 41.29 | 126.38 | 0 | 0 | 6.07 |
| gltf:1 | 390.34 | 364.75 | 1.86 | 9.67 | 277.46 | 10.86 | 0 | 1.99 |
| skin:1 | 602.15 | 154.06 | 1.46 | 7.60 | 80.65 | 7.36 | 0 | 2.66 |
| skin:50 | 244.94 | 240.67 | 9.99 | 25.11 | 134.27 | 8.30 | 0 | 3.83 |
| inst:10000 | 595.24 | 138.14 | 4.99 | 12.98 | 105.48 | 0.26 | 0 | 3.64 |
| bloom:1 | 1011.84 | 180.45 | 1.52 | 7.57 | 111.14 | 5.83 | 0 | 2.74 |

Load notes: trunk builds are 15–30% slower on 50k shared-material scenes (static 50k 214 → 284 ms; organ glue
91 ms is about 1.8 µs per object at construction). That is an optimisation item, not a port. The examples' load is
dominated by texture upload and program link.

## State

- Survey only: no organ code changed. Branch `survey/remaining` adds this report and the harness `3rs/bench-survey/`.
  Gate not run (no code under test changed).
- Every number above is from the Mac. Hearth numbers were not used.
- Not measured: headed or vsynced browsers, WebGPU, hearth, `--full` gate scenes (hierarchy, culled), memory.
