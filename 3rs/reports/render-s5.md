# Render seam, stage S5: the submit organ (run continuation, main passes)

2026-12-20 (PST), hearth. Branch `render/s5-submit`, off trunk 2c9fd5d; trunk 1bc09ee (fix/shadow-draws) and
3e77c89 (S4, mv mirrors) merged in. Design: `3rs/RENDER-SEAM.md` §6, §7, §10 (S5). Lab notes:
`3rs/LAB_NOTES-render-s5.md`. Spike it grew from: `3rs/reports/submit-spike.md` (branch submit-spike).

## What changed

1. **Plan in Rust, replay in JS.** `renderObjects` is a §8 wrapper (three's loop renamed `renderObjectsStock`,
   body unchanged); it hands each main-pass render list to `submitList` (`src/wasm/submit.js`), which returns false
   when it does not take the list. The kernel (`3rs/kernel/src/submit/`: `plan.rs` decides, `gl.rs` encodes,
   `mod.rs` the format) reads the list's DrawItem table directly (PERM segment, rows, the cull record's kind /
   layers / plain-Mesh bit, the seam's meta, world matrices, the resource spaces) and writes up to FAST_CAP = 2048
   continuation draws per call as command words:
   - `STOCK pos`: three's `renderObject` draws the item (a run start, or an item the plan cannot prove);
   - `FAST pos bits [start count]`: a draw that continues the previous one (same material, same program facts,
     no user code between): the replay issues only what stock would, in stock's order: receiveShadow if it
     changed, the modelView / normal / model matrix uploads whose value differs (`arraysEqual` semantics, from the
     kernel's f32 payload with the `(data, srcOffset, srcLength)` overload), `state.setFlipSided` if the front face
     flips, three's `bindingStates.setup` if the geometry changed, the draw, `renderer.info`;
   - `SYNC k`: the three matrix uniforms' caches take FAST draw k's values before three code runs again.
   The matrix math mirrors three operation for operation (modelView, normal matrix with three's `det === 0`
   branch, `determinantAffine` for the front face), and the draw range clamp mirrors JS `Math.max` / `Math.min`.
2. **Facts in cull's existing sync, only for tables the organ plans.** `M_FLAGS` gains the facts stock reads of
   a material at each draw (side, two-pass, own onBeforeRender, wireframe, uniformsGroups, vertexColors,
   normalMap / anisotropy, class) behind an `MF_FACTS` bit; the geometry space gains `G_DRAW` (f64 x4: draw range,
   index count, position count) and `G_FLAGS` (index, position, 4-component color, tangent, morph, instancing).
   Cull writes them in the loop it already runs over the distinct resources, and only when `DrawItems.facts` is
   set (some list of that table is planned next render); a declined table syncs the old cull bits only. No second
   walk. `G_SHAPE` (brief) was **not added**: at S5 it has no reader (the draw parameters are revalidated every
   render through `G_DRAW`, and a geometry change inside a render is a slot change); R2 says no column without a
   reader.
3. **User code.** The plan reads only memory, so it stops being valid where user code can run:
   - after every STOCK draw whose object or material has a hook, the table's facts are invalidated and the rest of
     the list is planned again; after every STOCK, if the user epoch moved (three's top-line hooks:
     onBeforeCompile, customProgramCacheKey, upload callbacks, texture.onUpdate), the same;
   - a FAST draw whose `bindingStates.setup` moved the epoch (an index upload callback) ends its plan there;
   - at most 4 replans per list (`MAX_REPLANS`), then the rest of the list is three's loop;
   - object hooks are not in memory yet (SCAFFOLD until S6's hook bits): the replay reads `onBeforeRender` /
     `onAfterRender` of each FAST item and draws a hooked one through three, then replans. Hooked items do **not**
     bump the global user epoch: trunk's loop does not, and `shadowBegin` would then take the next shadow pass
     stock (found by the coverage check: shadow fell from 100 to 80 %; lab notes 04:00).
   - The shadow pass's user code (onBeforeShadow / onAfterShadow, an overridden intersectsFrustum) is not seen
     by the user epoch on trunk. A second counter, `shadowEpoch` (render.js), is bumped by the shadow glue
     wherever three's own walk takes over; the organ re-reads its facts when either counter moved since cull's
     sync.
4. **Publication through S4's mirrors (the eager SCAFFOLD is deleted).** S4 landed first, so the planned draws
   publish `modelViewMatrix` / `normalMatrix` the S4 way, with no copy in the usual case: the kernel
   (`mv::submit_write`) writes each part into the slot's `mv` column where its C bit is clear, leaves it where the
   column already holds exactly these bits (an object that did not move), and otherwise flags the draw `B_PUB`. At
   the draw, the glue sets the slot's two C bits (one byte); a `B_PUB` draw copies (`mvPublishFast`: into a
   matrix user code holds, or into a busy column). So FAST draws skip S4's per-draw state read in `mvBoth` /
   `mvSync` and the 25-number copy alike. organ/mv's own main-pass publication (`mvPublish`, opt-in `mvMain`) is
   untouched: it is organ/mv's path, reached only for lists this organ declines.
5. **Declining to stock.** Per list (opaque, transmissive, transparent of one table): a plan whose FAST share is
   below `DECLINE_SHARE` (0.2) on two plans in a row sends that list to three's loop for `PROBE_EVERY` (60)
   renders, then it is planned once more. One low plan is not evidence: a table's first render has only
   stock-built rows. While all three lists of a table decline, cull syncs none of the organ's facts. Whole lists
   go to three's loop for: organ off, no kernel yet, table not complete for this render (cull did not take the
   pass, ArrayCamera / XR), the list edited after the sort, clipping planes, an override material, a
   WebGLNodesHandler, a replaced `renderBufferDirect`, fewer than 4 items.
