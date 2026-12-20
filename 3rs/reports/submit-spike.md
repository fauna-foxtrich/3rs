# submit spike: can Rust own the per-draw decisions of the submit loop?

Branch `spike/submit` (worktree `3rs-wt/submit-spike`), cut from trunk 7b9c8a3. 2026-12-19. Not for merge.
Chrome 156, ANGLE Vulkan on the RTX 3060, 1280x720, three imported from `src/`.

## Answer

**Yes for the draws that continue a run, not yet for the draws that start one, and most of the win is from not deciding at all.**

- A draw that has the same material (and so the same program) as the draw before it needs none of `setProgram`, `state.setMaterial` or `bindingStates.setup`. What stock would do for it is fully described by seven bits (which of three matrix uniforms differ from the previous draw, front-face flip, `receiveShadow` changed, geometry changed). Rust computes those bits and the matrices for the whole list in one call; a 60-line JS loop replays them. **The GL stream is identical to stock on all 11 scenes** and the submit loop costs **0.38 to 0.43 of stock** (render() 0.53 to 0.76), which is 76 to 89% of everything that can be won without changing the stream.
- This needs **no material, program or state descriptors in linear memory**. Every draw that starts a run is one `STOCK` command: three's own `renderObject`, in order, in the same loop.
- Where the material changes on every draw (`unique`: 10k meshes, 10k materials, one program) this path wins nothing (1.05x, pure overhead) while the ceiling is 0.13x. That 87% sits behind mirroring material uniform values, which the spike designed but did not build.
- Two thirds to three quarters of the win needs no Rust: the same skip decided in plain JS (`jsc`) reaches 0.54 to 0.63. Rust adds the rest by doing the matrix math and the compare, and by letting GL read the payload straight from wasm memory.
- The command-buffer *encoding* is not where time goes. The spike's fused one-word-per-draw replay and the generic one-opcode-per-GL-call replay of a recorded frame cost the same (17.3 vs 18.5 ms at 50k draws).

## What was built

| mode | what runs per draw |
|---|---|
| `stock` | three's loop |
| `mv` (the cheap alternative) | three's loop, all of its decisions; modelView, normal matrix, front-face sign and the "differs from previous draw" bits come from one Rust call, uploads go `gl.uniformMatrix4fv( loc, false, F32, offset, 16 )` from wasm memory with no `arraysEqual` / `copyArray` |
| `jsc` (control) | run continuation decided and computed in JS: three's own matrix math and uniform setters, no wasm call |
| `cmd` | one Rust call per render list emits one u32 per draw: `STOCK(i)`, `FAST(i, 7 bits)` or `SYNC(k)`; JS replays |
| `cmdT` | `cmd`, trusting that a geometry never changes after its first validation |
| `replay` (ceiling) | one stock frame's GL calls recorded, then replayed by a switch over opcodes: no decisions, no matrix math |

Rust side: `3rs/kernel/src/submit.rs`, export `submit_build( items, n, view, cmd, pay, sync ) -> words`. Per eligible item it does `Matrix4.multiplyMatrices`, `Matrix3.getNormalMatrix` and `determinantAffine` operation for operation in f64, compares 41 doubles against the previous item's with `!=` (the semantics of `arraysEqual`: NaN differs, -0 equals 0), and writes 41 f32. Item `i` is `FAST` when item `i-1` and item `i` are both eligible, share `material.id`, and agree on the two geometry facts that can change the program (`vertexAlphas`, `vertexTangents`).

Why that is exact: nothing runs between two consecutive draws except the loop itself, so after draw `i-1` three's caches hold exactly `i-1`'s values. Rust therefore never needs to read three's uniform cache, only the previous item. When a run ends, one `SYNC` command copies the last item's 41 doubles into the three `SingleUniform.cache` arrays so the next stock draw compares against the truth.

