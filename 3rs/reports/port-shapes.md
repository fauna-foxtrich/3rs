# Shape builders, edge extractors and path sampling in Rust (branch port/shapes, from cce2c49)

New: `3rs/kernel/src/solids.rs`, `src/wasm/solids.js` (switch name `solids`), its own wasm module `solids.wasm` in window 7
(0x230000). `shape.rs` / `shape.js` gain `CurvePath.getSpacedPoints` and one bug fix.

## Moved

| three's function | stock code lines that no longer run | how |
|---|--:|---|
| CircleGeometry | 28 | one call builds all buffers, a second narrows the index |
| RingGeometry | 39 | same |
| CylinderGeometry, ConeGeometry | 105 | same, caps and group counts included |
| LatheGeometry | 79 | same |
| TorusGeometry | 39 | same |
| TorusKnotGeometry | 60 | same |
| CapsuleGeometry | 83 | same |
| PolyhedronGeometry (Tetra, Octa, Icosa, Dodeca) | 144 | position and uv in one call; the closing `computeVertexNormals` / `normalizeNormals` stay calls on the geometry (the geom organ does them) |
| EdgesGeometry | 63 | one call finds the edges, one writes the positions |
| WireframeGeometry | 47 | same |
| CurvePath.getSpacedPoints (Path, Shape) | 8, plus getPoint, getPointAt, getUtoTmapping, getPoint of the curve per point | one call, over the arc-length tables stock has cached |

Trunk already had, for three's own curve classes: getPoints, getSpacedPoints, getLengths, computeFrenetFrames,
CurvePath.getPoints, triangulateShape, ShapePath.toShapes. The getUtoTmapping loop runs in Rust inside those.

## Not moved, and why

- `getUtoTmapping`, `getPointAt`, `getTangent` called singly: one binary search over a cached array; a crossing would first copy the array.
- `CurvePath.getPoint`, `getLength`, `getCurveLengths`: a handful of operations per curve; the lengths themselves are already in Rust.
- `ShapeUtils.area`, `isClockWise`: x0.37 to x0.48 at every size when tried (reports/shape.md); the copy costs more than the sum.
- Lone LineCurve and EllipseCurve `getPoints`: declined on trunk by measurement (reports/shape.md), unchanged.
- `ShapePath` moveTo / lineTo and friends, `Path.setFromPoints`: a few operations per call, all object creation.
- `BufferGeometry` construction, attributes, `copy`, `fromJSON`: no loop.

## Bit-exact

`3rs/diff/scenarios/solids-ops.js` (about 8,760 records, 14.3 million numbers a seed) and `solids-paths.js` (375 records) against stock,
no difference; no tolerance used. They cover seeded parameters; strings, NaN, infinities, fractions, zero and negative values
in every position; the Uint16 / Uint32 switch on both sides of a largest index of 65,534; array types, classes, attribute
order, ids, groups; the order in which a subclass sees addGroup, setAttribute and the normals calls; overridden
`setIndex`; Vector2, Vector3, Triangle, Math, BufferGeometry and BufferAttribute methods patched after load; getters that build
other geometries or throw; stale and tampered arc-length caches; user Curve subclasses and overridden getPoint / getPointAt.

The kernel only takes plain input. Fractional segment counts (Circle and Ring do not floor theirs), non-finite or
non-number parameters, fractional `detail`, interleaved, normalized or non-Float32 positions, indices out of range and anything patched
or overridden run stock's code.

One difference remains, only for impure getters: Lathe's points and a path's control points are read once, not once per vertex.
Trunk's curve sampling already works this way.

## Found on trunk

1. **Fixed here.** A user getter on a control point that itself samples a curve or builds a shape corrupted the outer call
   (shape.js keeps its half-read input in module variables): wrong points from getPoints, getSpacedPoints, getLengths, frames, ShapeGeometry and
   ExtrudeGeometry, silently. Such a nested call now goes to stock. `solids-paths.js` tests it.
2. **Fixed, in commits of their own.** geom's bulk operations ignored patched methods that stock's loops call. All of them now compare with the
   functions taken at load and leave a patched one to stock: normals, tangents, bounding box and sphere, applyMatrix3 / applyMatrix4 /
   applyNormalMatrix / transformDirection (Vector3, Vector2, Box3 and Math methods, and a box, corner or centre with a method of its own); the
   Plane, Box and Sphere builders and the index work of BufferGeometryUtils (an overridden `setIndex` gets stock's Array, `Math.trunc`,
   `getAttribute`). A subclass of BoxGeometry sees `addGroup` before the index is set, as in stock. The accessors are area4's `getters.js`.
   `geom-patched.js` fails without it; `3rs/geom-test/mutants-patched.mjs` 71 of 71. Cost at 12 to 300 vertices (`bench-guard.mjs`, 15 operations,
   7 sizes, both load orders, 3 runs each, M1 Max, Node 22): at most +2.4% (computeBoundingSphere at 64, 7 ns), next +2.2 and +1.6% (the same
   at 96 and 150), the rest within noise. (`geometry.applyMatrix4` below 96 vertices is stock's own loop; there whichever tree loads second
   can come out x2.3, the unchanged one too. That is the JIT.)
3. **Documentation.** build.sh and lib.rs say each module's stack is in its own window. All modules' stack pointers really
   start at 0x10000 (the global section of every .wasm says so): they share the core's stack area. Harmless while no module calls
   another, since the host functions they import are only Math. build.sh's window check now allows a module with no static data.

## Speed

Mac (M1 Max), Node 22, `3rs/shape-test/bench-solids.mjs`, microseconds, medians of 7, Spotlight at 1.8%. Trunk and stock run
the same code here (their columns agreed within noise).

