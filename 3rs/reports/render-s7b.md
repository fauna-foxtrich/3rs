# Render seam, stage S7b: the rest of the shadow replay (point lights, local clipping, declined scenes, the ceiling)

2026-12-23, hearth + summerhome + thor. Branch `render/s7b-shadow`, off trunk b90e371, trunk merged in up to 7832685 (152fbdf, 929feaa growth-hazards, 5b64a53 wasm-uploads, 7832685 cull/coverage) (worktree
`/home/giblfiz/hearth/3rs-wt/s7b`). Lab notes: `3rs/LAB_NOTES-render-s7b.md`. Read first: `render-s7.md`, RENDER-SEAM §6, §10.
S7 left four things: (a) point-light shadows and local clipping skipped the replay, (b) shadowed scenes whose main lists
the submit organ declines got nothing (no geometry facts), (c) about half the measured S7 ceiling was unclaimed, (d) the
RENDER-SEAM §10 update sat in render-s7.md as a proposal.

Guesses written down before any Mac number (lab notes, 08:15): (a) point lights pay > 3 %: 65 %; clipping pays like the
sun scenes: 75 %; (b) the unique-material ceiling is under 3 %: 70 %; (c) the remaining shared-material ceiling is
over 3 % on at least one scene: 50 %.

## Ceilings, measured before building (Mac, render() CPU, variant over trunk b90e371, paired by page)

| ceiling | tree | scene | pages | ratio [range] | shadow pass ms | decision |
|---|---|---|---|---|---|---|
| (a) point light | `pc`: replay forced on point walks, no modelMatrix upload (unsafe) | static:10000:point | 3 | 0.824 [0.799–0.859] | 6.57 → 4.69 | build |
| (a) clipping | `pc` + facts forced | static:10000:clip | 2 | 0.905 [0.895–0.915] | 4.68 → 3.38 | build |
| (b) unique geometry | `uq`: facts synced free for every scene | unique-moving:10000:shadow | 2 | 1.014 [1.008–1.020] | 9.80 → 9.14 | decline these |
| (b) unique, no shadow | `uq` | multi:10000 | 2 | 1.008 | – | (cost of syncing) |
| (c) the rest | `nopub` / `bare` | moving:10000 / :50000 shadow | 0 | not run | – | undecided |

The clipping ceiling first showed 0 runs: with local clipping the submit organ declines the main lists, so no facts,
so no FL_SFAST rows. Clipping and (b) are the same fix. (b) on unique geometry gains 0.7 ms in the shadow pass and
pays it back in the facts sync, so the walk asks for facts only when its casters share geometry. (c)'s ceiling
variants were built and queued but never got the Mac lock (20+ waiters, 08:30–11:20); under the 11:20 rules they were
cancelled, so (c) has no number and nothing was built for it.

## What changed

1. **Kernel** (`3rs/kernel/src/shadow.rs`, +40 lines). A point light's walk (`R_POINT`) writes rows of 34 f64, not 18:
   after the modelView and the draw range, the world matrix, for the distance material's `modelMatrix` upload (the row
   is not `CF_STALE`, so the slab holds what `object.matrixWorld` says). Two counters go back to the glue: `plain`,
   the rows that are plain single-material Meshes with a current sphere (facts synced or not), and `same`, those whose
   geometry is the previous plain row's. The parameter block grew from 360 to 368 bytes.
