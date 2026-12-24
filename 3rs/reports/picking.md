# picking: the ray and bounding-volume loops trunk still ran in JS

Branch `port/picking`, from trunk cce2c49, trunk 7edcaba merged in. Kernel `3rs/kernel/src/pick.rs`, glue `src/wasm/pick.js`; the ray
half is compiled into raycast.wasm, the bounds half into geom.wasm. No column, no cache, no user object kept between calls.

Method: the kernel decides with stock's arithmetic, operation for operation, which segments / points / triangles are hits; stock's own
per-hit function then builds each record from the live data, in stock's order. Ties therefore sort as in stock (same input order, stable sort).
If user code could run between two hits (accessor on the caster or ray, replaced attribute getter, own `push`), stock's loop runs instead.

## Moved

Stock lines are r187 code lines without blanks and comments; for a loop inside a function, the whole function is counted.

| function | stock lines | what the kernel runs |
|---|---:|---|
| Line.raycast (LineSegments, LineLoop) | 52 + 58 (Ray.distanceSqToSegment) | the loop over the segments |
| Points.raycast | 32 + 6 (Ray.distanceSqToPoint) | the loop over the points |
| Mesh._computeIntersections, for morphed, skinned, integer, interleaved, NaN positions (what the BVH declines) | 77 + 57 (Ray.intersectTriangle) + 22 (getVertexPosition) + 24 (applyBoneTransform) | every triangle, vertices deformed once |
| Box3.expandByObject / setFromObject, precise | 35, shared with the next | every vertex, deformed, to world space |
| Box3.expandByObject / setFromObject, tree | (above) | matrices of the tree in one pass (matrix organ), boxes transformed and united in a second |
| Box3.setFromBufferAttribute, integer attributes | 5 | min / max on the stored integers, six results converted |
| Box3.setFromArray, typed arrays | 5 | the loop |
| Line.computeLineDistances, LineSegments.computeLineDistances | 15 + 15 | the loop |

Small fix to trunk on the way: Box3.setFromBufferAttribute (geomBox) ignored a subclass's own `expandByPoint`; it now goes to stock.

## Declined

- Raycaster.intersectObject(s) over a tree (sphere tests in batches): written, measured, removed. 0.86 to 0.93 of trunk's time at 1,200 to 3,000 objects, but 1.08 at 20,000 (still tree). Collecting each sphere in JS costs what the test costs.
- BufferGeometry.computeBoundingSphere, radius loop: written, removed. 0.85 to 0.9 at 1,000 and up; a small interleaved geometry took up to 1.68 of trunk's time, because V8 compiled stock's function worse.
- Box3.setFromPoints, Sphere.setFromPoints, Box3.setFromArray of a plain array: written, removed. 1.8 to 1.9 times slower (hearth): copying objects or boxed numbers costs as much as the loop.
- Box3.setFromBufferAttribute, interleaved floats: 1.28 at 110, 1.05 at 560: the whole stride is copied.
- Sprite.raycast, LOD.raycast: a handful of operations per object; nothing to batch.
- InstancedMesh.computeBoundingBox / Sphere and raycast, BatchedMesh.raycast, bounds of Float32 attributes, skinned bounds: already in trunk (batched, geom, anim).
- Frustum / FrustumArray.intersects*: a few operations per call; the calls over many objects are already in cull and batched.

## Speed (M1, Node 22.24, a process per case and tree, median of 5; branch / trunk, below 1 is faster)

| case | 30 | 1,000 | 20,000 |
|---|---:|---:|---:|
| Line ray | 1.00 | 0.56 | 0.62 |
| LineSegments ray | 1.02 | 0.52 | 0.52 |
| Points ray | 1.05 | 0.34 | 0.32 |
| skinned ray | 0.97 | 0.075 | 0.062 |
| morphed ray | 0.61 | 0.29 | 0.31 |
| Int16 positions ray | 0.63 (noise, see below) | 0.49 to 0.83 | 0.46 to 0.79 |
| precise box | 1.01 | 0.36 | 0.36 |
| precise box, skinned | 1.02 | 0.27 | 0.25 |
| box of a tree (objects) | 0.26 | 0.24 | 0.32 |
| setFromArray, Float32Array | 1.00 | 0.77 | 0.75 |
| setFromBufferAttribute, Int16 | 1.00 | 0.37 | 0.34 |
| computeLineDistances | 1.00 | 0.42 | 0.34 |

