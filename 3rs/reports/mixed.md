# mixed:10000 below pristine on the Mac: found and (mostly) removed

2026-12-20, hearth + summerhome (M1 Max, Chrome 159, ANGLE Metal). Branch `fix/mixed`, off trunk 5d1e133. Lab notes:
`3rs/LAB_NOTES-mixed.md`. Mac logs and scripts: `3rs/bench/shadow-draws/mixed-results/`. Harness:
`3rs/bench/shadow-draws/prof.mjs` (pristine r187 in its own page, then the tree in its own page; three 120-frame
windows, median render() each; "ms" below is the mean of the three).

## Answer

It was not one regression. Two things, and the second one hid behind the first:

1. **A JIT lottery in three's own uniform code, which pristine plays too.** Every `SingleUniform` cache comes from one
   allocation site in `WebGLUniforms.js` (`this.cache = []`). The first boolean uniform (`isOrthographic`,
   `receiveShadow`, through `setValueV1i`) stored into a cache that is still young teaches that site
   PACKED_ELEMENTS, and every cache made after it starts generic: each matrix upload then boxes 16 HeapNumbers
   (`copyArray` 0.79 ms a frame instead of 0.22, `setValueM4` 1.30 instead of 0.82). Whether the site is taught
   depends on GC timing, so it is decided per page. Instrumented (`--allow-natives-syntax`, elements kind of cache
   and value at each `copyArray`): pristine `D16 <- D16` (PACKED_DOUBLE), 5d1e133 `O16 <- D16` 1.28 M times.
   Pristine lands in its slow mode (12.0-12.3 ms) in roughly half the pages and in its fast mode (11.1-11.3 ms)
   otherwise; that alone is a ±0.05 swing in any single "x pristine" figure.
2. **Megamorphic loads on the draw path.** The mixed scene draws seven classes (Sprite, Line, LineSegments,
   LineLoop, Points, Mesh, InstancedMesh), more than V8's four maps, so every property load on `object` in the
   draw loop is megamorphic. Trunk's `worldOfDraw` made four symbol loads on the object (kMatrixWorld, kForeign,
   kSlot, kWV, plus a store) and is called two or three times per draw; `mvBoth` / `mvSync` two each. Bound
   experiment (same uniform fix on both sides): 13.08 ms; `worldOfDraw` cut to one load 12.18; plus
   `mvBoth` / `mvSync` 11.90; pristine 11.3.

The bisect shows the odds of part 1 moving, not a step: at a8c15fd trunk won the lottery in 8 of 12 pages, from
organ/mv (f2254a6) on it lost it in nearly every page; the slow level crept up from ~12.9 to ~13.1-13.5 ms as
`worldOf` reads were added on the draw path (organ/mv, organ/shadow, shadow-draws). The whole-frame report's
x0.98-1.02 was a long-run page (different GC history), its fresh-page figure was already x0.92.

## Bisect (mixed:10000, Mac, pristine paired in its own page)

"fast" = pages with tree mean < 12.6 ms (the copyArray-fast mode, confirmed by profile on a8c15fd / 76512fb /
f2254a6); x = pristine / tree per page (geometric over the three windows), median and range.

