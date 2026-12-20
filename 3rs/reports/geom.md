# Organ `geom`: bulk geometry processing

Branch `organ/geom` (cut from trunk a9cb78b), 2026-12-19. Kernel `3rs/kernel/src/geom.rs` (987 lines, 16 exports, all `geom_*`), glue `src/wasm/geom.js` (1018 lines).
Measured on the Mac bed, Chrome 159.0.8154.108 headless, machine shared with other agents (load up to ~19; medians throughout).
Raw results and every table in full: `3rs/reports/geom-data/` (`tables.md` is the generated set). Rerun commands: `3rs/LAB_NOTES-geom.md`.

**Read the "Adoption" section at the end first: it is the current state (after the seam landed). Sections before it describe the organ as first built, with its own kernel instance and memory, and their speed numbers predate the simd128 build.**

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

## Adoption (seam on trunk, 770f938)

2026-12-19, after `git merge trunk`. Head of `organ/geom` is the commit that adds this section. Mac bed, Chrome 159.0.8154.108, load 6 to 24 from other agents. Raw results: `3rs/reports/geom-data/adopt/`.

### What changed

- **One kernel instance, one memory.** The second instance and the private memory are gone. `src/wasm/geom.js` (914 lines, was 1018) takes `slab.kernel` and gets scratch from `slab.malloc` / `slab.free`: small requests are bumped out of one 256 kB block the organ keeps, anything larger is its own block, freed when the operation ends.
- **No cached views.** The organ re-reads `slab.U8 / U32 / F64 / buffer` at every entry point and after every allocation of its own, and keeps none across calls.
- **`crate::exact::{sqrt, trunc}`** replace my `extern "C" sqrt` and hand-written trunc. **`crate::host::{js_cos, js_sin}`**: the sphere generator's trigonometry moved from JS tables into the kernel (one host call per row, two per column, still one crossing).
- **Crossings** are added to `slab.crossings` as well as `geomStats.crossings`.
- **Addon hook.** `globalThis[Symbol.for('3rs.geom')]` is gone. The hook is a non-enumerable symbol property on `BufferAttribute.prototype`; BufferGeometryUtils reads it from the `BufferAttribute` it imports. Two copies of three on a page each keep their own organ, and a geometry from the other copy fails the accessor identity checks and takes the stock path. Not tested with two real copies.
- **Arena mode** is opt-in as ruled: `__3RS.geomArena = true`, and it only switches on when the seam runs with `growth: 'fixed'` or `'resizable'`, because an attribute's array cannot be a view that the default growth mode detaches. In the default mode the flag warns once and is ignored. `geomArenaMB` and `geomKeepMB` no longer exist.
- **Gate scenario**: `3rs/diff/geom.scenario.mjs` (through `gate.mjs`) and `3rs/diff/scenarios/geom-ops.js`, which reuses the cases and builders of `3rs/geom-test/diff.js` at sizes 3 / 1k / 20k plus the generator cases, 2 seeds.

### Gates

| gate | result |
|---|---|
| three unit suite (Mac) | 1982 pass / 0 fail / 1 todo, as expected |
| addons (Mac) | 145 / 0 |
| both suites with `alwaysWasm` (`3rs/diff/unit.mjs`) | 1982 / 0 and 145 / 0 |
| both suites in arena mode (`alwaysWasm`, `geomArena`, `growth: 'fixed'`) | 1982 / 0 and 145 / 0 |
| oracle, hearth (x86) | 4985 cases, 0 mismatches; geometry 94 / 0; arena mode 94 / 0 |
| oracle, Mac (arm64) | geometry 94 / 0. All areas: 16 mismatches of 4985, the same 16 with geom off, none in a geometry file and none through the geom kernel (Matrix3.setUvTransform, Euler, Quaternion.setFromEuler, MathUtils, SceneGraph, Object3D). See "found" below. |
| differential, Chrome, copy mode, 3 / 1k / 70k | 1318 cases, 0 failed, NaN payload differences 0 |
| differential, arena mode | 1318 cases, 0 failed, NaN payload differences 2 |
| differential, 1M and 5M | 352 cases, 0 failed |
| addresses above 2^31 (Node, hearth, 2.1 GB of the shared memory held first) | copy mode 1318 / 0; arena mode 1318 / 0 |
| gate scenario standalone (Mac) | 2 runs bit-exact, 139,296,080 numbers each |

