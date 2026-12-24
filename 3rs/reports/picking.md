# picking: the ray loops trunk still ran in JS

Branch `port/picking`, trunk 37ae54b merged in. Kernel `3rs/kernel/src/pick.rs` (in raycast.wasm), glue `src/wasm/pickrays.js`, which only
Raycaster imports. `src/wasm/pick.js` (one variable and a size test) is all that a program without a Raycaster holds. No column, no cache, no user object kept between calls.

Method: the glue copies the attributes into flat f64 arrays (a typed-array copy, or three's own accessors when the layout is not a plain one). The kernel puts
each vertex where getVertexPosition does, once, and decides with stock's arithmetic, operation for operation, which segments / points / triangles are hits.
Stock's own per-hit function then builds each record from the live data, in stock's order. Ties therefore sort as in stock (same input order, stable sort).
If user code could run between two hits (accessor on the caster or ray, replaced attribute getter, own `push`), stock's loop runs instead.

Since r188 (`3rs/UPSTREAM.md`) a skinned vertex goes through boneInverse and then the bone's matrixWorld, not their product, in the kernel too, and mesh vertices are
three's getVertexAttribute, not getVertexPosition. Mac, r188, three / kernel, us a ray: skinned, 40 bones, 3,000 triangles 1,620 / 75; morphed 584 / 31. The minimum sizes stay: at 16
triangles the kernel takes 0.28 of three's time with 4 bones and 0.5 with 60.

## Moved

Stock lines are r187 code lines without blanks and comments; for a loop inside a function, the whole function is counted.

| function | stock lines | what the kernel runs |
|---|---:|---|
| Line.raycast (LineSegments, LineLoop) | 52 + 58 (Ray.distanceSqToSegment) | the loop over the segments |
| Points.raycast | 32 + 6 (Ray.distanceSqToPoint) | the loop over the points |
| Mesh._computeIntersections, for what the BVH declines: morphed, skinned, integer, interleaved, NaN positions, vertices that change between rays | 77 + 57 (Ray.intersectTriangle) + 22 (getVertexPosition) + 24 (applyBoneTransform) | every triangle |

Small fix to trunk on the way: Box3.setFromBufferAttribute (geomBox) ignored a subclass's own `expandByPoint`; it now goes to stock.

## Written, measured, and back to stock because of their size

The first version (c10795d) also moved the bounding volumes, into geom.wasm. With the ray glue in the same file that put 9.3 KB into every program with a Mesh.
Loading them on the first call would not help: most programs ask for such a box once per model, and that call would still be stock's.

| piece | speed at 30 / 1,000 / 20,000 (Mac, c10795d) | min+gzip, built alone on this branch (throwaway builds) |
|---|---|---|
| Box3.setFromObject of a tree (objects) | 0.26 / 0.24 / 0.32 | +1,683 B in every program with a Mesh |
| Box3.setFromObject( object, true ), precise | 1.01 / 0.36 / 0.36; skinned 1.02 / 0.27 / 0.25 | +909 to +1,008 B with a Raycaster, 0 without (and stock's speed without: it uses pickrays.js's copies). In this form 0.42 / 0.41 at 1,000 / 20,000, on hearth, one run |
| setFromBufferAttribute of integers | 1.00 / 0.37 / 0.34 | not built alone |
| computeLineDistances | 1.00 / 0.42 / 0.34 | not built alone |
| setFromArray of a Float32Array | 1.00 / 0.77 / 0.75 | not built alone |

## Declined for their speed (first version)

- Raycaster.intersectObject(s) over a tree (sphere tests in batches): written, measured, removed. 0.86 to 0.93 of trunk's time at 1,200 to 3,000 objects, but 1.08 at 20,000 (still tree). Collecting each sphere in JS costs what the test costs.
- BufferGeometry.computeBoundingSphere, radius loop: written, removed. 0.85 to 0.9 at 1,000 and up; a small interleaved geometry took up to 1.68 of trunk's time, because V8 compiled stock's function worse.
- Box3.setFromPoints, Sphere.setFromPoints, Box3.setFromArray of a plain array: written, removed. 1.8 to 1.9 times slower (hearth): copying objects or boxed numbers costs as much as the loop.
- Box3.setFromBufferAttribute, interleaved floats: 1.28 at 110, 1.05 at 560: the whole stride is copied.
- Sprite.raycast, LOD.raycast: a handful of operations per object; nothing to batch.
- InstancedMesh.computeBoundingBox / Sphere and raycast, BatchedMesh.raycast, bounds of Float32 attributes, skinned bounds: already in trunk (batched, geom, anim).
- Frustum / FrustumArray.intersects*: a few operations per call; the calls over many objects are already in cull and batched.

## Speed (M1, Node 22.24, a process per case and tree, median of 5; branch / integ/fixes 86d757f, below 1 is faster)

| case | 30 | 1,000 | 20,000 |
|---|---:|---:|---:|
| Line ray | 1.00 | 0.35 | 0.50 |
| LineSegments ray | 1.01 | 0.37 | 0.41 |
| Points ray | 1.02 | 0.29 | 0.27 |
| skinned ray | 0.20 | 0.035 | 0.029 |
| morphed ray | 0.44 | 0.12 | 0.15 |
| Int16 positions ray | 0.63 | 0.23 | 0.20 |
| float mesh, a vertex changed before every ray | 0.69 | 0.18 | 0.15 |
| float mesh, still (the BVH; unchanged) | 1.01 | 1.00 | 1.01 |

Raw: `picking-mac/9-rays-only.txt`; sizes from 4 up in `10-small-sizes.txt` and `12-around-the-minimums.txt`. Files 1 to 8 belong to the first version. That one computed a
vertex for each triangle corner, this one once, which makes large inputs quicker as well as the code smaller. Below the minimums a hook costs 3 to 25 ns a call.
The Int16 ray has two speeds from process to process, on both trees: at 12 triangles 14 of 60 processes were slow on trunk, 11 of 60 here; medians of the quick ones 1.08 and 1.11 us.
Single rows of 5 or 13 processes there read up to 1.25 when the median falls on the other side.

Minimum sizes, from the break-even run (`11-break-even.txt`): segments 32 and points 48 (vertices or indices), triangles 24, deformed triangles 16 + bones / 8.
The hooks compare sizes themselves, before calling the glue: with the comparison inside the glue V8 inlined it into three's functions, whose own loops then ran up to 2.2 times slower at small sizes.

## Size (min+gzip)

| | first version, against 378ab0e | now, against 37ae54b |
|---|---:|---:|
| program with a Mesh | +9,198 | -304 |
| WebGLRenderer app | +9,331 | -296 |
| +Raycaster | +16,709 | +5,241 |
| Object3D only, AnimationMixer | 0 | 0 |

raycast.wasm 18.2 to 23.3 KB raw: pick_skin 1.3, pick_lines and the segment distance 1.3, pick_tris 1.2, pick_morph 0.7, pick_points 0.5. Programs without a Raycaster shrink because
Mesh and BufferGeometry no longer import raycast.js.

## Tests

Differential scenario `scenarios/picking.js` (gate entry `picking.scenario.mjs`), stock against the kernel, every field of every hit in raw and sorted order: all
storage types, normalized, interleaved, morphed (relative and absolute), skinned (missing bone too), drawRange, groups, NaN / Infinity / -0, zero and NaN directions,
near / far, thresholds, ties, layers, overridden and nested raycasts, handed-out and replaced matrices, getters and a `push` that change the scene
between hits, patched prototypes (attributes, Ray, Vector3, Mesh, SkinnedMesh), aliasing. The bounding volumes stay in it, though they are stock's now.
The patched `getX` / `getZ` with a plain Mesh, left out before because trunk's BVH missed it, is back in: integ/fixes made it right.

`3rs/test/picking/lifetime.mjs`: no user object kept after any entry point, also after a throw. Mutants: `3rs/tools/picking-mutants.py`.

Run on 8cec303, Thor, Chrome: deviations pass, unit +0 -0, oracle 4,985 cases x 3 pass (45 within tolerance, as before there); picking, raycast-rays, geom-ops, anim-skeleton and area4 with 6 seeds
each and no minimum sizes, picking with 4 seeds as shipped, growth-hazards with 1: all bit-exact. On hearth: retention test (292 cases) and lifetime test pass, bundle passes.
The mutants were rewritten for the new kernel; only two of them ran (both killed) before the run was stopped under the release-train rule. The others have never run: some may survive, or not apply.

`batched.js` with 6 seeds in one page: the TypeError it gave on trunk 378ab0e (addresses above 2 GB, signed shifts) is gone; it now ends in "slab memory exhausted (4096 MB)", on trunk 37ae54b as here,
because growthCase fills the memory again for every seed. Its gate entry uses 2 seeds.

## Known limits

- When a call goes back to stock after looking at the inputs, a user's getter on them runs twice.
- Patched Matrix4 or Triangle prototypes are not looked for.
- `raycast` coverage counts as declined the meshes that picking then handles.

## State

HIT for the rays. Not run: the mutants (but two), batched.js to its end on this commit, the full gate, pixels, whole-frame speed.