Eligible (decided in the JS pack loop): plain `Mesh` (not instanced, skinned or batched) with default `onBeforeRender` / `onAfterRender`, slab-backed `matrixWorld`, no geometry group; material is Basic, Lambert or Standard with default `onBeforeRender`, not wireframe, not the transparent double-sided two-pass case; geometry is not instanced, has no morph attributes and a finite draw count. Textures do not matter for a continuation draw. A whole list goes to stock when `scene.overrideMaterial` is set or clipping is enabled.

Crossings: 1 per render list of up to 65536 draws (1 per frame in scenes a to e, 2 in `mixed`). No per-object copies: Rust reads world matrices from the slab.

## 3. GL stream identity

A `Proxy` over the WebGL2 context hashes every call (name, arguments, typed-array contents, GL objects by order of first appearance). 9 frames per scene per mode, each mode in a fresh page, compared call by call with stock; a full-canvas `readPixels` hash and `renderer.info.render` are compared too. Stock against itself is the determinism control (passes everywhere). The `(data, srcOffset, srcLength)` overloads are hashed as the slice they select, so "identical" means the same GL commands with the same values, not the same JS argument shape.

| scene | GL calls/frame | mv | jsc | cmd | cmdT | cmd: fast / stock commands, full VAO setups |
|---|---|---|---|---|---|---|
| static:1000 | 3001 | identical | identical | identical | identical | 999 / 1, 1 |
| static:10000 | 30001 | identical | identical | identical | identical | 9999 / 1, 1 |
| static:50000 | 150001 | identical | identical | identical | identical | 49999 / 1, 1 |
| moving:1000 | 3001 | identical | identical | identical | identical | 999 / 1, 1 |
| moving:10000 | 30001 | identical | identical | identical | identical | 9999 / 1, 1 |
| moving:50000 | 150001 | identical | identical | identical | identical | 49999 / 1, 1 |
| hierarchy:10000 | 30001 | identical | identical | identical | identical | 9999 / 1, 1 |
| multi:10000 (shadow pass included) | 79268 | identical | identical | identical | identical | 9950 / 51, 50 |
| culled:10000 | 3001 | identical | identical | identical | identical | 999 / 1, 1 |
| unique:10000 | 40001 | identical | identical | identical | identical | 0 / 10000, 0 |
| mixed:3000 | 20176 | identical | identical | identical | **differs** | 1183 / 2303, 693 |

`mixed` is the interleaving test: eligible meshes between Points, LineSegments, an InstancedMesh, multi-material groups, ShaderMaterial, Phong, wireframe, transparent single and double sided, a hooked mesh whose `onBeforeRender` edits another material, negative scale, objects on a hidden layer, exact duplicate transforms (three skips the upload when the value equals the cache), a textured Lambert, a shadow light; and over the frames a plain colour change, `drawRange` change, `needsUpdate`, an attribute swap, `side` and `depthTest` changes, `receiveShadow` flips and a light removed.

The one divergence is the negative control and a finding: `cmdT` at frame 2, call 3245, draws `drawElements( 4, 240, 5123, 0 )` where stock draws `( 4, 30, 5123, 12 )`, because `geometry.setDrawRange` leaves no trace a cache can check. Pixels differ. So VAO and draw parameters must be revalidated per frame until geometry carries a version.

Unit tests (`PORT=8307`, default mode stock): 1978 pass, 4 fail, 1 todo, the same four as trunk (`Object3D` translateOnAxis, updateMatrix, updateMatrixWorld, updateWorldMatrix). No file under `test/` changed. e2e screenshots: not run.

## 4. Speed

The machine was busy with sibling runs the whole time (load average 7 to 10 on 8 cores), so absolute milliseconds are about 1.4x the quiet baseline (`static:10000` stock: 16.6 here, 12.0 in `bench.md`). To make the comparison survive that, **the mode changes every frame** (stock, mv, jsc, cmd, cmdT, replay, stock, ...), 150 frames per mode after 100 warm-up frames per mode, one frame per rAF. The number in brackets is the median over frames of (mode / the stock frame beside it). Trust the ratios; treat the milliseconds as loaded. An earlier run with the same method agrees within 0.04 on every `cmd` submit ratio (`results/timing-run1.json`).

