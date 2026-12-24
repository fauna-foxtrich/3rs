# Held matrices in real libraries (release 4, after F1/F2), and S7's batched mutants

Branch `fix/held-libs` from integ/r4 53bf4c8. All runs on hearth except one named Thor run. Libraries are the pinned set of `3rs/test/ecosystem/install.sh` (the versions in reports/ecosystem.md), installed with `--ignore-scripts` in a scratch folder and deleted afterwards.

| commit | what |
|---|---|
| 26f1bbe | ecosystem scale scenes: new knobs to drive each library at any n (below) |
| e7e4b74 | cull: F1's recheck order no longer keeps the last scene alive (a leak F1 brought in, found here) |
| 66ced7d | shadowbatched: the three S7 batched mutants could not be seen; now they can (no bug in src/) |

## Do the libraries keep the fast path now?

**Method.** Counters come from `run.mjs <scale scene> --counters --variants default --query 'n=N&...'`, last frame of 8. "Before" is integ/r4 without the held-matrix merge (fecff7f, through `ECO_TREE`), run with the same scenes. The report's own "before" figures (ecosystem.md F1: 52 of 54 meshes in the bvh scene held; 17 of 17 in rapier; 47 of 49 in camera-controls; for InstancedMesh2 with LOD, submit 1,000 handled went to 0) were measured on small scenes. These runs are the same libraries at 3,000 and 10,000 meshes.

The scale scenes gained knobs:
- `touch=fit`: camera-controls `fitToSphere` over the scene.
- `with=ray`: 40 rays at frame 2, as pointer events would cast.
- `with=rapier`: each mesh in a `RigidBody`, with no gravity.
- `mat=geo`: a geometry per mesh. drei `<Bvh>` gives the accelerated raycast only to the first mesh of a shared geometry; the others keep three's own raycast and are never held.

Submit FAST draws in the last frame, out of the meshes drawn:

| library (scene and query) | held | n = 3,000: before → now | n = 10,000: before → now | same as r187 at 3k and 10k |
|---|---|---|---|---|
| three-mesh-bvh (`scale-plain touch=bvh`) | all | 0 (list declined) → 2,999 | 0 → 9,999 | yes, after e7e4b74 |
| drei `<Bvh>` + a ray (`scale-r3f mat=geo with=bvh,ray`) | all | 0 → 2,999 | 0 → 9,999 | yes |
| @react-three/rapier (`scale-r3f with=rapier`) | all | 0 → 2,999 | 0 → 9,999 | yes |
| camera-controls fitToSphere (`scale-plain touch=fit`) | all | 0 → 2,999 | 0 → 9,999 | yes, after e7e4b74 |
| InstancedMesh2 with addLOD (`scale-r3f with=im2lod`) | 1 | 0 (cull, submit and shadow all declined) → 2,999; its own 2 draws go to stock | 0 → 9,999 (+2 stock) | yes |
| control: every matrixWorld read once (`scale-plain touch=world`) | all | 0 → 2,999 | 0 → 9,999 | yes, after e7e4b74 |

In each "now" row the one draw that is not FAST is HEAD. That was so before F1 too ("9,999 FAST" in ecosystem.md). Cull and shadow handled every one of these scenes, before and now, except InstancedMesh2 with LOD, which they declined before (F2) and handle now.

The five small library scenes compare IDENTICAL with r187 in all five variants (stock2, default, forced, fetched): bvh, drei-bvh-text, r3f-rapier, camera-controls and instanced-mesh2. They also reach submit FAST now:

| scene | submit FAST, default variant |
|---|---|
| bvh | 1,167 |
| camera-controls | 2,753 |
| drei-bvh-text | 1,044 |
| instanced-mesh2 | 1,120 (it never reached cull, submit or shadow before) |
| r3f-rapier | 428 (ecosystem.md: "in r3f-rapier nothing does") |

**Nothing still falls to stock because of a held matrix or an own accessor.**

## A leak F1 brought in (fixed, e7e4b74)

The first comparison of scale-plain (any touch, and even with none, because the harness reads every matrixWorld at the end) differed from r187 in one way: the whole scene outlived the run. The before tree did not show it. The cause was F1's `_heldOrd`, a module field holding the render's order (and through it the scene) until the next `cullProject`. That order is needed for one purpose: the recheck after a sort function of the user's, in the same render. It is now kept only when such a sort will run, as a WeakRef, and dropped at that sort. After the fix, scale-plain is ALL SAME at 300, 3,000 and 10,000 meshes, and the two sort-recheck mutants of mutants-f1.mjs are still killed.

The scale scenes are where the ecosystem harness compares memory, and the F1 work never ran them: they need ECO_LIBS. This is a cost of skipping the ecosystem suite in release 4's tests.

## S7: the three surviving batched mutants (66ced7d)

The three survivors were "customSort taken", "a patched prototype hook taken" and "an own hook taken". They survived because the scene could not show them, not because of a bug.

- In shadowbatched, the BatchedMesh subclass B3 (its getMatrixAt is user code) sat at n/4. B3 hands the rest of every shadow walk to stock.
- B2, the one with the customSort, came after B3 (at n/2), so the kernel never reached it, with or without the check.
- The caster that B1's hooks moved was at the end, also past B3.
- The kernel computes each row's modelViewMatrix at the walk's start. A caster moved by user code after that point shows a difference only if the kernel walk is the one that draws it.

Now B3 sits at three quarters. Each hook or sort moves a caster that lies between itself and B3. The scene also records how often the sort ran. All five batched mutants are killed, and the S7c scenes and held:2000 are IDENTICAL. shadowbatched's minimums rose (sfast 141 → 422, sbatched 1 → 2), because more of the walk is now the kernel's.

**The real-bug questions, answered.** With the checks in place, a BatchedMesh that has a customSort, a patched `BatchedMesh.prototype.onBeforeShadow` or an own hook ends the kernel's walk there (resume), and stock's own walk does the rest. So:
- the sort is called with each shadow camera, as often and in the same order as in r187;
- the sort count, the draws and their matrices compare IDENTICAL;
- the patched prototype hook runs, and its call count is recorded and equal.

The checks are needed, and none was removed.

## Tests run

**Ecosystem (hearth):**
- the five library scenes, all variants: ALL SAME;
- the scaled configurations above at 3,000 and 10,000 meshes (stock, default, fetched): ALL SAME after e7e4b74;
- counters as tabled;
- all 31 ecosystem scenes once on 66ced7d: ALL SAME.

**Submit:**
- `run.mjs` on Thor on e7e4b74: ALL IDENTICAL, 24 of 30 scenes with FAST draws;
- gate `--quick --base 53bf4c8 --only unit` on Thor: exit 0;
- on hearth, after 66ced7d: the four S7c scenes plus held:2000, ALL IDENTICAL.

**Mutants (hearth, only those named):**
- mutants-s7.mjs `^batched`: 5 of 5 killed;
- mutants-f1.mjs `^sort`: 2 of 2 killed.

**Not run:** a full gate, the full mutant sets, and any timing. Nothing here makes a speed claim.

## Confidence

| claim | confidence |
|---|---|
| these five libraries keep the submit fast path at 3k and 10k in this harness | 92% |
| the leak fix closes F1's only module-level strong reference to a scene | 85% |
| the batched checks are each needed; the new scene shows each one | 90% |