| | small | medium | large |
|---|---|---|---|
| Circle 8 / 32 / 4096 | 1.82 -> 1.63, x1.11 | 3.18 -> 2.30, x1.4 | 236 -> 105, x2.2 |
| Ring 3x1 / 64x16 / 256x256 | 1.64 -> 1.43, x1.15 | 75.8 -> 14.8, x5.1 | 6320 -> 590, x10.7 |
| Cylinder 3x1 / 32x1 / 256x256 | 2.57 -> 1.77, x1.45 | 11.2 -> 3.34, x3.4 | 7290 -> 680, x10.7 |
| Lathe 3x12 / 10x32 / 256x256 | 3.40 -> 2.24, x1.5 | 20.1 -> 6.06, x3.3 | 5220 -> 605, x8.6 |
| Torus 2x3 / 12x48 / 256x256 | 2.26 -> 1.86, x1.2 | 46.7 -> 10.6, x4.4 | 6390 -> 656, x9.7 |
| TorusKnot 3x3 / 64x8 / 512x128 | 3.14 -> 2.23, x1.4 | 53.8 -> 16.3, x3.3 | 7160 -> 766, x9.3 |
| Capsule 1x3 / 4x8 / 128x256 | 2.48 -> 1.89, x1.3 | 7.52 -> 2.93, x2.6 | 6630 -> 649, x10.2 |
| Tetrahedron 0 / Icosahedron 4 / 64 | 2.80 -> 2.29, x1.2 | 108 -> 37.4, x2.9 | 20400 -> 4070, x5.0 |
| Edges of box / sphere 32x16 / 256x128 | 11.9 -> 1.26, x9.5 | 1010 -> 24.5, x41 | 88000 -> 2010, x44 |
| Wireframe of the same | 20.0 -> 1.26, x16 | 1850 -> 18.7, x99 | 179000 -> 1480, x121 |
| Path.getSpacedPoints 24 / 50 / 1000, 4 curves | stock runs, x1.0 | 7.51 -> 3.27, x2.3 | 153 -> 26.8, x5.7 |

Below 10 vertices stock runs (a circle of 3 segments was x0.97). Edges and Wireframe need no minimum (x1.5 for one triangle). A path goes to
the kernel from 12 + 6 x curves points.

**The first shape on a page is slower, once**: 1.82 against 1.34 ms in Chrome (7 fresh browsers each, M1 Max, `first-call-chrome.mjs`), so
0.5 ms: compiling the module 0.35, instantiating it 0.15, decoding 0.07. The second small cylinder is 0.10 against 0.23 ms, so by
these medians it is paid back at the fifth shape. (An earlier version of this report said 1.3 to 2.4 against 0.55 ms. That was Node 22, which has
no `Uint8Array.fromBase64` and spends 1.3 ms decoding.) Left as it is. Keeping the first few shapes in stock is two lines, but only moves the
0.5 ms from pages with one to four small shapes to pages with more, which would pay for both. Compiling in the background needs a loader of
its own beside slab.js's (its embedded form is synchronous) and a rule for pages that build many shapes in one task, to win the same 0.5 ms.

## Size

`solids.wasm` 15,402 B raw, 5,522 B gzipped, built with opt-level s (opt-level 3: 23,206 / 8,384). An app importing one of these classes
grows by 11.9 KB min+gzip in the embedded build (EdgesGeometry 9.8), and the second such class is nearly free. Object3D, BoxGeometry
and CatmullRomCurve3 apps: +1 or 2 B. ShapeGeometry: +1.5 KB.

The brief named the geom module as the home. I tried that first: it added 7.9 KB gzipped to geom.wasm, which every app with a
BufferGeometry carries, so I gave the organ a module of its own. **For the merge:** window 6 is left free in case another branch of this
wave took "the next free one"; `lib.rs`, `Cargo.toml` and `build.sh` get one line each; rebuild the .wasm.js files.

## Tests

On Thor, commit 2a994aabc (only this report and the lab notes come after it), Chrome for Testing 156:

- Gate parts: deviations PASS (0 new), unit PASS (+0 -0), oracle PASS (4985 cases x 3 configurations, 45 within tolerance).
- `solids.scenario.mjs`: 43.2 million numbers, 0 mismatches. `async.scenario.mjs` with solids added: 740 million, 0 mismatches.
- `3rs/shape-test/mutants-solids.mjs`: 99 of 100 caught. The one that gets through drops `!nan &&` in `face()`. By my reasoning no
  input reaches it: the glue declines NaN and infinite vertices, and two corners small enough to have a longitude rule out an
  overflow at the third. That is an argument, not a proof; the check stays, and the case where a user passes NaN is in the scenario.
- On 89162477d (same kernel and glue): bundle PASS, shape-ops and geom-ops bit-exact.

After the merge of trunk 378ab0e and the geom fix (b8295c2df, Thor, against 378ab0e; what follows it changes only 3rs/diff and notes):

- deviations, unit (+0 -0), oracle (4985 x 3, 45 within tolerance), bundle (largest +312 B, Raycaster) PASS; mutants 99 of 100.
- solids 43.4 million, async 740 million, geom 279 million, shape 38 million numbers, growth-hazards: 0 mismatches.
- `3rs/test/retain`: 295 cases (3 new, for the shape builders), none keeps more than r187. `3rs/test/first-touch`: 1,800 seeds and 47 fixed
  cases, 0 different.
- Growth: `solids-growth.js`, a page of its own (builders started with the memory full, getters that grow it): 0 mismatches, and a planted stale view
  is caught. growth-stress itself only gains the check that solids ran. A solids growth inside it used up its 192 MB cap
  and failed its own self-check (no growth left for `getter`), so I took that out. Both run in Chrome on hearth: 0 mismatches.

Not run: the gate's trace, coverage, churn, pixels and speed parts.