### render() ms, median (paired ratio to stock)

| scene | stock | mv | jsc | cmd | cmdT | replay |
|---|---|---|---|---|---|---|
| static:1000 | 1.84 | 1.55 (0.82) | 1.27 (0.68) | 1.01 (0.53) | 1.07 (0.55) | 0.84 (0.43) |
| static:10000 | 16.58 | 13.40 (0.79) | 12.20 (0.67) | 9.55 (0.53) | 9.38 (0.55) | 8.41 (0.51) |
| static:50000 | 74.52 | 59.71 (0.77) | 50.02 (0.65) | 42.06 (0.54) | 42.34 (0.54) | 35.70 (0.46) |
| moving:1000 | 1.90 | 1.54 (0.81) | 1.42 (0.73) | 1.07 (0.55) | 1.10 (0.55) | 0.85 (0.45) |
| moving:10000 | 18.18 | 14.96 (0.80) | 12.65 (0.67) | 11.02 (0.57) | 11.28 (0.58) | 9.05 (0.46) |
| moving:50000 | 92.83 | 70.98 (0.78) | 61.72 (0.69) | 49.74 (0.55) | 52.19 (0.57) | 41.62 (0.46) |
| hierarchy:10000 | 28.45 | 22.94 (0.82) | 19.59 (0.72) | 15.15 (0.56) | 15.37 (0.55) | 11.09 (0.39) |
| multi:10000 | 65.95 | 52.46 (0.84) | 46.22 (0.73) | 41.57 (0.65) | 43.83 (0.66) | 41.28 (0.60) |
| culled:10000 | 3.53 | 2.88 (0.89) | 2.72 (0.84) | 2.47 (0.76) | 2.52 (0.76) | 2.40 (0.70) |
| unique:10000 | 49.27 | 51.53 (1.03) | 49.12 (1.00) | 51.44 (1.03) | 50.23 (1.02) | 11.10 (0.23) |

### submit loop ms (time inside renderObjects), median (paired ratio to stock)

| scene | stock | mv | jsc | cmd | cmdT | replay |
|---|---|---|---|---|---|---|
| static:1000 | 1.39 | 1.10 (0.74) | 0.84 (0.59) | 0.53 (0.38) | 0.58 (0.40) | 0.35 (0.23) |
| static:10000 | 13.03 | 9.94 (0.73) | 8.50 (0.58) | 5.91 (0.42) | 5.93 (0.43) | 4.89 (0.36) |
| static:50000 | 58.67 | 43.19 (0.72) | 34.04 (0.56) | 25.79 (0.43) | 26.39 (0.43) | 18.45 (0.30) |
| moving:1000 | 1.35 | 1.00 (0.74) | 0.84 (0.63) | 0.56 (0.38) | 0.55 (0.38) | 0.27 (0.22) |
| moving:10000 | 13.56 | 10.20 (0.74) | 7.92 (0.58) | 6.28 (0.41) | 6.37 (0.42) | 4.04 (0.28) |
| moving:50000 | 66.05 | 46.30 (0.72) | 38.25 (0.57) | 27.92 (0.40) | 28.54 (0.42) | 18.55 (0.27) |
| hierarchy:10000 | 21.25 | 16.26 (0.77) | 13.07 (0.63) | 8.48 (0.41) | 8.92 (0.42) | 4.35 (0.21) |
| multi:10000 | 33.42 | 24.63 (0.78) | 17.88 (0.54) | 14.23 (0.41) | 14.34 (0.42) | 9.71 (0.28) |
| culled:10000 | 1.32 | 0.81 (0.72) | 0.70 (0.60) | 0.47 (0.39) | 0.46 (0.40) | 0.27 (0.22) |
| unique:10000 | 43.11 | 45.46 (1.04) | 43.61 (1.01) | 45.77 (1.06) | 44.63 (1.05) | 5.70 (0.13) |

