# organ/mv: modelView and normal matrices of the draw loop

Branch `organ/mv` (worktree `3rs-wt/mv`), trunk 770f938 merged in (the seam, the gate). 2026-12-19.
Chrome 156, ANGLE Vulkan on the RTX 3060, i3-10100F. Kernel part: `3rs/kernel/src/mv.rs`. Glue: `src/wasm/mv.js`.

## What it is, and the result in one paragraph

Stock computes, per drawn object per pass, `modelViewMatrix = view * matrixWorld` and (main passes) `normalMatrix`.
The organ computes them for a run of up to 128 render items in one kernel call, reading world matrices from the slab,
into a scratch block; the draw loop copies each item's 25 numbers into the object's two matrices at the moment stock
would have computed them. It is bit-identical to stock on every scene tested, including hooks that read and write
matrices mid-frame. **It is a speed-up in the shadow pass (4% of the pass, 1.4% of render() on `multi:10000`) and a
slow-down in the main passes on the merged seam (render() +1.5 to +5.5%), so the main passes ship switched off**
(opt-in: `globalThis.__3RS.mvMain = true`) and the shadow pass ships on. The larger gain on this branch is not the
matrix math at all: routing the renderer's own `object.matrixWorld` reads through `worldOf()` stops every visible
object from being handed out, which is worth XXVS of render() against trunk (table in §3).

Why the main passes lose now when they won 1 to 2% before the merge: the phase is bound by memory, not arithmetic.
Since the seam made `matrixWorld` a plain `Matrix4` mirror, three's own multiply reads the mirror, which the same draw
needs anyway (front-face determinant, `modelMatrix` upload). The kernel has to pull the slab's copy of the same matrix
into cache as well, and then pays a crossing, a pre-pass over the items and a 25-number copy to save about 40 ns of
arithmetic that V8 does nearly as fast. Before the merge there was one copy of the world matrix and both paths read it.
The main-pass code is the base the submit organ needs (it removes the mirror reads and the copy-out); it is tested
and stays in the tree behind the switch.

## 1. Unit tests against trunk

`node 3rs/diff/unit.mjs --cfg='{}'`: UnitTests.html 1982 pass, 0 fail, 1 todo; UnitTestsAddons.html 145 pass, 0 fail.
Same as trunk; no test changed, nothing under `test/` touched.

Gate, `node 3rs/gate/run.mjs --quick --base trunk`:

```
XXGATE
```

The trace and unit gates run the shipped configuration (main passes stock). With the main passes also on (before they
were made opt-in) the same gate passed with the same lines, trace 20/20 identical.

## 2. Differential against stock

Harness `3rs/test/mv/` (`node 3rs/test/mv/run.mjs`): each scene runs in three pages, the stock r187 build, this
tree with `off: [ 'mv' ]`, and this tree with both passes on. Recorded in order and hashed: every
`gl.uniformMatrix4fv` to `modelViewMatrix` and `uniformMatrix3fv` to `normalMatrix` (the Float32Array as uploaded),
a marker per draw call, everything a hook read, and both matrices of every object after each render.

| scene | draws | uploads | hook reads | f64 values | result |
|---|---|---|---|---|---|
| flat:1000 / 10000 / 50000 (zero, negative, 1e200, denormal, Infinity, NaN scales) | 3,513 / 35,076 / 175,443 | 6,498 / 64,470 / 323,521 | 6,024 / 60,024 / 300,024 | 0.16M / 1.6M / 8.1M | identical |
| hier:10000 (chains 20 deep) | 28,827 | 53,672 | 60,024 | 1.46M | identical |
| shadows:3000 (directional, spot, point; shadow hooks) | 66,317 | 75,032 | 37,096 | 1.67M | identical (see NaN note) |
| vsm:1000 | 11,708 | 14,603 | 10,128 | 0.35M | identical |
| transmission:2000 | 11,943 | 22,468 | 13,446 | 0.47M | identical |
| hooks:5000 (object and material hooks that read and move other objects) | 22,796 | 42,250 | 67,648 | 1.41M | identical |
| multicam:4000 (ArrayCamera with layers, render target, override material with a hook) | 73,452 | 135,717 | 122,696 | 3.35M | identical |
| mixed:3000 (sprites, InstancedMesh, lines, points, multi-material, replaced matrixWorld, LOD, nested render in a hook, objects born with `matrix` off) | 19,348 | 33,678 | 18,534 | 0.69M | identical |
| usercode:2000 / userread:1000 (onBeforeCompile, customProgramCacheKey, texture.onUpdate inside a draw) | 8,000 / 4,000 | 14,356 / 7,176 | 16,057 / 15,182 | 0.39M / 0.29M | identical |
| shadowuser:2000 (upload callbacks, texture.onUpdate, onBeforeCompile inside shadow draws, flipping visibility of later casters) | 42,473 | 46,488 | 25,262 | 1.07M | identical |
| exposed:2000 (world matrices handed to user code and written in place behind the slab) | 12,000 | 16,196 | 12,826 | 0.40M | identical |

