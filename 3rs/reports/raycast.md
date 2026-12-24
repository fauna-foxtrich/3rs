# Organ report: raycast

When the BVH is built, and what happens to the workspace, has changed since: `pick-cost.md`.

Branch `organ/raycast`, cut from trunk `a9cb78b` (trunk has since gained `7b9c8a3`, SEAM.md only; not merged in).
Measured 2026-12-19 on hearth, Chrome 156.0.8078.79 headless and Node 22.23.4.

**The box was shared while I measured** (load average 7 to 11 on 8 cores, other agents benchmarking). Every speed
figure below is the minimum over three separate Chrome runs of a per-run median (9 timed passes each, after 3
warm-up passes of both paths), with the range across the three runs in brackets. Treat ratios as good to about
±30%; the orders of magnitude are not in doubt.

## What the organ is

`Mesh.prototype._computeIntersections`, the triangle stage of `Mesh.raycast` (and so of
`Raycaster.intersectObject(s)` and of `InstancedMesh.raycast`, which calls it once per instance).

1. First raycast against a geometry: index and position data are copied once into wasm memory and a BVH is built
   over exactly the triangles stock would iterate, in stock's order (draw range, material groups, ragged
   starts included). Rebuilt when the index or position attribute object, its `version`, its array, its
   `count`, the draw range, the group ranges, or single-versus-array material changes.
2. Each ray: one wasm call per mesh. Rust walks the BVH and runs a literal port of r187's
   `Ray.intersectTriangle` on the triangles it reaches. It returns the ordinals of the triangles that pass,
   sorted into stock's push order.
3. For each returned triangle JS calls stock's own `checkGeometryIntersection` on the live attributes. So
   `distance`, `point`, `face`, `faceIndex`, `uv`, `uv1`, `normal`, `barycoord`, near/far clipping and
   `materialIndex` are produced by the unmodified stock code, not by a port. Rust only decides *which*
   triangles get that treatment.

Two things I found by reading the mechanism instead of assuming it:

- r187's `Ray.intersectTriangle` is the watertight Woop/Benthin/Wald test, not Möller–Trumbore. Its side
  handling is not symmetric: `BackSide` calls it with the vertices reversed, which is different arithmetic, so
  the port takes a per-range mode (front / back / double) rather than filtering one result by sign.
- That test reports rounding noise as hits in two situations (below). One of them I reproduce exactly; the
  other I cannot, and it is the one place this organ's output differs from stock.

No API was added. `firstHitOnly` was not added, in any form.

## Unit suite

`PORT=8303 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome npm run test-unit` (the suite's page sets
`alwaysWasm`, which this organ reads as "no minimum triangle count", so every mesh raycast in the suite goes
through the organ).

| | pass | fail | todo |
|---|---|---|---|
| trunk (run from the trunk checkout) | 1978 | 4 | 1 |
| organ/raycast | 1978 | 4 | 1 |

