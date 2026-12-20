# Render seam, stage S3: shadow on the seam

2026-12-20 (PST), hearth + summerhome. Branch `render/s3-shadow`, off trunk 1bc09ee; trunk 6b754c1 (S4) merged in.
Design: `3rs/RENDER-SEAM.md` §5 and §10 (S3). Lab notes: `3rs/LAB_NOTES-render-s3.md`. Not here: S7 (shadow draws
through the replay), S5 (submit). No three.js file is touched by this stage.

## What changed

1. **Validity from the frame context, no handover.** `cullTake`-style `cullLast()`, `cullValid()` and
   `cullShared` are deleted, with cull's SCAFFOLD fields (`c.stamp/scene/objects/frame/lastStale/ptr/count/objs`).
   Each shadow walk asks `renderCurrent( objects, orderOf( scene ) )` (render.js): the depth whose per-render sync
   is still the last thing that happened. That means the stamp last issued is that sync's (no `render()` began
   since), the user epoch has not moved since the sync, the same renderer made it (`objects`, kept JS side by
   depth), and it was for the same order (address, count, and a new frame field `ostamp`, the order's build stamp:
   orders are rebuilt in place). The shadow pass gets no depth from three, which is why it asks for "the latest
   sync" rather than a depth. A render that throws after its sync leaves a context that the next `render()`
   replaces before anything reads it (old shadow hazard 2 closed).
   - `renderSync` takes a fresh stamp when another was issued since this depth's `renderBegin` (a nested render
     in `scene.onBeforeRender`), so the latest sync is always the latest stamp.
   - `renderUnsync( depth )`: cull's memory-full path, replacing `_last = null`.
   - The epoch rule is R3's (user code since the sync), not the old "since the last shadow pass began", which also
     declined after user code in the previous frame's draws. Shadow trace diff: declined walks 125 → 79.
2. **Stale matrices without a list.** cull leaves `CF_STALE` set on its records until its next `cullProject`
   (cleared from one module-level list of record addresses), so the shadow kernel reads cull's verdict on
   handed-out world matrices directly. Nothing else reads the bit between passes.
