# Organ `geom`: bulk geometry processing

Branch `organ/geom` (cut from trunk a9cb78b), 2026-12-19. Kernel `3rs/kernel/src/geom.rs` (987 lines, 16 exports, all `geom_*`), glue `src/wasm/geom.js` (1018 lines).
Measured on the Mac bed, Chrome 159.0.8154.108 headless, machine shared with other agents (load up to ~19; medians throughout).
Raw results and every table in full: `3rs/reports/geom-data/` (`tables.md` is the generated set). Rerun commands: `3rs/LAB_NOTES-geom.md`.

All four stages are across: bounds; vertex normals, normalize, attribute transforms, tangents; toNonIndexed, mergeVertices, mergeGeometries (index merge), toTrianglesDrawMode; and generators for Plane, Box and Sphere.

## Gates

| gate | result |
|---|---|
| three unit suite | 1978 pass / 4 fail / 1 todo of 1983: identical to trunk. The 4 are trunk's own (`Object3D` translateOnAxis, updateMatrix, updateMatrixWorld, updateWorldMatrix). No test changed, none added to `TEST-DEVIATIONS.md`. |
| unit suite, arena mode | 1978 / 4 / 1, identical |
| addons unit suite | 144 pass / 1 fail, identical to trunk (LightMapper "Uses current world transforms", fails on trunk) |
| addons suite with `alwaysWasm` forced | 144 / 1, identical |
| oracle replay | geometry: 94 cases, 0 mismatches. All areas: 4985 cases, 0 mismatches. Arena mode: 94 / 0. (Node, hearth) |
| differential vs stock, Chrome, sizes 3 / 1k / 70k | 1318 cases, 0 failed, max abs diff 0 (bit compare), NaN payload differences 0 |
| same, arena mode | 1318 cases, 0 failed |
| same, 1M and 5M vertices | 352 cases, 0 failed (12.3 GB copied in, 7.6 GB out) |
| addresses above 2^31 (Node, 3 GB arena prefilled to 2.1 GB) | 1318 cases, 0 failed |

The differential (`3rs/geom-test/diff.js`) builds seeded random geometries (indexed u16 / u32 and not, degenerate triangles, NaN and infinities, -0, interleaved, normalized, non-Float32, groups, morphs, aliased arrays), runs each operation with the organ off (`__3RS.off`) and on, and compares every attribute, index, group, bounding volume and return value by bits. NaN compares equal to NaN and payload differences are counted separately: 0 in Chrome on arm64; 224 to 315 in Node on x86 hearth, where the raw bits of a NaN produced by arithmetic differ between JIT code and wasm. Nothing in three can observe a NaN payload.
A deliberately wrong kernel (divide instead of multiply by the reciprocal, reassociated applyMatrix4) is caught on transforms and tangents. It is not caught on normalize, where a 1-ulp f64 change almost never survives the f32 store; that is true of three too, not a hole in the test.

## Speed: stock / organ, ms, default (copy) mode

One fresh page per operation, JIT warm, median. Stock is its best case (see "stock moves" below). Copy costs are inside the organ numbers.

| operation | 10k stock | 10k organ | x | 1M stock | 1M organ | x | 5M stock | 5M organ | x | crossings |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 0.050 | 0.019 | 2.6 | 4.90 | 1.88 | 2.6 | 24.5 | 9.40 | 2.6 | 1 |
| computeBoundingSphere | 0.079 | 0.029 | 2.7 | 7.90 | 2.88 | 2.7 | 39.5 | 14.4 | 2.7 | 1 |
| computeVertexNormals (indexed) | 1.30 | 0.183 | 7.1 | 131 | 18.8 | 7.0 | 661 | 105 | 6.3 | 1 |
| computeVertexNormals (non-indexed) | 0.125 | 0.043 | 2.9 | 12.4 | 4.30 | 2.9 | 61.9 | 26.5 | 2.3 | 1 |
| normalizeNormals | 0.055 | 0.026 | 2.2 | 5.65 | 2.52 | 2.2 | 28.1 | 12.9 | 2.2 | 1 |
| attribute.applyMatrix4 | 0.076 | 0.035 | 2.2 | 7.70 | 3.40 | 2.3 | 38.5 | 17.0 | 2.3 | 1 |
| attribute.applyNormalMatrix | 0.087 | 0.037 | 2.4 | 8.80 | 3.70 | 2.4 | 44.2 | 18.4 | 2.4 | 1 |
| attribute.transformDirection | 0.088 | 0.037 | 2.4 | 8.90 | 3.73 | 2.4 | 44.2 | 18.4 | 2.4 | 1 |
| geometry.applyMatrix4 (position + normal, bounds) | 0.300 | 0.120 | 2.5 | 31.0 | 12.0 | 2.6 | 155 | 59.0 | 2.6 | 4 |
| computeTangents | 1.98 | 0.309 | 6.4 | 239 | 38.0 | 6.3 | 1251 | 189 | 6.6 | 1 |
| toNonIndexed | 0.132 | 0.050 | 2.6 | 14.9 | 5.55 | 2.7 | 81.5 | 31.7 | 2.6 | 4 |
| mergeVertices | 3.87 | 0.542 | 7.1 | 432 | 63.4 | 6.8 | 2357 | 396 | 5.9 | 5 |
| mergeGeometries | 0.276 | 0.107 | 2.6 | 25.9 | 8.50 | 3.0 | 135 | 47.7 | 2.8 | 1 |
| toTrianglesDrawMode (strip) | 0.123 | 0.042 | 3.0 | 12.7 | 3.70 | 3.4 | 75.1 | 21.4 | 3.5 | 1 |
| new PlaneGeometry | 0.369 | 0.065 | 5.7 | 32.3 | 7.50 | 4.3 | 191 | 48.6 | 3.9 | 1 |
| new BoxGeometry | 0.836 | 0.055 | 15.2 | 89.3 | 7.15 | 12.5 | 475 | 49.8 | 9.5 | 1 |
| new SphereGeometry | 0.660 | 0.071 | 9.3 | 58.4 | 8.30 | 7.0 | 324 | 54.7 | 5.9 | 1 |