Gate on hearth, `PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome node 3rs/gate/run.mjs --quick --base trunk` (with `GATE_PORT=8322`; Chrome 156.0.8078.79, run on the working tree just before the commit):

```
deviations: PASS  no file under test/ differs from base
oracle: PASS  4985 cases × 3 configurations, all bit-exact
size: PASS  kernel.wasm 30,985 B (+24,624); three.core.js + three.module.js +70,582 B
unit: PASS  +0 −0
diff: PASS  2 scenarios, 314551789 cases, 0 mismatches, max abs diff 0
trace: PASS  20/20 call streams identical to base (7 scenes × 6 frames, 13 examples, 54,363 GL calls)
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
  tests: +0 −0
  speed: not measured (--quick)
  render: GL call trace equality: pass
```

Differential rows: `geom` 278,592,152 cases, 0 mismatches, 2 runs bit-exact; `matrix` 35,959,637, 0, 12 runs bit-exact.

### Speed after adoption: stock / organ, ms, copy mode (default)

One fresh page per operation, medians, copies and the seam's malloc / free included.

| operation | 10k stock | 10k organ | x | 1M stock | 1M organ | x | 5M stock | 5M organ | x | crossings |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 0.051 | 0.010 | 5.1 | 5.65 | 1.03 | 5.5 | 28.1 | 5.30 | 5.3 | 1 |
| computeBoundingSphere | 0.087 | 0.019 | 4.7 | 8.85 | 1.90 | 4.7 | 44.3 | 9.75 | 4.5 | 1 |
| computeVertexNormals (indexed) | 1.33 | 0.208 | 6.4 | 136 | 22.3 | 6.1 | 667 | 115 | 5.8 | 1 |
| computeVertexNormals (non-indexed) | 0.125 | 0.049 | 2.5 | 12.5 | 5.05 | 2.5 | 63.1 | 23.9 | 2.6 | 1 |
| normalizeNormals | 0.057 | 0.027 | 2.1 | 5.65 | 2.75 | 2.1 | 28.7 | 13.7 | 2.1 | 1 |
| attribute.applyMatrix4 | 0.078 | 0.037 | 2.1 | 7.90 | 3.90 | 2.0 | 39.3 | 19.1 | 2.1 | 1 |
| attribute.applyNormalMatrix | 0.088 | 0.038 | 2.3 | 8.95 | 3.97 | 2.3 | 44.7 | 19.6 | 2.3 | 1 |
| attribute.transformDirection | 0.088 | 0.044 | 2.0 | 8.95 | 4.57 | 2.0 | 44.8 | 22.2 | 2.0 | 1 |
| geometry.applyMatrix4 (position + normal, bounds) | 0.303 | 0.108 | 2.8 | 36.2 | 10.9 | 3.3 | 168 | 55.1 | 3.0 | 4 |
| computeTangents | 2.06 | 0.245 | 8.4 | 246 | 26.0 | 9.5 | 1265 | 127 | 9.9 | 1 |
| toNonIndexed | 0.161 | 0.049 | 3.3 | 16.1 | 5.65 | 2.8 | 83.1 | 28.4 | 2.9 | 4 |
| mergeVertices | 4.20 | 0.471 | 8.9 | 459 | 57.0 | 8.1 | 2514 | 339 | 7.4 | 5 |
| mergeGeometries | 0.303 | 0.088 | 3.4 | 27.4 | 6.35 | 4.3 | 147 | 30.1 | 4.9 | 1 |
| toTrianglesDrawMode (strip) | 0.135 | 0.029 | 4.7 | 13.1 | 2.55 | 5.1 | 68.6 | 12.2 | 5.6 | 1 |
| new PlaneGeometry | 0.392 | 0.064 | 6.2 | 34.9 | 8.00 | 4.4 | 208 | 38.4 | 5.4 | 1 |
| new BoxGeometry | 0.918 | 0.067 | 13.7 | 92.1 | 7.80 | 11.8 | 496 | 39.1 | 12.7 | 1 |
| new SphereGeometry | 0.729 | 0.081 | 9.0 | 60.2 | 9.40 | 6.4 | 327 | 44.1 | 7.4 | 1 |