6. **Coverage counter** (`export const coverage` in submit.js): unit, one draw item of a main-pass list;
   handled, a FAST draw; declined, every other item (a run start, an unproved item, a hooked item, every item
   of a declined list).

7. **One change in S4's glue** (`mvSync`, found by the bench). A FAST draw publishes by setting both C bits; the
   next shadow pass publishes by copy through `mvW`, which clears only `S_CMV`; setProgram's `mvSync` then took its
   slow path for the normal matrix on every caster (a read of the column). The shadow pass's depth / distance
   programs have no `normalMatrix` uniform, so setProgram now passes `p_uniforms.map.normalMatrix !== undefined` and
   `mvSync( o, nm )` syncs the normal part only when it is uploaded (`mvSync( o )` keeps its old meaning). The state
   stays exact: the normal matrix stays current in the column with its bit set, which is what the accessor reads.

## Tests

- **Submit differential, new** (`node 3rs/test/render/submit/run.mjs [--dump-last] [--nodecline]`): pristine r187
  (its own page) against this tree, on organ/mv's seeded scenes (hooks reading other objects' matrices mid-loop,
  hooks moving objects and the camera, handed-out world matrices, weird scales, NaN, multi-camera, shadows,
  transmission). Records the matrix uploads hashed as the slice the call selects, every draw call with its
  arguments, `frontFace`, every value a hook read and a dump of every object's two public matrices. Source trees
  (kernel present at the first render; the SEAM sync-build rule). On the final code: **14/14 IDENTICAL** in each
  mode (dump after the last frame / every frame / declining on), with FAST draws in 12 of the 14 scenes (11 with
  declining on; mixed and shadowuser have none). Mutant (FAST publication sets no C bits): 4/4 scenes DIFFERENT.
- **Gate trace mutant:** no normal-matrix upload in FAST draws: trace 17/25 (static, moving, hierarchy, multi,
  culled, churn, mixed and hooks fail), so the trace exercises the FAST path.
- **organ/mv's differential** (`3rs/test/mv/run.mjs`, sync build): with the organ on, flat:1000 is DIFFERENT
  because the page hashes the upload argument `v` whole and FAST draws upload `( MEM_F32, offset, 16 )`. A scratch
  copy whose two upload wrappers hash the selected slice (the only change): **14/14 IDENTICAL** (multicam: raw NaN
  payload bits differ, canonical equal, the class S4 accepted). Proposal 2.
- drawitems 124,717/124,717; spaces 536/536; mirrors 35/35.

## Speed

`3rs/bench/submit/` (copied from `3rs/bench/shadow-draws/wf`): one Chrome page, each variant its own module
graph (no function shared): **pristine r187** (`/home/giblfiz/hearth/3rs-three-r187`), **trunk** 5d1e133, **s5**
this tree. hearth's RTX 3060 through ANGLE / Vulkan (headless; `chrome-wrap.sh`, `RS3_VK=nvidia`), vsync and the
frame limit off. render(): CPU time of mutate + render(), variants interleaved per rAF, median of 40 ticks per
round, median of 8 rounds. Frame: rAF-to-rAF interval with only that variant drawing, median of 20 per block,
median of 12 blocks. `out/full3.json`, load average 1.4 to 3, `node 3rs/bench/submit/table.cjs out/full3.json`.

