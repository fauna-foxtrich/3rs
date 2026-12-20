# Organ report: cull (visibility pass + render-list sort)

Branch `organ/cull`, cut from trunk a9cb78b. 2026-12-19, hearth, Chrome 156 headless (SwiftShader, lists compared, not pixels).
Lab notes and rerun commands: `3rs/LAB_NOTES-cull.md`.

## What it is

`WebGLRenderer.render()` no longer calls `projectObject()` and `WebGLRenderList.sort()` for a scene the kernel can
handle. One wasm call (`cull_run`) walks a cached pre-order of the scene, tests visible / layers / frustum, computes
z, and sorts the three lists; JS then makes one pass over the survivors in traversal order to create the render
items, and permutes the list arrays into the kernel's order. Both stages (cull, sort) are in; they share data
inside the one call.

Switch: `globalThis.__3RS = { off: [ 'cull' ] }` (or `off: true`), read on every render, so one page can A/B.

## Unit suite

| | tests | pass | fail | todo |
|---|---|---|---|---|
| trunk (this box) | 1983 | 1978 | 4 | 1 |
| organ/cull | 1983 | 1978 | 4 | 1 |

Same four failures as trunk (`Core > Object3D > translateOnAxis`, `updateMatrix`, `updateMatrixWorld`,
`updateWorldMatrix`, the ones in TEST-DEVIATIONS.md). No test file changed. Note the unit page has no WebGL
context ("webgl backend is not available"), so the suite never runs `renderer.render()`: it checks that the
accessors did not break the object model, nothing about the organ itself. `test-unit-addons` and e2e: not run.

## Differential against stock

`node 3rs/bench/cull/diff.mjs`. Three pages render the same seeded scenes frame by frame with mutations in between:
trunk (stock), this tree, and this tree with `off: ['cull']`. `renderBufferDirect` is wrapped from outside; the
ordered list of (object id, geometry id, material id, group index) must be identical, as must the order lights
are visited (read hook on `castShadow`) and the `visible` flags LOD.update leaves on its levels.

| run | scenarios | draw items compared | mismatches |
|---|---|---|---|
| full (1k, 5k, 20k, 50k objects + 40 small) | 105 | 981,548 | 0 |
| `odd` (paths that must fall back) | 10 | 16,200 | 0 |

Integer lists, so "max abs diff" is 0 by construction; no tolerance is used anywhere. The `off` page matched too.

Scene content: Groups with renderOrder, plain Object3D, Mesh / Line / LineSegments / Points, Sprites (with moved
centers), multi-material meshes with groups (incl. a null slot and an invisible material), InstancedMesh, LOD
(incl. autoUpdate=false and LODs under LOD levels), lights, meshes with a reassigned matrixWorld, an object-level
boundingSphere, an overridden intersectsFrustum; invisible subtrees, layers 0/1/2/all/none with the camera
toggling layer 2, frustumCulled=false, renderOrder ties and ±Infinity/fractions, zero and negative scale,
geometries with no sphere yet, an empty geometry (radius −1), a user sphere of radius 0; opaque, transparent,
transmissive (MeshPhysicalMaterial, so `renderTransmissionPass` runs), invisible materials. Variants:
sortObjects=false, custom opaque+transparent sort functions, orthographic, reversedDepth, mostly-outside,
mostly-inside, NaN spheres and NaN renderOrder. Mutations per frame: visible, layers, transforms, renderOrder,
frustumCulled, geometry and material swaps, reparenting, removal, re-adding, new meshes, material
transparent/visible/transmission flips, sphere nulled / scaled / replaced / geometry translated, camera moves.
Edge scenes put 600 spheres within ±3 ulp of a frustum plane and at the edge of the kernel's guard band.

How much of that the kernel decided: 620 renders, 620 crossings, 0 scenes sent to stock; 103 renders took the
kernel's sort as final, 349 had stock-pushed items merged by the stock sort, the rest were sortObjects=false or
custom sorts; 466,698 entries were handed to stock per-object code (sprites, lights, multi-material, etc.).
In `odd`: reassigned `layers`, class fields named `visible`/`renderOrder`/`frustumCulled`, and non-number
renderOrder each sent the whole scene to stock (30 of 50 renders); a class with its own `material` accessor, an
own `geometry` property, and root-level `children.push()` were handled per object.

Not covered: SkinnedMesh and BatchedMesh (they take the same per-object stock route as InstancedMesh, via
`boundingSphere !== undefined`, but were not in the scenes); XR / ArrayCamera (always stock, not exercised);
the shadow pass (shadow maps off; it is a different organ); pixels.