3. **Cast / receive bits in the object column.** The separate seam column `shadow` (1 byte per slot) is gone. The
   bits live in byte +27 of the cull record (`Rec.sf`, the former `_pad`; RENDER-SEAM §2.2 said byte 26, which is
   cull's `CF2`): 1 `castShadow`, 2 `receiveShadow`, written by the same accessors. A third bit, 4 `SF_BLIND`, is
   set by cull's `classify` when a class or an own property shadows `castShadow` / `receiveShadow`. Such an
   object gets a stock row (its own test is stock's). Before, one such object sent the whole scene's shadow pass
   to stock, through a per-order-build JS scan of every object, which is now deleted. As with cull's four
   properties, an own property defined after the object was classified is not seen (hazard 3, unchanged).
4. **Shadow DrawItem tables.** `shadow_run` writes rows into `shadowDrawItems( light.shadow, face )`. The face is
   the k-th walk of that LightShadow at the current stamp, because `getFrustum( face )` returns the same object for
   every face. Rows use the S2 continue protocol: `NEED_ROWS`, the glue grows the table and the walk's modelView
   block (copying the rows already written), and the kernel continues. In steady state there is 1 crossing per
   walk, plus 1 per doubling in a fresh table's first render. Rows are in traversal order, which is draw order:
   - items, list 0: OSLOT, OPOS, GEO, MAT, GROUP −1, `FL_UPDATE`, `FL_MVS`;
   - `LIST_NONE | FL_STOCKPOS`: OSLOT, OPOS.

   `PERM` is not written and `len[0]` counts the items. `FL_MVS` = 64 is S4's `E_MVS`: the row's modelView is in
   the walk's block, not in the `mv` column. A material array is one row (MAT 0), and the glue expands its groups.
   cull's GOS scratch is no longer borrowed. The JS loop reads OPOS / LF / OSLOT and takes geometry and material
   by slot (`slotGeometries` / `slotMaterials`, cull's SG / SM exported as plain arrays).
5. **User code in a walk bumps the user epoch** (`resume` before stock's `renderObject` runs a hook or a user
   `intersectsFrustum`). This replaces `_hookStamp`, and the rest of the render's shadow pass is then stock's
   through `renderCurrent`. That is the §7.1 rule S5's replay expects.
6. **S4 merged.** The kernel keeps S4's mv-column path (`crate::mv::model_view`, `mvColumn`,
   `mvPublishShadowAt`, `mvW` in `stockOne`). It is not duplicated: only S4's `E_MVS` became `FL_MVS` in the row.

The shadow draws are unchanged (`getDepthMaterial`, `renderBufferDirect` per caster); that is S7.

## Tests

- Shadow GL trace diff, `3rs/bench/shadow/diff.mjs quick`: pristine r187 against this tree off and on,
  32 seeded scenarios (lights d/s/p/ds/dsp/dspd/ssss/pp/ddd × pcf/basic/vsm, LODs, hooks, CSM, manual / auto
  map, type flips, odd orders, clipping). **0 differences**, 1,337,304 GL calls and 238,551 draws per variant,
  on trunk 1bc09ee before the change and on S3 after it (walks 747, declined 125 → 79, resumes 19 → 19).
- `node 3rs/test/render/drawitems.mjs` 124,717 / 124,717. `node --expose-gc 3rs/test/render/spaces.mjs`
  536 / 536 (+9 for `renderCurrent`: own sync, another renderer, an order rebuilt in place, another size, user
  code, a render begun since, the latest of two syncs, a sync after a nested render, unsync).
  `node 3rs/test/render/mirrors.mjs` 34 / 34.
- `node 3rs/test/mv/mutate.mjs` (build with `rollup.sync.config.js`; the fetched build runs every organ stock):
  **17 / 18 caught**. The two S4 shadow mutants were rewritten for the table loop and are caught. MISSED:
  "upload callbacks not treated as user code" (scene `shadowuser`). I probed it: in that scene the dyn
  geometries' upload callbacks fire in cull's `objects.update` (some dyn meshes are in view), never inside a
  shadow draw. S3's walk reads only live state after the sync (visibility, cast bits, layers, frustumCulled,
  the slab's world matrices), so the callback's edits do not change its output, and the mutant cannot be seen in
  this scene. Trunk's walk could see it because it worked from cull's `lastStale` snapshot. The hook is still
  needed (a callback could edit a bounding sphere after the sync). A scene with an upload inside a shadow draw
  would catch it again. **Proposal for the mv owners**: move the dyn meshes fully out of view.

## Speed

Measured on summerhome (M1 Max, Chrome 159 headless, ANGLE Metal), with real draws. Each build ran in its own
fresh page against **pristine r187 in its own page** (`3rs/bench/shadow-draws/prof.mjs`, 80 warm-up frames,
3 × 120 timed frames). Results and logs are in `3rs/bench/shadow-draws/s3-results/`.

Static 10k + shadow (one directional light, 10,000 casters, 20,001 draws a frame). Values are ms, the median of 3
timed blocks; three rounds are shown as r1 / r2 / r3. Stock was measured in each pair: 4.07 to 4.16 ms shadow pass
and 12.8 to 13.1 ms render.

| build | shadow pass | render() | shadow vs stock |
|---|---|---|---|
| pristine r187 | 4.07-4.16 | 12.8-13.1 | 1.00 |
| trunk 1bc09ee (before S3, before S4) | 4.49 / 4.66 / 4.54 | 12.22 / 12.64 / 12.34 | 1.10-1.13x slower |
| S3 on 1bc09ee (57a8773) | 4.50 / 4.54 / 4.54 | 12.26 / 12.38 / 12.36 | 1.10-1.11x slower |
| trunk 6b754c1 (with S4) | 5.95 / 6.00 / 5.96 | 13.50 / 13.56 / 13.59 | 1.46-1.47x slower |
| S3 + S4 (this branch) | 5.90 / 5.91 / 5.94 | 13.44 / 13.48 / 13.48 | 1.44-1.46x slower |

An earlier pair run (S3 + S4 against trunk 6b754c1, 3 rounds) gave the same picture:

| scene | S3 shadow pass | trunk shadow pass |
|---|---|---|
| static 10k + shadow | 5.90 / 5.90 / 5.90 | 6.03 / 5.89 / 5.98 |
| moving 10k + shadow | 5.96 / 5.91 / 5.99 | 5.92 / 5.89 / 5.99 |

Reading:

- **S3 is speed-neutral.** On both bases the shadow pass is within 0.0 to 0.1 ms, and render() is level or up to
  0.1 ms faster. The organ takes every walk (coverage 560 / 0), with 568 crossings for 560 walks (8 growths in
  the first frame). It does **not** close the 10 to 13% gap that shadow-draws left. That gap is in the draws:
  `setProgram`, `useProgram`, `countLightProbeGrids`, `worldOfDraw`. The walk is not where it is: `shadowWalk`
  self time is about 0.25 ms a frame, against stock's `intersectsObject` + `multiplyMatrices` self time
  (about 1.5 ms).
- **New and not S3's: trunk regressed at the S4 merge.** At 10k the shadow pass went from 4.5 to 6.0 ms and
  render() from 12.3 to 13.5 ms. The whole shadowed frame is now slower than stock on the M1 (render() 0.95x),
  where 1bc09ee was 1.05x faster. Self-time deltas, 1bc09ee → 6b754c1:
  - `useProgram` +0.61 ms
  - `countLightProbeGrids` +0.53 ms (it was not in 1bc09ee's top list)
  - `getNormalMatrix` +0.36 ms (new)
  - `setProgram` self +0.21 ms

  These are S4's / S5's functions (`setProgram`, `mvSync`, the normal-matrix path), so I left them alone. This
  harness hands nothing out: `prof.js` and `scenes.js` read neither `modelViewMatrix` nor `matrixWorld`. The S4
  report measured `drawShadow` in a micro-bench, not a fresh page with draws.
- Decline rule (brief item 4): the shadow organ's own work is faster than stock's walk in every case I measured,
  so it has nothing to decline. Sending the walk to stock would not touch the draw-path cost above.

hearth (x86): not measured for speed. The gate's trace and diff ran there.

## Bundle, crossings, memory

- `node 3rs/shake-report.mjs`: Object3D only 337,457 B (KERNEL), Scene+Mesh 688,076 (KERNEL GEOM),
  +Raycaster 728,403 (+RAYCAST), +AnimationMixer 502,747 (+ANIM). Tree-shaking works. Gate bundle: largest change
  +27 B (WebGLRenderer app) against 6b754c1. kernel.wasm 18,521 → 18,482 B. Nothing runs on import.
- Crossings: 1 per (light, viewport) walk in steady state (as before), +1 per table doubling.
- Memory: −1 seam column (`shadow`, 1 B per slot). +54 B per shadow-table row and +128 B per row of the modelView
  block, per (light, viewport), sized by casters (64-row minimum, same shrink rule as S2). The old block was
  128 B per **order position**, shared by all walks. A point light with 10k casters now holds six tables of
  about 3 MB each (16,384 rows), where before it held one 1.6 MB block at 10k positions. **This is a cost**: S7
  needs the tables, but if memory matters before S7, the faces could share one table.

## Three's files touched

None. `WebGLShadowMap.render`'s two calls (`shadowBegin()`, `shadowWalk( culled, ... )`) are unchanged. `culled`
is now a boolean (the kernel is there), and `cullProject`'s `frame` argument is now unused (kept, to leave
WebGLRenderer.js alone).

## Hazards

- Old 2 (a throw between cull and shadow) is closed. Old 10 / 11 are unchanged in kind. 11 (the epoch is per
  process) is narrower: only user code after the latest sync declines.
- `renderCurrent` accepts a direct `renderer.shadowMap.render( ... )` call made after a completed render when
  nothing happened since. That is the same as the old `frame` check: the spheres are those of that render.
- An upload callback that fires inside cull and edits a geometry's bounding sphere is caught by the epoch only
  because `hookUpload` bumps it. See the missed mutant above.
- Face index by walk count: if user code starts a `render()` between two faces of a light, the remaining faces
  reuse table 0 and later indices. This is harmless: each walk consumes its table before the next begins.

## Proposals (maintainer-only files not edited)

1. SEAM.md "found the hard way": the mv differential and mutants must be built with
   `3rs/bench/rollup.sync.config.js`. With `rollup.config.js` (the fetched kernel), mutants targeting organ code
   are silently "missed", because nothing but stock runs in the first task.
2. Look at S4's shadowed-frame regression on the M1 (table above) before S5 / S7 build on it.

## State

- Merge-ready: **yes** (S3 itself). Not pushed. Trunk 6b754c1 merged; tree clean.
- Gate: `GATE_PORT=8570 node 3rs/gate/run.mjs --quick --base 7e89746`. On 7fee598, the code merge commit (with
  only lab notes uncommitted), it **PASSED**:
  - oracle 4985 × 3 bit-exact
  - unit +0 −0
  - diff 12 scenarios, 0 mismatches
  - trace 25/25 identical (83,159 GL calls)
  - coverage shadow 100%, cull 100%
  - bundle +27 B
  - churn 19.3 = 19.3 MB

  **Final gate on 1124ed5** (the report commit; code identical to 7fee598): **PASS**, 455 s, all components as above (churn 30.3 = 30.3 MB; that page's reclaim varies run to run, as S1/S2 saw).
- Speed: S3 is neutral (shadow pass ±0.1 ms on both bases, M1, pristine r187 in its own page, with draws). It
  does not close the shadow gap; trunk's own gap widened at S4 (shadow pass 1.10x → 1.46x of stock).
- Left: S7 (draws through the replay; the tables are ready), `PERM` for shadow tables (not needed while rows are
  draw order), the missed mutant's scene (mv owners), and S4's regression.