| scene | pristine render() ms | trunk | s5 | s5 / pristine | s5 / trunk (round range) | frame s5 / pristine | frame s5 / trunk | FAST share |
|---|---|---|---|---|---|---|---|---|
| static:10000 | 12.05 | 9.69 | 4.68 | x0.39 | x0.48 (0.47-0.55) | x0.58 | x0.73 | 1.00 |
| static:50000 | 74.96 | 75.38 | 25.30 | x0.34 | x0.34 (0.33-0.36) | x0.37 | x0.37 | 1.00 |
| moving:10000 | 20.20 | 18.69 | 7.01 | x0.35 | x0.37 (0.37-0.39) | x0.38 | x0.41 | 1.00 |
| moving:50000 | 104.73 | 92.54 | 31.61 | x0.30 | x0.34 (0.33-0.35) | x0.30 | x0.35 | 1.00 |
| unique:10000 | 56.56 | 53.57 | 54.73 | x0.97 | x1.02 (0.99-1.04) | x0.98 | x1.01 | declined |
| unique-moving:10000 | 54.59 | 53.00 | 55.13 | x1.01 | x1.04 (1.02-1.06) | x1.01 | x1.00 | declined |
| unique-moving:50000 | 295.72 | 282.21 | 284.54 | x0.96 | x1.01 (0.98-1.03) | x0.96 | x0.99 | declined |
| static:10000 +shadow | 38.00 | 36.86 | 22.07 | x0.58 | x0.60 (0.58-0.61) | x0.57 | x0.58 | 1.00 |
| moving:10000 +shadow | 41.97 | 39.87 | 23.48 | x0.56 | x0.59 (0.57-0.60) | x0.55 | x0.59 | 1.00 |
| moving:50000 +shadow | 196.70 | 188.30 | 110.18 | x0.56 | x0.59 (0.58-0.60) | x0.56 | x0.58 | 1.00 |
| unique-moving:10000 +shadow | 108.61 | 100.13 | 101.24 | x0.93 | x1.01 (0.99-1.03) | x0.94 | x1.01 | declined |
| multi:10000 | 57.07 | 48.44 | 33.88 | x0.59 | x0.70 (0.68-0.74) | x0.60 | x0.68 | 0.99 |
| mixed:10000 | 33.49 | 35.19 | 28.77 | x0.86 | x0.82 (0.75-0.88) | x0.86 | x0.82 | 0.32, 3 lists declined |
| mixed:50000 | 148.02 | 163.20 | 125.52 | x0.85 | x0.77 (0.72-0.83) | x0.84 | x0.78 | 0.42, 3 lists declined |

(full3 ran before the `mvSync` change of item 7; it affects only the shadow pass, below.) Crossings per frame:
ceil( n / 2048 ) per planned list (5 at 10k, 25 at 50k), against ceil( n / 128 ) for organ/mv's opt-in main runs.

**Where the organ declines** (unique: every draw starts a run): no slower than pristine (x0.96 to x1.01), but
x1.01 to x1.04 against trunk in render(), consistently across rounds; the whole frame does not resolve it
(x0.99 to x1.01). About 1 ms at 10k items. Not cull's collect (cached across renders); the probes (two planned
renders every 62) are outside the medians. Open (State).

**Shadowed scenes, trunk vs this branch** (the maintainer's question; shadow-pass time from the scenes' own timer,
median of rounds):

| run | scene | pristine | trunk | s5 | s5 / trunk per round |
|---|---|---|---|---|---|
| full3 (before item 7) | static:10000 +shadow | 13.04 | 14.67 | 15.68 | |
| full3 (before item 7) | moving:50000 +shadow | 65.59 | 71.32 | 75.24 | |
| after item 7 | static:10000 +shadow | 9.61 | 10.06 | 9.75 | 0.92 to 1.04 |
| after item 7 | moving:10000 +shadow | 11.70 | 13.73 | 14.15 | 1.00 to 1.09 |

With fix/s4-shadow-cost merged, trunk's shadow pass is about +0.5 ms over pristine at 10k on hearth (it was +3).
S5 after item 7 adds nothing in static; in moving (10 % of objects move every frame) it still adds about 0.4 ms
(3 %) to the shadow pass, unexplained (State), while the same frame is x0.59 of trunk overall.

**S4's per-draw exactness cost** (20 to 30 ns per draw on the JS path): a FAST draw calls neither `mvBoth` nor
`mvSync`; it publishes with one state-byte write (a copy only for held matrices or a busy column). It is part of
what the s5 / trunk ratios above contain; it was not isolated.

THRESHOLD_SECTION

## Bundles