Raw: `picking-mac/8-as-shipped.txt`; the earlier files there are the versions that were rejected. Spotlight used 10% of a core in this run.
Trunk's Int16 ray runs at one of two speeds from process to process (924 or 1,600 us at 20,000), hence the ranges; at 30 both trees run stock's loop.
The largest loss at 30 is 17 ns a call (points). At 4 elements a hook costs 2 to 20 ns, which is up to 1.23 of a ray that stops at the sphere (46 to 56 ns).

Minimum sizes (`PICK_MIN`), from break-even runs: segments 128 and points 384 (vertices or indices), triangles 512, deformed triangles 32 + bones / 4, vertices 64,
deformed vertices 48 + bones / 2, integer attribute 96, typed array 192 triples, distances 32, tree box 4 objects. They were chosen on hearth and checked on
the Mac at 4, 30, 110, 400, 560, 1,000 and 20,000. The hooks compare sizes themselves, before calling the glue: with the comparison inside the glue V8
inlined it into three's functions, whose own loops then ran up to 2.2 times slower at small sizes.

## Size

min+gzip against 7edcaba: an app with a Mesh +9,262 B, with a Raycaster +16,831 B, WebGLRenderer app +9,434 B, Object3D only and AnimationMixer 0.
Over the 2 KB budget; declared in BUNDLE-CHANGES.md. geom.wasm 24.3 to 35.4 KB raw, raycast.wasm 18.2 to 28.5 KB raw.

## Tests

Differential scenario `scenarios/picking.js` (gate entry `picking.scenario.mjs`), stock against the kernel, every field of every hit in raw and sorted order: all
storage types, normalized, interleaved, morphed (relative and absolute), skinned (missing bone too), drawRange, groups, NaN / Infinity / -0, zero and NaN directions,
near / far, thresholds, ties, layers, overridden and nested raycasts, handed-out and replaced matrices, getters and a `push` that change the scene
between hits, patched prototypes, aliasing. Results of the final run: commit f492a04 on Thor, Chrome, no minimum sizes: 6 seeds, 5,221 to 5,375 records each, bit-exact. In the same run raycast-rays, geom-ops and anim-skeleton, 6 seeds each, bit-exact; gate deviations pass, unit +0 -0, oracle 4,985 cases x 3 (45 within tolerance, as on a clean tree there). batched (2 seeds) and growth-hazards (1 seed), on hearth, commit 7f94dfb: bit-exact.

`3rs/test/picking/lifetime.mjs`: no user object kept after any entry point, also after a throw. Trunk's retention test: 292 cases, none keeps more than r187.
Mutants (`3rs/tools/picking-mutants.py`): 35 of 35 killed (same Thor run). Six survived the first run: three could only add candidates, which stock's check removes, and
were replaced by ones that lose hits; three showed gaps in the scenario, which was extended until they were killed.

Seen in other scenarios, the same on trunk: `batched.js` throws in its growth case with more than 2 seeds in one page (getBoundingBoxAt, undefined geometry info); the
self-checks of `growth-hazards.js` hold for the first seed only. Their gate entries use 2 seeds and 1.

## Edits inside stock function bodies

Box3.expandByObject (the loop's end is 0 when the kernel did it) and Mesh._computeIntersections (compares getVertexPosition with the method as loaded, not with
the prototype of the moment). Everything else is a line in front of stock's code.

## Known limits

- Trunk, not this branch: the BVH raycast of a plain Mesh does not notice a patched `BufferAttribute.prototype.getX / getY / getZ`. The scenario leaves that one combination out.
- When a call goes back to stock after looking at the inputs, a user's getter on them runs twice.
- Patched Ray, Vector3, Matrix4 or Triangle prototypes are not looked for.
- `raycast` coverage counts as declined the meshes that picking then handles.

## State

HIT. Trunk 378ab0e merged in at 3f31204, both modules rebuilt; on that commit (Thor): deviations, unit +0 -0, oracle pass; picking, raycast-rays, geom-ops, 4 seeds each, bit-exact;
retention and lifetime tests pass; bundle within the declared budgets (+9,198, +16,709, +9,331 B). Mutants and Mac timing were run before that merge, on f492a04 and 7f94dfb; the picking code is the same.
Not run: the full gate, pixels, whole-frame speed. Ready for the maintainer's full run.
