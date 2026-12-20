# organ/batched: per-instance phases of BatchedMesh and InstancedMesh

Branch `organ/batched`, cut from trunk `a9cb78b`. 2026-12-19. Edited on hearth, tested on the Mac
(M1 Max, Chrome 159 headless on the Apple GPU, node 22). The Mac was shared with other agents while
this ran (load average 2.5 to 15), so speed figures are the minimum of three per-run medians.

## What the organ is

| three.js phase | now |
|---|---|
| `BatchedMesh._updateDrawParameters` (called by `onBeforeRender`, `onBeforeShadow`, and by the node system's `Batch.js` with the `'merged'` format): per-instance frustum cull, depth sort, multi-draw list | one kernel call, `batched_update`; writes `_multiDrawStarts`, `_multiDrawCounts`, the merged-draw arrays and the indirect texture in place |
| `BatchedMesh.computeBoundingBox` / `computeBoundingSphere` | one kernel call, `batched_bounds` |
| `BatchedMesh.raycast` | one kernel call, `batched_raycast`, runs the bounding-sphere gate that opens `Mesh.raycast` for every instance; the stock per-instance `Mesh.raycast` then runs in JS on the survivors only |
| `InstancedMesh.computeBoundingBox` / `computeBoundingSphere` | one kernel call, `batched_im_bounds` |
| `InstancedMesh.raycast` | one kernel call, `batched_im_raycast`, same gate, stock `Mesh.raycast` on the survivors |

r187 facts that differ from the brief: its BatchedMesh sorts with `Array.prototype.sort` and the
comparator `a.z - b.z` (no radix sort), and it has no per-instance LOD. `setMatrixAt` stays three's
own line of JS; it now writes straight into wasm memory because the texture's array is a view.

Switch: `globalThis.__3RS = { off: true }` or `{ off: [ 'batched' ] }`. It is read when a BatchedMesh
is constructed (a mesh built while off is plain stock, plain arrays and objects) and again on every
call, so one page runs both.

## Unit suite

Mac, `PORT=8321 npm run test-unit`: **1978 pass, 4 fail, 1 todo**. Trunk on the same machine, same
day: 1978 pass, 4 fail, 1 todo. The four failures are trunk's (`Core > Object3D > translateOnAxis`,
`updateMatrix`, `updateMatrixWorld`, `updateWorldMatrix`, all in `3rs/TEST-DEVIATIONS.md`). No test
changed, none added to `test/`. (The brief expected about 1977 / 5; the Mac gives 1978 / 4 for trunk.)

## Differential against stock

`3rs/bench/batched/diff.mjs`, seeded, three implementations side by side: pristine r187
(`~/3rs/three-r187`), this tree with the organ off, this tree with it on. Run in node 22 and inside
Chrome 159. Comparison is `Object.is` per element (so `+0` and `-0` differ), over the whole of
`_multiDrawStarts`, `_multiDrawCounts`, the three merged-draw arrays, the indirect texture and the
matrices texture (including the stale tail past the draw count), plus `_multiDrawCount`,
`_mergedDrawCount`, `_multiDrawBytesPerElement`, `_visibilityChanged`, the indirect texture's
version; bounding box and sphere components; every field of every raycast hit.

| | cases | result |
|---|---|---|
| Seeded BatchedMesh, 1k / 3k / 10k / 30k / 100k / 200k instances, 8 variants each (sort x cull x transparent, one wireframe, one identity world): 3 to 8 geometries with and without precomputed bounds, random transforms incl. zero scale, projective rows, exact duplicates, off-frustum; perspective / orthographic / WebGPU-coordinate / reversed-depth cameras; rounds of delete, hide, move, re-add, `setGeometryIdAt`, `deleteGeometry`, `optimize`, `addGeometry`, switch flips, `'merged'` format, `onBeforeShadow`; bounds and raycasts between | 48 | identical, max abs diff 0 |
| Seeded InstancedMesh at the same six sizes: bounds, raycasts, `count` lowered, lazy geometry bounds | 6 | identical, max abs diff 0 |
| Precision cases (below) | 13 | identical |
| Edge and lifecycle cases (below) | 13 | identical |

Node and Chrome agree: 80 of 80 groups identical, 0 differences. In the 54 seeded cases the organ
never fell back to the stock path (2506 kernel calls, 0 fallbacks). Logs: `3rs/bench/batched/results/`.