14 of 14 identical to stock and to the off path: 0 mismatches, max abs diff 0. Also identical with runs of 5 and of
65,536 items (`--chunk`). Results in `3rs/reports/mv-diff.json`.

- **Is the test sensitive?** `node 3rs/test/mv/mutate.mjs` breaks one thing at a time in a copy of the bundle (publish
  early, ignore a hook kind, ignore in-draw user code, skip the layer test, read a written hand-out from the slab,
  one ulp, ...). 16 of 16 mutants are reported DIFFERENT.
- **Gate scenario**: `3rs/diff/mv.scenario.mjs` (adapter `gate.mjs`, scenario `scenarios/mv-draw.js`) runs the same 12
  scene kinds small, stock side against Rust side in one page: 144,301 records, 1,430,335 numbers, 0 mismatches;
  `--selftest` detects the flipped bit.
- **f32 output**: `node 3rs/test/mv/f32.mjs`, 20,000 objects, 500,000 numbers: kernel f64 against three's own math 0
  mismatches, kernel f32 against `Math.fround( f64 )` 0 mismatches.
- **NaN note.** The comparison above treats all NaNs as equal. Raw bits are also equal in 13 of 14 scenes. In
  `shadows:3000` three normal-matrix uploads of 75,032 carry a NaN whose sign bit differs from stock (element 0 only;
  the object has 1e200 scales, its normal matrix is all NaN). The kernel produces stock's bits for that input in
  isolation, and the difference disappears with runs of 5, so it is V8 choosing a NaN representation on some store
  path, which ECMAScript leaves open. The gate's byte-level GL trace is identical. I did not find the store.

## 3. Speed

All numbers: Chrome 156 on the NVIDIA GPU, JIT warm (200 frames per mode before recording), medians, one frame per
rAF, bench scenes copied from `3rs-three-r187/3rs-bench` into `3rs/bench/bench.html`. The box was shared with sibling
agents the whole time (load average 5 to 10), so every comparison is paired in time and the milliseconds are loaded.

### 3a. This branch against trunk and stock (what a user gets)

`node 3rs/bench/vs-trunk.mjs`: the pages are open together and take turns in blocks of 40 frames, 10 rounds; the
ratio is the median over rounds of (page / trunk page in the same round). `mv` is what ships (shadow pass in the
kernel, main passes stock, renderer reads through `worldOf`). `mv, main on` adds `mvMain`.

XXVSTABLE

The gain against trunk is the `worldOf` routing. On trunk the renderer reads `object.matrixWorld` for every visible
object (sort depth, frustum test, front face, `modelMatrix`), which hands the matrix out, and a handed-out matrix is
copied out of the slab on every update pass. `scene.updateMatrixWorld()` inside render(), median ms, from the full
run: static:10000 trunk 0.940, this branch 0.005; moving:10000 1.015 against 0.215; moving:50000 5.48 against 0.91;
hierarchy:10000 1.32 against 0.49.

### 3b. The organ itself: kernel path against three's JS on the same page