Same four failures, same assertion messages (`Core > Object3D > translateOnAxis`, `updateMatrix`,
`updateMatrixWorld`, `updateWorldMatrix`, all listed in `TEST-DEVIATIONS.md` as trunk's). No test changed
state. No file under `test/` was touched.

## Oracle fixtures

`cd 3rs/oracle && RC_STATS=1 node --import ../bench/raycast/node-three.mjs verify.mjs` replays all 4985 cases
against this worktree's `src/Three.js`: **OK, bit-exact**, with the organ forced on for every mesh size and again
at the default threshold. Of the 224 raycasting cases, 157 mesh raycasts reach the triangle stage: 155 go
through the organ, 2 fall back to stock by design (`Mesh/intersectMesh#111` and `#112`, zero-scale meshes whose
local ray is NaN). 293 expected hits, 0 mismatches.

## Differential check against stock

`3rs/bench/raycast/diff.js`: each ray is cast with `__3RS.off = ['raycast']` and again with the organ on, same
objects, and the complete intersection arrays are compared with `Object.is` on every number (also the object,
key set, `instanceId`, `batchId`). Each mesh is checked twice per ray: through `Raycaster` (sorted) and through
`mesh.raycast` directly (raw push order). Seeded.

The table is the Node run with the organ forced on for all mesh sizes (229,414 rays). Repeated in Node at the
default 16-triangle threshold and in Chrome at the default threshold: same result, 0 bad, 4 stock-noise rays.
(Chrome's hit total is 52 lower in 1.47M; stock and organ agree with each other there too. I assume a
trig-built vertex lands one ulp apart between the two V8 builds; not investigated.)

| class | rays | hits | via organ | fell back to stock | rebuilds | bad rays | max abs diff | stock-noise rays |
|---|---|---|---|---|---|---|---|---|
| random scenes, tame transforms | 24000 | 46822 | 23402 | 0 | 300 | 0 | 0 | 0 |
| random scenes, wild transforms (negative, non-uniform, 1e-2..1e2) | 24000 | 28656 | 23424 | 0 | 300 | 0 | 0 | 0 |
| grazing: vertices, edges, shared diagonals, in-plane (identity transform) | 24000 | 77734 | 23990 | 0 | 200 | 0 | 0 | **4** |
| grazing, transformed meshes | 24000 | 59186 | 23938 | 0 | 200 | 0 | 0 | 0 |
| grid lattice: rays on integer lattice lines and diagonals | 19082 | 25934 | 18848 | 0 | 30 | 0 | 0 | 0 |
| degenerate triangles: duplicate vertices, collinear, slivers, tiny | 55692 | 12952 | 50830 | 0 | 120 | 0 | 0 | 0 |
| multi-material groups (overlaps, gaps, ragged starts) x drawRange | 20000 | 31536 | 16382 | 3298 | 208 | 0 | 0 | 0 |
| attribute layouts: interleaved, itemSize 4, Uint8/16/32 index, Float64 and Int16 positions | 9600 | 17380 | 6310 | 3148 | 80 | 0 | 0 | 0 |
| mutation between rays: positions, index, drawRange, groups, material.side | 17280 | 39340 | 14612 | 0 | 906 | 0 | 0 | 0 |
| InstancedMesh, SkinnedMesh, morph targets, BatchedMesh | 3360 | 7292 | 4423 | 789 | 17 | 0 | 0 | 0 |
| extremes: far origins, huge/tiny/zero scale, non-finite rays, unnormalised directions | 6000 | 1025958 | 2938 | 2578 | 100 | 0 | 0 | 0 |
| Raycaster.intersectObjects over scenes of 150 mixed meshes | 2400 | 101802 | 87977 | 0 | 1193 | 0 | 0 | 0 |
| **total** | **229414** | **1474592** | | | | **0** | **0** | **4** |
| separate class, built to provoke the difference: rays constructed inside one triangle's plane that pass beside it | 8000 | 2950 | 1854 | 0 | 90 | 0 | 0 | **78** |

"Bad" means any difference at all that is not the one below. There were none: where the same triangle is
reported, every field is bit-identical, and order is identical.

### The one difference: stock's coplanar noise hits ("stock-noise rays")

When a ray lies in the plane of a triangle to the last bit, the watertight test projects the triangle to a
line, its three edge functions are pure rounding error, and stock accepts the triangle when the three errors
happen to share a sign. The reported hit has a barycoord far outside the triangle and a point that is not on
it. Measured on stock alone (`probe-noise.mjs`): 25,540 such hits in 400,000 tests of a ray in the plane of a
random skew triangle that stays more than 0.01 away from it (6.4%), at distances up to 284 units. Planes aligned
with an axis are immune (the arithmetic is exact and stock returns null).

A BVH only tests triangles the ray comes near, so those hits are absent from the organ's answer. In the table
this is counted only when the organ's list equals stock's list minus hits whose barycoord is more than 1e-6
outside [0,1] (and is otherwise bit-identical); anything else would have counted as bad.

How often: 4 of 229,414 rays in the ordinary classes (2 casts, each checked sorted and unsorted; both on a
`CylinderGeometry` whose side facets hold several coplanar triangles, with a ray deliberately built inside
a facet's plane). 78 of 8000 in the class built to provoke it. Zero in every class of rays not constructed
from a face's own plane. Mouse picking cannot produce it.

I did not find a cheap way to reproduce it: it needs every triangle whose plane contains the ray, wherever it
is, which is a second acceleration structure over plane space to return hits that are wrong. This is a
tolerance in the sense of contract §7 and I am stating it rather than hiding it: **the organ omits stock's
off-triangle noise hits for rays coplanar with a skew triangle.** Decision for the maintainer: accept, or require
reproduction.

The sibling case I do reproduce: a collinear or needle-thin triangle is hit by stock about 0.6% to 8% of the
time when a ray crosses its supporting *line*, even hundreds of units beyond its ends. Such triangles (narrower
than 2^-30 of the mesh's largest coordinate) are kept out of the BVH and tested on every ray. Triangles with two
identical vertices can never be hit (one edge function is exactly 0, the other two exactly opposite) and are
dropped.

### Does the check have teeth

Sabotaged kernels, same check at 1/5 scale (45,842 rays). Run on the first working kernel, before the slab test
and the build were rewritten for speed; not repeated on the final one:

| sabotage | bad rays |
|---|---|
| box padding removed | 292 |
| boxes shrunk by 1e-7 | 4190 |
| wrong vertex order for BackSide | 6334 |
| sliver list removed (with its guard blinded) | 2 |
| duplicate-vertex triangles kept instead of dropped (should change nothing) | 0 |

### Why the BVH does not drop real hits

Boxes are widened by 2^-40 x (|ray origin| + largest mesh coordinate) and the ray start gets the same slack,
about 8000 times the rounding of the sheared vertex coordinates in the watertight test. A stock hit farther
than that from the triangle requires the projected triangle to be degenerate: either the triangle itself is a
sliver (handled above, plus a per-ray guard that sends the mesh to stock when the ray origin is so far away that
an ordinary triangle counts as a sliver at that scale), or the ray is coplanar with it (the difference above).
This is an argument, checked by the table, not a proof.

## Speed

Chrome, JIT warm. One `TorusKnotGeometry` mesh (indexed, with uv and normal), rotated and translated; rays aimed
into its bounding sphere from outside, 1.2 hits per ray on average. "Batch" is the same loop of
`raycaster.intersectObject( mesh )` calls: three has no batch API, so the per-ray figure is the batch time
divided by the ray count. Stock batches were 2000 / 100 / 12 rays, organ batches 20,000.

| triangles | stock µs/ray | organ µs/ray | speedup | BVH build ms | first ray incl. copy + build ms | rays to pay back the build |
|---|---|---|---|---|---|---|
| 1,000 | 51.8 (51.8-77.3) | 2.82 (2.82-3.97) | 18x | 1.1 (1.1-2.0) | 4.2 (4.2-9.5) | 22 |
| 100,000 | 5739 (5739-6391) | 6.10 (6.10-7.11) | 940x | 86.7 (86.7-114.1) | 147 (147-218) | 15 |
| 1,000,000 | 70658 (70658-73675) | 10.26 (10.26-13.42) | 6900x | 1073 (1073-1269) | 1801 (1801-1986) | 15 |

Per batch, in ms: 1k triangles, 2000 rays stock 104 / organ 5.6; 100k, 100 rays stock 574 / organ 0.61; 1M, 12
rays stock 848 / organ 0.12 (derived from the per-ray medians above).

Of the organ's per-ray time about 0.27 µs is the untouched JS around it (Raycaster, bounding sphere, matrix
inverse, box test; measured with an empty draw range). The rest is roughly one third wasm traversal and two
thirds stock's per-hit object construction, by a Node-side split I did not repeat in Chrome.

Small meshes, organ forced on, µs/ray stock / organ: 12 triangles 1.72 / 1.14, 16: 2.22 / 1.38, 24: 3.78 / 2.16,
48: 5.68 / 2.18, 96: 12.8 / 3.5, 256: 30.0 / 3.5 (single run, same noisy box). The organ is ahead at every size
tried; the default threshold is 16 triangles so that a `BoxGeometry` does not acquire a wasm block for 0.5 µs.

"Mouse picking": 5000 meshes of 2000 triangles (10M triangles) in a frustum, one pick =
`setFromCamera` + `intersectObjects( scene.children )`, 400 picks per sweep, 4.5 hits per pick.

| scene | stock ms/pick | organ ms/pick | floor ms/pick | speedup | first sweep of 400 picks, ms |
|---|---|---|---|---|---|
| one shared geometry | 1.87 (1.87-2.11) | 0.77 (0.77-0.84) | 0.73 (0.73-0.89) | 2.4x | 318 (318-556), 1 build |
| 5000 distinct geometries | 2.22 (2.22-2.64) | 1.15 (1.15-1.39) | 0.95 (0.95-1.25) | 1.9x | 2829 (2829-3825), 1375 builds taking 2256 |

"Floor" is the same sweep with every geometry's draw range emptied: Raycaster's walk over 5000 meshes plus the
per-mesh sphere and box rejection, which this organ does not touch. The organ's pick time is at the floor. The
triangle stage has gone from 60% of a pick to a few percent, and what remains is O(meshes) JavaScript. With
distinct geometries the first sweep is three times slower than stock's (stock: about 890 ms), because each
geometry pays a 1.6 ms build the first time a ray reaches it; a mesh earns that back after about 9 rays.

## Crossings

One `raycast_query` per mesh per ray that survives stock's sphere and box rejection, plus one `raycast_build`
per geometry per key change, plus a second query when a ray returns more hits than the output buffer holds
(starts at 1024, then doubles). Measured: 0.95 per ray on the single-mesh benches, 5.7 per pick in the 5000-mesh
scene, one per instance for `InstancedMesh`. Exported as `raycastStats().crossings`.

This is the brief's shape (per mesh per ray), not contract §4's (O(1) in object count). It is not a per-frame
phase at all.

## Memory

Live cost per geometry, measured: **41.9 bytes per triangle** for an indexed mesh with half a vertex per
triangle (index copy 12, position copy 6, primitive order 4, BVH nodes 19.9 at 0.62 nodes of 32 bytes per
triangle). 1k triangles 43 KB, 100k 4.2 MB, 1M 41.9 MB. The BVH alone is 24 bytes per triangle; the rest is the
copy of three's own data. A non-indexed mesh costs 36 + 24 = 60 bytes per triangle (not measured, by
construction). The 5000-distinct-geometry scene held 117 MB for the 1375 geometries rays had reached.

Build scratch is another 28 bytes per triangle plus a worst-case node reservation of 64, returned afterwards,
but wasm memory never shrinks: the high-water mark after building the 1M mesh was 114 MB for 42 MB live. Freed
space is reused by later geometries.

JS side per geometry: one cache object and two sample arrays, well under 1 KB.

Blocks are freed on `geometry.dispose()`, and by a `FinalizationRegistry` when the geometry is collected.

## Columns

None per Object3D. Per `BufferGeometry`: `geometry[ Symbol('3rs_raycast') ]`, a JS cache record pointing at one
block (header, material ranges, index copy, position copy, primitive order, nodes) in **this organ's own wasm
memory**. Layout is in the header comment of `src/wasm/raycast.js`.

That memory is a second instance of the same kernel module. The slab's memory is created fixed-size and must
not grow (its views would detach), and geometry storage is data-dependent, up to hundreds of MB. Marked
`SCAFFOLD`. It means a later Rust organ cannot read these BVHs without going through JS. **Proposed seam
change:** give organs a growable arena, either a second `Memory` owned by `slab.js` that all organs share
(views into it are never held across calls), or multi-memory in the one instance.

## Files touched

| file | change |
|---|---|
| `src/objects/Mesh.js` | +4: one import, one guarded call at the top of `_computeIntersections` |
| `src/core/BufferGeometry.js` | +3: one import, `raycastRelease( this )` in `dispose()` |
| `3rs/kernel/src/lib.rs` | +2: `mod raycast;` |
| `src/wasm/kernel.wasm.js` | regenerated: 3,990 to 21,019 bytes of wasm (most of it `sort_unstable`) |
| `src/wasm/raycast.js` | new, 684 lines |
| `3rs/kernel/src/raycast.rs` | new, 622 lines |
| `3rs/bench/raycast/` | new: differential, Chrome bench, two probes, Node loader shim |

`slab.js` untouched. `test/` untouched. ESLint clean on the three `src` files.

## What stays on the JS path

Always stock, untouched: Raycaster's traversal, layers test and sort; `Mesh.raycast`'s bounding sphere, matrix
inverse and box test; the construction of every hit; `Line`, `Points`, `Sprite`, `LOD`.

Drops to stock's triangle loops, per mesh or per ray, each exercised in the differential:

- fewer than 16 triangles (`__3RS.raycastMinTriangles`);
- morph targets present on geometry and mesh;
- `SkinnedMesh`, or any object whose `getVertexPosition` is not `Mesh.prototype.getVertexPosition`;
- `BatchedMesh` in practice: it re-ranges one shared geometry per instance, which trips the rebuild guard (two
  rebuilds that each served fewer than four rays put a geometry on the stock path until its key holds still
  for 8, then 16, ... up to 1024 rays). Costs two wasted builds per BatchedMesh;
- positions not backed by a `Float32Array` (Float64, normalized Int16, Float16), `GLBufferAttribute`, position
  itemSize under 3; index not Uint8/16/32, or normalized;
- ranges where stock would read past the data or start on a non-integer or negative offset, an index pointing
  past the positions, any non-finite coordinate in a tested triangle (stock computes with `undefined`/NaN
  there and can return NaN hits; I leave that to stock);
- rays with a non-finite component, |origin| over 1e50, or direction magnitude outside [1e-50, 1e50]; a ray
  origin so far from the mesh that an ordinary triangle is narrower than 2^-45 of the distance;
- an array material with a null or undefined entry for a non-empty group (stock throws; it still does);
- `__3RS.off === true` or `off` containing `'raycast'`, read on every call.

`InstancedMesh` goes through the organ (one BVH, one crossing per instance per ray).

## Hazards

1. **Coplanar noise hits are not reproduced** (above). The only output difference found.
2. **Edits without `needsUpdate` can be missed.** Stock reads the live array on every ray; the organ's copy is
   keyed on `version`. To soften this the organ also rebuilds when the bounding sphere changed or when any of 16
   sampled vertices or indices differs. Measured (`probe-stale.mjs`, 4000 rays each): whole mesh scaled without
   `needsUpdate`, 0 wrong answers; 10% of vertices moved, 195 wrong; one vertex moved, 44 wrong; one vertex
   moved with `needsUpdate = true`, 0. A raycast-only program that edits a few vertices in place and never sets
   `needsUpdate` gets stale answers. Stale answers are missing or surplus hits, never wrong numbers (each hit is
   still computed from live data).
3. **The first ray against a big mesh blocks**: 1.8 s for 1M triangles, on the main thread.
4. **The triangle stage is no longer the cost.** In the picking scene the pick is now 95% Raycaster's JS walk.
   The next organ here is `Raycaster.intersectObjects` as a whole phase in Rust: world bounding spheres as slab
   columns, one crossing per ray, reading these BVHs directly. That needs the shared arena above.
5. Second wasm instance and memory (above). The kernel is compiled twice; the second time lazily, on the first
   raycast that builds.
6. Finalizers only run between tasks: a synchronous loop that creates and raycasts thousands of geometries
   without `dispose()` accumulates blocks (70 MB across 2893 geometries in the differential run).
7. `src/wasm/kernel.wasm.js` is generated and will conflict with every other organ branch; rebuild at fusion.
8. `_computeIntersections` is the hook, so anything that replaces `Mesh.prototype.raycast` wholesale (as
   three-mesh-bvh does) bypasses the organ silently. That is the right outcome but worth knowing.
9. The contract's Chromium path did not exist on hearth (since corrected on trunk); I used
   `/usr/bin/google-chrome`.
10. The session scratchpad directory is shared by sibling agents: another agent's files appeared in a
    directory I had named `final/`. Nothing of mine was overwritten, but generic names there are unsafe.

## Not measured

- e2e screenshots (raycasting draws nothing).
- Chrome timings on a quiet machine.
- The wasm / JS split of the organ's per-ray time in Chrome (Node only, single run: about 1.1 µs of 3.2 µs in
  wasm for the 1k mesh).