`gate --only bundle` against 5d1e133: Object3D only +3,689 B, Scene+Mesh+BoxGeometry+camera +3,619 B, +Raycaster
+3,269 B, +AnimationMixer +3,957 B, WebGLRenderer app +6,454 B min+gzip; no new wasm module. kernel.wasm
18.5 -> 24.4 KB: `submit_plan` is 5.7 KB of it, and the kernel is embedded in every entry. Declared in
`3rs/BUNDLE-CHANGES.md` (bundle PASS). Outlining the encoders and keeping loops rolled did not shrink it
(23,337 vs 23,268 B of code), so it was reverted. Tree-shaking: `node 3rs/shake-report.mjs` unchanged in kind
(Object3D only keeps KERNEL, no renderer). Proposal 1.

## Memory and columns

- Geometry space: `G_DRAW` (f64 x4) and `G_FLAGS` (u32): 36 bytes per geometry slot. Material: no new column
  (`M_FLAGS` gains bits).
- Object column `mv` (S4's, 200 bytes per slot): registered on the organ's first plan, so on every page that
  renders a list it plans (S4 / fix/s4-shadow-cost no longer allocate it on default pages; this does, for pages
  that draw through the organ).
- Organ scratch, made on the first plan: 536-byte parameters, command words (4 x 2048 + 16 u32), f32 payload
  (41 x 2048) and f64 values (41 x 2048): about 1 MB.

## Three's files touched (against trunk)

- `src/renderers/WebGLRenderer.js`: the `renderObjects` §8 wrapper (`renderObjectsStock` is the previous body
  unchanged) and one import; S4's 3RS line in setProgram passes the `nm` argument (item 7).
- `src/wasm/`: submit.js (new), render.js (facts, frameStamp / frameEpoch, shadowEpoch, stockMaterialHook,
  G_DRAW / G_FLAGS, DrawItems fields), cull.js (CF2_MESH, facts in the sync), shadow.js (the `shadowWalk` wrapper
  bumping shadowEpoch when three's walk takes the pass), mv.js (stock hooks exported, mvPublishFast, mvSync's `nm`).
- Kernel: `submit/{mod,plan,gl}.rs` (new), render.rs (MF_* / GF_*, G_DRAW / G_FLAGS ids), cull.rs (FL_TWO_PASS on
  rows, CF2_MESH), mv.rs (`submit_write`), lib.rs (the module).

## Deviations from the brief

- **No JS pack.** The plan reads the DrawItem table and the spaces directly (S6's "the plan reads rows directly",
  done now); what memory does not hold yet (object hooks, receiveShadow) the replay reads per FAST item.
- **`G_SHAPE` not added** (no reader at S5; R2).
- **Shadow-pass epoch:** a second counter (`shadowEpoch`) rather than bumping the user epoch, which would have
  made organ/mv and shadowBegin go stock for good. After S3, its resume sites call `userCode()` themselves; the
  counter remains for walks three takes whole.
- **Eager publication never shipped:** S4 landed first, so the planned draws publish through the mirrors, and my
  eager SCAFFOLD was deleted. organ/mv's own `mvPublish` (opt-in main runs) is untouched.

## Hazards / holes

1. Object hooks are read per FAST item in JS (SCAFFOLD until S6's hook bits); a page with many hooked objects
   replans at each and hits the 4-replan cap, after which the list is three's loop (mv's scenes hooks / usercode
   show it).
2. A list whose length changes during the replay (user code pushing to it) goes to three's loop for the rest.
3. The facts are per render; user code between cull's sync and the draw is caught by the two epochs. Code that
   changes a material or geometry without passing a top-line hook or an object hook (e.g. inside a texture's
   image decode callback that runs during the render) is not seen; same hole as cull's own sync.

## Proposals (maintainer-only files, not edited)

1. **RENDER-SEAM §6 / SEAM.md, bundles:** a render-path wasm module (cull, shadow, mv, submit kernels) loaded on
   the first render instead of the core kernel, so Object3D-only apps stop paying for draw code (here +3.7 KB).
2. **3rs/test/mv/page.html** (organ/mv's test, not maintainer-only but not mine): hash `( data, srcOffset,
   srcLength )` uploads as the selected slice, as the gate's recorder does since S0; otherwise it reports any
   organ that uploads from wasm memory as DIFFERENT.
3. **Gate coverage workload** (`3rs/gate/pages/coverage.js`): its render step gives each of its 200 meshes its own
   material, so submit counts 0 % handled there (correctly). A second render step with shared materials would let
   the coverage check guard this organ.

STATE_SECTION
