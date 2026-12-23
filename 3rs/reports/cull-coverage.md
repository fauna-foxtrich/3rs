# Cull organ: fewer objects left to stock (branch cull/coverage)

Item 5 of `remaining-2026-12-23.md`. Trunk's cull organ handed Sprites, SkinnedMesh / InstancedMesh / BatchedMesh, anything
else with a bounding sphere of its own, and every mesh with a material array to three's per-object code, and one such item in a
list sent the whole list to three's JS sort. A scene made mostly of them went to stock altogether, and its shadow walk with it.
Now the kernel decides them, and its sort takes every list that can be sorted without calling the user.

## What changed

| kind | how it is decided now | when it still goes to stock |
|---|---|---|
| Sprite | `center`, `geometry`, `material` read at every render into a record; the kernel does the frustum test and z | a class with its own `intersectsFrustum`, or accessors in place of those fields |
| own sphere (Skinned, Instanced, Batched, a Mesh born with `boundingSphere`) | the sphere that is there is read at every render, in-place edits included | the sphere is `null`: stock computes it, that render only, exactly when stock would; overridden `intersectsFrustum` |
| material array | groups and materials of each distinct (geometry, array) pair read once per render, one row per visible group | `groups` that stock would throw on |
| LOD | `LOD.update` reproduced on the level flags in the records; flags stored only when they change | a user `update`, more than 8 levels, one object used as two levels, a `visible` that is not a boolean, a world matrix user code holds |
| sorting | all rows, stock-built items included, sorted by the kernel (`cull_sort`), materialVariant and push-order ties included | a user sort function (called by three's own `sort`, on the same input order), a NaN key |

The pose never moves a SkinnedMesh's sphere, as in stock: three computes it once, when it is null and needed, and reuses it until
user code changes it. Lines, Points and Group renderOrder were already the kernel's.

User code inside the walk: an attribute's upload callback, or a `Skeleton.update` that is not three's, ends the kernel's verdicts
for everything after it, and three's traversal takes over from there.

Files: `src/wasm/cullkinds.js` (new), `cull.js`, `cull.rs`; `WebGLRenderLists.js` (`pushItem` takes variant and group);
`Sprite.js`, `Skeleton.js`, `LOD.js` (three's own methods marked on first construction, as `Mesh.js` does). No public API
change; nothing is written to user objects.

## Speed

Mac (M1 Max), whole frame, CPU ms per frame, median of 6 fresh browser pages a side, sides interleaved, under the lock.
`node 3rs/bench/cull/frames/drive.mjs`. Spotlight 8 to 15 before each batch, except the two marked rows (93 at the start).
Measured on b78e262, before 12:27, when Spotlight was still indexing Chrome's profiles during the runs: this table holds for
differences well over 5%, not for the rows near 1.00. Those that decide something were run again on 8d271dc against trunk 929feaa
(CPU ms, median and range of 6 pages a side):

| scene, second run | trunk | this | this / trunk |
|---|---:|---:|---:|
| **skin:50** (Spotlight 7) | 2.429 [2.065-2.520] | **1.711** [1.608-1.977] | 0.70 |
| **mixed:10000** (Spotlight 7) | 7.528 [7.485-7.602] | **6.489** [6.435-6.705] | 0.86 |
| static:50000 (Spotlight 114 at the start) | 15.73 [15.25-16.44] | 15.91 [15.50-16.91] | 1.01 |
| unique:10000 (same batch) | 29.36 [29.11-29.52] | 29.17 [28.90-29.47] | 0.99 |

Trunk's skin:50 pages come in two speeds, near 2.06 and near 2.45 ms. In the batch that started at Spotlight 114 most were fast ones, and the same
comparison gave 2.056 against 1.737 (0.84). So the gain is 15 to 30%, by which kind of page trunk gets.

First run:

| scene | stock | trunk | this | this / trunk | visibility + sort: trunk → this |
|---|---:|---:|---:|---:|---:|
| **skin:50** | 2.709 | 2.472 | **1.675** | 0.68 | 0.865 → 0.189 (shadow pass 0.635 → 0.348) |
| **mixed:10000** | 9.087 | 7.597 | **6.464** | 0.85 | 2.730 → 1.366 |
| **mixed:50000** (earlier build, before the pair records) | 52.71 | 42.61 | **36.59** | 0.86 | 16.54 → 9.68 |
| gltf:1 | 0.426 | 0.465 | 0.409 | 0.88 | 0.078 → 0.045 |
| skin:1 | 0.095 | 0.095 | 0.085 | 0.89 | 0.015 → 0.015 |
| inst:10000 | 1.535 | 1.947 | 1.955 | 1.00 | 0.021 → 0.025 |
| static:10000 | 6.451 | 3.390 | 3.351 | 0.99 | 0.495 → 0.520 |
| static:50000 | 37.10 | 15.64 | 15.94 | 1.02 | 2.531 → 2.572 |
| moving:10000 | 7.368 | 3.367 | 3.355 | 1.00 | 0.740 → 0.765 |
| moving:50000 (Spotlight 93) | 44.67 | 19.79 | 19.53 | 0.99 | 3.947 → 4.094 |
| unique:10000 | 29.71 | 28.85 | 29.21 | 1.01 | 4.043 → 4.176 |
| unique-moving:10000 | 30.12 | 30.02 | 29.97 | 1.00 | 4.331 → 4.388 |
| unique-moving:50000 (Spotlight 93) | 167.7 | 164.7 | 164.6 | 1.00 | 21.91 → 21.87 |
| multi:10000 | 19.87 | 18.05 | 17.80 | 0.99 | 0.739 → 0.773 |
| static:10000:shadow | 13.02 | 7.241 | 7.242 | 1.00 | 0.777 → 0.805 |
| moving:10000:shadow | 14.03 | 7.681 | 7.654 | 1.00 | 0.799 → 0.830 |
| unique-moving:10000:shadow | 49.02 | 47.69 | 47.85 | 1.00 | 4.531 → 4.554 |
| bloom:1 | 0.089 | 0.118 | 0.127 | 1.08 | several tiny renders per frame; before the rule below |

**What it costs.** The visibility phase of scenes that have none of these kinds is 4 to 6% slower: +0.04 ms (10% in view) to +0.18 ms (all
in view) at 50,000 objects, about +0.03 ms at 10,000, most of it in the kernel's walk (1.80 → 1.92 ms; a second page of trunk repeats to
0.01). In the whole frame no scene's range leaves trunk's, except **bloom:1: +0.009 ms, ranges 0.115-0.120 against 0.125-0.132**.
That one is now fixed: a scene of 4 nodes or fewer goes to stock (`TINY`). Second run, 10 pages a side: trunk 0.120, this branch without the rule 0.124,
**with it 0.100**; in the same run skin:1 0.090 → 0.085 and gltf:1 0.449 → 0.400.

A second copy of the walk without the new kinds would remove the first cost for about 1 KB more kernel in every bundle; not done.

Phase alone, 50,000 objects, ms (`speed-ab.mjs`, 6 rounds; trunk sent the first, fourth and fifth rows to stock whole):

| scene | in view | stock | trunk | this |
|---|---|---:|---:|---:|
| all material arrays | 10% / 100% | 7.68 / 16.7 | 9.27 / 19.0 | 2.93 / 4.59 |
| 25% material arrays | 10% / 100% | 8.35 / 22.6 | 1.62 / 12.6 | 1.62 / 3.98 |
| 50% material arrays | 10% / 100% | 8.10 / 20.7 | 2.18 / 19.3 | 2.25 / 4.47 |
| 75% material arrays | 10% / 100% | 8.91 / 19.7 | 10.6 / 22.3 | 2.62 / 4.62 |
| all Sprites | 10% / 100% | 8.51 / 24.5 | 9.99 / 26.2 | 4.83 / 8.36 |

**Ceilings, checked before or while building.** SkinnedMesh: visibility 0.72 ms on trunk against 0.28 in stock, and the shadow pass 0.59
against 0.39, because the declined scene took the shadow walk with it: built. Mixed kinds and the sort: 2.73 ms together: built. LOD:
0.5 to 0.65 of the 1.08 ms that was left in mixed:10000 was `LOD.update`: built (it took 0.16 ms off). Skipped: moving the
"three quarters escape" decline for scenes made of overridden classes; none of the survey scenes reaches it any more.

## Tests

- `3rs/bench/cull/diff-kinds.mjs [rounds] [--seed N]`: seeded scenes (`scenes-kinds.js`) on pristine r187 and this tree, two pages.
  Compared per frame: every field of every render item in list order, the draws, the arguments of every call to a user sort
  function, calls to overridden methods, and the spheres, bone matrices and LOD levels left behind. At 8d271dc:
  440 scenes, 552,210 draws, 0 failed (840 scenes, 1,069,392 draws at b5f0878, before the growth merge).
- `3rs/bench/cull/diff.mjs` against r187: full 105 scenes, 981,548 items, 0 failed; `odd` 16 scenes, 26,475 items, 0 failed
  (repeated at b5f0878, LOD part included).
- Gate: scenario `cull-kinds.js` added to `cull.scenario.mjs`.
- Mutants, `3rs/test/cull/mutate-kinds.mjs`: 37, on the kernel and the glue. At 8d271dc 36 fail the comparison; the last ("room checked
  for one group only") corrupted a list so that reading it threw, which the runner prints as CRASHED and "1 not caught". At its default seeds that
  one fails the comparison normally. A mutant that survives one block of seeds gets two more.

## Known limits

- A user `LOD.update` is called before the walk, not at the LOD's turn, and a LOD that user code hides from inside the walk has
  already chosen its level. Trunk does the same.
- An overridden `intersectsFrustum` that edits another object's `boundingSphere`, `center` or material array, objects later in the same
  walk, is not noticed: those are plain data. Trunk had this for geometry spheres and materials; it now also holds for the fields above.

## For the shadow organ (s7b)

`shadow.js` and `shadow.rs` are untouched, and KIND is still K_ESC for these objects, so the shadow walk leaves them to stock per
object. Casters it could take itself:

1. Record bits in CF2, set at classify: `CF2_SPRITE` (8), `CF2_OWN` (16). A K_FAST record with `mat == 0` has a material array.
2. `cull::EXTS` (`ext`, `n`, `stamp`): the records of the main pass. Usable only while `EXTS.stamp` is the stamp of the render under
   way (`renderCurrent`); a second scene rendered in between replaces it.
3. In the walk: `ext_at(ext, n, &mut cur, k)`, positions ascending. Without `X_OK`, or for an own sphere without `X_SPHERE`, or with
   `CF_STALE`: stock. Else the world sphere is `world_sphere_of(i, ext.sphere)`; without `X_OWN | X_SPRITE` it is the geometry's.
   three computes a null sphere in whichever pass needs it first, so a sphere computed by the main pass is not in the record.
4. Skinned and instanced casters need `objects.update` for each object (`X_EACH`), not once per geometry.

These symbols are `pub(super)` and unused until then.

## For submit (s8, s9)

Rows of these kinds have `FL_KIND` (64) in LF, Sprites `FL_SPRITE` (128) too, and `GEO = 0`, so the plan leaves them STOCK. GROUP (index
in `geometry.groups`, or -1) and VAR (materialVariant) are filled. In the shadow table the same two bits mean something else (`FL_SFAST`, `FL_CW`).

## Merge points

- growth-hazards is merged: its `syncInputs()` is kept as it was and now also passes the records' addresses. `updateLods` and `kindsSync` run before
  it, outside its retry: they store through the live `MEM_*` bindings, each after its value was read.
- s7b adds geometry facts in the same loop; no overlap in meaning.
- `kernel.wasm*` must be rebuilt after any merge.

## State

Merge-ready: **yes**. Contains trunk 2dee3e8. Quick gate on Thor at 7676101 (only this report and the lab notes change after it):

```
deviations PASS; unit PASS +0 −0; oracle PASS 4985 × 3, 45 within tolerance (Thor's figure on a clean tree)
diff PASS 15 scenarios, 1,227,501,664 cases, 0 mismatches; trace PASS 25/25 streams, 83,159 GL calls
coverage PASS, all organs unchanged (cull 100%); churn PASS, heap 17.1 MB (bound 17.5)
bundle PASS, largest +4,845 B (WebGLRenderer app), 5 entries declared; speed not measured (--quick)
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
```

- skin:50 2.429 → 1.711 ms, mixed:10000 7.528 → 6.489 ms against trunk (table above). bloom:1 0.120 → 0.100 (run before the Spotlight fix).
- Left: 4 to 6% of the visibility phase in scenes without these kinds (about 0.1 ms of 15.7 at 50,000 objects; whole-frame ranges overlap).
- Not timed since the Spotlight fix or on the final merge: the other scenes of the table. The maintainer's full run on the combined trunk covers them.
- Not done: shadow casters of these kinds (s7b, wiring above); a second kernel walk to remove the 4 to 6%; the decline for overridden classes.