`node 3rs/bench/run-bench.mjs`: one page, the switch flipped every frame (A B A B), 400 frame pairs; delta is the
median of (on frame minus the off frame beside it) with a 95% interval of the median. Phase ms is from the CDP
sampling profiler (100 us): time under the draw loops in matrix math, glue and wasm.

Merged seam, both passes on (the first design after the merge, slab check in JS):

| scene | off render ms | on | paired on - off [95%] | | phase off | phase on (wasm) | crossings/frame |
|---|---|---|---|---|---|---|---|
| static:1000 | 1.395 | 1.380 | +0.045 [0.035,0.060] | +3.2% | 0.160 | 0.111 (0.063) | 8 |
| static:10000 | 12.038 | 12.552 | +0.395 [0.325,0.555] | +3.3% | 1.485 | 1.908 (0.643) | 79 |
| static:50000 | 82.128 | 87.272 | +2.942 [2.065,4.745] | +3.6% | 6.862 | 8.707 (2.306) | 391 |
| moving:1000 | 2.435 | 2.490 | +0.058 [0.035,0.095] | +2.4% | 0.138 | 0.234 (0.065) | 8 |
| moving:10000 | 22.803 | 22.965 | +0.727 [0.440,1.055] | +3.2% | 1.550 | 2.566 (0.704) | 79 |
| moving:50000 | 64.662 | 68.173 | +3.177 [2.810,3.470] | +4.9% | 9.488 | 12.057 (3.257) | 391 |
| hierarchy:10000 | 18.797 | 20.188 | +1.420 [1.155,1.630] | +7.6% | 2.396 | 4.001 (1.196) | 79 |
| multi:10000 | 50.323 | 51.665 | +1.118 [0.570,2.040] | +2.2% | 4.307 | 6.238 (1.891) | 158 |
| culled:10000 | 2.690 | 2.693 | +0.045 [0.020,0.085] | +1.7% | 0.145 | 0.080 (0.034) | 8 |

After moving the hand-out check behind a count returned by the kernel (current code), 300 pairs:

| scene | off | on | paired on - off [95%] | | phase off | phase on (wasm) |
|---|---|---|---|---|---|---|
| static:10000 | 13.770 | 14.108 | +0.375 [0.245,0.510] | +2.7% | 1.747 | 1.683 (0.603) |
| moving:10000 | 19.370 | 18.495 | +0.290 [0.085,0.430] | +1.5% | 1.462 | 2.158 (0.802) |
| hierarchy:10000 | 17.350 | 18.470 | +0.962 [0.780,1.155] | +5.5% | 2.069 | 3.330 (1.266) |
| multi:10000 | 40.875 | 41.460 | +0.290 [0.140,0.620] | +0.7% | 2.962 | 4.296 (1.827) |

`multi:10000` split by pass (400 pairs, current code): main passes only +1.300 ms; shadow pass only, **which is what
ships**, render -0.578 [-0.785,-0.215] (-1.4%), the shadow pass itself -0.562 [-0.670,-0.450] of 14.02 ms (-4.0%).
Two earlier runs gave -0.507 and -0.530 for the shadow pass. The shadow pass wins where the main pass loses because
its traversal is the collection (no second sweep over a list), it writes 16 numbers instead of 25, and stock's
alternative there is no cheaper.

For the record, the same harness before the merge (trunk 7b9c8a3: world matrices were slab views, one copy; my
`modelViewMatrix` / `normalMatrix` were views onto two columns), both passes on, 400 pairs:

| scene | stock | old trunk | off | on | paired on - off [95%] | |
|---|---|---|---|---|---|---|
| static:1000 | 5.733 | 5.462 | 5.680 | 5.695 | -0.002 [-0.020,0.010] | 0.0% |
| static:10000 | 11.885 | 10.762 | 11.385 | 11.395 | -0.080 [-0.145,-0.010] | -0.7% |
| static:50000 | 61.038 | 52.540 | 56.332 | 56.917 | +0.222 [0.020,0.505] | +0.4% |
| moving:1000 | 1.620 | 1.420 | 1.380 | 1.380 | -0.010 | -0.7% |
| moving:10000 | 12.890 | 12.217 | 12.565 | 12.355 | -0.210 [-0.255,-0.165] | -1.7% |
| moving:50000 | 66.657 | 62.660 | 62.537 | 61.373 | -1.153 [-1.265,-1.040] | -1.8% |
| hierarchy:10000 | 15.085 | 14.860 | 14.992 | 14.775 | -0.277 [-0.305,-0.225] | -1.9% |
| multi:10000 | 38.185 | 38.270 | 39.727 | 38.993 | -0.970 [-1.080,-0.845] | -2.4% |
| culled:10000 | 7.538 | 7.340 | 7.763 | 8.365 | -0.050 [-0.085,-0.010] | -0.6% |