**Precision cases.** Draw lists are discrete, so random scenes cannot see a one-bit error. These can:
a lattice viewed along its diagonals (whole anti-diagonals have equal exact depth, so order is
decided by rounding or by the tie rule), signed-zero depths, "twins" (an instance and its copy with
two matrix columns and two centre coordinates swapped: bit-identical in three's evaluation order,
different in any other), spheres placed exactly on a frustum plane, spheres whose radius is tuned to
within one float64 step of the cull boundary (1378 of 1500 land exactly on it), a ray tangent to
bounding spheres with a triangle edge on the tangent line.

**Does the harness have teeth?** 15 deliberate one-line changes to the final kernel, each rebuilt and
run at the smallest size. 14 are caught: `-0`/`+0` not tied; ties in reverse id order; depth sum
reassociated; centre sum reassociated (both loops); divide by w instead of multiply by 1/w; cull
`<=` for `<` (both loops); plane distance reassociated; scale one step larger; sphere union one step
off; ray gate `>=` for `>`; far gate `>=` for `>`; column-norm sum reassociated. Not caught:
reassociating `e3*x + e7*y + e11*z + e15` (with e15 near 1 the small terms are absorbed, so the two
orders almost always round the same).

**Edge cases, all identical to stock including what throws:** custom sort callback; NaN in a matrix;
Infinity in a matrix; non-boolean `setVisibleAt` values; `setInstanceCount` grow / shrink / refill
and its errors; `setGeometrySize`, `setGeometryAt`, 150 geometries; `clone()` (stock shares the
matrices between source and clone, reproduced); `toJSON` and `ObjectLoader` round trip; a subclass
overriding `getBoundingSphereAt`; empty mesh, single instance, use after `dispose()`; which
geometries get lazily cached bounds and when; `validateInstanceId` errors.

**Real GPU.** `render.mjs`: the same 4500 to 6000 instance scene rendered by each tree's own
WebGLRenderer (ANGLE Metal, Apple M1 Max, `WEBGL_multi_draw` present), framebuffers compared byte for
byte over 10 frames (transparent sorted and opaque; after edits, after `setInstanceCount`, unsorted,
wireframe): **0 bytes differ**, pristine against wasm and pristine against off. This is the evidence
that a texture whose `image.data` is a view into wasm memory uploads, and that multi-draw accepts
start and count arrays that are such views.

**Arena.** `node --expose-gc arena-test.mjs`: 12 cycles of 300 meshes built and dropped; after gc
0.1 MB of the arena stays in use, one memory left; the differential then passes on blocks that still
hold dead meshes' data.

## Speed

CPU ms per `onBeforeRender` call, `perObjectFrustumCulled` on, Chrome 159 on the Mac, JIT warm (60
warm-up calls, 31 samples; 15 and 15 for the slow stock sorts), minimum of 3 per-run medians. Four
geometries, random rotations and uniform scales; the instances outside the frustum are spread over
all six sides. "stock" is pristine r187; "off" is this tree with the organ switched off.

| instances | sort | in frustum | stock r187 | off | wasm | stock / wasm |
|---|---|---|---|---|---|---|
| 10k | on | 10% | 0.719 | 0.713 | 0.116 | 6.2x |
| 10k | on | 50% | 1.538 | 1.575 | 0.142 | 10.8x |
| 10k | on | 100% | 2.750 | 2.750 | 0.173 | 15.9x |
| 10k | off | 10% | 0.556 | 0.631 | 0.107 | 5.2x |
| 10k | off | 50% | 0.556 | 0.619 | 0.112 | 5.0x |
| 10k | off | 100% | 0.525 | 0.581 | 0.119 | 4.4x |
| 100k | on | 10% | 8.00 | 8.50 | 1.150 | 7.0x |
| 100k | on | 50% | 19.3 | 20.0 | 1.450 | 13.3x |
| 100k | on | 100% | 35.7 | 36.2 | 1.800 | 19.8x |
| 100k | off | 10% | 5.90 | 6.50 | 1.075 | 5.5x |
| 100k | off | 50% | 5.60 | 6.25 | 1.137 | 4.9x |
| 100k | off | 100% | 5.30 | 6.20 | 1.188 | 4.5x |
| 200k | on | 10% | 16.6 | 17.8 | 2.275 | 7.3x |
| 200k | on | 50% | 41.6 | 43.8 | 2.875 | 14.5x |
| 200k | on | 100% | 77.1 | 80.9 | 3.600 | 21.4x |
| 200k | off | 10% | 11.6 | 13.0 | 2.175 | 5.3x |
| 200k | off | 50% | 11.2 | 12.4 | 2.250 | 5.0x |
| 200k | off | 100% | 10.5 | 11.6 | 2.400 | 4.4x |