Against the pre-adoption organ at 5M (same bed, a different hour and load, so differences under about 15% are not established):
- Faster: computeBoundingBox 9.40 to 5.30, computeBoundingSphere 14.4 to 9.75, computeTangents 189 to 127, mergeGeometries 47.7 to 30.1, toTrianglesDrawMode 21.4 to 12.2, mergeVertices 396 to 339, generators about 49 to 39. Two causes, not separated by measurement: the kernel is now built with `simd128`, and scratch is reused instead of coming from a fresh instance after every large operation.
- Slower: computeVertexNormals indexed 105 to 115, attribute.applyMatrix4 17.0 to 19.1, attribute.transformDirection 18.4 to 22.2. A likely part of it: `slab.malloc` zero-fills a reused block that this organ overwrites at once (60 MB per attribute at 5M). Not isolated.

Crossover in copy mode is unchanged or slightly better (normalizeNormals and attribute.applyMatrix4 now win from 48 vertices, Plane and geometry.applyMatrix4 from 24); thresholds left as they were. Full tables: `geom-data/adopt/tables.md`.

### Arena mode after adoption

Works, and is off by default. At 5M, in place: computeBoundingBox 3.77 ms against 5.30 in copy mode, normalizeNormals 10.2 against 13.7, computeTangents 113 against 127. Kernel-born arrays at 1M: Plane 2.80 ms against 8.00, Box 2.90 against 7.80, Sphere 4.00 against 9.40, toNonIndexed 3.83 against 5.65.

**At 5M the kernel-born cases fall back to stock** (Plane 203 ms, Box 507, Sphere 357, toNonIndexed 78): the benchmark loop fills the 3 GB fixed reservation before any finalizer runs. A typed array over wasm memory is a few bytes to V8, so dropping 280 MB of geometry creates no garbage-collection pressure and nothing is freed until some unrelated allocation triggers a collection. Reproduced in Node with a 1 GB reservation: 22 `PlaneGeometry( 1, 1, 1000, 1000 )` in a row with a timer yield between each, live arena climbs to 1252 MB, the 23rd goes to stock, the collection that follows frees 1 GB. Results stay correct throughout. This is the strongest reason so far to keep the mode opt-in: it needs either explicit `dispose()`-time frees or memory-pressure accounting before it can be a default.

### Found in the seam (reported, not fixed, except the one line noted)