Run length (`__3RS.mvChunk`, before the merge, `3rs/bench/results/mv-chunk-calibration.txt`): one run per list made
render() 4.4 to 5.6% slower than the off path (every object swept twice, the second time cold); 128 items gave -1.3 to
-1.5%; 32 and 512 were in between. Hence runs of 128.

Not measured: Firefox, Safari, integrated GPUs, a quiet machine, e2e screenshots, memory.

### 3c. Views or plain matrices for `modelViewMatrix` / `normalMatrix`?

Plain, filled by the glue. Measured (`node 3rs/bench/views.mjs`, 10,000 objects in shuffled order, ns per object, two
runs):

| `elements` | glue copy of 25 numbers | what WebGLUniforms does per draw (compare, Float32Array.set, cache copy) | both | three's own multiply + normal matrix writing into them |
|---|---|---|---|---|
| plain arrays (stock objects) | 100 / 92 | 207 / 199 | 251 / 253 | 117 / 95 |
| Float64Array views | 172 / 171 | 305 / 278 | 407 / 393 | 167 / 164 |

Views are 1.4 to 1.8x slower at every one of the three uses, in line with the seam's 1.9x for plain Matrix4 math. They
also cannot be kept across `memory.grow()` in the default growth mode, and cost 200 bytes of linear memory per slot
whether or not the object is ever drawn. With plain matrices `Object3D.js` is trunk's file plus three lines, an object
costs nothing extra, and `modelViewMatrix.elements = ...` by user code keeps working.

## 4. Crossings per frame

Shipped: `ceil( casters / 128 )` per shadow traversal (per light, per cube face, per cascade), plus one per in-draw
callback that fires. `multi:10000`: 79 per frame for 10,001 casters. With `mvMain`: also `ceil( items / 128 )` per
render list per camera: 8, 79, 391 per frame for 1k, 10k, 50k objects; 158 on `multi:10000`. Every call is counted in
`slab.crossings`.

This is not O(1) in object count (contract §4). It is bounded runs on purpose, see the calibration above; the
crossing itself is not what costs. It becomes one call per list when the list is in linear memory (cull) and the
draw loop no longer walks JS objects (submit).

## 5. Columns and memory

No per-object column. Scratch, allocated once with `slab.alloc`, per position of the current run (128 entries):

| name | type | written by | read by |
|---|---|---|---|
| LIST | u32 | glue | kernel: slot of the item's object |
| OUT | f64 x25 | kernel | glue (`mvPublish`): modelView 16, normal matrix 9 |
| OUT32 | f32 x25 | kernel, only while `mvEmitF32( true )` | nobody yet: for the submit organ |
| CAM | f64 x16 | glue | kernel: `camera.matrixWorldInverse` |

42 KB in total. World matrices are read with `crate::world( slot )`; the hand-out bit with `crate::col( COL_META, slot )`.
Typed arrays over the memory are re-read in a `slab.onGrow` listener, never cached across growth
(`3rs/test/mv/f32.mjs` grows the memory while the organ is live).

## 6. For the submit organ

- Kernel: `mv_update( list: *const u32, count, flags ) -> u32`. `flags & 1` normal matrices, `flags & 2` also write
  f32. Output at list position k: `OUT + k*200` bytes (f64 x25) and `OUT32 + k*100` bytes (f32 x25): modelView
  column-major 16, then the normal matrix 9, exactly the layout `uniformMatrix4fv` / `uniformMatrix3fv` take. The f32
  values are the f64 results demoted in Rust, which is the rounding a Float32Array store does (verified, §2).
  Returns how many of the slots have their world matrix handed out to user code.