The other phases, 100k instances, ms per call:

| | stock r187 | off | wasm | stock / wasm |
|---|---|---|---|---|
| `BatchedMesh.computeBoundingBox` | 13.7 | 13.7 | 1.78 | 7.7x |
| `BatchedMesh.computeBoundingSphere` | 6.20 | 6.25 | 1.39 | 4.5x |
| `BatchedMesh.raycast`, one ray, 11 hits | 10.6 | 17.3 | 1.79 | 5.9x |
| `InstancedMesh.computeBoundingBox` | 13.1 | 21.6 | 1.75 | 7.5x |
| `InstancedMesh.computeBoundingSphere` | 5.05 | 13.0 | 1.38 | 3.7x |
| `InstancedMesh.raycast`, one ray, 12 hits | 8.6 | 19.1 | 1.85 | 4.6x |

Costs that went up:

| | stock r187 | off | wasm |
|---|---|---|---|
| `setVisibleAt`, 200k calls | 2.9 ms | 3.2 ms | 4.5 ms |
| build 200k (`addInstance` + `setMatrixAt` each) | 41.5 ms | 53.6 ms | 54.9 ms |
| construct + fill a 64-instance mesh | 13.8 us | 12.2 us | 15.9 us |
| construct + fill an 8-instance mesh | 7.7 us | 6.8 us | 8.4 us |

Many small meshes, one `onBeforeRender` each: 4000 x 64 instances 20.9 ms stock, 10.4 ms wasm;
20000 x 8 instances 21.7 ms stock, 11.4 ms wasm. So there is no size below which the JS path wins,
and no small-mesh threshold in the code.

Where the kernel's time goes (node on the Mac, kernel call alone, 200k all in frustum): 11.7 ns per
instance for cull, 18.6 with sort. Removing the square root or the division changes nothing: the
loop is bound by the count of scalar float operations (about 90 per instance). f64x2 would roughly
halve that and stay bit-exact; not done.

## Crossings