1. **`crate::host::js_*` did not link.** The first use of any host import failed with `rust-lld: undefined symbol: js_cos`. The seam declares them but never calls one, so its own build passed. I added `#[link(wasm_import_module = "env")]` to the `extern "C"` block in `3rs/kernel/src/lib.rs` (one attribute, one comment line). The module now imports exactly `env.memory`, `env.js_cos`, `env.js_sin`. This is my only edit to a seam-owned file; `slab.js` is untouched.
2. **The seam has the 2^31 address bug.** With 2.1 GB of the shared memory allocated, creating 6000 objects and calling `scene.updateMatrixWorld()` throws `RangeError: offset is out of bounds` at `slab.js:974` (`U32.set( ..., c.seg.ptr >> 2 )`). The same signed shift on an address is at lines 291 and 298 (`Column.at` / `ptr`, block base read from `U32` then `>>`), 596, 643, 671, 691, 724, 849, 869 (`( f - 8 ) >> 2`), 942, 1015, 1134 (`( … - 12 ) >> 2`), 1010 and 1100. All need `>>>`. `heapAlloc`'s `( bytes + 7 ) & ~ 7` also wraps for a request of 2 GiB or more through `slab.alloc` (`malloc` is capped at 1 GiB, so it is safe there). Below 2 GB everything is correct. Repro: `slab.malloc( 700 MB )` three times, then build a scene.
3. **Memory never comes back.** The first version of this organ released a large operation's scratch by re-instantiating; in the shared memory it cannot. One mergeVertices on 5M vertices leaves several hundred MB of wasm memory allocated for the life of the page, reusable only by requests in the same 25% size class (no coalescing). For a load-time organ that is the wrong shape: the peak is at load and never again.
4. **`slab.malloc` always zero-fills a reused block.** Scratch that is about to be overwritten pays for it. A `mallocDirty` (or a flag) would remove it.
5. **1 GiB cap per block.** An attribute larger than that (about 89M vertices of xyz) goes to stock in this organ. The private memory handled up to 4 GB.
6. **Oracle fixtures are not portable across CPU architectures.** 16 of 4985 cases mismatch in Node on the Mac (arm64) with every geom path off as well as on; they are all trigonometry in stock JS paths, dumped on x86. Either the gate's oracle runs only on x86, or those classes need the `ulp` tolerance.
7. `3rs/diff/unit.mjs` does what I asked for in the first report (config from outside the page): the `alwaysWasm` line in `UnitTestsAddons.html` is no longer needed.

### Hazards that changed

- Hazard 5 (`sqrt`), 6 (second instance) and 7 (global symbol) of the first report are resolved as above. No SCAFFOLD comment remains in `geom.js`.
- New: any allocation by this organ can grow the shared memory and so replace every organ's whole-memory typed arrays. That is the seam's stated rule; it means a geometry operation in the middle of another organ's JS loop invalidates that organ's cached views.
- New: the gate page has no import map, so `geom-ops.js` loads BufferGeometryUtils by fetching its source and rewriting `from 'three'` to the tree's URL (a Blob module). If the gate later serves an import map, that can go.
- Unchanged: stock's JIT-state variance, prototype patching not honoured, attribute ids after toTrianglesDrawMode, x86 NaN payloads.

### Files touched against trunk 770f938

| file | + | - |
|---|---:|---:|
| `src/wasm/geom.js` | 914 | 0 |
| `3rs/kernel/src/geom.rs` | 1005 | 0 |
| `3rs/kernel/src/lib.rs` | 4 | 0 |
| `src/core/BufferGeometry.js` | 52 | 4 |
| `src/core/BufferAttribute.js` | 14 | 3 |
| `src/math/Box3.js` | 3 | 0 |
| `src/geometries/BoxGeometry.js` | 26 | 1 |
| `src/geometries/PlaneGeometry.js` | 15 | 1 |
| `src/geometries/SphereGeometry.js` | 15 | 1 |
| `examples/jsm/utils/BufferGeometryUtils.js` | 96 | 3 |
| `3rs/diff/geom.scenario.mjs`, `3rs/diff/scenarios/geom-ops.js` | 87 | 0 |

`src/wasm/kernel.wasm.js` is regenerated (30,985 bytes). No file under `test/` differs from trunk.

### Not measured in this round

- The gate's `--full` run (pixels, speed); the trace gate passed in `--quick`.
- Two real copies of three on one page.
- Arena mode with `growth: 'resizable'` (only `'fixed'` was run).
- Which of simd128 and scratch reuse accounts for the speed changes; the cost of the zero-fill in isolation.
- Memory high-water mark of the shared memory after a large operation, in numbers.
- The micro copy table was not rerun (it does not depend on the organ).