- JS: `mvEmitF32( true )`, then after `mvRun()` or `mvShadowFlush()`:
  `gl.uniformMatrix4fv( loc, false, slab.F32, ( mvScratch.out32 >> 2 ) + k * 25, 16 )` and `+ 16`, 9 for the normal
  matrix. `mvScratch = { list, out, out32, cam, stride: 25, capacity }` (byte addresses). Valid until the next run.
- The f32 block is scratch per run position, not a per-slot column: a per-slot copy would be written for every drawn
  object every frame and read back in a different order. To compare with the previous draw in Rust, compare position
  k with k - 1 inside the run and carry the last item across runs; nothing else needs to persist.
- Not there yet: `modelMatrix` as f32 (the third matrix the spike compares) and the front-face sign. Both are a few
  lines in the same loop (`world` is in hand, `determinantAffine` is 9 multiplies); I left them out because nothing
  reads them today and they would change no result here.
- What the submit organ must keep: the public `modelViewMatrix` / `normalMatrix` of every drawn object have to hold
  what stock leaves there, at every moment user code can look (§8). The spike left them stale. `mvPublish` is that
  obligation; it costs about as much as the arithmetic it replaces, so the submit organ should call it only where
  someone can observe (a hook follows in the list, or at the end of the pass for the last draw of each object), or
  make the two matrices fill-on-read behind accessors as the seam did for `matrixWorld`. That second option is a
  change to `Object3D` and wants its own measurement: `modelViewMatrix` is an own data property today.
- The run finder (`mvRun`) already answers "is there user code between these two draws", including the in-draw
  callbacks (`mvEpoch`). The spike's eligibility test did not cover those.

## 7. Files touched in three's tree (against trunk)

| file | + | - | what |
|---|---|---|---|
| `src/renderers/WebGLRenderer.js` | 48 | 10 | run loop in `renderObjects`, publish in `renderObject`, 5 world reads through `worldOf`, `mvCompile` in `getProgram`, `mvDisable` in `setNodesHandler` |
| `src/renderers/webgl/WebGLShadowMap.js` | 204 | 2 | `renderCasters` and helpers beside the untouched stock `renderObject`; 3 world reads through `worldOf` |
| `src/renderers/webgl/WebGLTextures.js` | 13 | 2 | `mvUserCode()` before both `texture.onUpdate` calls |
| `src/renderers/webgl/WebGLAttributes.js` | 4 | 0 | `mvUploadCallback()` before both `onUploadCallback` calls |
| `src/renderers/webgl/WebGLProgram.js` | 2 | 0 | `mvUserCode()` before `debug.onShaderError` |
| `src/math/Frustum.js` | 4 | 3 | `intersectsObject` / `intersectsSprite` read through `worldOf` |
| `src/core/Object3D.js` | 3 | 0 | `mvDefaultHooks( Object3D.prototype )`: three's own empty hooks, captured before user code can patch them |
| `3rs/kernel/src/lib.rs` | 2 | 0 | `mod mv;` |

New: `src/wasm/mv.js` (glue), `3rs/kernel/src/mv.rs`. `src/wasm/slab.js` is trunk's, unchanged. kernel.wasm +1.8 KB.
`WebGLRenderer.js` lines 1911 and 1951 (sort depth in `projectObject`) are in `organ/cull`'s function: two one-token
edits there, expect a trivial conflict.

## 8. What stays on the JS path, and why

An item takes three's own per-object code when:

- its object has its own `onBeforeRender` / `onAfterRender` (main) or `onBeforeShadow` / `onAfterShadow` (shadow), or its
  material (after `scene.overrideMaterial`) has its own `onBeforeRender`: user code runs between the draws, and stock
  computes the matrices after `onBeforeRender`;
- it has no slot, its `matrixWorld` was replaced, or user code holds its `matrixWorld` and has written into it since
  the slab last saw it (stock reads the Matrix4);