`batchedStats.crossings` counts them. One kernel call per BatchedMesh per `_updateDrawParameters`
(so one per render, one more per shadow camera, as stock recomputes there too), measured 1 in every
row of the speed table. Two on a call that meets a geometry whose bounds three has not computed yet
(the kernel lists them, JS computes them with three's own lazy code, the kernel runs again). One per
bounds call, one per raycast. Zero when sort and cull are both off and nothing changed (stock's early
return).

## Columns added

All declared in the header of `src/wasm/batched.js`; none in `slab.js`. Per BatchedMesh, in its
arena block (i = instance id, g = geometry id):

| name | type | width | written by | read by |
|---|---|---|---|---|
| matrices | f32 | 16 per i (texture-sized) | JS `setMatrixAt`, `addInstance` | kernel; texture upload |
| indirect | u32 | 1 per i (texture-sized) | kernel | texture upload |
| mstarts, mcounts | i32 | 1 per i | kernel | renderer multi-draw |
| gstarts, gcounts, ginst | i32 | 1 per i | kernel (`'merged'` format) | WebGPU backend |
| flags | u8 | 1 per i | JS: `_instanceInfo[i].visible` / `.active` setters | kernel, getters |
| geom | i32 | 1 per i | JS: `_instanceInfo[i].geometryIndex` setter | kernel, getter |
| keysA, keysB | u64 | 1 per i | kernel (sort scratch) | kernel |
| idxA, idxB | u32 | 1 per i | kernel (sort scratch, raycast candidates) | kernel, JS |
| gt_i | i32 | 4 per g | JS `syncGeo`: start, count, flags | kernel |
| gt_f | f64 | 10 per g | JS `syncGeo`: bounding sphere, bounding box | kernel |
| missing | u32 | 1 per g | kernel | JS |
| params | f64 | 64 | JS per call: planes, camera, ray, matrixWorld; kernel: bounds out | both |
| header | u32 | 40 | JS: scalars of a call, column addresses; kernel: counts out | both |

About 117 bytes per instance (stock: 88 plus one JS object) and 100 per geometry slot.
`_instanceInfo[i]` are view objects onto `flags` / `geom`. `_geometryInfo` stays three's plain
objects, copied into `gt_*` whenever `_visibilityChanged` is set on entry (every geometry mutation
in three sets it), so a frame that only moves instances copies nothing.

**No column of the core slab is read.** The mesh's `matrixWorld` and the camera matrices reach the
kernel as 6 planes, 2 vectors or 16 numbers written by JS per call. At fusion the kernel can read
the mesh's and the camera's slab slots directly and compute the frustum itself.

## three's files touched

| file | lines added / removed | what |
|---|---|---|
| `src/objects/BatchedMesh.js` | 39 / 10 | import; state created at the end of the constructor; `addInstance` creates the info object after the id is known (a view); route in `computeBoundingBox`, `computeBoundingSphere`, `_updateDrawParameters`; `raycast` loops over candidates; `copy()` maps infos with a helper instead of `{ ...info }`; `copyArrayContents` honours `byteOffset`; register call |
| `src/objects/InstancedMesh.js` | 14 / 1 | import; route in the two bounds methods; `raycast` loops over candidates; register call |
| `src/core/Object3D.js` | 2 / 1 | `toJSON`: `{ ...info }` finds no fields on a view; plain objects still go through the spread |
| `3rs/kernel/src/lib.rs` | 2 / 0 | `mod batched;` |

New: `src/wasm/batched.js` (1033 lines), `3rs/kernel/src/batched.rs` (741), `3rs/bench/batched/`
(harness, benches, results). `src/wasm/kernel.wasm.js` regenerated: 14467 bytes of wasm, was 3990.
No file under `test/` changed.

## What stays on the JS path, and why

Whole calls that drop to three's own code (which works unchanged on the views):

- `sortObjects` with a `customSort` callback: the callback receives the list and may do anything to it.
- A depth that is NaN for an instance that is not culled: `a.z - b.z` is then not a consistent
  comparator and only the engine's own sort reproduces what it does with it.
- `perObjectFrustumCulled` with an ArrayCamera (`FrustumArray`): not ported.
- A subclass or instance that overrides `getMatrixAt`, `getBoundingSphereAt`, `getBoundingBoxAt` or
  `validateInstanceId`; a `Mesh.prototype.raycast` that has been patched (three-mesh-bvh does this).
- Non-boolean `visible` / `active` or a non-int32 `geometryIndex` on any instance (stock stores what
  it is given; the value is kept on the side and returned as given, the mesh goes stock until fixed).
- An instance pointing at a geometry id that is out of range or whose start / count are not int32:
  stock throws or misbehaves there, so stock is left to do it.
- **A mesh made by `clone()` / `copy()`.** Stock's copy shares the textures' image, and so the
  matrices, between source and clone. One array cannot sit in two blocks; the source keeps the fast
  path and the clone runs stock on the shared arrays. Same for two meshes loaded from JSON that name
  the same texture.
- A mesh whose arrays do not have the shapes the constructor makes (shorter than `_instanceInfo`,
  wrong types), and a disposed mesh.
- InstancedMesh: `instanceMatrix.array` not a Float32Array or shorter than `count * 16`, a
  non-integer `count`, an overridden `getMatrixAt`.

Parts that stay JS inside the fast path:

- The frustum planes, camera position and forward vector in the mesh's frame: O(1) per call, three's
  own code, so they are exact by construction.
- Lazy geometry bounds (`getBoundingBoxAt` / `getBoundingSphereAt` over the vertices): computed by
  three, once per geometry, at the moment stock would.
- Narrow-phase raycast (`Mesh.raycast` on the candidates): triangle tests, hit records.
- `setMatrixAt`, `setColorAt`, `setVisibleAt`, `setGeometryIdAt`, add / delete, `optimize`,
  `setGeometryAt`: three's code, now writing through views.
- The WebGPURenderer branch of `onBeforeRender` (it only sets a flag).

## Hazards

1. **Chrome refuses the 123rd `WebAssembly.Memory` of a page** (`RangeError: could not allocate
   memory`; each memory reserves gigabytes of address space). My first design gave each BatchedMesh
   its own memory and died at 122 meshes; node did not show it. Hence the arena: a few fixed-size
   memories (1 MB, 2 MB, 4 MB ..., each with a kernel instance) and a first-fit allocator in JS.
   Every organ that wants memory of its own draws on this budget. At fusion there should be one
   allocator for the whole kernel.
2. **The slab cannot be extended from an organ branch**, and memory that grows detaches every view.
   That is why the arena memories never grow. A block is freed by a FinalizationRegistry once the
   mesh and every array handed out for it are unreachable, so a tight loop that builds and drops
   big meshes without yielding grows the arena until the next GC turn (same property as the slab).
3. **The kernel now needs wasm SIMD.** Stable `no_std` Rust has no scalar `f64` square root
   (`f64::sqrt` is std; `core::arch::wasm32::f64_sqrt` and `core::f64::math` are unstable in 1.100),
   and no IEEE `maximum` / `minimum` (which is what `Math.max` / `Math.min` are). Both exist as
   stable simd128 intrinsics, which LLVM lowers to the scalar `f64.sqrt` / `f64.max` instructions,
   so the module contains no vector code but `batched.rs` is compiled with
   `target_feature(enable = "simd128")`. Every current browser has it. The alternative is a nightly
   feature gate. Fauna's call.
4. **`{ ...info }` on instance infos** (`Object3D.toJSON`, `BatchedMesh.copy`) finds nothing on a
   view. Both sites are patched. Outside code that spreads or `Object.keys` a private
   `_instanceInfo` entry would see an empty object.
5. **`copyArrayContents` assumed `byteOffset` 0** (`new src.constructor( src.buffer, 0, len )`).
   Fixed in place; any other code that rebuilds a typed array from `.buffer` of the texture data or
   the draw arrays reads the start of the arena memory instead. `postMessage` transfer of such a
   buffer throws.
6. **Stock's `clone()` shares matrices with its source** (`Texture.copy` shares the Source, and the
   `.slice()` meant to separate them is assigned to the shared image). Reproduced, at the price
   that clones run on the stock path.