2. **Glue** (`src/wasm/shadow.js`).
   - *Point lights.* `progCtx` accepts a program with `modelMatrix` (MeshDistanceMaterial), and a run starts on one only
     in a point light's walk. `cont()` uploads `modelMatrix` where `arraysEqual` fails against the previous draw's
     (setProgram's order: modelView, then modelMatrix), and `flush()` writes its uniform cache. The custom material a
     run checks is `customDistanceMaterial` for a point light, `customDepthMaterial` otherwise, as `getDepthMaterial`
     reads them.
   - *Local clipping.* The whole-walk decline is gone. `getDepthMaterial` copies `clippingPlanes`, `clipShadows` and
     `clipIntersection` from the source onto the depth material, and setProgram's `clipping.setState( dm, camera,
     useCache = true )` inside a run (same camera, same material id) rewrites exactly what the run's first draw left,
     so a run goes on across a source-material switch only if those three fields are the run's. (An Array of planes with
     `clipShadows` makes a variant depth material per source, which already ends the run; only array-like planes reach
     the shared depth material with clipping on, and the test scene has them.)
   - *Facts for declined scenes.* With local clipping the submit organ declines every main list (`gated`), and with
     unique materials it declines them by its share rule, so cull synced no geometry facts and no row was `FL_SFAST`. A
     walk whose plain casters mostly share the previous one's geometry (`same >= 64` and `same >= plain / 2`) now sets
     `ord.shadowFacts` (the seam's per-scene order record, not a user object), and cull syncs the geometry facts (not
     the material facts) in the same pass over the distinct geometries for the next 8 stamps of that scene.
     A walk of unique geometries does not ask (ceiling B), so that scene keeps trunk's code path.
3. **Not built** (c): the rest of the S7 ceiling (publish and bare-loop variants). No Mac number was taken
   (see Ceilings), so nothing is claimed and nothing was built.

Files outside this organ (minimal, named for their owners): `src/wasm/cull.js` +4 lines (the `gfacts` condition,
cull2's file), `src/wasm/slab.js` 1 field in the order record literal (`shadowFacts: 0`, inst's file). No new
property on user objects; the draw-path loads in `cont()` are trunk's plus one (`customDistanceMaterial` in a point
light's walk, the field `getDepthMaterial` reads there).

## Tests

- **Differential** (`node 3rs/test/render/submit/run.mjs`, GL stream against pristine r187): 20/20 IDENTICAL on 21b1813, 892f7b2 and the gated tree 2e04c37 (Thor). Shadow FAST
  draws: shadowruns 7,697, shadowvsm 3,265, hookbits 5,328, shadowpoint 14,702, shadowclip 7,364, shadowunique 6,698
  (vsm:1000 4); the 14 S5/S6 scenes as on trunk. The new scenes are in
  `3rs/test/render/submit/scenes-s7b.js`: `shadowpoint:1500` (two point lights and a sun; coincident casters,
  negative scales, a customDistanceMaterial mid-run, a customDepthMaterial that a point run ignores, a map + alphaTest
  variant, a morph target, a drawRange, a light moved, a shadow camera's far changed), `shadowclip:1500` (local clipping
  with Array planes and clipShadows, the same planes without, clipIntersection, an empty array, array-like planes on one
  object with differing clipShadows / clipIntersection, a global plane added and removed, localClippingEnabled off and on),
  `shadowunique:1200` (a material per caster, geometries in blocks, so the facts come only from the walk's request;
  a drawRange change, an index removed, a morph geometry, a geometry swap, shadow maps not updated for a frame).
- **Mutants** (`node 3rs/test/render/submit/mutants-s7.mjs`, now over the S7 and S7b scenes): 23/23 killed on 21b1813 and 2e04c37 (Thor), the 9 new ones included:
  customDistanceMaterial ignored; point: no modelMatrix upload, upload without arraysEqual, no modelMatrix cache flush,
  modelMatrix taken from the modelView slot; clip: no clipping-field check, clipShadows not compared, clipIntersection
  not compared; facts synced once and never refreshed (cull.js). Trunk's `3rs/tools/growth-hazard-mutants.py`: 14/14
  caught (3 crash, 11 differ, as in growth-hazards.md); its two shadow patterns were retargeted to this branch's text
  (`mvAt + r * stride`, the point/depth custom-material ternary), the only change to that file.
- **Gate**: see State.

## Speed (Mac summerhome, render() CPU, branch over trunk, paired by page, fresh Chrome per run, Mac lock held)

Under the 11:20 rules: branch against trunk only, on the scenes the work should speed up, plus the ones that could be
slower. Branch = 21b1813 (this work over trunk 929feaa); trunk = 929feaa. The later merges (5b64a53's setupCall,
7832685's cull kinds) came after these runs; they change both sides alike, and the maintainer's full run covers them.
Spotlight was indexing each fresh Chrome profile until 12:27 (coordinator): pages before that time carry that noise on
both sides, and these rows are kept because their differences are well over 5 %.

| scene | pages | trunk render / shadow ms | branch render / shadow ms | branch / trunk render [range] (p) | frame |
|---|---|---|---|---|---|
| static:10000:point | 6 (p6 clean) | 10.21 / 6.53 | 8.44 / 4.82 | **0.822** [0.804–0.834] (<0.01) | 0.826 |
| static:10000:clip | 6 (p6 clean) | 12.36 / 4.71 | 11.23 / 3.48 | **0.912** [0.900–0.929] (<0.01) | 0.903 |
| unique-moving:10000:shadow (declines) | 3, clean | 47.86 / 9.69 | 48.25 / 10.00 | 1.004 [0.990–1.013] (0.62) | 1.004 |
| moving:50000:shadow (shared, S7's path) | 3, clean | 43.10 / 17.09 | 42.83 / 17.32 | 0.999 [0.989–1.015] (0.93) | 1.000 |

The decline row, ceilB, rested on a 1.4 % difference taken before the Spotlight fix, so it was queued again clean
(`uq`, facts free, against trunk b90e371): 3 clean pages, 1.022 [1.009–1.036] (p 0.11),
shadow pass 9.72 → 9.34 ms. Syncing the facts for unique geometry costs more than the 0.4 ms it saves in the shadow
pass, so the decline stands. (Spotlight before each run: 0–13.)

Not taken: pristine r187 (the 11:20 rules), the other 11 scenes (the maintainer's full run), and the (c) ceiling.

## RENDER-SEAM

Applied to `3rs/RENDER-SEAM.md` on this branch: §6 gets item 4, the shadow form of the continuation lemma (depth
material identity, side, version and clipping fields replace the program-state compare; modelMatrix for the distance
material; clipping.setState idempotent under useCache). §10's S7 row now says done (merged b90e371, Mac 0.85-0.88 on
shared-material shadowed scenes), and an S7b row records this stage.

## State, and what's next

Branch `render/s7b-shadow`, gated commit 2e04c37 (only this report and the lab notes after it) (trunk 7832685 merged in). Thor quick gate PASS (oracle 45 within tolerance, kernel.wasm 30,029 B, bundle +571 B largest, unit +0 −0, diff 1,227,501,664 cases 0 mismatches, trace 25/25, coverage shadow 100 %, churn PASS). Differential,
mutants and growth mutants on the same tree: differential 20/20 IDENTICAL (shadow FAST counts as above), mutants 23/23 killed, growth mutants 14/14 caught.

Changed in files that other branches own (minimal edits): `src/wasm/cull.js` (`SHADOW_FACTS_SPAN` and `gfacts` in
`syncInputs`; cull2/coverage), `src/wasm/slab.js` (`shadowFacts: 0` in the order record; inst),
`3rs/tools/growth-hazard-mutants.py` (two patterns retargeted; growth-hazards).

**Next stage, not built here: cull's new caster kinds in the shadow replay.** Since 7832685 cull handles skinned,
instanced and batched meshes and material arrays in its kinds table, but they reach the shadow walk as K_ESC (skinned,
instanced) or with no material slot (arrays), so the stock loop draws them. To bring them in:
1. the kernel walk needs a kind-aware FL_SFAST test, and a per-kind row: material arrays give one row per group (the
   depth material is chosen per group material, and a run ends at each change of the source's side or clipping);
2. skinned meshes need `bindMatrix` / `bindMatrixInverse` and the bone texture bound per draw (setProgram's skinning
   uploads) in `cont()`, with the same arraysEqual cache as modelMatrix; instanced meshes need the instancing
   attribute setup (a binding change on every draw, so they gain only where they share geometry), and batched meshes
   need their own texture uploads;
3. each kind gets its own differential scene and mutants, and a Mac ceiling first: skinned scenes are bone-bound, and
   the S7b finding (unique geometry gains nothing) suggests instanced/batched will be level.