- it is the back-side redraw of a double-sided transmissive object;
- the run would be shorter than 3 items;
- the renderer's `renderBufferDirect` was replaced, or a `WebGLNodesHandler` is installed: everything stays stock.

When three calls user code from inside a draw (`onBeforeCompile`, `customProgramCacheKey`, `texture.onUpdate`,
`attribute.onUploadCallback`, `debug.onShaderError`), what was computed ahead is dropped and a new run starts at the next
item; after 4 such restarts in one list the rest of the list is stock. In the shadow pass the visibility decisions
made ahead are dropped too and the traversal resumes after the caster being drawn.

Also on the JS path: the scan that finds a run, and the copy into the objects. Both are marked `SCAFFOLD` (cull and
submit remove them). The main passes as a whole, unless `__3RS.mvMain`.

## 9. Hazards

- **Two copies of the world matrix.** Since the seam, the truth for a handed-out `matrixWorld` is the JS Matrix4, and for
  the rest the slab. An organ that reads the slab must check the hand-out bit and compare (`slabWorld()` in mv.js;
  the `exposed` scene and its mutant test it). The bit `X_W` is not exported by `slab.js`; mv.js repeats the constant.
- **A handed-out matrix can be written at any time**, including by a hook of another object in the middle of the list
  being drawn. Checking once per frame is not enough; the check is per run.
- **User code inside a draw.** Five call sites, listed above. Any organ that computes ahead of the draw loop needs
  them; a shared "user code ran" counter in the seam would be better than mine.
- **Default hooks must be captured when the classes are defined**: comparing with `Object3D.prototype.onBeforeRender` at
  render time is wrong once an app patches the prototype.
- **`scene.overrideMaterial`** changes whose `onBeforeRender` runs; `material.allowOverride` exempts a material.
- **Stock leaves the matrices of an object that fails the camera's layer test alone**, and writes no normal matrix
  in the shadow pass. Both are observable; both have mutants.
- **`Matrix3.invert` on det 0** returns zeros, on NaN does not; `-0` counts as 0.
- **NaN bit patterns** are not reproducible between a JS and a wasm path, see §2.
- **Bench noise.** Block A-B-A-B on a shared box could not see a 2% effect; alternating every frame and taking the
  median of paired differences could.
- **eslint `--fix`** reformats trunk's one-line accessors in `Object3D.js` and `slab.js`: lint without it.

Known ways to tell the organ from stock that I did not close: an overridden `Layers.test`, getters or Proxies on
objects, materials or render items, a subclass that redefines `matrixWorld` as its own accessor (`worldOf` reads the
slot's Matrix4 directly), detaching the caster being drawn from inside an in-draw callback during the shadow pass, and
an exception thrown mid-list (the matrices of items not yet reached are simply not written, as in stock, but
`mvStats` and the scratch are left mid-run).

## 10. Proposals for SEAM.md

1. §4: allow bounded runs where the phase still walks JS objects, with the measurement; "one call per phase" holds
   once the list is in linear memory.
2. Rule: an organ whose output is a public field publishes it at the moment stock would write it, or behind an
   accessor; "computed early" is observable by hooks.
3. Seam API: export `X_W` or a `worldInSlab( obj )`; a shared user-code epoch with the five call sites; hook and layer
   bits as a per-slot column kept by accessors, so that finding a run needs no JS scan.
4. "Found the hard way": a second copy of per-object data that the next phase still reads from the first copy makes
   the phase slower, however fast the kernel is. Measure the phase on the merged tree, not the kernel in isolation.

## How to run

```
sh 3rs/build.sh && npx rollup -c 3rs/bench/rollup.config.js     # kernel, then the bundles the harnesses load
node 3rs/test/mv/run.mjs [--only flat:1000,...] [--chunk N]     # differential, three pages per scene
node 3rs/test/mv/mutate.mjs ; node 3rs/test/mv/f32.mjs
node 3rs/bench/run-bench.mjs ; node 3rs/bench/vs-trunk.mjs ; node 3rs/bench/views.mjs
```

`3rs/bench/.out/trunk` is a bundle of trunk built with the same rollup config (`OUT=... npx rollup -c` from the trunk tree).
