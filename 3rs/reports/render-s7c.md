# Render seam, stage S7c: cull's caster kinds in the shadow pass

2026-12-23, hearth, Thor, summerhome. Branch `render/s7c-casters` (trunk + inst + s7b + the nested-render fix, then S8
e09a938, trunk 378ab0e and integ/fixes d7c8840 merged in; worktree `/home/giblfiz/hearth/3rs-wt/s7c`). Lab notes: `3rs/LAB_NOTES-render-s7c.md`. Read first:
`render-s7b.md`, `render-s8.md`, RENDER-SEAM §6.

**Result: two of seven kinds pay, and both are built.** Material-array groups: render() 0.859 of base on 3,000 six-group
boxes with a shadow. A BatchedMesh ahead of plain casters: 0.848. The other kinds are a plain no, with their numbers
below. While I was testing renders inside the shadow pass, I found one real hole and fixed it: a render made from a
getter inside a run.

## Survey and ceilings, before building (Mac, render() CPU, survey harness phases)

| kind | scene | where the shadow pass spends | ceiling | decision |
|---|---|---|---|---|
| material arrays | matarr 3000 + shadow (18k shadow draws) | with S8: 3.9 ms of 14.4, stock JS 2.9 (setProgram 1.2) | unsafe bare draw for later groups: 14.40 -> 12.29, **0.853** | built |
| BatchedMesh ahead of plain casters | batchfirst against batchlast, 10k + shadow | three's own onBeforeShadow hands the rest of the walk to stock | 9.90 against 8.84, **0.89** | built |
| a material each, 50 geometries | mateach 10k + shadow | without S8: 5.7 ms, stock JS 4.0, not replayed; with S8 (its HEAD draws plan the lists, so facts are synced) it is replayed, 0.6 ms stock left of 23.6 | 2.5 % | no: S7b + S8 have it |
| LOD | lod 10k + shadow | the levels are plain meshes, already replayed (replay 4.2 ms: GL 2.9, glue 1.3) | none left | no |
| skinned | skin:50 | shadow pass 0.7 ms, nearly all GL; stock JS 0.06 | < 1 % | no |
| instanced | 100 InstancedMeshes, 10k instances | < 0.05 ms | none | no |
| batched alone | 4 BatchedMeshes, 10k instances | 2.2 of 6.2 ms, all BatchedMesh's own per-instance work inside its hook | not the walk's | no, for this stage (below) |

**Candidate for the optimisation step:** the batched organ's per-instance work inside BatchedMesh's hook. It is 2.2 of 6.2 ms
on batched 10k + shadow, and it is mostly builtin array work around `batched_update`.

**Candidate for the optimisation step: one read-only onBeforeShadow hook sends every later shadow walk of the frame to
stock.** In shadows:3000, the first walk of each render hands over at its first hooked caster (i = 7). The hook is user
code, so the render's sync goes stale and the frame's other 7 walks (spot, 6 point faces) decline at renderCurrent; the
scene takes 0 shadow FAST draws. Estimate, by analogy and not measured: what S7 wins on a shadow scene, about 0.85 of
render() on static 10k + shadow (render-s7.md) and 0.82 with a point light (render-s7b.md); batchfirst against batchlast
here is the same shape at 0.89. Confidence about 60 % that one early read-only hook costs 10-15 % of render() on such a
scene. Winning it back needs the walk to know a hook wrote nothing the rows depend on (matrices, visibility, materials,
the tree): write tracking, not a flag.

## What changed