**Crossings** are per operation per geometry, independent of vertex count (this organ has no per-frame phase). One per operation; toNonIndexed and geometry.applyMatrix4 cross once per attribute (the benchmark has 4), mergeVertices once for the hash and once per attribute gather (5). Counted in `geomStats.crossings`.

**Stock moves with JIT state, the organ does not.** With every operation warmed in one page, stock's accessor loops (`getX`, `fromBufferAttribute`) ran 4 to 9 times slower on the first full run (computeBoundingBox 45.7 ms at 1M against 4.9 fresh), which made the first table read 10 to 25x. That did not reproduce in the final shared-page run (5.25 ms) and I did not find the cause. A separate effect does reproduce: stock computeBoundingBox at 5M takes 108 to 111 ms when 10k and 1M ran earlier in the same page and 24.5 to 27.4 ms alone. The organ is 9.1 to 9.4 ms in all of them. The table above takes stock's best; a real application with many geometry kinds in one page will often see stock slower than this. Table in `geom-data/tables.md`.

## The data question: copy per operation, or an arena

Both are built. **Copy mode** (default): inputs are copied into a private wasm memory, the kernel runs, results are copied out. **Arena mode** (`__3RS.geomArenaMB = N`): a fixed wasm memory with a JS free-list; the typed `BufferAttribute` constructors (`Float32BufferAttribute` and friends) and every array the organ makes are views into it from birth, so the kernel works in place. A user's own array still goes by copy.

Copies in isolation: 60 MB (5M vertices x 3 floats) in 1.30 ms, out 1.26 ms. Against 9.4 ms for the cheapest kernel loop over that data and 24.5 ms for stock, the copy is not what the operation costs. A JS loop over a wasm-backed array runs at the same speed as over a heap array (14.1 / 14.2 ms read, 16.3 / 16.3 write at 5M), so arena arrays do not slow the JS that stays.

Organ ms at 5M vertices:

| operation | stock | copy, scratch released (default) | copy, scratch kept | arena |
|---|---:|---:|---:|---:|
| computeBoundingBox | 24.5 | 9.40 | 9.45 | 7.90 |
| normalizeNormals | 28.1 | 12.9 | 12.9 | 10.2 |
| attribute.applyMatrix4 | 38.5 | 17.0 | 17.1 | 14.4 |
| computeVertexNormals (indexed) | 661 | 105 | 93.5 | 88.0 |
| computeTangents | 1251 | 189 | 158 | 150 |
| mergeVertices | 2357 | 396 | 389 | 353 |
| mergeGeometries | 135 | 47.7 | 40.3 | 35.2 |
| toNonIndexed | 81.5 | 31.7 | 27.5 | 13.1 |
| new PlaneGeometry | 191 | 48.6 | 34.8 | 11.0 |
| new BoxGeometry | 475 | 49.8 | 35.7 | 11.5 |
| new SphereGeometry | 324 | 54.7 | 39.9 | 15.9 |

**Crossover** (smallest vertex count where the organ beats stock, sizes 12 to 12288 doubling, fresh page):

