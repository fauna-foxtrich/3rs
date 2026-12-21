# Render seam, stage S7: shadow draws through the replay (continuation draws in the shadow walk)

2026-12-20/21, hearth + summerhome. Branch `render/s7-shadow`, off trunk 8d69c82 (worktree
`/home/giblfiz/hearth/3rs-wt/s7`, made for this stage). Design: `3rs/RENDER-SEAM.md` §6, §7.4, §10 (S7). Lab notes:
`3rs/LAB_NOTES-render-s7.md`. Read first: render-s5, s5-decline, s5-mac-wholeframe, render-s6 (S6 measured a ceiling
on hearth, then found nothing on the Mac, and was not merged).

## Step 1: the ceiling, measured on the Mac first

S6's lesson was that a FAST draw on the M1 is about 340 ns, nearly all GL, so removing JS work can buy nothing there.
The shadow pass is a different case. On trunk every caster still goes through three's whole `renderBufferDirect`
(setProgram's 24-branch chain, uniform lookups, `state.setMaterial`, `bindingStates.setup`) plus `getDepthMaterial`,
about 440-470 ns per caster on the Mac. The trunk numbers from S6's own Mac run already showed the share: the shadow pass
is 4.4 of 8.6 ms on static 10k + shadow (51 %), 23.4 of 50 ms on moving 50k + shadow, 9.5 of 49.5 ms on
unique-moving 10k + shadow (19 %).

To get the ceiling I built an unsafe tree (measurement only, never committed). After the first caster of a walk, every
later caster with a single material of the same `side` skips publication, `getDepthMaterial` and
`renderBufferDirect`, and does only f64 -> f32 (16 stores), `uniformMatrix4fv(modelViewMatrix)`,
`bindingStates.setup` when the geometry changes, and the draw. It keeps no info counts and no cache sync, so it is
cheaper than any correct S7 can be. Mac, 3 fresh pages per build, paired by page, render() CPU ideal / trunk:

| scene | ideal / trunk render (pages) | shadow pass trunk -> ideal |
|---|---|---|
| static 10k + shadow | 0.850, 0.833 | 4.4 -> 1.3 ms |
| moving 10k + shadow | 0.763, 0.788 | 4.6 -> 1.35 ms |
| moving 50k + shadow | 0.765, 0.769 | 23.3 -> 11.3 ms |
| unique-moving 10k + shadow | 1.023 (1 page) | 8.9 -> 7.3 ms; main pass +2.7 ms (the ideal skips publication; its own artifact) |

The ceiling is 15-24 % of the whole frame on the shared-material shadowed scenes, far above the 3 % bar, so I built S7.

## Step 2: what changed

1. **Kernel** (`3rs/kernel/src/shadow.rs`, +35 lines). For each caster row the walk already writes, it now also
   decides whether the row is plain: a single-material `K_FAST` Mesh (`CF2_MESH`), its geometry's facts synced at this
   render's stamp (`GF_FACTS`, no `GF_MORPH` / `GF_INST`), and a draw range that stock draws as is. That row gets
   `FL_SFAST` (64) and, if the world matrix's affine determinant is negative, `FL_CW` (128). The draw start and count
   go into the row's output block after the modelView (stride 16 -> 18 f64). `det_affine` and `draw_range` are S5's,
   from `submit/plan.rs` (made `pub(crate)`; `submit_plan`'s code is byte-identical, checked on the wasm).
2. **Glue** (`src/wasm/shadow.js`). The walk's JS loop is trunk's, but after three draws a `FL_SFAST` caster it may
   open a run (`startRun`). The depth material must not be wireframe, and its program must have a
   `modelViewMatrix` and none of the other per-object uniforms setProgram sets at every draw (`normalMatrix`,
   `modelMatrix`, `receiveShadow`). The rows that follow are drawn by `cont()`, a small function that keeps the run's
   state in locals, as stock's `renderBufferDirect` would draw them after the previous one (RENDER-SEAM §6 lemma,
   shadow form). That means the modelViewMatrix upload where `arraysEqual` fails against the previous draw's value,
   `state.setFlipSided` where the front face flips, three's `bindingStates.setup` where the geometry changes, the draw
   (`drawElements` / `drawArrays` with the kernel's start and count), and `renderer.info`. The object's
   `modelViewMatrix` is published at the stock moment as on trunk. `getDepthMaterial` is skipped while the source
   material is the run's. When the material changes, it runs as stock runs it, and the run goes on only if it gives
   the same depth material object, side and version (an `alphaTest` crossing 0 bumps the shared depth material's
   version) and not wireframe. `cont()` stops before the first row that needs anything else: a hook (read per row as on
   trunk, so a hook assigned after the first render is seen; no new hole against S5), a stock-decided entry, the first
   user of a geometry this render (`FL_UPDATE`: `objects.update` can run an upload callback), a row the kernel did not
   prove, a `customDepthMaterial`, or another depth material. Three then draws that row. Before any three or user
   code runs, `flush()` writes the run's last value into the modelViewMatrix uniform cache and the depth material's
   `materialProperties.receiveShadow`. If an upload callback runs inside a run's `bindingStates.setup`, the rest of
   the walk is stock's, as on trunk (`resumeAfter`).
3. **Whole walks decline** (no runs, trunk's loop exactly) for: point lights (distance material, `modelMatrix`),
   `renderer.localClippingEnabled`, a patched `renderBufferDirect` (`mvPatched`), and the switch
   `__3RS.off: [ 'shadowdraw' ]`. A walk whose rows are never `FL_SFAST` costs one flag test per row. That is the
   unique-material case, where cull syncs no facts because S5 declines the main lists.
4. **Renderer internals.** `bindingStates` and `attributes` are closure variables of WebGLRenderer, so the constructor
   gets one line next to `mvRegisterRenderer( this )`: `shadowRegisterRenderer( this, () => ( { gl, state,
   bindingStates, attributes, properties, info } ) )`, read once per walk. No edit inside a stock function body.

Three's files: `src/renderers/WebGLRenderer.js` +2 (the import, the registration line). Nothing is stored on user
objects. The only new property is a symbol on three's internal `WebGLProgram` (its uniform lookups), and `cont()` makes
the same object loads trunk's loop makes (two hook reads, `customDepthMaterial`, which trunk reads inside
`getDepthMaterial`).

## Tests

- **Differential** (`node 3rs/test/render/submit/run.mjs`, GL stream against pristine r187): **17/17 IDENTICAL**, the
  14 organ/mv scenes, S6's `hookbits`, and two new S7 scenes (`3rs/test/render/submit/scenes-s7.js`):
  `shadowruns:3000` (PCF) and `shadowvsm:1500` (VSM), with 12,115 and 6,327 shadow FAST draws. Sun, spot and point
  shadows. The runs are broken and re-joined by: Standard / Lambert / Phong source materials (same depth material),
  DoubleSide, BackSide, `shadowSide`, map + alphaTest (cached variant), alphaTest without a map (version bump), a
  wireframe material, an invisible material, a material array, `customDepthMaterial`, non-indexed geometry, a
  drawRange, a morph target, an InstancedMesh, a Line, negative scales, coincident casters, a zero scale, a hook
  assigned mid-run after the first render, an upload callback inside `objects.update` (a geometry only the sun's
  shadow camera sees, on layer 1), an index upload callback inside a run's `bindingStates.setup` that moves every
  caster, an alphaTest change, a side change, drawRange changes, and receiveShadow shuffles. The page now also
  records `useProgram` and `bindVertexArray` (by first-seen order) and the `receiveShadow` upload (S6's). The old
  15 scenes keep their verdicts with the extra records.
- **Mutants** (`node 3rs/test/render/submit/mutants-s7.mjs`): **15 of 15 killed**. No version check, no side check,
  no wireframe check on a material switch, no front-face flip, no setup on a geometry change, upload without
  arraysEqual, no cache flush, customDepthMaterial ignored, FL_SFAST ignored, first users of a geometry continued, the
  whole draw range, no renderer.info, invisible material drawn, the run surviving an upload callback in setup, point
  lights continued. Three survived the first round and drove the test changes above (the program-bind record, the
  layer-1 geometry, the index callback). One write is GL-invisible by construction: `materialProperties.receiveShadow`
  of a depth material has no uniform behind it. It is kept for exactness and has no mutant.
- **S6's `hookbits`** is on the branch as a standalone test (commit 2143c65). It is IDENTICAL on trunk code with
  9,979 FAST draws, as S6 reported, and stays IDENTICAL with S7, which adds 5,328 shadow FAST draws.
- **Gate** `GATE_PORT=8730 node 3rs/gate/run.mjs --quick --base 7e89746`: PASS (see State).

## Speed

### Mac (M1, ANGLE Metal), whole frame, 15 scenes, 6 fresh pages per build

`3rs-bench-wholeframe` driver on summerhome (muted Chrome), pristine r187 / trunk 8d69c82 / s7 8ca6c19 loaded in
turn per scene in each fresh page, paired by page. Median render() CPU ms; ratio is the geometric mean of the six
per-page ratios, with the page range and a paired t-test p. Raw data and the driver:
`/home/giblfiz/hearth/3rs-bench-wholeframe/results/s7-mac/` (`an.py full`).

| scene | pristine | trunk | s7 | s7 / trunk [page range] (p) | s7 / pristine |
|---|---:|---:|---:|---:|---:|
| static 10k | 6.38 | 3.49 | 3.40 | 1.000 [0.930-1.054] (0.99) | 0.537 |
| static 50k | 36.64 | 15.82 | 16.22 | 1.022 [0.972-1.059] (0.16) | 0.437 |
| moving 10k | 7.32 | 3.41 | 3.48 | 1.016 [0.950-1.101] (0.55) | 0.469 |
| moving 50k | 44.14 | 19.76 | 19.45 | 0.991 [0.951-1.032] (0.51) | 0.439 |
| unique 10k | 29.22 | 29.30 | 29.25 | 1.008 [0.983-1.034] (0.41) | 0.999 |
| unique-moving 10k | 29.85 | 30.19 | 30.20 | 1.004 [0.982-1.038] (0.64) | 1.009 |
| unique-moving 50k | 166.05 | 163.92 | 165.38 | 1.007 [0.997-1.020] (0.18) | 0.996 |
| **static 10k + shadow** | 13.00 | 8.35 | 7.09 | **0.850** [0.836-0.876] (0.00) | 0.547 |
| **moving 10k + shadow** | 13.98 | 8.82 | 7.48 | **0.845** [0.828-0.859] (0.00) | 0.535 |
| **moving 50k + shadow** | 76.58 | 48.40 | 42.75 | **0.883** [0.852-0.897] (0.00) | 0.558 |
| unique-moving 10k + shadow | 48.64 | 47.53 | 47.59 | 1.002 [0.995-1.008] (0.43) | 0.980 |
| multi 10k | 19.91 | 17.59 | 17.68 | 1.002 [0.979-1.035] (0.76) | 0.877 |
| mixed 10k | 12.40 | 10.71 | 10.71 | 1.001 [0.993-1.012] (0.84) | 0.891 |
| mixed 50k | 73.88 | 63.38 | 63.45 | 0.999 [0.994-1.006] (0.77) | 0.862 |
| gltf | 0.40 | 0.40 | 0.39 | 0.997 [0.962-1.071] (0.86) | 0.994 |
| geomean | | | | 0.973 | 0.704 |

Whole frame (render + rAF overhead) follows render within 0.01 on every scene. The three shared-material shadowed
scenes are 12-15 % faster than trunk, every page, p < 0.01: 1.3 of the ceiling's 3.1 ms on static 10k + shadow, and
5.6 of 12 ms on moving 50k + shadow. No scene is slower than trunk beyond noise. The largest ratios, static 50k 1.022
(p 0.16) and moving 10k 1.016 (p 0.55), are scenes without a shadow light. Those run trunk's kernel functions byte
for byte (only `shadow_run` differs in the wasm) and never call S7's walk code; their page ranges straddle 1 the
same way trunk's own page-to-page spread does (S5's Mac report saw ±5 % on these small scenes). The unique-material
shadowed scene and multi decline or nearly decline and sit at 1.002.

### hearth (x86, RTX 3060 / ANGLE Vulkan)

`3rs/bench/submit/run.mjs`, pristine / trunk / s7 interleaved per rAF in one page, two fresh pages, render() CPU
s7 / trunk: static 10k + shadow **0.553 / 0.577** (shadow pass 11.6 -> 3.4 ms), multi 10k 0.989 / 1.017 (shadow
pass 15.5 -> 11.6 ms, and the main pass absorbs the difference: GPU-bound), unique-moving 10k + shadow 0.980 /
1.037 (the scene's own noise on hearth), unique 10k (no shadow, S7 code not run) 0.978 / 0.974.

**Declining costs what trunk pays.** On unique-moving 10k + shadow the walk takes no run (CPU profile, `prof.mjs`:
`shadowStats.fast` 0, `runs` 0). Its self time is 2.54 ms against trunk's 2.47 ms per frame (of ~78 ms), and the
shadow pass is 18.2-18.8 ms against 18.6-19.2 ms. The wasm differs only in `shadow_run`, so a scene without shadows
runs trunk's kernel code byte for byte.

### Where the rest of the ceiling went

Mac CPU profile, moving 10k + shadow, ideal against s7 (8ca6c19): `cont` self 0.37 ms against the ideal walk's 0.33,
but `uniformMatrix4fv` 3.39 ms against 2.19 ms. Render is 7.75 against 6.85 ms, and the shadow pass is 3.3 against
1.35 ms. Part of the ideal's saving reappears in its main pass (ANGLE / Metal defers work across the render-target
switch). Part is real: the publication copy (`out16` / `mvW`, 0.13 ms), the per-row compare, and the info counts.
The first version (9e007d3) kept the run inside `walk`, which V8 kept re-tiering (Maglev, OSR Turbofan, deopts on
cold paths). Its walk self time was 1.43 ms. Moving the run into `cont()` fixed that.

## State

- **Merged-ready: yes**, for maintainer review. Not merged, not pushed. Branch `render/s7-shadow`: 2143c65
  (hookbits test), 9e007d3 (S7 v1), 8ca6c19 (S7 v2, the code under test), 25cc206 (lab notes), and this report's
  commit. Nothing changed in code after 8ca6c19.
- **Gate** `--quick --base 7e89746` on 8ca6c19: **PASS**. Deviations PASS; oracle 4,985 x 3 bit-exact; kernel.wasm
  24,381 -> 25,081 B; bundle PASS (largest +1,827 B min+gzip, the WebGLRenderer app; no new wasm module); unit
  +0 / -0; diff 14 scenarios, 1,226,135,821 cases, 0 mismatches; trace 25/25 (83,159 GL calls); coverage PASS
  (shadow 100 %, submit 85 %); churn PASS. shake-report: Object3D-only bundle +936 B.
- **Speed headline (Mac, 6 pages):** static 10k + shadow 0.850, moving 10k + shadow 0.845, moving 50k + shadow
  0.883 of trunk; everything else 0.99-1.02, none significant; geomean 0.973 of trunk, 0.704 of pristine.
- **Proposals for the maintainer** (maintainer-only or shared paths, not edited): RENDER-SEAM §10 S7 row -> "done
  on branch, Mac 0.85-0.88 on shared-material shadowed scenes"; §6 could state the shadow form of the lemma (depth
  material identity + side + version replaces the program-state compare).
- **Undone / open:** point-light shadows and `localClippingEnabled` decline whole walks (distance material uploads
  `modelMatrix`; clipping planes are per-object state). Unique-material shadowed scenes get nothing, because S5
  syncs no geometry facts for lists it declines; extending cull's fact sync to shadow tables would open them. About
  half the measured ceiling is still on the table (publication copy, per-row compare, info counts), and ANGLE
  moves part of any shadow-pass saving into the main pass.
