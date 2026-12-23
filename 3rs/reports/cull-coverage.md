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

SPEEDTABLE

## Tests

- `3rs/bench/cull/diff-kinds.mjs [rounds] [--seed N]`: seeded scenes (`scenes-kinds.js`) on pristine r187 and this tree, two pages.
  Compared per frame: every field of every render item in list order, the draws, the arguments of every call to a user sort
  function, calls to overridden methods, and the spheres, bone matrices and LOD levels left behind. DIFFKINDS
- `3rs/bench/cull/diff.mjs` against r187: full 105 scenes, 981,548 items, 0 failed; `odd` 16 scenes, 26,475 items, 0 failed
  (at commit "gate scenario cull-kinds", before the LOD part; the gate's cull-lists scenario covers the final commit).
- Gate: scenario `cull-kinds.js` added to `cull.scenario.mjs`.
- Mutants, `3rs/test/cull/mutate-kinds.mjs`: MUTANTS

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

- grow2 moves cull.js's input sync into `syncInputs()` and repeats it if the memory moved: `kindsSync` and `updateLods` belong before it, and
  may stay outside (they store through the live `MEM_*` bindings, each after its value was read).
- s7b adds geometry facts in the same loop; no overlap in meaning.
- `kernel.wasm*` must be rebuilt after any merge.

## State

STATE
