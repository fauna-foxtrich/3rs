# LAB NOTES: render seam S7c (cull's caster kinds in the shadow pass)

Branch `render/s7c-casters` (trunk + inst + s7b + nested-render fix, bae0c4b). Brief: coordinator 2026-12-23 ~15:00.
Mac: survey harness (3rs/bench-survey copy with S7c scenes, /tmp/claude-fauna-giblfiz/s7c/survey), render() CPU
medians, profile phases by analyze.mjs. Spotlight 0-10 at every page start (after the 12:27 fix).

- 15:05 scenes added to the survey copy: mateach (N meshes on 50 geometries, a material each), matarr (N boxes, 6 groups,
  material arrays of 3 from a pool of 30), lod (3 levels), instmany (N/100 InstancedMeshes), batched (4 BatchedMeshes),
  batchfirst / batchlast (10k shared meshes and one BatchedMesh before / after them); skin:50 is the survey's own.
- 15:20 Mac, this tree (no S8), shadow pass by phase:
  - lod 10k: already in the replay (LOD levels are plain meshes): replay 4.2 ms (GL 2.9, glue 1.3). Nothing left.
  - mateach 10k: 5.7 ms of 28.7, stock JS 4.0 (binding 2.1, setProgram 1.1): not replayed (random geometry order: the
    S7b facts request declines). Depends on S8.
  - matarr 3000 (18k shadow draws): 5.2 ms of 18.1, stock JS 4.5 (binding 2.7, setProgram 0.8).
  - skin 50: shadow pass 0.7 ms, stock JS 0.06: GL only. No.
  - instmany 10k (100 draws): shadow pass < 0.05 ms. No.
  - batched 10k (4 meshes): shadow pass 2.2 ms, all BatchedMesh's own onBeforeShadow work ('builtin' 2.0, batched_update
    0.2): the batched organ's, not the walk's. No for this stage.
- 15:28 Mac, scratch tree s7c + S8 e09a938 (scratch merge, never committed; submit.js conflict: Q+20 in the per-plan write):
  - mateach 10k + shadow: now replayed (S8's HEAD draws plan the lists, so facts are synced): stock JS left 0.6 ms of 23.6
    (2.5 %). No more to take.
  - matarr 3000 + shadow: 14.35 ms (no shadow 7.97); shadow stock JS 2.9 ms (setProgram 1.2).
- 15:34 ceiling A (unsafe: a group after the first that gets the same depth material is a bare drawElements): matarr 3000
  + shadow 14.40 -> 12.29 ms, **0.853** (3 pages, 14.41/14.43/14.35 against 12.21/12.50/12.17). Build.
- 15:38 ceiling B: batchfirst 9.83/9.93/9.94 against batchlast 8.88/8.68/8.96 ms: a BatchedMesh (three's own
  onBeforeShadow) before the meshes hands the rest of the walk to stock: **0.89**. Build (run three's BatchedMesh hook in
  place when it is the prototype's, keep the walk).