| | copy mode | arena mode |
|---|---|---|
| wins from 12 | computeVertexNormals (both), computeTangents, mergeVertices, toTrianglesDrawMode, Box, Sphere | the same, plus toNonIndexed and Plane; less mergeVertices |
| 24 | computeBoundingSphere | sphere, normalize, applyNormalMatrix, transformDirection, geometry.applyMatrix4 |
| 48 | computeBoundingBox, applyNormalMatrix, transformDirection, geometry.applyMatrix4, mergeGeometries, Plane | bbox, attribute.applyMatrix4, mergeGeometries |
| 96 | normalizeNormals, attribute.applyMatrix4 | |
| 192 | toNonIndexed | mergeVertices (organ spikes to 25 to 50 us at 48 to 192 vertices; allocator suspected, not diagnosed) |

A crossing costs about 0.15 to 0.25 us in copy mode and 0.09 to 0.15 in arena mode; that fixed cost is the whole crossover story. Below its threshold each operation stays on stock JS (`MIN` in `geom.js`: bounds 64, normals 12, apply 96, tangents 12, gather 256, index 192, triMode 16, mergeVertices 64, generators 24); `alwaysWasm` sets them to 0.

**Recommendation: keep copy mode as the default; do not make the arena the default; do make kernel-born outputs arena-born once the seam owns memory.**
- For in-place operations on existing data the arena buys 7 to 20% (bbox 9.40 to 7.90, tangents 189 to 150 with most of that coming from simply keeping the scratch). Copy mode already wins everywhere from 12 to 192 vertices up. That margin does not pay for the hazards below.
- Where the arena is worth real money is arrays the kernel creates: generators 3.1 to 4.4x faster than copy mode (Plane 48.6 to 11.0, Box 49.8 to 11.5, Sphere 54.7 to 15.9) and toNonIndexed 2.4x (31.7 to 13.1). There the cost in copy mode is allocating and zero-filling a fresh JS array and then filling it again, not the memcpy.
- A cheap middle step that needs no arena: raise `geomKeepMB` (scratch kept instead of released above 64 MB) for load phases; it gets 10 to 30% at 5M and costs held memory.
- Arena hazards, all real and all visible to users: `attribute.array.buffer` is the whole wasm memory, so `postMessage` transfer, `structuredClone`, `new Float32Array(a.buffer)` and anything keyed on the buffer behave differently; a `subarray` kept after its parent is collected reads freed (reused) memory, because the finalizer frees by parent; the reservation is fixed (wasm memory cannot grow under live views) and exhaustion falls back to heap arrays silently; finalizers run late, so churn fragments; the memory never shrinks. Resizable-buffer views (`toResizableBuffer`, present in Chrome 159, views survive grow) would lift the fixed size but read 1.7x slower in one indicative measurement (2.83 against 4.70 ms).

## Columns added
None. This organ has no per-object state in the slab.

## three files touched

| file | + | - | what |
|---|---:|---:|---|
| `src/core/BufferGeometry.js` | 52 | 4 | computeBoundingSphere early path, computeVertexNormals, normalizeNormals, computeTangents, toNonIndexed gather |
| `src/core/BufferAttribute.js` | 14 | 3 | routing line in applyMatrix3 / applyMatrix4 / applyNormalMatrix / transformDirection; typed constructors adopt organ arrays (arena-born when the arena is on); `geomBind` |
| `src/math/Box3.js` | 3 | 0 | setFromBufferAttribute |
| `src/geometries/BoxGeometry.js` | 26 | 1 | kernel build, early return |
| `src/geometries/PlaneGeometry.js` | 15 | 1 | same |
| `src/geometries/SphereGeometry.js` | 15 | 1 | same |
| `examples/jsm/utils/BufferGeometryUtils.js` | 96 | 3 | mergeGeometries index merge, mergeVertices, toTrianglesDrawMode |
| `3rs/kernel/src/lib.rs` | 2 | 0 | `mod geom;` |

Every stock loop is still in place below its routing line.

## What stays on the JS path, and why

