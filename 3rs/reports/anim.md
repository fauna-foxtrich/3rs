# organ/anim: Skeleton.update, AnimationMixer evaluation, skinned bounds

Branch `organ/anim`, cut from `trunk` a9cb78b. Chrome 156.0.8078.79 headless on hearth, 2026-12-19.
Three organs, each behind its own runtime switch (`__3RS.off` is read at every call, so A/B runs on one page):

| name in `__3RS.off` | replaces | kernel export |
|---|---|---|
| `skeleton` | the loop in `Skeleton.update` | `anim_skel_update` |
| `mixer` | the track loops of `AnimationAction._update` and the binding loop of `AnimationMixer.update` | `anim_mix` |
| `skinning` | the vertex loops of `SkinnedMesh.computeBoundingBox` / `computeBoundingSphere` | `anim_skin_bounds` |

## Result in one paragraph

All three are bit-identical with stock on every case tried (about 150 million values, zero differing), and
three's unit suite is unchanged from trunk. Against the stock JS path, the mixer is about 4x faster with one
clip per character and about 2.1x with three blended clips; `Skeleton.update` is 2.3x to 4.5x; skinned bounds
are 8x to 15x. The three-clip mixer case is held back by something bit-exactness forces: blending two
different quaternions is a true slerp, which needs `acos` and three `sin`, and those must be the host's own
`Math` functions (see hazard 1), so each one is a call out of wasm.

## Unit suite

`PORT=8304 npm run test-unit`, same box, same Chrome.

| tree | pass | todo | fail |
|---|---|---|---|
| trunk a9cb78b | 1978 | 1 | 4 |
| organ/anim | 1978 | 1 | 4 |

The 4 failures are the same 4 on both and are trunk's known ones (`Core > Object3D > translateOnAxis`,
`updateMatrix`, `updateMatrixWorld`, `updateWorldMatrix`). No test changed state. No file under `test/` was
touched: nothing to add to `TEST-DEVIATIONS.md`.

## Differential against stock

Harness in `3rs/test/anim/`. Comparison is `Object.is` per value (bitwise for the Float32Array, which is
compared through a Uint32Array), so the tolerance is zero and "max abs diff" is 0 wherever it says identical.

| test | cases | values compared | differing | max abs diff |
|---|---|---|---|---|
| `skel-diff`: random skeletons, 10 to 300 bones, random hierarchies, non-uniform scales, 5 frames each | 500 runs | 1.29 M floats (all four rows) | 0 | 0 |
| `skel-diff`: inverses shared between skeletons, `Skeleton.clone`, in-place inverse edits | 60 runs | | 0 | 0 |
| `skel-diff`: live edits (`calculateInverses`, replaced matrix / `elements` / bone, missing bone, bone texture, `pose`, NaN, -0, 1e308) | 9 runs | | 0 | 0 |
| `skel-diff`: skeletons the kernel must refuse (foreign bone, user `boneMatrices`, non-Object3D bone), short `boneMatrices`, empty | 5 runs | | 0 | 0 |
| `mixer-diff` suite 0: TRS clips, no listeners | 250 seeds x 200 frames | 34.0 M | 0 | 0 |
| `mixer-diff` suite 1: listeners that log `loop` / `finished` | 250 x 200, 3663 events | 34.3 M | 0 | 0 |
| `mixer-diff` suite 2: listeners that start, stop and crossfade actions | 250 x 200, 4543 events | 28.4 M | 0 | 0 |
| `mixer-diff` suite 3: TRS beside `.position[y]`, `.rotation[x]`, bool, material, morph tracks; second roots | 250 x 200, 4130 events | 21.1 M | 0 | 0 |
| `gltf-diff`: Soldier.glb (4 clips, 624 tracks, 51 bones) | 3 seeds x 600 frames | 9.4 M | 0 | 0 |
| `gltf-diff`: Xbot.glb (7 clips, 4 made additive, 1407 tracks, 134 bones) | 3 x 600 | 14.4 M | 0 | 0 |
| `gltf-diff`: Michelle.glb (2 clips, 390 tracks, 65 bones) | 3 x 600 | 10.1 M | 0 | 0 |
| `skin-diff`: random skinned meshes, u8 / u16 / f32 indices, attached and detached bind, NaN / -0 / out-of-range | 450 | 11 values each | 0 | 0 |
| `skin-diff`: Soldier, Xbot, Michelle meshes over 40 animated frames | 200 | 11 values each | 0 | 0 |
| `gl-smoke`: WebGLRenderer draws Soldier, stock-driven and kernel-driven instance | 30 frames, 256x256 | every pixel | 0 | no GL error |