- Build time and query time for non-indexed, multi-material or interleaved geometries (correctness only).
- Memory for non-indexed geometries (derived, not measured).
- Any device other than hearth; any browser other than Chrome.

## Rerun

    sh 3rs/build.sh
    PORT=8303 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome PUPPETEER_SKIP_DOWNLOAD=1 npm run test-unit
    ( cd 3rs/oracle && RC_STATS=1 node --import ../bench/raycast/node-three.mjs verify.mjs )
    node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/diff-node.mjs 1
    PORT=8303 node 3rs/bench/raycast/bench-run.mjs diff small mesh pick     # x3, then summarize.mjs
    RC_OFF=1 node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/probe-noise.mjs
    node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/probe-stale.mjs

## Adoption (2026-12-19, onto trunk 770f938: seam + gate)

Everything above this heading describes the first round (own wasm instance, version-keyed copies). This section is what changed when the organ moved onto the seam, and the re-grade. Where the two disagree, this section is current.

### What changed

- **One kernel, one memory.** The second instance of the kernel module, its `WebAssembly.Memory` and the first-fit allocator are deleted. `src/wasm/raycast.js` imports `slab` and `organOff` from `slab.js` and nothing else from the seam. Per geometry there are now two arena blocks (`slab.malloc`): header + ranges + index copy + position copy + primitive order, and the BVH nodes. Module-wide: ray (48 B), side modes, hit ordinals, and one workspace block used for BVH builds and for the staleness comparison (grows by doubling).
- **No cached views.** Every read and write goes through `slab.U32` / `F32` / `F64` / `U8` / `U16` at the point of use; none is held across a call that can allocate, and none across three's per-hit code.
- **`slab.crossings`** is incremented at each of the organ's wasm calls; `organOff( 'raycast' )` replaces the private switch test.
- **World matrices.** `Mesh.raycast` and `checkIntersection` read `worldOf( this )` instead of `this.matrixWorld` (3 lines in `src/objects/Mesh.js`), so raycasting a mesh no longer hands its world matrix out. The ray is still brought into local space by stock's JS (`_inverseMatrix.copy( matrixWorld ).invert()`); `crate::world( slot )` is not used, because a Rust inverse would have to be proved bit-identical for no measured gain.
- **`crate::exact::sqrt`** gives the minimum triangle width in the kernel (it was a squared width with `Math.sqrt` in JS). The kernel uses no other libm function.
- **Allocation failure is a fallback, not a throw.** `slab.malloc` throws when a fixed-size slab or the address space is exhausted; every allocation in the organ catches that and the geometry (or that ray) takes the stock path. Tested with `growth: 'fixed', organHeapMB: 1`: a 100,000-triangle mesh stays on stock with the same answer, smaller meshes use the organ. The differential scenario is also bit-exact with `growth: 'fixed'` and `'resizable'`.