- **Per attribute, decided at call time** (falls through to the unchanged stock code): interleaved attributes; `normalized` attributes; anything that is not a plain `Float32Array` position / normal / uv (Float16, integer, Float64); an attribute or index whose accessors were overridden on the instance or subclass; counts that disagree with the array length; an index that is not Uint16 / Uint32, or holds an out-of-range value (the kernel checks and returns "stock"; stock's behaviour on those reads `undefined`); a count not a multiple of 3 where three's loop would read past the end; an output array that overlaps an input; anything below the size thresholds.
- **mergeAttributes** (attribute concatenation inside mergeGeometries): it is `TypedArray.set`, already a memcpy. Only the index merge and offset is in the kernel.
- **The morph loop of computeBoundingBox / computeBoundingSphere**: the shell stays in JS, each morph attribute's bounds go through the kernel.
- **mergeVertices' bookkeeping**: clone, attribute naming, morph handling; the hash and the gathers are in the kernel. Same merge result as stock (differential compares indices and attributes); no strings are built.
- **18 of the 21 generators.** Plane, Box and Sphere are done. Not attempted: the rest (Cylinder, Torus, Lathe, Extrude, Shape, Tube, the polyhedra and so on); several lean on Curve, Shape and Earcut, which are organs of their own.
- **The rest of BufferGeometryUtils** (computeMikkTSpaceTangents, interleaveAttributes, estimateBytesUsed, toCreasedNormals, mergeGroups, deinterleave): not attempted.
- **Trig in the generators**: stays in JS as 1-D tables (one `Math.sin` / `Math.cos` per row and column), the kernel does the 2-D fill. Consistent with the trunk lesson.

## Hazards

1. **Stock's speed is not a constant** (above). Any stock-versus-organ ratio for an accessor loop needs its JIT state stated.
2. **Prototype patching is not honoured.** The kernel does not call `Vector3.prototype.applyMatrix4`, `Box3.prototype.expandByPoint` and the like; an application that monkey-patches those sees stock ignore the patch on the kernel path. Overridden accessors on the attribute itself are detected and routed to stock.
3. **Attribute `id`**: in toTrianglesDrawMode's non-indexed path the organ creates one BufferAttribute fewer than stock, so later attribute ids are lower by one. Not observable through three's own code; the differential does not compare ids.
4. **Addresses above 2^31.** `p >> 2` goes negative; this threw `RangeError: offset is out of bounds` in arena mergeGeometries at 5M. Every shift in the glue is now `>>>`, u32 returns get `>>> 0`, sizes are rounded without bitwise operators, and there is a high-address test. Worth a line in the contract: slab.js and every organ will meet this once memory passes 2 GB.
5. **`sqrt`.** `core::f64::math::sqrt` and `core::arch::wasm32::f64_sqrt` are unstable on the installed rustc (1.100.1). I declare `extern "C" { fn sqrt(f64) -> f64; }`; the built module has no `env.sqrt` import. Per the trunk lesson this links compiler-builtins rather than importing; for sqrt that is safe, because IEEE sqrt is correctly rounded in every conforming implementation, and the differential confirms it. It would not be safe for any other libm name.
6. **Second instance, second memory.** The organ instantiates the kernel module a second time for a private, growable memory, because slab.js fixes its memory so its views never detach. Scratch above `geomKeepMB` is released by re-instantiating. Marked SCAFFOLD (`geom.js:52`): remove when the seam owns one memory plan for all organs.
7. **Addons reach the organ through `globalThis[Symbol.for('3rs.geom')]`**, since `examples/jsm` imports the `three` bare specifier and cannot import `src/wasm/geom.js` by path in every build layout. A second copy of three on the page would overwrite it.
8. **`geomAdopt`**: a WeakSet of organ-made arrays lets the typed BufferAttribute constructors take them without the copy `new Float32Array(array)` would make. Stock always copies there; the result is the same bytes in a different object, and the generator's local array is not otherwise reachable.
9. **NaN payloads** differ between x86 JIT and wasm (above). Any future bit-exact gate on x86 must treat NaN as one value.

## Proposed changes to SEAM.md

- §4 says an organ is a whole per-frame phase with O(1) crossings per frame. Load-time organs need their own wording: one crossing per operation per geometry (per attribute where the operation is per attribute), independent of vertex count.
- State the memory plan: slab memory never grows; where an organ's scratch and bulk outputs live; whether a shared arena exists. This organ's arena and the batched organ's needs should be decided once, in the seam.
- A shared `organOn(name)` helper for the `__3RS.off` / `alwaysWasm` test, and `slab.crossings` actually present on trunk (the contract names it; trunk has no such counter, so I count in `geomStats`).
- `test/unit/UnitTestsAddons.html` does not set `alwaysWasm` the way `UnitTests.html` does; I ran it both ways by a temporary edit. It should have the line.
- Add to "found the hard way": addresses above 2^31 need `>>>`; `extern "C" fn sqrt` is the one libm name that is safe to link; x86 NaN payloads; stock's JIT-state variance when benchmarking; `.mjs` is served as `application/octet-stream` by `utils/server.js`, so browser test modules must be `.js`.

## Not measured

- Firefox, Safari, any machine but the Mac bed; Chrome with a GPU process doing real work.
- Memory high-water marks and GC pressure in either mode; arena fragmentation under churn; finalizer latency.
- Real assets (a glTF load end to end). All speed numbers are synthetic geometries.
- Interleaved and normalized inputs are tested for correctness (they go to stock) but have no speed row, since the speed is stock's.
- The first-run 4 to 9x stock slowdown: observed once, cause not found.
- The arena-mode mergeVertices spike at 48 to 192 vertices: observed, cause not diagnosed.
- Resizable-buffer views: one indicative read-loop number only.
- Power, thermal state and other agents' load on the bed were not controlled.