## Speed

`node 3rs/bench/cull/speed.mjs 5`. CPU ms from `scene.onBeforeRender` to `renderer.info.reset()`: frustum setup,
visibility pass, sort, background. Observed from outside, no edits to three. 40 warm frames, median of 80, then the
median of 5 rounds, trunk and organ alternating; page cross-origin isolated (5 µs timer). Meshes only, 4 shared
geometries, 8 opaque + 2 transparent materials (10% transparent), flat scene, sortObjects on unless stated.
**The box was shared with other agents (load average 5 to 7 during the run); stock at 50k/100% ranged 41 to 65 ms
across runs, so read the ratios as ±20%.**

| objects | in frustum | stock ms | cull ms | ratio |
|---|---|---|---|---|
| 1,000 | 10% | 0.230 | 0.070 | 3.3× |
| 1,000 | 50% | 0.745 | 0.200 | 3.7× |
| 1,000 | 100% | 1.090 | 0.250 | 4.4× |
| 10,000 | 10% | 4.140 | 0.775 | 5.3× |
| 10,000 | 50% | 6.600 | 1.355 | 4.9× |
| 10,000 | 100% | 9.150 | 1.775 | 5.2× |
| 50,000 | 10% | 14.265 | 3.300 | 4.3× |
| 50,000 | 50% | 26.745 | 5.540 | 4.8× |
| 50,000 | 100% | 64.645 | 9.510 | 6.8× |

Other shapes, 50,000 objects:

| scene | in frustum | stock ms | cull ms | ratio |
|---|---|---|---|---|
| groups of 10 | 10% | 13.920 | 2.885 | 4.8× |
| groups of 10 | 100% | 41.260 | 6.445 | 6.4× |
| sortObjects = false | 10% | 9.805 | 1.975 | 5.0× |
| sortObjects = false | 100% | 13.555 | 3.380 | 4.0× |
| one add + remove per frame (order rebuilt every frame) | 50% | 21.915 | 18.350 | 1.2× |
| every mesh its own geometry and material | 10% | 15.880 | 12.555 | 1.3× |
| every mesh its own geometry and material | 50% | 28.390 | 25.990 | 1.1× |
| every mesh its own geometry and material | 100% | 46.120 | 47.950 | **0.96×** |

The last three rows are the worst case and are parity, not a win: about 35 ms of both columns at 100% is
`WebGLObjects.update()` walking 50,000 distinct geometries (not this organ; measured by timing the call), stock's
sort sees one already-sorted run because material ids ascend in traversal order, and this organ pays a
per-geometry and per-material sync (about 5 ms) plus z radix passes that the material id makes pointless.

Where the organ's time goes at 50,000 / 100% (node, `micro.mjs`, min over frames, WebGLObjects stubbed):
kernel 3.9 ms (walk + frustum ≈ 1.7, z + sort ≈ 2.2), JS fill 2.1 ms, permutation 0.45 ms, sync 0.01 ms.
Kernel per object: 3 ns to walk past it, ~27 ns with the frustum test, about half of which is streaming the
128-byte world matrix.

Stock path inside this tree (`off: ['cull']`) against trunk, 4 samples each at 50k: 39 vs 37 ms (100%), 10.2 vs
9.6 ms (10%); inside the noise, possibly a few percent for the accessors. Not measured more carefully.

## Crossings