| merge | what | pages | fast pages | tree ms fast / slow | x pristine median [range] |
|---|---|---:|---:|---|---|
| a8c15fd | organ/cull round two | 12 | 8 | 11.88 / 12.93 | 1.02 [0.94-1.04] (n=6) |
| f2254a6 | organ/mv | 9 | 2 | 12.15 / 12.91 | 0.91 [0.87-0.94] (n=3) |
| fcbbb39 | gate2 | 9 | 2 | 11.94 / 12.91 | 0.94 [0.87-1.00] (n=3) |
| 76512fb | organ/shadow (whole-frame's tree) | 11 | 1 | 12.07 / 13.16 | 0.85 [0.85-0.92] (n=5) |
| 939eac4 | seam-async | 3 | 0 | – / 13.28 | 0.92 [0.85-0.92] |
| 29ced6d | S1 resource spaces | 3 | 1 | 12.09 / 13.08 | 0.86 [0.85-0.93] |
| 2c9fd5d | S2 DrawItem table | 3 | 0 | – / 13.49 | 0.83 [0.82-0.90] |
| 1bc09ee | shadow-draws (worldOfDraw) | 3 | 1 | 12.51 / 13.49 | 0.84 [0.83-0.97] |
| 5d1e133 | trunk now | 11 | 0 | – / 13.35 | 0.87 [0.79-0.94] |
| **fix** (aba15b2) | this branch | 22 | 22 | 11.55-11.82 | **0.97 [0.96-1.06]** |

Variants on 5d1e133 (same harness): uniform fix alone (tP) 13.16 ms, copyArray fast in 4/4 pages; handle change
alone (tQ) 11.69-11.73 in 2 pages, 12.56-12.68 in 2 (lottery lost); both (the fix) 11.55-11.82 in every page.

## The fix

1. `src/renderers/webgl/WebGLProgram.js`: `onFirstUse` becomes a RENDER-SEAM §8 **wrapper** (stock body renamed
   `onFirstUseStock`, byte-identical to r187 again): the existing epoch hook runs before it, and
   `hookUniforms( cachedUniforms )` (`src/wasm/render.js`) after it. That swaps the still-empty caches of float
   scalar / vector / matrix SingleUniforms (types FLOAT, FLOAT_VEC2-4, FLOAT_MAT2-4, recursing into structs) for
   empty PACKED_DOUBLE arrays from render.js's own literal. Same values end up in them; `===` and `.length` behave
   the same; only the representation is fixed. Integer / bool / sampler / array uniforms keep three's caches.
   RENDER-SEAM.md §8's table row is updated (top line -> wrapper). This is the one change in a three file.
2. `src/wasm/slab.js`: the slot handle gets one shape for every class, `{ i, x, f, wv, mw, mv, nm }`: `wv` the
   world version the matrixWorld mirror was filled at (was `object[ kWV ]`, symbol removed), `mw` the mirror while
   the kernel drives the object (null when foreign or pending; set at construction / takeOver, cleared in
   goForeign), `mv` / `nm` the S4 backing matrices. `worldOf` and `worldOfDraw` load `object[ kSlot ]` and read
   the rest from the handle (monomorphic). `src/wasm/mv.js`: `mvBoth` / `mvSync` the same; `newMV` / `newNM`
   keep the handle in step. `src/core/Object3D.js`: the existing S4 line that makes kMV / kNM also sets
   `_slot.mv` / `_slot.nm`.

Exactness: no value or call order changes; the gate's trace stage finds all 25 GL call streams identical to base.
Every `worldOf` caller benefits (Frustum.intersectsSprite / intersectsObject, LOD.update, cull's projectStock).

Tried and not kept (no measurable gain): `setVisible` skipping unchanged writes; `emitStock` hoisted out of
`pushOrder` (its ~300-500 bailouts per page are not from the closure; left as a lead). Bounds, not kept:
inlining `LOD.update` into cull with direct kVisible reads, 11.67 -> 11.55 ms.

## Speed (Mac, pristine paired, 2 rounds, x pristine per round)

| scene | 5d1e133 x | **fix** x | fix render() ms |
|---|---|---|---|
| mixed 10k | 0.863 / 0.874 | **0.974 / 0.974** | 11.61 / 11.55 |
| mixed 50k | 0.904 / 0.878 | **1.047 / 1.045** | 71.1 / 70.2 |
| static 10k | 1.349 / 1.353 | 1.335 / 1.361 | 4.73 / 4.79 |
| moving 10k | 1.482 / 1.324 | 1.315 / 1.338 | 5.52 / 5.50 |
| unique 10k | 1.026 / 1.032 | 1.023 / 1.019 | 28.9 / 29.0 |
| static 10k + shadow | 1.087 / 1.067 | 1.080 / 1.089 | 11.88 / 11.88 |
| moving 10k + shadow | 1.118 / 1.116 | 1.125 / 1.124 | 12.43 / 12.33 |
| multi 10k | 1.129 / 1.153 | 1.158 / 1.131 | 16.81 / 17.56 |

No scene is worse beyond the round-to-round spread (the moving
10k 1.482 is a slow pristine page). Over all fix pages measured for mixed 10k (f, g, h, l, q, m: 22 pairs) the fix
is 11.55-11.82 ms; pristine in its fast mode 11.1-11.3 (x0.96-0.98), in its slow mode 12.0-12.2 (x1.05-1.06).

**Where the last 2-3 % is** (fix vs pristine-fast, profiles in `f2`): the draw loop is still +1.3 ms against
updateMatrixWorld -1.0 and cull + sort -0.35. Measured pieces: the `layers` getter in `renderObjects` and the
`receiveShadow` getter in `setProgram` are megamorphic accessor calls on this scene, 0.25-0.27 ms (bound h:
reading `object[ kLayers ]` / `object[ kReceiveShadow ]` there, 11.70 -> 11.43); LOD.update through the
`visible` accessors, ~0.1 ms (bound l). Both sit in S5's functions or need guards against shadowed accessors that
the draw path cannot afford per object, so they are left (see below).

## For S5 (renderObjects / renderBufferDirect / setProgram)

- This branch does not touch those three functions. Keep calling `worldOfDraw`, `mvBoth`, `mvSync` (their bodies
  changed, their contracts did not); if S5 reads world / modelView / normal matrices another way, read them from
  `object[ kSlot ]` (`h.mw` with the `h.wv` version check as in `worldOfDraw`, `h.mv`, `h.nm`), one load on the
  object, not several symbol loads: on a scene of many classes each extra load costs ~0.1 ms per 6k draws.
- `object.layers` (renderObjects) and `object.receiveShadow` (setProgram) are megamorphic getter calls on mixed
  scenes, 0.25 ms per 6.3k draws together. If S5's run machinery already knows an item's object is a plain
  slab-backed one (cull's classify: no shadowed accessors), it can read `object[ kLayers ]` / `object[ kReceiveShadow ]`.
- `object[ kNM ]` is still read twice per draw (renderObject, setProgram); `h.nm` is the same Matrix3.

## Gate (final commit)

`GATE_PORT=8590 node 3rs/gate/run.mjs --quick --base 7e89746` on b266985 (code identical to the final commit, which
adds only this report text and lab notes), exit 0:

    # 3rs gate: PASS
    deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md
    oracle: PASS  4985 cases × 3 configurations, all bit-exact
    size: PASS  kernel.wasm 18,359 B (new); three.core.js + three.module.js +415,532 B
    bundle: PASS  5 entries against 5d1e13363: all within 2 KB min+gzip and no new wasm module; largest change +210 B (WebGLRenderer app)
    unit: PASS  +0 −0
    diff: PASS  12 scenarios, 1223038869 cases, 0 mismatches, max abs diff 0
    trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)
    coverage: PASS  9 organs counted: anim 47%, batched 100%, cull 100%, geom 81%, matrix 90%, parse 38%, raycast 37%, shadow 100%, shape 75%
    churn: PASS  952,000 objects in 56 bursts: slab memory 19.3 MB after warm-up, 19.3 MB forced; survivors, tags, fresh slots, views and canaries intact

The same gate passed on the uncommitted fix before aba15b2 (identical results).

## State

- **Merge-ready:** yes. Branch `fix/mixed` = trunk 5d1e133 + 3 commits (fix, report, gate lines); trunk unchanged since, working tree clean.
- **Gate:** `--quick --base 7e89746` PASS on b266985 (summary above; the final commit adds report text only). `build.sh` builds; generated wasm unchanged
  (no kernel change). `shake-report`: Object3D-only 338,668 B, kernel only; bundle stage within 2 KB.
- **Speed:** mixed 10k x0.87 -> x0.97 against pristine in its fast mode (x1.05 against its slow mode); mixed 50k
  x0.88-0.90 -> x1.05; every other scene unchanged.
- **Left undone:** mixed 10k is still ~2-3 % below pristine's fast mode; 0.25 ms of that is the two getters in S5's
  functions, ~0.1 ms LOD.update's accessor writes. `emitStock` bailouts (~300-500 per page on scenes with stock
  items) not explained. hearth (x86) not measured: the lottery and the map counts are V8's, not the GPU's, but the
  sizes are the M1's.