7. **Stale array identity.** `_multiDrawStarts`, `_multiDrawCounts`, the merged arrays and both
   textures' `image.data` are replaced when a mesh is re-adopted: after `setInstanceCount` (stock
   replaces them there too), after the first use of a loaded mesh, and when the geometry count
   outgrows the geometry table (initially 8, doubling). The renderers re-read them every frame.
8. **`_visibilityChanged` doubles as "geometry table is stale".** Code that edits a `_geometryInfo`
   entry by hand without setting it is not seen until the flag is next set. Stock with sort or cull
   on would see it at once.
9. **`getBoundingSphereAt` is called per geometry, not per instance per frame.** Identical results
   for three's own method; an override is detected and sent to the stock path.
10. **Module-level side effects.** `batched.js`, like `slab.js`, runs code at import (accessor
    definitions, two register calls), so `BatchedMesh` and `InstancedMesh` no longer tree-shake away.
11. Seen in passing, not mine, cause not isolated: with the organ off, trunk is 1.6x to 2.6x slower
    than pristine r187 on `InstancedMesh.computeBoundingBox/Sphere` and on both raycasts (table
    above), while `BatchedMesh.computeBoundingBox` is level. Suspect the seam's Float64Array-backed
    `matrixWorld` making shared Matrix4 / Vector3 code polymorphic. Worth a look on `seam`.

## Not measured

- `test/e2e` screenshots and `test-unit-addons` (port 1234 graders were off limits).
- WebGPURenderer and the WebGL fallback backend rendering a BatchedMesh; only the `'merged'` draw
  lists they consume were compared.
- Firefox and Safari. Chrome 159 and node 22 only.
- Memory footprint in a browser (the heap counter in the many-mesh run was not trustworthy).
- Speed on hearth (busy with other agents; node figures there were noise).

## Proposed for SEAM.md

- A line on memory: "an organ does not create a WebAssembly.Memory per object; Chrome allows about
  120 per page".
- `slab.crossings` is named in rule 4 but does not exist in `slab.js`; each organ exporting its own
  `<organ>Stats.crossings` works until fusion.
- A decision on simd128 for the kernel (hazard 3).

## Rerun

    # hearth
    PATH=$HOME/.cargo/bin:$PATH sh 3rs/build.sh
    node 3rs/bench/batched/node-diff.mjs /home/giblfiz/hearth/3rs-three-r187 --sizes=1000,3000
    # Mac, after the rsync in the bed README
    source ~/3rs/tools/env.sh; cd ~/3rs/wt-batched
    PORT=8321 npm run test-unit
    node 3rs/bench/batched/node-diff.mjs ~/3rs/three-r187
    node --expose-gc 3rs/bench/batched/arena-test.mjs
    node 3rs/bench/batched/run-chrome.mjs ~/3rs 8321 "run=diff&tree=/wt-batched&pristine=/three-r187"
    node 3rs/bench/batched/run-chrome.mjs ~/3rs 8321 "run=render&tree=/wt-batched&pristine=/three-r187"
    node 3rs/bench/batched/run-chrome.mjs ~/3rs 8321 "run=speed&tree=/wt-batched&pristine=/three-r187" out.json
    node 3rs/bench/batched/run-chrome.mjs ~/3rs 8321 "run=many&tree=/wt-batched&pristine=/three-r187&count=4000&per=64"