### submit loop ms, 10th percentile (least-disturbed frames)

| scene | stock | mv | jsc | cmd | cmdT | replay |
|---|---|---|---|---|---|---|
| static:1000 | 0.97 | 0.75 | 0.62 | 0.42 | 0.42 | 0.23 |
| static:10000 | 10.46 | 7.79 | 6.25 | 4.57 | 4.67 | 3.70 |
| static:50000 | 51.53 | 37.22 | 28.62 | 20.04 | 20.52 | 12.86 |
| moving:1000 | 1.02 | 0.78 | 0.68 | 0.42 | 0.41 | 0.23 |
| moving:10000 | 10.78 | 8.10 | 6.35 | 4.50 | 4.56 | 2.66 |
| moving:50000 | 53.81 | 39.18 | 31.59 | 22.19 | 22.41 | 12.37 |
| hierarchy:10000 | 15.29 | 11.04 | 9.86 | 6.16 | 5.86 | 3.37 |
| multi:10000 | 27.03 | 20.93 | 14.47 | 10.57 | 11.25 | 6.97 |
| culled:10000 | 0.99 | 0.71 | 0.60 | 0.41 | 0.41 | 0.23 |
| unique:10000 | 33.07 | 35.22 | 33.29 | 34.78 | 34.87 | 4.21 |

### cmd path breakdown, ms median, and distance to the ceiling

| scene | draws | fast / stock cmds | JS pack | Rust build | JS replay (incl. GL) | cmd total | ceiling (pure replay) | cmd - ceiling | ns/draw pack | ns/draw build |
|---|---|---|---|---|---|---|---|---|---|---|
| static:1000 | 1000 | 999 / 1 | 0.08 | 0.13 | 0.31 | 0.53 | 0.35 | 0.18 | 78 | 135 |
| static:10000 | 10000 | 9999 / 1 | 0.66 | 1.10 | 3.87 | 5.91 | 4.89 | 1.02 | 66 | 110 |
| static:50000 | 50000 | 49999 / 1 | 3.02 | 5.17 | 17.27 | 25.79 | 18.45 | 7.34 | 60 | 103 |
| moving:1000 | 1000 | 999 / 1 | 0.06 | 0.12 | 0.34 | 0.56 | 0.27 | 0.29 | 60 | 115 |
| moving:10000 | 10000 | 9999 / 1 | 1.01 | 1.27 | 3.77 | 6.28 | 4.04 | 2.24 | 101 | 127 |
| moving:50000 | 50000 | 49999 / 1 | 3.42 | 5.89 | 18.31 | 27.92 | 18.55 | 9.38 | 68 | 118 |
| hierarchy:10000 | 10000 | 9999 / 1 | 1.86 | 2.28 | 4.60 | 8.48 | 4.35 | 4.13 | 186 | 228 |
| multi:10000 | 10001 | 9950 / 51 | 2.50 | 1.72 | 9.95 | 14.23 | 9.71 | 4.52 | 250 | 172 |
| culled:10000 | 1000 | 999 / 1 | 0.06 | 0.10 | 0.31 | 0.47 | 0.27 | 0.20 | 55 | 105 |
| unique:10000 | 10000 | 0 / 10000 | 1.16 | 0.66 | 43.66 | 45.77 | 5.70 | 40.06 | 116 | 66 |

### how much of the stock submit loop is winnable, and how much each path wins (paired ratios)

| scene | winnable (1 - ceiling/stock) | mv wins | jsc wins | cmd wins | cmdT wins | cmd share of winnable |
|---|---|---|---|---|---|---|
| static:1000 | 77% | 26% | 41% | 62% | 60% | 80% |
| static:10000 | 64% | 27% | 42% | 58% | 57% | 89% |
| static:50000 | 70% | 28% | 44% | 57% | 57% | 81% |
| moving:1000 | 78% | 26% | 37% | 62% | 62% | 79% |
| moving:10000 | 72% | 26% | 42% | 59% | 58% | 81% |
| moving:50000 | 73% | 28% | 43% | 60% | 58% | 82% |
| hierarchy:10000 | 79% | 23% | 37% | 59% | 58% | 76% |
| multi:10000 | 72% | 22% | 46% | 59% | 58% | 81% |
| culled:10000 | 78% | 28% | 40% | 61% | 60% | 78% |
| unique:10000 | 87% | -4% | -1% | -6% | -5% | -6% |