1 per `renderer.render()` (`cull_run`), independent of object count. `cull_init` once at module load. A render that
falls back to stock makes 0. Counted in `cullStats.crossings` (trunk's slab has no `slab.crossings` counter yet).

## Columns added (all in `src/wasm/cull.js`, allocated with `organAlloc`)

| column | type | per | written by | read by |
|---|---|---|---|---|
| CF | u8 | object slot | Object3D accessors `visible`, `frustumCulled`, `renderOrder`, `layers`; order build | kernel, glue |
| KIND | u8 | object slot | order build (0 none, 1 Group, 2 kernel Mesh/Line/Points, 3 stock per object) | kernel |
| LAY | i32 | object slot | the object's Layers view (`mask` setter) | kernel |
| RO | f64 | object slot | Object3D `renderOrder` accessor | kernel, glue |
| OID | u32 | object slot | order build (`object.id`) | kernel, glue |
| GEOM | u32 | object slot | Mesh/Line/Points `geometry` accessor (geometry slot, 0 = none) | kernel |
| MAT | u32 | object slot | Mesh/Line/Points `material` accessor (material slot, 0 = none or array) | kernel |
| GS | f64 ×4 | geometry slot | per-render sync: boundingSphere center + radius of each distinct geometry in the scene | kernel |
| GST | u32 | geometry slot | sync (render stamp; a stale stamp means "no current sphere", object goes to stock) | kernel |
| GSEEN | u32 | geometry slot | kernel (first user of the geometry this render) | kernel |
| MID | u32 | material slot | slot allocation (`material.id`) | kernel |
| MF | u8 | material slot | per-render sync: visible, transmission > 0, transparent === true | kernel |
| MST | u32 | material slot | sync (render stamp) | kernel |
| order arena | 3 × u32 | order position | order build: slot, subtree end, parent position | kernel, glue |
| GOS, VIS, VZ, VGO, SORTED, KEYS | scratch / output | order position | kernel | kernel, glue (SCAFFOLD) |

Geometry slots: maxNodes/2, material slots: maxNodes/4, freed by FinalizationRegistry. Region used: about
156 bytes × maxNodes; I set the organ region to 176 × maxNodes (92 MB of address space at the default 2^19,
committed only where touched).

The world matrix is read from the core WORLD column (`super::A_WORLD`). The matrix organ's cached order is not
reused: it leaves out subtrees behind its barriers and has no object array, subtree ends or parent positions, so
the cull order is built by its own walk, invalidated by the same `topoVersion`. At fusion one walk should build both.

## Three files touched

| file | lines | what |
|---|---|---|
| `src/core/Object3D.js` | +19 −1 | accessors for `visible`, `frustumCulled`, `renderOrder`, `layers`; `cullInit`; Layers view |
| `src/objects/Mesh.js`, `Line.js`, `Points.js` | +11 each | `geometry` / `material` accessors; mark the stock `intersectsFrustum` |
| `src/renderers/WebGLRenderer.js` | +6 −2 | call `cullProject`, fall back to `projectObject` on 0, skip the sort on 2 |
| `src/renderers/webgl/WebGLRenderLists.js` | +45 | `pushItem` (SCAFFOLD) |
| `src/wasm/slab.js` | +22 −1 | `organAlloc`, `MEMORY`, `topologyVersion`, organ region in the memory size (see proposals) |
| new: `src/wasm/cull.js` 756, `3rs/kernel/src/cull.rs` 528, `lib.rs` +2 (`mod cull;`) | | |

## What stays on the JS path, and why

Whole render, stock `projectObject` + sort:
- ArrayCamera / XR (FrustumArray, depth-sensing mesh).
- A scene containing an object whose `layers` was reassigned, whose `renderOrder` is not a number, or whose
  `visible` / `frustumCulled` / `renderOrder` / `layers` is shadowed (class field, defineProperty, subclass accessor).
  Scene-wide because visibility and groupOrder flow down the tree.

Per object, three's own per-object code (a copy of the projectObject body in `cull.js`), after the kernel has done
visible + layers and supplied groupOrder:
- Lights (pushLight / pushShadow need the object).
- Sprites (the cull radius depends on `sprite.center`, a plain Vector2 with no write hook).
- Anything with an object-level `boundingSphere` (SkinnedMesh, InstancedMesh, BatchedMesh), multi-material
  meshes, reassigned matrix/matrixWorld, an overridden `intersectsFrustum`, own or overridden `geometry`/`material`.
- A Mesh/Line/Points whose geometry has no bounding sphere yet (stock computes it lazily; next frame it is fast),
  or whose geometry or material could not get a slot.
- A sphere within 1e-14 (relative) of a frustum plane (see hazards).
- When stock code pushed any item, the stock sort runs over [kernel's sorted run, stock items]; V8 merges that
  cheaply. Custom sort functions and NaN keys: the kernel culls and computes z, the stock sort sorts.

Always JS: `WebGLObjects.update()` (called for the first user of each geometry per render, which is all it ever
did work for), render item creation, LOD.update (run up front for each reachable LOD, parents first).

## Hazards

1. **The slab could not hold organ columns.** Memory is created in slab.js at an exact size and never grows, and
   `memory` was not exported. §10 as written is not implementable; I added a 22-line allocator to slab.js.
2. **No f64 sqrt in stable no_std Rust** (`f64_sqrt` is unstable). `Sphere.applyMatrix4` needs one. The kernel
   compares squares and answers only when rounding cannot change the answer (each side of the comparison is within 5e-16, the guard band is 1e-14);
   otherwise stock JS tests the object. Exact, but it is an argument, not a transcription. Alternatives:
   `RUSTC_BOOTSTRAP=1`, or importing `Math.sqrt`.
3. **Six more properties are prototype accessors**: `visible`, `frustumCulled`, `renderOrder`, `layers` on
   Object3D; `geometry`, `material` on Mesh/Line/Points. Values round-trip exactly (including non-booleans), but
   `Object.keys`, `for in`, spread, `hasOwnProperty` and structured clones no longer see them. Same class of
   deviation trunk already has for `matrixAutoUpdate`. `object.layers` is a Layers whose `mask` is an accessor.
4. **Late changes with no signal give a wrong answer**, not a fallback: adding `boundingSphere` to a plain Mesh,
   reassigning `intersectsFrustum` on an instance, or shadowing one of the six properties, after the order was
   built and with no add/remove anywhere since. Also `children` edited directly below the root (inherited from the
   seam; the root's own array is checked).
5. **LOD.update is hoisted** in front of the walk. Identical for three's LOD; an override that depends on being
   interleaved with other objects' processing would differ.
6. **Any add/remove anywhere rebuilds every scene's order** (global topoVersion): about 12 ms at 50k. Still ahead
   of stock in the churn row, but only 1.2×.
7. **Unique geometry and material per mesh is parity or slightly behind** (table). A most-significant-first sort
   and a cheaper sync would help; not done.
8. **Geometry/material churn faster than GC** exhausts the slot tables; affected objects take the stock route
   until a rebuild after finalizers run. First seen as a benchmark artefact.
9. **A scene's cache holds strong references** to its objects, geometries and materials until the next rebuild.
10. The differential cannot see `renderItem.z` with sortObjects=false (stock leaves a stale value there, I write 0).
11. The scratchpad is shared between sibling agents; a log of mine was overwritten mid-run.

## Proposals for SEAM.md / the seam branch

- slab.js: adopt `organAlloc(bytes)`, export the memory and a `topologyVersion()` getter; decide the organ budget.
- One order builder for all organs (slot, subtree end, parent position, object array), instead of one walk each.
- Matrix organ: write a world bounding sphere (center + radius, 32 bytes) when it writes a world matrix; halves
  the cull walk and removes the sqrt question from this organ.
- Decide the sqrt policy for the kernel (hazard 2).
- A `slab.crossings` counter and a shared `__3RS.off` reader; trunk has neither.
- Box note: Chrome is `/usr/bin/google-chrome` here, `/opt/pw-browsers` does not exist.

---

# Adoption (seam round)

2026-12-19 evening, hearth, Chrome 156 headless. Head `545358d` plus this report, merged with trunk `fe575eb`
(seam, gate, raycast, geom, anim, batched, seam2 a, b, c1). Trunk moved five times while I worked; I merged
each time, so the branch merges into trunk with no conflict as of `fe575eb`. Sections above describe the
branch before the seam; where they disagree with this one, this one holds (hazards 1, 2 and 8 are gone, the
unit numbers are replaced).

## What changed

- **slab.js**: my edits are dropped, trunk's file is taken whole. `cull.js` exports the same names as before.
  One signature changed: `cullInit( object, slotHandle )` and `layersView( object )`.
- **Columns, nothing sized by MAX_NODES.** Per-object state is one seam column, `cull`, 32 bytes per slot
  (renderOrder f64, layers mask i32, object id u32, geometry record address u32, material record address u32,
  flags u8, kind u8). The geometry and material slot tables are gone: each geometry (40 bytes) and material
  (16 bytes) gets one `slab.mallocFor` record, and the object's record holds its address. Each scene's cached
  order is a `mallocFor` block of its own. Scratch and output are one `slab.malloc` block, 84 bytes per position
  of the largest order seen. Memory use now follows the scene: about 6 MB at 50k objects (by arithmetic, not measured), where the old
  layout would have reserved 704 MB at the new MAX_NODES.
- **No cached typed arrays.** Accessors use the seam's live bindings (`MEM_U8` ...); per-render code fetches
  `slab.F64` etc. after its last allocation and re-fetches when `slab.generation` moves across a call into
  three's own code. No statement of the form `U32[ i ] = slab.alloc( n )`.
- **`crate::exact::sqrt`**: the guard band and the "too close to call" verdict are deleted. The frustum test is
  now a transcription of `Sphere.applyMatrix4` + `Frustum.intersectsSphere`. Escapes in the full differential
  fell from 466,698 to 453,296.
- **World matrices**: the kernel reads `crate::world( slot )`; `cull.js` uses `worldOf( object )` in its copy of
  the per-object stock path. No `obj.matrixWorld` read is left in the organ.
- **Handed-out matrices.** A world Matrix4 that user code holds can be written by hand after the seam's pass
  (from `scene.onBeforeRender`, from an `updateMatrixWorld` override, or with `scene.matrixWorldAutoUpdate` off),
  and stock renders with what it holds. Before each kernel call the glue compares every handed-out world matrix
  of a fast object with the slab, and one that differs goes to stock JS for that render. Covered by four new
  `hand` scenarios; with the check disabled, three of them fail.
- **Objects born with the matrix organ off** have no slot. The accessors give them the plain own property stock
  has, and a scene that contains one takes the stock path. Two new `stockborn` scenarios.
- **Out of memory**: a failed allocation sends the object, or the scene, to the stock path.
- **Dirty tracking**: the organ writes nothing the matrix update depends on, so it calls no mark function. The
  three "this scene must go stock" invalidations use `treeChanged( object )`.
- **Outside the organ, five one-line edits in `WebGLRenderer.js`**: `object.matrixWorld` became
  `worldOf( object )` in `projectObject` (2), `renderObject`, `renderBufferDirect` and `setProgram`. Without
  them every drawn object is handed out on the first frame. Trunk's sweep had not touched that file. GL call
  trace is identical. Revert them if the draw organ wants those lines.

## Grades

| check | result |
|---|---|
| unit, `UnitTests.html` | 1982 pass, 0 fail, 1 todo; same with `off: ['cull']` and `off: true` |
| unit, `UnitTestsAddons.html` | 145 pass, 0 fail; same with both switches |
| differential, full, against trunk | 105 scenarios, 981,548 draw items, 0 mismatches |
| differential, `odd` (16 scenarios now), against trunk and against stock r187 | 26,475 draw items, 0 mismatches each |
| differential, `quick`, against stock r187 | 39 scenarios, 120,566 draw items, 0 mismatches |
| gate scenario `cull` (`3rs/diff/cull.scenario.mjs`) | 824,304 numbers, 0 mismatches, 3 runs |

The unit runs and the full differential were made one merge earlier (`fb7b758`, trunk `f2e2bdc`). On the final
tree I reran `odd`, `quick` and the gate, which runs both unit suites.

Gate, `node 3rs/gate/run.mjs --quick --base trunk`, head `545358d`, base `fe575eb`, exit 0:

    PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
      tests: +0 −0
      speed: not measured (--quick)
      render: GL call trace equality: pass
    unit tests     PASS  +0 −0  (core 1982 / 0 / 1, addons 145 / 0 / 0, base the same)
    oracle         PASS  4985 cases × 3 configurations, all bit-exact
    differential   PASS  7 scenarios, 438,711,424 cases, 0 mismatches (cull: 824,304)
    GL call trace  PASS  20/20 call streams identical to base (54,363 GL calls)
    deviations     PASS  no file under test/ differs from base
    size           PASS  kernel.wasm 80,880 B (+5,253); three.core.js + three.module.js +38,531 B

## Speed after adoption

Same method as above (visibility + sort phase, median of 5 interleaved rounds of 80 frames, JIT warm), against
**stock r187** (`7e89746`), measured at `fb7b758`. Load average 3 to 6 from other agents; treat single cells as
±20%. Not re-measured after the last merge (seam2 b, c1); the node micro-benchmark did not move across it.

| scene | objects | in frustum | stock ms | cull ms | speed-up |
|---|---|---|---|---|---|
| shared | 1,000 | 10% | 0.130 | 0.040 | 3.3× |
| shared | 1,000 | 50% | 0.205 | 0.130 | 1.6× |
| shared | 1,000 | 100% | 0.365 | 0.140 | 2.6× |
| shared | 10,000 | 10% | 1.835 | 0.460 | 4.0× |
| shared | 10,000 | 50% | 3.745 | 1.305 | 2.9× |
| shared | 10,000 | 100% | 5.435 | 1.295 | 4.2× |
| shared | 50,000 | 10% | 8.620 | 3.095 | 2.8× |
| shared | 50,000 | 50% | 19.520 | 4.800 | 4.1× |
| shared | 50,000 | 100% | 31.180 | 7.540 | 4.1× |
| unique geometry + material | 50,000 | 10% | 11.955 | 11.520 | 1.0× |
| unique geometry + material | 50,000 | 50% | 21.220 | 23.625 | 0.90× |
| unique geometry + material | 50,000 | 100% | 32.330 | 42.895 | 0.75× |
| groups of 10 | 50,000 | 10% | 11.610 | 2.760 | 4.2× |
| groups of 10 | 50,000 | 100% | 39.320 | 7.450 | 5.3× |
| sortObjects = false | 50,000 | 10% | 7.290 | 2.205 | 3.3× |
| sortObjects = false | 50,000 | 100% | 11.070 | 3.790 | 2.9× |
| every `matrixWorld` read by user code | 50,000 | 10% | 9.155 | 7.485 | 1.2× |
| every `matrixWorld` read by user code | 50,000 | 100% | 37.455 | 11.725 | 3.2× |
| one add + remove per frame | 50,000 | 50% | 20.820 | 18.150 | 1.15× |

Against trunk's own stock path (same phase, trunk `23dfdf0`, one merge earlier still) the shared rows were 2.8×
to 4.6× and the unique rows 1.1× to 1.4×; data in `3rs/bench/cull/results-speed-vs-trunk.json`.

Reading it:
- Shared scenes are where they were before the seam (2.8× to 4.8× then, on the same box under similar load).
- **Handed-out matrices cost about 90 ns per object per render** (4.5 ms at 50k, memory-bound: one scattered
  JS array and one slab record each). With every matrix handed out and 10% in the frustum that leaves 1.2×.
  Any three read site that still says `obj.matrixWorld` for scene objects puts a scene on those rows.
  `WebGLShadowMap` is one; `organ/shadow` should take it.
- Unique geometry and material per mesh is still parity at best, and behind at 100% in this run (0.75×; the run
  against trunk had 1.1×). The per-geometry and per-material sync is 4.5 ms at 50k.
- The kernel's walk got no faster: the world matrix now sits inside a 336-byte record instead of a dense
  128-byte array, which offsets what the exact sqrt saved.

Crossings: still 1 `cull_run` per render, 0 when the scene goes stock. Counted in `slab.crossings` as well.

## Seam API: missing or awkward

Fixed on trunk while I was working (seam2), so listed only for the record: `mallocFor` + `free` could free a
block twice after reuse; signed address arithmetic; no live bindings other than `FLAG_BYTES`; no name for the
handed-out bit.

Still open:
1. **No way to learn that a handed-out matrix was written.** This is the 90 ns above. The seam compares the same
   matrices on its own pass moments earlier. Either the contract says a hand-write between the renderer's
   `updateMatrixWorld` and the cull is not honoured (then the check can be skipped when that pass just ran and
   no user hook or override ran since), or the seam exposes its handed-out list so organs do not keep a second.
2. `isHandedOut( object )` needs the object. A per-render scan wants the byte address; I read
   `flags address + 1` directly, which is the seam's private layout.
3. `registerObject3D` is exported by both `slab.js` and `cull.js`. Object3D.js imports mine under an alias.
4. Gate adapter: both sides share one page, so three's id counters and module-level resources (the one Sprite
   geometry) differ between sides. A scenario that records ids has to normalise them; worth a line in `gate.mjs`.
5. `gate-check.mjs` and `run.mjs` default to `Three.Core.js`; a renderer organ must pass `entry: 'src/Three.js'`.
6. Trunk's reference tree changed under running measurements. A tag per fusion step would let an organ say
   exactly what it was graded against.

Not used yet, landed on trunk in seam2 (b) after my port: the shared order (`orderOf`), per-root invalidation
and the world-sphere column. They are what I asked for in the first report. Using them would remove my own
walk (the 12 ms rebuild in the churn row) and the world-matrix read (about half the kernel's walk). Next step
for this organ; not started.

## Files touched in three's tree, against trunk `fe575eb`

`src/wasm/cull.js` new, 860 lines; `3rs/kernel/src/cull.rs` new, 468 lines; `lib.rs` +1; `Object3D.js` +19 −1;
`Mesh.js`, `Line.js`, `Points.js` +11 each; `WebGLRenderer.js` +12 −7 (the cull call,
the sort condition, five `worldOf` reads); `WebGLRenderLists.js` +45 (`pushItem`, SCAFFOLD);
`kernel.wasm.js` regenerated. Nothing under `test/`. New for the gate: `3rs/diff/cull.scenario.mjs`,
`3rs/diff/scenarios/cull-lists.js`.