What the mixer test does. Each seed builds three identical worlds (world A stock every frame, B kernel every
frame, C switching at random frames) and drives them with one seeded schedule: irregular deltas including
zero, negative and multi-second ones; play, stop, reset, fadeIn / fadeOut, crossFadeTo with and without
warp, warp, halt, setLoop (once / repeat / pingpong, finite and infinite repetitions), clampWhenFinished,
weights, time scales (negative too), paused, enabled, startAt, syncWith, setDuration, zeroSlope flags,
`mixer.timeScale`, `setTime`, stopAllAction, uncacheAction, `binding.unbind()`, user code moving a bone and
writing through `rotation`. Clips mix linear, discrete and cubic tracks, quaternion slerp, additive blend
mode, one-key tracks, duplicate key times, unnormalised and sign-flipped quaternions. Compared after every
frame: position, quaternion, scale, `matrixWorldNeedsUpdate` and `visible` of every object, every action's
`time` / `enabled` / `paused` / weights / loop count, the event log; at random frames also `rotation` and
the world matrices (random, so that the lazy Euler is not accidentally kept fresh by the test itself).

The harness can see errors: 8 of 9 deliberate kernel mutations were caught (a reassociated cubic weight,
1 ulp; cubic endings ignored; cached cubic weights refreshed too eagerly; the lazy-Euler flag dropped; the
needsUpdate flag dropped; the additive identity; the changed-value test; nlerp without normalise). The ninth
only swapped the operands of an addition, which is the same number.

The glTF models put 100% of their tracks on the kernel path (`jsTracks` 0).

Not measured: WebGPU (the bone texture goes through `device.queue.writeTexture` with the same view; read,
not run), any browser other than Chrome, any real-GPU screenshot comparison (`test/e2e` not run).

## Speed

`3rs/test/anim/bench.js`. N characters of 60 bones, each with its own mixer; clips shaped like glTF exports
(position + quaternion + scale track per bone, linear, 31 keys), shared between characters. A frame is every
`mixer.update(1/60)`, then `scene.updateMatrixWorld()` (not timed), then every `skeleton.update()`. CPU ms per
frame, JIT warm, median of 60 samples per block, blocks alternating stock / kernel three times, median of the
blocks. "stock" is this tree with `__3RS.off = true`; "r187" is a pristine three.js r187 checkout on the same
page harness, run separately.

Mixer, ms per frame:

| characters | clips | tracks / frame | r187 | stock (off) | kernel | stock / kernel |
|---|---|---|---|---|---|---|
| 1 | 1 | 180 | 0.031 | 0.026 | 0.007 | 3.6 |
| 1 | 3 | 540 | 0.086 | 0.074 | 0.036 | 2.0 |
| 100 | 1 | 18 000 | 5.68 | 3.74 | 0.90 | 4.2 |
| 100 | 3 | 54 000 | 13.79 | 7.63 | 3.63 | 2.1 |
| 1000 | 1 | 180 000 | 59.6 | 32.9 | 8.2 | 4.0 |
| 1000 | 3 | 540 000 | 144.2 | 107.3 | 51.4 | 2.1 |

Skeleton, ms per frame:

| skeletons | r187 | stock (off) | kernel | stock / kernel | kernel with `skeletonTrust` (separate run) |
|---|---|---|---|---|---|
| 1 | 0.004 | 0.004 | 0.002 | 2.3 | not measured |
| 100 | 1.98 | 1.33 | 0.38 | 3.5 | 0.28 (5.5x that run's stock, 1.50) |
| 1000 | 21.9 | 11.8 | 3.5 | 3.4 | 3.25 (5.2x that run's stock, 16.75) |

(Skeleton rows are from the 1-clip scenes; in the 3-clip scenes the same work measured 1.8x to 2.6x.)

Skinned bounds, one `computeBoundingBox` + `computeBoundingSphere` over the model's skinned meshes, ms:

| model | vertices | stock | kernel | ratio |
|---|---|---|---|---|
| Soldier | 7 434 | 8.4 | 0.55 | 15 |
| Xbot | 28 374 | 12.5 | 1.55 | 8.0 |
| Michelle | 16 340 | 7.9 | 0.95 | 8.3 |

How far to trust these. The box was shared with other benchmarking agents; a second full run gave absolute
times up to 45% higher in the 1000-character rows (47.4 / 11.6 ms for 1000 x 1 clip) with the ratios inside
3.5 to 4.3 (1 clip), 2.0 to 2.5 (3 clips) and 1.8 to 4.5 (skeleton). Read the ratios, not the third digit.
The r187 column is from one separate run and is noisier still; the three JS baselines (r187, trunk, this
branch with organs off) are indistinguishable within that noise (measured side by side at N=100: 3.7 to 5.3 ms).
The timer in this headless Chrome is 0.1 ms, so small scenes are timed as many frames per sample.

Where the kernel's time goes. One clip: about 45 ns per track. Three clips: about 95 ns per track, of which
roughly half is the four host calls (one `Math.acos`, three `Math.sin`) in each of the 120 clip-to-clip slerps
per character (measured: 43 ns for a JS -> kernel -> `Math.sin` round trip, 28 ns for `Math.sin` called from JS). Stock's
cost includes recomputing each bone's Euler from its quaternion every frame; the kernel defers that (below).

Memory: 55 MB of the organ heap at 1000 characters x 1 clip, 72 MB at 1000 x 3.

## Crossings

- `Skeleton.update`: 1 per skeleton per call.
- `AnimationMixer.update`: 1 per mixer per call, plus 1 for each `loop` / `finished` event that has a
  listener (the pending work is flushed before the listener runs), plus 1 when the 1024-entry command buffer
  fills. A mixer with nothing the kernel can take makes 0.
- Bounds: 1 per `computeBoundingBox` / `computeBoundingSphere`.

Measured in the bench: 2.0 per character per frame (1 mixer + 1 skeleton), 0 track tables rebuilt in steady
state. Crossings are O(1) in bones and tracks, O(number of mixers and skeletons) per frame, because three's
API updates each mixer and each skeleton in its own call.

## How it works

**Skeleton.** `boneMatrices` (and the padded array `computeBoneTexture` makes) is a `Float32Array` view onto
linear memory. Each bone inverse is "adopted": its 16 numbers move to linear memory and the `Matrix4`'s
`elements` becomes a view, so in-place edits, shared inverses and `Skeleton.clone` keep working. A per-skeleton
table holds, per bone, the slab slot and the inverse's offset. The kernel multiplies in f64 with trunk's `mul`
and stores f32, as stock does. Each call first checks in JS that nothing was swapped behind its back
(`bones[i]`, `boneInverses[i].elements`, `boneMatrices`, and the slab topology version for a replaced
`bone.matrixWorld`); a mismatch rebuilds the table, an ineligible skeleton runs the stock loop.

**Mixer.** Everything per action stays in three's JS, untouched: time, loop modes, warps, fades, scheduling,
events. Only the two hot loops move. `_update` records one 32-byte command per action (track table, clip
time, weight, blend mode, accumulator index, cubic endings) instead of running its track loop; `update` ends
with one `anim_mix` call that runs every command in order (a literal port of `Interpolant.evaluate`, the four
interpolants, and `PropertyMixer.accumulate` / `accumulateAdditive`), then `PropertyMixer.apply` for every
active binding, writing straight into the slab's position / quaternion / scale and setting the slab's
needs-update flag. The kernel and the stock methods share state rather than mirror it: a `PropertyMixer`'s
`buffer` and its two cumulative weights live in linear memory with the stock layout, so a track that must
stay in JS can feed a binding the kernel applies, and switching the organ off mid-run needs no copy. The
interpolant's cached interval and cubic weights are kept per track in the kernel and written back to the JS
interpolant whenever its table stops being live; this matters because stock's cubic weights go stale in a
specific way (endings change without the interval changing) and the kernel has to go stale identically.

**Lazy Euler.** Stock's `quaternion.fromArray` calls back into the object to recompute `rotation`. The kernel
sets a per-slot byte instead, and every Object3D's `rotation` is now an `Euler` whose `_x` / `_y` / `_z` /
`_order` accessors check that byte and run the object's own stock callback on first touch. Nothing reads the
Euler in a render frame, so the work usually never happens.

**Bounds.** Position, skin index and skin weight arrays are copied into a scratch block per call (a memcpy,
so edits to the geometry are always seen), the bone offset matrices are computed once per bone instead of
once per vertex influence (same bits), and the box / sphere expansion is ported with `Math.min` / `Math.max`
semantics.

## Columns and blocks added

All in the organ heap, a new region after the order arena (see "slab.js" below), sub-allocated in
`src/wasm/anim.js`; nothing in the core layout moved. Declared in the header comment of `anim.js`.

| name | type and width | who writes | who reads |
|---|---|---|---|
| `ROT_STALE` (per slot) | u8 x 1 | kernel `anim_mix` sets 1 when it writes a quaternion; Euler accessors clear it | Euler accessors in `anim.js` |
| `boneMatrices` (per skeleton) | f32 x 16 per bone, or size x size x 4 once the bone texture exists | kernel `anim_skel_update`, or the stock loop | renderer (texture upload), user |
| bone table (per skeleton) | u32 x 2 per bone: slot, inverse offset | glue | kernel |
| bone inverse (per `Matrix4`) | f64 x 16 | user code, through `Matrix4.elements` | kernel |
| mixer buffer (per `PropertyMixer`) | f64 x 2 (cumulative weights) + f64 x valueSize x 6 (5 for non-quaternion) | kernel and stock `PropertyMixer` methods | both |
| keyframes (per `Float32Array`) | f32 copy of `track.times` / `track.values` | glue, once | kernel |
| track table (per action) | 48 bytes per kernel track | glue; kernel updates the cached interval | kernel |
| apply table (per mixer) | 20 bytes per kernel-applied active binding | glue | kernel |
| command buffer (one) | 32 bytes x 1024 | glue | kernel |
| scratch (one, grows) | bind matrices, offsets, attribute copies | glue | kernel |

Blocks are released through a `FinalizationRegistry` when the JS object standing for them is collected.
If the heap is exhausted, allocation fails soft and the object stays on the stock path; the differential
tests were rerun with `organHeapMB=1` and `=0` and stayed at zero mismatches.

## Files touched

Lines added / removed against trunk.

| file | + | - | what |
|---|---|---|---|
| `src/wasm/anim.js` (new) | 1187 | 0 | glue for all three organs, organ-heap allocator, lazy Euler |
| `3rs/kernel/src/anim.rs` (new) | 685 | 0 | kernel module |
| `3rs/kernel/src/lib.rs` | 2 | 0 | `mod anim;` |
| `src/wasm/slab.js` | 13 | 2 | organ heap region, `js_sin` / `js_acos` imports, `topologyVersion()` (see below) |
| `src/objects/Skeleton.js` | 15 | 8 | two allocations routed; the loop wrapped (the 8 removed lines are the loop, re-indented) |
| `src/objects/SkinnedMesh.js` | 7 | 0 | early return in the two bounds methods |
| `src/animation/AnimationMixer.js` | 24 | 0 | state init, two dirty marks, begin / end around the loops, `dispatchEvent` wrapper |
| `src/animation/AnimationAction.js` | 3 | 1 | one condition in `_update` |
| `src/animation/PropertyMixer.js` | 28 | 3 | buffer allocation; cumulative weights as accessors |
| `src/animation/PropertyBinding.js` | 7 | 0 | notify on `bind` / `unbind`; register the prototype |
| `src/core/Object3D.js` | 5 | 2 | `rotation` comes from `objectEuler()`; hand over the quaternion callback and the prototype |
| `src/wasm/kernel.wasm.js` | | | regenerated, 3990 -> 15926 bytes |
| `3rs/test/anim/*` (new) | | | differential tests, benches, driver |

### slab.js: three edits I could not avoid (for the seam owner)

The brief said to leave `slab.js`'s core layout alone; I did, but the organ needed three things only that file
can give. Proposed for the contract:

1. **An organ heap.** The memory is fixed-size and never grows (that is what keeps views alive), and there was
   no spare room in it. I added a reserved tail region (`ORGAN_HEAP`..`ORGAN_HEAP_END`, default 256 MB,
   `__3RS.organHeapMB`) and export `MEMORY`. Every organ with per-object data will need this; the allocator
   in `anim.js` (bump + exact-size free lists) should probably move to the core.
2. **Imports.** The kernel is instantiated in `slab.js`, so the two host functions go in its import object.
3. **`topologyVersion()`**, a read-only accessor for the existing counter, so a skeleton can tell in O(1)
   that no bone's `matrixWorld` was replaced.

## Hazards

1. **`sin` and `acos` are not portable, and the linker hides it.** Slerp needs them. Chrome 156's
   `Math.sin` and this box's Node (V8 12.4) differ in the last bit for the same argument, so no port can match "the host".
   The kernel therefore imports the host's `Math.sin` / `Math.acos`. Trap on the way: declaring
   `extern "C" { fn sin(..) }` in Rust does not create an import on `wasm32-unknown-unknown`. It links
   silently against compiler-builtins' own libm, and the result differed from Chrome's in 3% of `sin` and
   5.5% of `acos` calls. The imports are named `js_sin` / `js_acos` with an explicit import module for that
   reason. `sqrt` is safe the same way round: it resolves inside the module to the `f64.sqrt` instruction,
   which is correctly rounded like `Math.sqrt` (core's own `sqrt` is not stable in `no_std` on this toolchain).
   Passing `Math.sin` itself as the import was checked against JS on 2 M arguments: identical in Chrome 156.
   Other organs that need trig will hit the same wall.
2. **Keyframe data is copied once.** The copy is keyed by the `Float32Array` object. Code that edits
   `track.times` / `track.values` in place after an action has first been evaluated by the kernel will not be
   seen (stock would see it). Replacing the arrays behaves as stock (stock's interpolants keep the old arrays
   too). Not detected, by design of the brief; a per-frame check would cost what the organ saves.
3. **Types user code can observe.** `skeleton.boneMatrices.buffer` is the whole wasm memory (so
   `new Float32Array(boneMatrices.buffer)` or transferring that buffer is wrong; `byteOffset` is non-zero).
   A bone inverse's `elements` becomes a `Float64Array` once its skeleton has been updated by the kernel,
   as trunk already does for Object3D matrices. `PropertyMixer.cumulativeWeight*` are prototype accessors.
   `object.rotation` has its four fields as prototype accessors (own keys differ; `constructor` is still `Euler`).
4. **The Euler is recomputed when read, not when the quaternion is written.** Same value, later. Code that
   reads `bone.rotation` every frame pays the cost stock paid inside `mixer.update`.
5. **Private callbacks.** If user code replaces `quaternion._onChangeCallback` on an object, that object's
   quaternion drops to the JS path, but only when the binding is next examined (at bind, not per frame).
6. **Event listeners move the flush, not the semantics.** Stock evaluates action k's tracks before action
   k+1's events fire. The kernel defers evaluation, so it flushes before any `loop` / `finished` dispatch that
   has a listener. Suites 2 and 3 exist to test exactly this (listeners that stop one action and start
   another on the same bones mid-update).
7. **Per-skeleton validation is JS work proportional to bone count** (two identity compares per bone). It is
   what makes replaced bones and inverses safe, and it cost between a tenth and a quarter of the kernel path
   in the runs above. `__3RS.skeletonTrust = true` skips it (opt-in, not exact if user code swaps array entries).
8. **Commit charge.** The memory is created at its full size. The organ heap adds 256 MB of address space
   to trunk's ~190 MB; untouched pages cost nothing on Linux and macOS, but Windows charges commit for all of
   it and mobile browsers may refuse the allocation. Worth deciding at fusion; `organHeapMB` is the knob.
9. **`anim.js` is reachable from `Object3D.js`** (for the Euler), so the animation glue is in every bundle,
   mixer or not. Fusion may want the Euler part split out.
10. **A dead end worth recording.** The first lazy Euler converted a plain Euler in place when a bone first
    met the kernel (`delete` + `setPrototypeOf`). It was exact, and it made every later JS write to that
    object's quaternion several times slower (stock mixer path 5 ms -> 20 ms at 6000 bones), which also
    inflated my first speed table to "20x". Constructing the Euler in its final shape fixed it.
11. Stock three itself throws if an action object is replayed after `uncacheAction` (stale `_cacheIndex`);
    the test avoids that sequence rather than comparing two crashes.

## What stays on the JS path, and why

- All per-action logic and all event dispatch: O(actions), full of public mutable state and user callbacks.
- Tracks whose target is not the `position`, `quaternion` or `scale` of a slab-backed Object3D: morph target
  influences, materials, `.position[y]`-style element paths, `rotation`, `visible`, strings, bools, anything
  through `AnimationObjectGroup` (contract §6, and the brief).
- Tracks whose interpolant is not exactly one of the four stock classes with stock methods: glTF CUBICSPLINE
  (`GLTFCubicSplineInterpolant`), `BezierInterpolant`, user interpolants, cubic tracks with one key,
  non-`Float32Array` keyframe arrays. Such a track may still feed a binding the kernel applies.
- A mixer in which a JS-applied binding writes the same object as a kernel binding: the kernel still
  evaluates and accumulates, but `apply` runs in stock order through stock setters (the test suites built
  509 to 7413 such apply tables each; they are exact, just not fast).
- Skeletons with a bone that is not a slab-backed Object3D or whose `matrixWorld` was replaced, or with a
  `boneMatrices` the user supplied.
- Bounds for meshes with morph targets, normalised or non-f32 weights, or attributes read through
  non-stock getters; `applyBoneTransform` per single vertex and skinned raycasting (per-triangle calls, not a
  phase).
- `SkinnedMesh.updateMatrixWorld`'s `bindMatrixInverse` (one inverse per mesh per frame), `Skeleton.pose`,
  `calculateInverses`: O(1) per mesh or setup-time.

## Scaffolding

None marked: no export exists only because a neighbour is still JS. `mixerBuffer`'s fallback to private
arrays and the `skeletonTrust` flag are the two things fusion could delete.

## Rerun

```
sh 3rs/build.sh
PORT=8304 PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome npm run test-unit
PORT=8304 node 3rs/test/anim/run.mjs skel-diff seeds=100
PORT=8304 node 3rs/test/anim/run.mjs mixer-diff seeds=250 frames=200     # suite=N for one suite
PORT=8304 node 3rs/test/anim/run.mjs gltf-diff
PORT=8304 node 3rs/test/anim/run.mjs skin-diff
PORT=8304 node 3rs/test/anim/run.mjs gl-smoke
PORT=8304 node 3rs/test/anim/run.mjs bench                               # n=1,100,1000 clips=1,3
PORT=8304 node 3rs/test/anim/run.mjs bench three=r187 modes=stock        # needs 3rs/test/anim/_r187 -> a stock r187 src (symlink, untracked)
```

## Adoption (seam round, 2026-12-19)

Merged trunk `770f938` (seam + gate) into `organ/anim` and moved the organ onto the seam's API. Chrome 156.0.8078.79 headless on hearth; load average 4 to 11 from other agents throughout. Where this section and the ones above disagree, this one is current: the organ heap, the `slab.js` edits, `allocBoneMatrices`, the "adopted" bone inverses and hazards 1, 2 and 4 above no longer exist.

### What changed

| before | now |
|---|---|
| own heap region `ORGAN_HEAP..ORGAN_HEAP_END` and sub-allocator, three edits to `slab.js` | `slab.js` is trunk's file, untouched. Blocks come from `slab.malloc` / `slab.free`, the command buffer from `slab.alloc`, the stale-rotation flag is the column `slab.addColumn( 'anim_rot_stale', Uint8Array, 1 )`. Nothing is sized by `MAX_NODES` |
| typed arrays over the memory cached at module scope | refreshed through `slab.onGrow`; no `U32[ i ] = alloc()` statement left |
| `skeleton.boneMatrices` a Float32Array view in wasm memory | the plain Float32Array stock allocates. The kernel writes an arena block and the glue copies it out with one `set()`. Any Float32Array works, a user-supplied one included |
| bone inverses "adopted": `Matrix4.elements` swapped for a Float64Array view | bone inverses are untouched Matrix4 objects, copied into the skeleton's block before every call (16 numbers per bone). In-place edits are seen because everything is copied every time |
| `PropertyMixer.buffer` an own Float64Array view | an accessor on `PropertyMixer.prototype` that makes the view again after the memory grew. The cumulative weights are read through the current Float64Array. An action's interpolants are pointed at the new views at its next `_update` |
| own `js_sin` / `js_acos` imports, `extern "C" fn sqrt` | `crate::host::js_sin` / `js_acos`, `crate::exact::sqrt` |
| `A_WORLD.add( slot * 16 )` | `crate::world( slot )` |
| kernel sets `F_NEEDS` after writing position / quaternion / scale | also calls `mark_trs_written( slot )`. Removing that call makes the gate scenario differ in 38,832 numbers at seed 1, so the test would catch its loss |
| `registerObject3D` | `animRegisterObject3D`. It now only stores the prototype: the seam installs its flag accessors when the first slab-backed object is constructed, so the setter is looked up at first use |
| every Object3D gets the lazy Euler | only slab-backed ones (`_slot !== null`). An object constructed with the matrix organ off is stock in every respect |
| stock reads of `bone.matrixWorld` | `worldOf()` at the read-only sites in `Skeleton.js` (`calculateInverses`, the stock loop of `update`, one line of `pose`) and `SkinnedMesh.js` (`raycast`, `bind`, `updateMatrixWorld`, `applyBoneTransform`). See "awkward" 5 |

`skeletonTrust` is still opt-in only (it skips the per-bone checks and the inverse copy); nothing in the default path or in the tables below uses it.

One line of the seam's own kernel code had to change: the `extern "C"` block of `crate::host` in `3rs/kernel/src/lib.rs` needs `#[link(wasm_import_module = "env")]`. Without it the first call to any host function fails to link (`undefined symbol: js_sin`); trunk never called one, so it never showed.

A bone whose `matrixWorld` user code holds may have been written by hand since the last matrix pass; stock reads the Matrix4, the kernel reads the slab. `Skeleton.update` and the bounds therefore compare the two for every handed-out bone and run stock code for that call if they differ.

### Results

| check | result |
|---|---|
| `UnitTests.html` | 1982 pass, 0 fail, 1 todo (same with `{"off":true}` and `{"growth":"fixed"}`) |
| `UnitTestsAddons.html` | 145 pass, 0 fail |
| `skel-diff seeds=100` | 580 runs, 1,292,048 floats, 0 differ; expected path taken in every case |
| `mixer-diff seeds=250 frames=200` | 4 suites, 117,749,960 values, 12,336 events, 0 mismatches. The memory grew 20 times during the run, 10 of them forced inside an allocation of the organ itself |
| `gltf-diff` (Soldier, Xbot, Michelle) | 34,009,200 values, 496 events, 0 mismatches; 0 tracks and 0 skeleton updates on the JS path |
| `skin-diff` | 450 random and 200 model comparisons, 0 mismatches. Stock / kernel ms: Soldier 4.4 / 0.48, Xbot 10.3 / 1.35, Michelle 8.2 / 0.88 |
| `gl-smoke` (pixels, WebGLRenderer, Soldier, 30 frames) | 0 differing frames, 0 GL errors |
| `growth=fixed`, `growth=resizable` | mixer-diff (30 seeds) and skel-diff (20 seeds): 0 mismatches in both |
| `3rs/diff/run.mjs --seeds=4 anim-skeleton.js anim-mixer.js` | 8 of 8 runs bit-exact, 4,586,910 numbers; `--selftest` detects the flipped bit |

The first mixer run after the merge was not clean: 2 of 160 seeds differed. Cause: a keyframe copy allocated while an action's table was being built grew the memory, the action's remaining interpolants then held detached result buffers, and their writes were dropped without an error. Fixed (the views are compared by owner, and repointed after a build), and the test now forces growth at exactly such moments.

Gate, `GATE_PORT=8340 PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome node 3rs/gate/run.mjs --quick --base trunk` (the default ports were in use by another gate run):

```
quick gate on organ/anim against trunk (770f93854); Google Chrome 156.0.8078.79
deviations: PASS  no file under test/ differs from base
oracle: PASS  4985 cases × 3 configurations, all bit-exact
size: PASS  kernel.wasm 19,542 B (+13,181); three.core.js + three.module.js +64,269 B
unit: PASS  +0 −0
diff: PASS  2 scenarios, 40546547 cases, 0 mismatches, max abs diff 0
trace: PASS  20/20 call streams identical to base (7 scenes × 6 frames, 13 examples, 54,363 GL calls)
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
  tests: +0 −0
  speed: not measured (--quick)
  render: GL call trace equality: pass
```

`3rs/diff/anim.scenario.mjs` runs `scenarios/anim-skeleton.js` (rigs of 2 to 150 bones with a skinned point cloud; bone texture, inverse edits, `calculateInverses`, `pose`, reparenting, hand-written and replaced `matrixWorld`; bone matrices and bounds recorded) and `scenarios/anim-mixer.js` (the worlds and schedule of `mixer-diff`), 4 seeds each, side A fully stock (`off: true`, stock-born objects). Each scenario throws if the kernel did no work on side B or any on side A.

### Speed

60 bones per character, ms per frame, median of 60 samples, 3 alternating rounds, one page. `stock`: characters constructed with `__3RS.off = true`, so stock three objects and stock code. `kernel`: slab-backed characters, everything on. `world` is `scene.updateMatrixWorld()`, the seam's organ, shown because the mixer now feeds its dirty tracking. Load average was about 4.5 during this run.

| characters × clips | mixer stock | mixer kernel | | skeleton stock | skeleton kernel | | world stock | world kernel | frame stock | frame kernel | |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 × 1 | 0.032 | 0.011 | 2.9x | 0.004 | 0.004 | 1.0x | 0.007 | 0.003 | 0.042 | 0.018 | 2.3x |
| 1 × 3 | 0.100 | 0.048 | 2.1x | 0.004 | 0.004 | 1.0x | 0.007 | 0.003 | 0.112 | 0.055 | 2.0x |
| 100 × 1 | 6.31 | 1.48 | 4.3x | 1.65 | 1.06 | 1.6x | 1.94 | 0.59 | 9.90 | 3.13 | 3.2x |
| 100 × 3 | 11.03 | 4.26 | 2.6x | 2.20 | 0.69 | 3.2x | 2.20 | 0.40 | 15.43 | 5.35 | 2.9x |
| 1000 × 1 | 43.0 | 9.8 | 4.4x | 15.5 | 6.9 | 2.2x | 14.5 | 3.8 | 72.9 | 20.5 | 3.6x |
| 1000 × 3 | 91.9 | 39.9 | 2.3x | 13.1 | 6.0 | 2.2x | 13.1 | 3.5 | 118.0 | 49.3 | 2.4x |

A second run (5 rounds, load average 9 to 11) gave mixer 3.9x to 5.0x with one clip and 2.3x to 3.5x with three, skeleton 2.2x to 2.6x at 100 and 1000 characters, whole frame 2.3x to 3.9x. The stock columns moved by up to 40% between the two runs, so read the ratios as ranges.

- Crossings per frame: 2 per character (one mixer, one skeleton) plus 1 for the matrix pass. No table rebuilt while timed.
- The skeleton ratio fell from 3.4x before the adoption to about 2.2x at 1000 characters. That is the price of not sharing memory with user code: 960 numbers copied in and 960 copied out per 60-bone skeleton per frame. `skeletonTrust` removes the copy-in; not measured this round.
- Stock anim code on slab-backed objects (`off: [ 'mixer', 'skeleton', 'skinning' ]`, the bench's `switched` column in the JSON) runs the mixer about 1.0x to 1.4x slower than on stock-born objects at 100 and 1000 characters: every TRS write goes through a view setter that also marks the slot. So `__3RS.off` flipped on a live page is not a stock baseline; the bench now builds a stock-born cast.

### Missing or awkward in the seam API

1. `crate::host` did not link (above). One attribute; fixed on this branch.
2. No Rust call sets `matrixWorldNeedsUpdate`. `flags( slot )` only reads and `meta()` is private, so the glue still passes the flag byte's address for every binding. `set_needs_update( slot )`, or a `mark_trs_written` that sets it too, would do.
3. `slab.mallocFor` cannot be combined with `slab.free` by hand. Freeing twice is harmless only until the block is handed out again; after that the owner's finalizer frees somebody else's memory. I kept my own FinalizationRegistry with unregister tokens for every block that can be freed early. `slab.free` withdrawing the registration would fix it.
4. Whether a matrix has been handed out (the byte at `obj[ kF ] + 1`, bit 2 for world) and where its mirror is (`obj[ kMatrixWorld ]`) are not in the API; the organ reads both directly. A `worldDiffers( obj )` in `slab.js` would keep that knowledge in one file.
5. three's own reads hand matrices out. `new Skeleton( bones )` calls `calculateInverses`, which read `matrixWorld` of every bone: with that, the matrix pass at 1000 characters cost 11 to 12 ms and `Skeleton.update` in the kernel was slower than stock (17 ms against 15), because every bone had to be compared and copied on every frame. With `worldOf` at those sites the pass is 3.8 ms and the skeleton 6.9. `Skeleton.pose` still writes `bone.matrixWorld` and so hands every bone out for good.
6. Views over wasm memory cannot be given to code that keeps them, and three keeps them (`interpolant.resultBuffer`, a DataTexture's `image.data`). The rule in the seam report is right but the consequence is larger than "re-read at point of use": two of this organ's three shared-memory structures had to become copies. `slab.onGrow` was what made the third workable. A live-binding export of the typed arrays (as `FLAG_BYTES` has) would spare hot accessors the getter call.
7. Two gate runs on one machine collide on ports 8310 to 8319; `GATE_PORT` solves it but each agent has to know.

### What stays on the JS path now

Unchanged from the list above, with these differences. Now in the kernel: skeletons with a user-supplied Float32Array `boneMatrices`. Now in JS: any object constructed with the matrix organ off (it has no slot), and so every track that targets it and every skeleton that contains it; a `Skeleton.update` or bounds call while a handed-out bone `matrixWorld` differs from the slab; a PropertyMixer constructed while `mixer` was off, or whose `buffer` user code assigned, for its whole life.

### Hazards added

- Code that keeps `propertyMixer.buffer` across an allocation holds a detached array after growth (length 0, writes dropped silently). three's own holders are repointed at the action's next `_update`; an interpolant evaluated by hand after growth and before that is not.
- `PropertyMixer.buffer` is a prototype accessor, so `Object.keys( propertyMixer )` no longer lists it.
- Growth during `AnimationMixer.update` is survived, and tested, but only at the allocation sites this organ has today. A new allocation inside the update path needs the same care.

### Rerun

```
PORT=8304 node 3rs/diff/unit.mjs --cfg='{}' --page=UnitTests.html        # and UnitTestsAddons.html
PORT=8304 node 3rs/test/anim/run.mjs skel-diff seeds=100
PORT=8304 node 3rs/test/anim/run.mjs mixer-diff seeds=250 frames=200       # growth=fixed|resizable, nogrow=1, from=N
PORT=8304 node 3rs/test/anim/run.mjs gltf-diff | skin-diff | gl-smoke
PORT=8304 node 3rs/test/anim/run.mjs bench                                 # modes=stock,switched,kernel
PORT=8304 node 3rs/diff/run.mjs --seeds=4 anim-skeleton.js anim-mixer.js
node 3rs/gate/run.mjs --quick --base trunk
```