### control: stock and cmd before the GL prototype was patched for recording (render ms median)

| scene | stock pre | stock main | cmd pre | cmd main |
|---|---|---|---|---|
| static:1000 | 1.69 | 1.84 | 1.02 | 1.01 |
| static:10000 | 15.48 | 16.58 | 9.90 | 9.55 |
| static:50000 | 72.09 | 74.52 | 41.97 | 42.06 |
| moving:1000 | 1.65 | 1.90 | 0.96 | 1.07 |
| moving:10000 | 14.88 | 18.18 | 9.94 | 11.02 |
| moving:50000 | 78.98 | 92.83 | 47.18 | 49.74 |
| hierarchy:10000 | 21.36 | 28.45 | 12.76 | 15.15 |
| multi:10000 | 51.68 | 65.95 | 37.86 | 41.57 |
| culled:10000 | 3.42 | 3.53 | 2.60 | 2.47 |
| unique:10000 | 56.73 | 49.27 | 58.48 | 51.44 |


Reading the tables:

- **The interpreter is already at the ceiling.** `cmd`'s JS replay including its GL calls equals pure replay of a recorded frame (static:50000: 17.3 vs 18.5 ms). What separates `cmd` from the ceiling is the JS pack loop plus the Rust build, nothing else.
- **Rust build, 100 to 230 ns per draw**, is the largest remaining piece and is not optimised (scalar f64, 41 compares, 41 conversions, world matrices read in sorted order so mostly cache misses; simd128 not tried). Part of it is matrix math every architecture must do, which the ceiling does not pay.
- **JS pack, 55 to 250 ns per draw**, is reading a dozen properties from four JS objects per item to learn its slot, ids and eligibility. It exists only because the render list is still a JS array of JS objects.
- Profile of `static:10000` in `cmd` (100 us sampler, `results/profile-p1.json`): of 11.1 ms sampled, GL natives 3.5, `submit_build` 1.55, `pack` 1.13, `replayCmd` 0.53; the rest is projectObject, culling, sort and updateMatrixWorld, which are other organs. The whole of setProgram / setMaterial / bindingStates / uniform setters is 0.05 ms.
- Profile of `unique:10000` in stock (50.3 ms sampled): `setProgram` self 13.3 ms (the `WebGLUniforms.upload` walk over the material's uniform list is inlined into it), `refreshUniformsCommon` + `refreshMaterialUniforms` 6.1, `renderBufferDirect` 4.1, `setValueV3f` / `T1` / `V1f` 2.1, GL natives 9.1. Per draw, GL calls excluded and on this loaded machine, a material switch costs about 3.4 us of JS where a continuation draw costs about 1.
- The recording patches `WebGL2RenderingContext.prototype` for one frame and restores it. Stock and `cmd` measured before the patch are in the last table; they move with machine load in both directions, with no consistent penalty after it.

## 5. The cheap alternative, and which one to build

`mv` keeps every decision in JS and takes 22 to 28% off the submit loop. `cmd` takes 57 to 62%. `mv` is a strict subset of `cmd`: the same Rust call and the same payload, read by three's loop instead of by the replay loop. A Rust "state change needed" bitmask for consecutive pairs, pushed to its end, *is* `cmd`: once the bits say "same material", skipping `setMaterial`, the program checks and the VAO lookup is all that is left to do.

**Build `cmd`, and land `mv` as its first step.** Do not build material or state descriptors first; they buy nothing in scenes sorted by material, which is what three's opaque sort produces.

## 1. What the decisions read, and what can be mirrored

| input | where it lives today | reachable from Rust |
|---|---|---|
| world matrix | slab `WORLD` | yes, already |
| view matrix | `camera.matrixWorldInverse`, a plain Matrix4 | 16 doubles copied once per list (done here) |
| modelView / normal matrix | plain `Matrix4` / `Matrix3` on every object, public, written by stock on every draw | computed in Rust; to keep the public side effect they must become slab views (25 f64 per slot). **This spike leaves them stale in `mv` and `cmd`.** |
| render order | JS array of RenderItem objects from projectObject + sort | no. Packed per list (55 to 250 ns/item) until cull and sort emit rows in memory |
| object facts: kind, `receiveShadow`, `layers.mask`, hooks overridden | plain JS properties and methods | no. Needs a per-slot u32 column kept current by accessors, like the matrix flags |
| material identity | `material.id` | yes |
| material render state (side, blending x10, depth x3, colorWrite, stencil x8, polygonOffset x3, alphaToCoverage) | about 30 plain properties read on every draw by `setMaterial` | not needed for continuation. For switches: a packed state block per material |
| material uniform values | plain properties, copied to `{ value }` objects by `refreshMaterialUniforms` on every switch, then compared uniform by uniform | no. The hard one, see below |
| per-program uniform caches | `[]` on each `SingleUniform` | can become Float64Array views filled with NaN (NaN keeps "first upload always happens"). Not blanket: `setValueV1i` compares the cache to booleans with `===`, so a numeric cache would re-upload `isOrthographic` on every draw. The spike avoids the question by syncing three caches at run ends |
| uniform locations, VAOs, programs | JS-only GL objects | never. Index tables on the JS side |
| program choice (the 24-branch `needsProgramChange` chain: lights version, env map, fog, clipping, colour space, tone mapping, object kind, geometry attributes) | JS | not worth mirroring. Happens at run starts, stays a `STOCK` command |
| light state, shadow map texture units | renderStates, uploaded on program or camera change | leave in JS, same reason |
| `WebGLState` cache | about 40 closure variables shared with textures, render targets, background | movable only as its own organ. Continuation draws change nothing in it but `frontFace` |
| VAO validity, index type, draw range | `bindingStates` map plus a walk over the program's attributes on every draw | identity yes; validity has no version to check (`geometry.attributes.x = ...` and `setDrawRange` are silent). Spike: three's own `setup` once per (geometry, program) per list, then a bare bind |
| texture units and uploads | `WebGLTextures` | leave in JS. Not touched by continuation draws |

### Descriptors for the next step (material switches). Designed, not built

- **Program descriptor**, written once when a program links: for each active uniform that takes its value from the material, `{ type, cache offset, slot in the material block }`, plus a cache block of doubles initialised to NaN that replaces the JS cache arrays for those uniforms (numeric types only). JS keeps `locations[ program ][ k ]`.
- **Material block**, per (material, program): the resolved uniform values as doubles in the program's order (Standard without textures: diffuse 3, emissive 3, roughness, metalness, opacity, envMapIntensity, and a few more), a packed render-state block, and flags.
- **Geometry descriptor**: VAO table index per program, index type, start, count. Refreshed once per frame until geometry has a version.
- Rust at a switch inside one program: compare block against cache, emit `uniform3f( k, off )` style commands for the differences, emit state deltas against the previous material's state block. Light uniforms need nothing: their `needsUpdate` is false unless the program or camera changed.
- **Refresh is the unsolved part.** three needs no `needsUpdate` for value changes (`material.color.setHSL(...)`, `material.roughness = x` take effect on the next draw), so a version cannot gate the refresh. Either JS re-reads every visible material once per frame (that is the 6 ms of `refreshMaterialUniforms` in `unique`, kept), or material fields become views onto linear memory as Object3D transforms did (rule 5), which changes `Object.keys`, `copy`, `toJSON` and `setValues` behaviour and needs its own seam spike.

### Fallback triggers

To the stock path for that draw (a `STOCK` command, order preserved):
- not a plain Mesh: InstancedMesh, SkinnedMesh, BatchedMesh (multi-draw), Points, Line*, Sprite, immediate-mode and any other kind
- `object.onBeforeRender` or `onAfterRender` overridden; `material.onBeforeRender` overridden. After such a draw every cached geometry validation is dropped, since the hook may have changed anything
- `matrixWorld` not a slab view (reassigned)
- a geometry group (multi-material mesh); morph attributes; InstancedBufferGeometry; a draw count that is negative or infinite
- material not Basic / Lambert / Standard (ShaderMaterial and RawShaderMaterial with their arbitrary uniform objects, `uniformsNeedUpdate`, `uniformsGroups`; node materials); wireframe; transparent and double sided without `forceSinglePass` (three renders it twice, flipping `side`)
- the first draw of every run: material changed, or the geometry's colour-alpha or tangent facts changed. This is where `onBeforeCompile`, program compiles, light and fog and environment changes, texture uploads and texture unit assignment all happen, inside three's own code
- item 0 of each list and of each 65536-draw chunk

To the stock loop for the whole list: `scene.overrideMaterial`; clipping planes enabled; fewer than 2 items. Never reached by this spike at all: the shadow pass (`WebGLShadowMap.renderObject`), the transmission pass's back-face loop, `renderBufferDirect` called by users.

## Cutting the submit loop into organs

Each step keeps `renderObjects`' interface, is graded by the GL-stream recorder against stock (`run.mjs identity`) plus three's e2e screenshots, and sits behind `__3RS.off`. Gains are measured paired ratios of the submit loop / of render(), cumulative, for scenes sorted into runs; `unique` is the case with no runs.

| step | organ | what moves | submit loop | render() | measured? |
|---|---|---|---|---|---|
| 0 | `mv` columns | `modelViewMatrix` / `normalMatrix` become slab views (25 f64 per slot), so Rust can write them and user code can still read them | 1.00 | 1.00 | no (prerequisite; cost is 25 stores per draw in Rust) |
| 1 | `submit` as `mv` | matrices, front-face sign and equality bits from one Rust call; three's loop reads them | 0.72 to 0.78 | 0.77 to 0.89 | yes |
| 2 | `submit` as `cmd` | run continuation: FAST / STOCK / SYNC words, JS replay; per-frame geometry validation | 0.38 to 0.43 | 0.53 to 0.76 | yes |
| 3 | fuse with cull + sort | the render list arrives as rows in memory, eligibility bits live in a per-slot column; the JS pack loop disappears | about 0.32 to 0.38 | | estimated: step 2 minus the measured pack time (11 to 22% of `cmd`'s loop) |
| 4 | shadow pass | the same words for `WebGLShadowMap.renderObject` (one depth material, so nearly every draw continues a run) | | shadow pass is 34% of a shadowed frame | not measured; expect the step 2 ratio on that 34% |
| 5 | material switch | program descriptor, material block, uniform cache in memory; Rust emits uniform and state deltas at run starts inside one program | no change in sorted scenes; `unique`: ceiling 0.13; a guess from the profile is about 0.6 while JS still re-reads materials | | not measured, not built |
| 6 | material views, state organ | material fields and the `WebGLState` cache live in memory | `unique` toward 0.2 | | not measured |

Step 5 is where "Rust decides everything" would finally be true, and it only pays in scenes with as many materials as draws. I would not start it before steps 1 to 4 are landed and fused, and I would re-profile a real scene (a glTF with many materials) first: the bench scenes are either all one material or deliberately pathological.

Disagreement with the brief's framing, for the record: the profile's "63% is the submit loop" invites moving the decisions into Rust. The measurement says the decisions are mostly *redundant* between consecutive draws, and the right first move is to stop making them. Rust earns its place in this organ through the matrix work and the memory layout, and later through the list living in memory, more than through deciding faster.

## Columns and memory added

None per object. A 26 MiB scratch region after the slab arena (`EXTRA_BASE` in `slab.js`, which an organ branch must not edit; this is a spike): `VIEW` f64[16], `ITEMS` u32[4 x 65536], `CMD` u32[1.5 x 65536], `PAY` f32[41 x 65536], `SYNC` f64[41 x 32769]. All rewritten per render list. Symbol-keyed scratch properties on materials and geometries (eligibility stamp and flags) and on WebGLPrograms (locations, per-geometry draw entries).

## three files touched

| file | lines | what |
|---|---|---|
| `src/renderers/WebGLRenderer.js` | +56 -6 | `renderObjects` routes to the organ (old body renamed `renderObjectsStock`); `_pre` branches in `renderObject`, `renderBufferDirect`, `setProgram` for `mv`; `_3rsSubmit` handle for the bench |
| `src/renderers/webgl/WebGLBindingStates.js` | +15 | `getCurrentState`, `bindState` |
| `src/wasm/slab.js` | +5 -1 | scratch region, exports `memory` |
| `3rs/kernel/src/lib.rs` | +2 | `pub mod submit` |
| new | | `src/wasm/submit.js` (592), `3rs/kernel/src/submit.rs` (189), `3rs/bench-submit/` (bench page, runner, tables, results) |

## Hazards in three's interface

1. `object.modelViewMatrix` and `object.normalMatrix` are public and stock rewrites them on every draw. Any path that computes them elsewhere must write them back or make them views.
2. Uniform caches compare doubles before the float conversion and skip the upload on equality, so two objects with the same transform produce one upload. A path that uploads unconditionally changes the stream (caught by `mixed`).
3. `materialProperties.receiveShadow` is a per-material memo of a per-object value; it flips mid-run.
4. Geometry has no version for attribute replacement, index replacement or `setDrawRange`. `cmdT` shows what trusting it costs.
5. Material values need no `needsUpdate`. A material descriptor cannot be refreshed by version.
6. An object hook can change any material, geometry or object, including ones later in the same list. Decisions made before the hook ran are unsafe after it; the spike survives because Rust only decides continuation from ids and matrices, and the hooked draw breaks the run. If a hook moved a *later* object (its world matrix is recomputed only next frame, so this needs a manual `updateMatrixWorld` inside the hook) the prebuilt payload would be stale. Not handled; a hooked draw should end the command buffer and rebuild from the next item.
7. `renderer.info.render.calls` and `.triangles` are observable and must be kept.
8. `WebGLBindingStates` hides `currentState`; two accessors had to be added.

## Not measured

- A quiet machine. Every number was taken under load from sibling runs; only the paired ratios are meant to be quoted.
- Stock here is trunk's `src/` with three extra branches and a `performance.now()` pair per list, not the r187 build. The cost of those additions was not isolated.
- e2e screenshots; Firefox, Safari; a mobile GPU; ANGLE on GL or Metal; antialiasing on.
- Lists longer than 65536 draws (the chunking is written, never exercised). XR and array cameras, render targets, context loss, two renderers.
- Fog, environment maps, clipping, override materials on the fast path (the last two are gated to stock). Textures only through one Lambert in `mixed`. Transparent and transmissive lists only in `mixed`.
- simd128 or any tuning of `submit_build`; skipping the `modelMatrix` work when the program has no such uniform.
- Steps 0, 3, 4, 5, 6 of the plan. In particular nothing here shows what a Rust material-switch path costs.
- Memory behaviour: the per-program geometry map keeps disposed geometries alive (spike shortcut).

## Rerun

```
sh 3rs/build.sh
node 3rs/bench-submit/run.mjs identity --frames 9          # port 8306, about 12 min
node 3rs/bench-submit/run.mjs timing --tag run2            # about 12 min
node 3rs/bench-submit/run.mjs profile --scenes unique:10000,static:10000
python3 3rs/bench-submit/tables.py 3rs/bench-submit/results/timing-run2.json
```
Mode at runtime: `renderer._3rsSubmit.mode = 0 | 1 | 2 | 5` (stock, mv, cmd, jsc), `.geoTrust = true` for cmdT.