1. **Material-array groups** (`src/wasm/shadow.js`, in the walk's own path). Stock draws each visible group with
   `getDepthMaterial` and `renderBufferDirect`. A later group that gets the same depth material as the previous group's
   draw, with the same side, version and clipping fields and not wireframe, is drawn by `groupDraw`. That function
   computes renderBufferDirect's range for the group and issues the draw and the `info` update. The reasoning is the
   §6 lemma: the same object, geometry, program and front face mean setProgram, setMaterial and setup would change nothing.
   `getDepthMaterial` is still called for every group, in stock's order. This applies to a plain Mesh only: skinning,
   morphs, instancing and batching upload per draw. It also applies only after a draw that bound the geometry, because
   for an empty range stock returns before `bindingStates.setup`. User code in a group's draw ends this.
   `__3RS.off: [ 'shadowgroups' ]` turns it off.
2. **BatchedMesh's own hook** (`shadow.js`, `BatchedMesh.js`). The walk used to hand everything after any non-empty
   onBeforeShadow to stock. Now a BatchedMesh whose hooks are three's own gets that hook run in place, at stock's moment
   (`stockOneHooked`: getDepthMaterial, onBeforeShadow, renderBufferDirect, onAfterShadow), and the walk goes on.
   - "Three's own" means: the exact prototype, with `onBeforeShadow`, `_updateDrawParameters`, `getMatrixAt` and
     `getBoundingSphereAt` as the class's `_stock` captured them; no own overrides; no customSort; a single material.
   - Anything else goes to stock, as before.
   - BatchedMesh's constructor hands its `_stock` to the shadow organ, so nothing new runs on import.
   - `__3RS.off: [ 'shadowbatched' ]` turns it off.
3. **Renders inside the shadow pass.**
   - `render.js`: `renderBegin` at depth > 0 now bumps the user epoch. A render inside a render ran from the outer
     render's user code, whichever site that was.
   - `shadow.js`: `cont()` checks the epoch after `getDepthMaterial`. A getter that renders there used to leave the run
     drawing with GL state that was no longer its own (shadownested: DIFFERENT). Now that caster is drawn stock's way
     and stock's walk takes over.
   - A walk that starts inside a walk is declined, because the run state is the module's.
   - Hooks were already safe: onBeforeShadow and onAfterShadow hand over to stock before they run.
   - Upload callbacks and onUpdate were already safe: they bump the epoch, and the walk hands over right after the draw.
     In the cases I tested, shadow's own parameter block and rows are never read again after a nested render.

In-body edits to three: BatchedMesh's constructor (+1 line) and its `_stock` (+1 field). Edits in others' files: `3rs/diff/scenarios/growth-hazards.js` (site contSetup), `3rs/tools/growth-hazard-mutants.py` (one mutant), `src/wasm/render.js` (renderBegin's epoch bump), `3rs/test/render/submit/page.html` and `run.mjs` (S8's: the mark, multi-draw, minimums), `3rs/bench/cull/frames/page.js` (the mark). No new property on a user
object. The draw-path loads are the walk's own, plus `object.isMesh` / `isSkinnedMesh` / `isInstancedMesh` / `isBatchedMesh` /
`morphTargetInfluences` once per material-array caster.

## Tests

- **Differential** (`run.mjs`, GL stream against pristine r187): 27 scenes, every one IDENTICAL on ea58015 (Thor). On 64531a8 (integ/fixes merged) shadowuser:2000 is DIFFERENT, and so is d7c8840 alone: bisected to fix/children's ec2cf54 (WebGLShadowMap's resumeCasters), not this stage's code. Each scene now has minimum counters (EXPECT in run.mjs); a scene below one fails.
  - **Found on trunk:** the page's shadowMap.render counter (S8) was unmarked, so since 3d55503 every shadow walk in these scenes was stock's and the shadow differentials compared stock against stock (trunk shadowruns:3000: 0 shadow FAST; marked: 7697). Fixed by `__3rsObserver`, and the minimums make it fail loudly next time. WEBGL_multi_draw calls are now recorded (BatchedMesh's draws were not in the stream).
  - New scenes in `3rs/test/render/submit/scenes-s7c.js`:
    - `shadowgroups:800`: indexed and non-indexed groups, empty groups, out-of-range groups, a draw range,
      DoubleSide / BackSide / wireframe / map + alphaTest / invisible sources, a missing index, customDepthMaterial,
      morph meshes, a texture onUpdate in a group's first draw, local clipping, a sun and a point light.
    - `shadowgroupedge:300`: the group cases the others leave to other checks: a displacement variant with the shared
      material's side and version, clipping fields alone (array-like planes; customDepthMaterial over clipped sources),
      an empty first group, a getter that renders between two groups.
    - `shadowbatched:600`: BatchedMesh first; one with a customSort that moves a later caster; a subclass whose
      getMatrixAt does the same; a wrapped prototype hook; an own hook.
    - `shadownested:400`: renders of a second shadowed scene from onBeforeShadow, from an index's onUploadCallback,
      from a texture's onUpdate, from a getter inside a run's material switch; and a render of the same scene from
      onBeforeShadow.
- **Mutants** (`mutants-s7.mjs`; the S7c ones run on the S7c scenes): on 8d6113b (Thor) the list has 43 mutants. The run was stopped on purpose after 5 (the coordinator, release trains:
  all mutants run once on the release). Those 5 were killed: the page's counter unmarked (by the minimums), no version
  check, no side check, no wireframe check, no front-face flip. **Not yet run on the final tree:** the other 38: the
  rest of S7 / S7b (cache flush, setup, customDepth / customDistance, FL_SFAST, first users, draw range, point, clip,
  facts) and all of S7c's (groups x10, batched x5, nested x3).
  - Earlier: on 1a2a85f (Thor, before the merges), 35 run: 29 killed and 6 survived. The 6 were a recorder gap
    (multi_draw) and missing scene cases. On hearth on ea58015, the 5 group ones and the batched one were killed;
    morph was dropped as equivalent. The 3 nested mutants have not run on any tree. 'walks inside a walk not
    declined' may survive: in a direct test it showed no difference, and the guard is kept as a defence.
  - growth-hazards' contSetup mutant DIFFERS (killed) on ea58015 and 64531a8.
- **first-touch random test** (`3rs/test/first-touch/run.mjs --tree . --cases 3000`, Thor): 0 different on ea58015 and on 64531a8, as on trunk (shadow organ 15,286 of 17,461 records on the branch, 13,982 of 17,478 on trunk).
- **growth-hazards**: new site `contSetup` (an index onUploadCallback that allocates, inside cont's setup) + mutant `shadow-cont-setup-refresh`: BIT-EXACT with the fix, DIFFERS without (2a8f50e; again on 64531a8).
- **Gate** (`3rs/gate/run.mjs --quick --base 7e89746`, Thor, ea58015): PASS (oracle, size, bundle +458 B WebGLRenderer, unit, diff 18 scenarios 0 mismatches, trace 25/25, coverage shadow 100 %, churn). No second gate after integ/fixes: the coordinator gates the combined set.

## Speed (Mac, render() CPU, this branch over base 87418c3 = s7c + S8, paired by page, Spotlight 0–9)

| scene | pages | base ms | branch ms | ratio [range] |
|---|---|---|---|---|
| matarr 3000 + shadow | 6 | 14.34 | 12.32 | **0.859** [0.851–0.870] |
| batchfirst 10k + shadow | 6 | 9.88 | 8.39 | **0.848** [0.835–0.866] |
| static 10k + shadow | 3 | 7.45 | 7.25 | 0.983 [0.973–0.994] |
| mateach 10k + shadow | 3 | 24.07 | 24.33 | 1.008 [0.998–1.015] |
| skin:50 | 3 | 1.57 | 1.58 | 0.998 [0.994–1.006] |

The last three are level; nothing is claimed for them. The scenes are in the survey harness copy
(`/tmp/claude-fauna-giblfiz/s7c/survey/scenes.js`; the kinds are `mateach`, `matarr`, `lod`, `instmany`, `batched`,
`batchfirst`, `batchlast`). They are not committed, because `3rs/bench-survey` belongs to the survey. The maintainer runs the full 15.

## State

- Merged-ready: yes. Accepted by the coordinator into integ/set2. Contains trunk 378ab0e and integ/fixes 86d757f.
- Final commit: this report's commit. Its source equals 8d6113b.
- Quick gate: PASS on ea58015 (trunk merged, before integ/fixes). On 8d6113b only unit and oracle were run, both PASS.
- Differential: 27/27 IDENTICAL, every counter at its minimum. first-touch 3000: 0 different.
- Speed: matarr 3000 + shadow 0.859; batchfirst 10k + shadow 0.848; static, mateach and skin level (Mac, above).
- Open: the 38 mutants listed above run with the release. The read-only-hook candidate and the batched organ's
  per-instance work are for the optimisation step.