### Stale copies: safe by default

Ruling: the first round's hazard (positions or indices written without `needsUpdate`) was not acceptable. Now:

| `raycaster.params.Mesh.trustVersion` | what happens per raycast of a mesh | wrong answers in `probe-stale.mjs` (4,000 rays per row) |
|---|---|---|
| unset (**default**) | the whole live index and position data is compared with the copies; any difference rebuilds | 0 / 0 / 0 / 0 |
| `'task'` | compared once per geometry per task turn (until the next microtask checkpoint), cheap checks otherwise | 3038 / 3015 / 1166 / 46 (the probe edits and casts in one synchronous run, the case this mode gives up) |
| `true` | never compared: `version`, array identity, counts, bounding sphere, 16 sampled vertices and indices (the first round's behaviour) | 0 / 0 / 195 / 44 |

Rows of the probe: whole mesh scaled; scaled + bounds recomputed; 10% of vertices moved; one vertex moved. All without `needsUpdate`. `__3RS.raycastTrust` sets the default for raycasters that do not say. This is the opt-in extension flag under `raycaster.params.Mesh`; nothing else is added to three's API.

How the comparison is done: the live typed array is copied into the workspace with `TypedArray.set` (a memcpy) and one wasm call compares it with the copy 64 bytes at a time (`raycast_same`, simd128; `raycast_same16` for a `Uint16Array` index against its widened copy). Under 96 elements, and for interleaved positions and `Uint8Array` indices, a JS loop does it without a crossing. In default mode the organ is exact against any edit of the data it copies: a ray never sees a copy that differs from the live arrays.

**Cost of the default** (Chrome 156, min of 3 runs' medians, µs per ray against one mesh):

| triangles | stock | organ, default | organ, `trustVersion: true` | default vs stock | trusted vs stock | the comparison costs |
|---|---|---|---|---|---|---|
| 1,000 (561 vertices, Uint16 index) | 47.6 | 3.66 | 3.25 | 13x | 17x | about 0.4 to 0.8 µs |
| 100,000 (50,601 vertices, Uint16 index) | 5,115 | 117.5 | 6.16 | 44x | 823x | 111 µs |
| 1,000,000 (502,251 vertices, Uint32 index) | 48,233 | 3,859 | 7.00 | 13x | 6,702x | 3.85 ms |

So the comparison is about 1.1 ns per triangle at 100k and 3.9 ns per triangle at 1M (18 MB copied and 36 MB read per ray; memory bandwidth). Nothing cheaper is exact: there is no hook on typed-array writes, and user code can run between any two rays. The default keeps the organ 13x to 44x ahead of stock on a single mesh and gives up the three-digit factors; those need the one-line opt-in. `'task'` measured the same as `true` in these batches (one comparison per 20,000 rays: 2.86 / 6.10 / 8.43 µs, one run). Crossings per ray: 2.85 to 2.89 by default (query + index compare + position compare), 0.95 trusted.

In the picking scene the default costs nothing measurable, because few meshes reach the triangle stage:

| 5,000 meshes x 2,000 triangles | stock ms/pick | organ ms/pick | floor ms/pick | crossings/pick |
|---|---|---|---|---|
| one shared geometry, default | 1.32 (1.32-1.75) | 0.45 (0.45-0.72) | 0.61 (0.61-0.69) | 16.98 |
| one shared geometry, trusted | 1.71 (1.71-2.07) | 0.70 (0.70-0.98) | 0.41 (0.41-0.94) | 5.66 |
| 5,000 distinct geometries, default | 2.14 (2.14-2.23) | 1.09 (1.09-1.22) | 0.95 (0.95-1.08) | 17.23 |
| 5,000 distinct geometries, trusted | 1.64 (1.64-2.45) | 0.64 (0.64-1.39) | 0.61 (0.61-1.08) | 5.74 |

The box was shared while these ran and the spread between runs (in brackets) is larger than the difference between modes; the floor exceeding the organ in one row is that noise. What the table supports: 2x to 3x over stock in both modes, and about 11 extra crossings per pick by default. First sweep with 5,000 distinct geometries: 2,177 ms, of which 1,661 ms is 1,375 builds (was 2,829 / 2,256).

Small meshes (default mode, organ forced on, stock / organ µs per ray, three runs): 12 triangles 0.94-1.24 / 0.70-0.88; 32: 2.30-3.14 / 1.46-2.16; 96: 7.1-9.4 / 2.2-2.5; 256: 17.9-24.4 / 2.4-2.9. The organ is ahead at every size, so `raycastMinTriangles` stays 16.

Build time (median of rebuilds): 0.9 ms / 69.9 ms / 765 ms for 1k / 100k / 1M triangles (first round: 1.1 / 87 / 1,073; the cause of the difference was not isolated: trunk's kernel build flags changed and the box load differs). First ray: 2.6 / 110 / 1,258 ms.

### Re-grade

| check | result |
|---|---|
| unit, `UnitTests.html` (`node 3rs/diff/unit.mjs`) | 1982 pass / 0 fail / 1 todo with `{}`, with `{"raycastMinTriangles":0}` (organ on every mesh) and with `{"off":true}` |
| addons, `UnitTestsAddons.html` | 145 / 0 with `{}` and with `{"raycastMinTriangles":0}` |
| oracle | `verify: OK 4985 cases` with the organ forced on (155 of 157 mesh raycasts through Rust, 2 fallbacks as before), at the default threshold (87 through Rust), and off |
| differential, Node, scale 1, threshold 0 and 16 | 229,414 rays, 1,474,592 hits, 0 bad, max abs diff 0; 4 stock-noise rays (+78 in the provoking class): the same figures as the first round |
| differential, Chrome 156 | 229,414 rays, 1,474,540 hits, 0 bad, max abs diff 0; 4 stock-noise rays |
| gate scenario `3rs/diff/raycast.scenario.mjs` | 563,957 cases, 0 mismatches |

Gate, `PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome node 3rs/gate/run.mjs --quick --base trunk` at `2fe5874c1`:

```
deviations: PASS  no file under test/ differs from base
oracle: PASS  4985 cases × 3 configurations, all bit-exact
size: PASS  kernel.wasm 25,159 B (+18,798); three.core.js + three.module.js +52,894 B
unit: PASS  +0 −0
diff: PASS  2 scenarios, 36523594 cases, 0 mismatches, max abs diff 0
trace: PASS  20/20 call streams identical to base (7 scenes × 6 frames, 13 examples, 54,363 GL calls)
PASS: passes the quick gate
| raycast | 563,957 | 0 | 0 | harness: 6 runs bit-exact; classes: 57724 rays, 409212 hits, 0 bad, 4 rays with stock-only noise hits (+30 in the class built to provoke them) |
```

The gate scenario has two parts. `3rs/diff/scenarios/raycast-rays.js` runs through the trunk harness (`gateRun`), so side A is born all-stock and side B on the slab: 28 nodes in a tree, indexed and non-indexed geometries, groups with material arrays, draw ranges, mirrored transforms, an InstancedMesh, three raycasters (default, `'task'`, `true`), then 24 rounds of edits, including positions and indices written without `needsUpdate`, after which only the default raycaster looks at that data. Every field of every hit is recorded, plus `Mesh.raycast`'s unsorted order. The second part runs the twelve classes of `3rs/bench/raycast/diff.js` at quarter size. Teeth: with `raycastTrust: true` (or `'task'`) forced on every raycaster, all 6 seeds of part one differ (1 to 5 rays each). The scenario counts a stock-only hit as a mismatch unless its barycoord is more than 1e-6 outside [0,1] (the accepted deviation, now in `3rs/TEST-DEVIATIONS.md` under "Behaviour deviations").

### Memory after adoption

- Live per geometry: unchanged request, 41.9 bytes per triangle indexed (42.0 MB for 1M). The arena rounds each block up to its size class, at most 25% more.
- Build workspace: 92 bytes per triangle (worst-case node count + build items), kept as one module-wide block and reused; after a 1M-triangle build that is 92 MB (up to 115 MB after rounding) that stays allocated to this organ. The arena has no shrink or split, so the first round's trick of trimming one block is gone.
- Slab memory high-water after the 1M bench (several rebuilds): 159.6 MB (first round, own memory: 114 MB). 5,000 distinct 2,000-triangle geometries: 117.1 MB live, 156.0 MB memory.
- Kernel wasm: 25,159 bytes, +18,798 over trunk (first round measured +17,029 over the old trunk; the two compare functions and simd add the rest).

### Hazards found in the seam (proposals; `SEAM.md` and `slab.js` not edited)

1. **`slab.mallocFor` + `slab.free` can free somebody else's block.** `mallocFor( owner, bytes )` registers the address with a FinalizationRegistry and `free` does not unregister it. If the organ frees the block early (the documented "call slab.free yourself in dispose()"), the address goes on a free list, the next `malloc` of that size class hands it to another owner, and when the first owner is collected its finalizer frees the block the second owner is using. Reproduced in Node with `--expose-gc` in ten lines: after the first owner is collected, a third `malloc` returns the second owner's live block. Every organ that rebuilds (this one does on each data change) would hit it. This organ therefore uses `slab.malloc` and its own registry, whose held value is the cache record, and frees whatever the record holds at that time. Proposed fix in `slab.js`: register with an unregister token (`_ownerRegistry.register( owner, ptr, tokenFor( ptr ) )`) and unregister in `free`.
2. **No shrink.** An organ that needs a large workspace once keeps it (see Memory). A `slab.shrink( ptr, bytes )` that returns the tail to a free list, or a shared scratch area that all organs borrow for the length of one call, would give 92 MB back here.
3. `slab.malloc` throws on exhaustion. That is right, but worth a sentence in the contract: an organ must catch it on its build path or a user's raycast throws.

### What stays on the JS path (additions)

Unchanged from the list above, plus: any geometry or ray for which a slab allocation fails. Two notes on scope: the organ does nothing for `Line`, `Points`, `Sprite` or `SkinnedMesh`'s per-vertex transform, and BatchedMesh still ends up on stock through the thrash guard.

### Rerun (adoption)

```
node 3rs/diff/unit.mjs --cfg='{"raycastMinTriangles":0}' --page=UnitTests.html        # PORT=8303
cd 3rs/oracle && RC_STATS=1 node --import ../bench/raycast/node-three.mjs verify.mjs
node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/diff-node.mjs 1
CFG='{"raycastMinTriangles":0}' node 3rs/diff/node-run.mjs raycast-rays.js 6
RC_TRUST=true node --import ./3rs/bench/raycast/node-three.mjs 3rs/bench/raycast/probe-stale.mjs   # RC_TRUST unset | task | true
RC_TRUST=true PORT=8303 node 3rs/bench/raycast/bench-run.mjs mesh pick                  # then summarize.mjs
PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome node 3rs/gate/run.mjs --quick --base trunk
```
