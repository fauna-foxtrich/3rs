# gate2: bundle budget, escape-hatch coverage, burst churn, and render-seam S0

Branch `gate2` off trunk `9823f08`, maintainer work on the grader (`3rs/gate/`), 2026-12-19/20, hearth.
Three holes from the outside architecture review are closed, and stage S0 of `RENDER-SEAM.md` (recorder slices,
new trace scenes) is done. Every new check was shown to catch a deliberate mutation (table below). Details of each
check are in `gate/README.md`; this report holds what was found and measured.

## 1. Bundle budget (`lib/bundle.mjs`, quick)

The gate now bundles five small apps itself (rollup, tree-shaking, terser, gzip; the gate's own copy of
`shake-report.mjs`, so a change cannot edit its grader), for the working tree and for the **organ reference**. It fails
on a wasm module an entry did not contain at the reference, or on growth above **2,048 B min+gzip** per entry, unless
declared by a line added to `3rs/BUNDLE-CHANGES.md` (`<entry|*>: +<N> KB reason` or `<entry|*>: +<MODULE> reason`) or
`--bundle-grows` (for a label), mirroring `DRAW-STREAM-CHANGES.md`.

The organ reference (`--organ-base`, default merge-base with trunk, else `--base`) exists because `--base 7e89746`
has no organs. In CI `--base` is the PR's base on trunk, so the two agree, and CI needs no workflow change (an older
gate ignores the new flag). About 7–12 s, in parallel with the unit tests; reference results are cached per commit.

Trunk + this branch vs trunk: all within budget; my coverage counters cost +23 to +154 B min+gzip per entry.

| entry | trunk 9823f08 min+gzip | gate2 | wasm modules |
|---|---:|---:|---|
| Object3D only | 31,549 | 31,635 | KERNEL |
| Scene+Mesh+BoxGeometry+camera | 71,071 | 71,094 | GEOM KERNEL |
| +Raycaster | 85,818 | 85,851 | GEOM KERNEL RAYCAST |
| +AnimationMixer | 52,543 | 52,697 | ANIM KERNEL |
| WebGLRenderer app | 175,349 | (see scoreboard) | GEOM KERNEL |

Noticed: a plain `Scene+Mesh+BoxGeometry` app already ships the GEOM module on trunk (BoxGeometry's generator). That
is the reference now, so it is not flagged; it may be worth a look by the geom owner.

## 2. Escape-hatch coverage (`lib/coverage.mjs`, `pages/coverage.js`, quick)

Convention: every organ glue module exports `coverage = { handled: 0, declined: 0 }` and increments it where it
decides (plain integer increments, no reads in the library). Instrumented here: matrix (`slab.js` + two lines in
`Object3D.js`'s stock branches), raycast, geom, anim, batched, shape, parse. Not touched: cull, mv, shadow,
WebGLRenderer, WebGLShadowMap, WebGLRenderLists (other agents are mid-flight); README says how they add theirs.

The gate runs its own fixed, seeded workload on the working tree and on the organ reference (one page each, about
1–3 s) and fails when an organ's handled share drops more than 3 points, when a counter disappears or an organ is no
longer reached, or when the workload throws where it did not. Organs without a reference count are reported only
(so the first merge of this branch reports, later changes are judged). Workload shares on this branch, identical
between two runs and against itself as reference:

| organ | handled / declined | share | unit |
|---|---:|---:|---|
| matrix | 46,672 / 5,106 | 90% | node visited by an update pass |
| raycast | 130 / 217 | 37% | Mesh raycast |
| geom | 69 / 16 | 81% | whole-attribute / whole-geometry op |
| anim | 2,531 / 2,910 | 47% | skeleton update, skinned bounds, track evaluation, binding applied |
| batched | 52 / 0 | 100% | draw-list update, bounds, candidate search |
| shape | 12 / 4 | 75% | call through a door, incl. size checks |
| parse | 3 / 5 | 38% | loader parse() |

Known holes: Mesh.js's `getVertexPosition` override check sits in front of `raycastMesh` and is not counted;
`geomGather` (inside an already-taken gather) and `geomTyped` are not counted.

## 3. Burst churn (`lib/churn.mjs`, `pages/churn.js`, quick, about 8 s)

56 bursts of 12,000 meshes + 2,000 groups + 2,000 geometries + 1,000 materials (952,000 objects), 8 with forced
`gc()`, the rest left to V8; every organ exercised between bursts (including BVH rebuild, anim table rebuild,
skeleton rebuild, BatchedMesh, InstancedMesh, extrude, curves), a render each burst, half the geometries disposed.
Checks: survivors' results unchanged (matrix chain, 24 raycasts, mixer, skeleton, instanced bounds, 64
`mallocFor` canaries), tags intact and no shared slot among live objects, fresh objects clean, no detached view,
no growth after warm-up with forced gc, nothing still live after a last forced gc.

**Result on trunk + this branch: no leak, no double free, no late-finalizer write, no detached view.** Nothing to
fix in the seam.

**Finding (not a bug, a property worth knowing):** with V8 left to collect on its own, the slab's high water follows
V8's major-GC interval, which a page cannot steer: 115–282 MB of slab against 24 MB with forced collections
(slots ever used 0.31–0.79 of what never reclaiming would need, varying run to run), and wasm memory never gives it
back. V8 does not see the ~450 B of wasm memory each dropped Object3D holds, so it schedules collections by the JS
heap alone. Stock three's peak in the same workload is JS heap, which shrinks. Graded checks avoid this noise (forced
phase plus live-after-final-gc); the natural phase is reported. Possible mitigations for a later seam change (not
measured): smaller per-slot cost, or telling V8 about the slab's external memory.

## 4. Render-seam S0 (coordinator request)

- `gl-recorder.js`: WebGL2 `( data, srcOffset, srcLength )` overloads are recorded as the selected slice, offset
  and length dropped (uniform*v, uniformMatrix*fv, bufferData, bufferSubData, getBufferSubData, clearBuffer*v,
  compressedTex*, and texImage*/texSubImage*/readPixels with an offset, sliced to the end of the view since they take
  no length). WebGL1 contexts are not normalised (they read the whole view). A selftest runs before every trace.
- New trace scenes: `mixed`, `unique`, `lensflare` (real Lensflare addon, loaded per variant), `reflector` (real
  Reflector addon), `hooks` (texture.onUpdate, onUploadCallback, setDrawRange and colour change inside
  onBeforeRender, onAfterRender). All identical across base / base again / stock / Rust on trunk + this branch:
  `trace: PASS 25/25 call streams identical (12 scenes × 6 frames, 13 examples, 83,159 GL calls)`.
  Draw calls per frame: mixed 377, unique 300, lensflare 65 (60 + 5 flare draws), reflector 61, hooks 60.

## 5. Ports

`GATE_PORT`'s ten consecutive ports were not free in my range (8474, 8477, 8479 are held by long-running
household services). Added `GATE_PORTS` (ten explicit ports; 6–9 may repeat); every `ctx.port + k` now goes
through `portAt( ctx, k )`. New stages use port 9.

## 6. Mutations caught (one per new check, each reverted)

| check | mutation | result |
|---|---|---|
| recorder | slicing disabled in gl-recorder.js | `trace: FAIL … 3 errors`: `recorder selftest: uniformMatrix4fv with srcOffset/srcLength records …Float32Array:256…,64,16, its own array …Float32Array:16…` |
| bundle (module) | `Object3D.js` imports GEOM_WASM_BASE64 at module level | `bundle: FAIL … 2 over budget or with a new wasm module` (Object3D only, +AnimationMixer gain GEOM); with ledger lines for `Object3D only` only 1 fails |
| bundle (size) | 6 KB string literal exported from Object3D.js | `bundle: FAIL … 5 over budget …; largest change +5,151 B` |
| coverage | raycast `minTriangles` 16 → 4000 | `coverage: FAIL … raycast: handled share fell from 37.5% to 0.0%` |
| coverage | anim's `coverage` not exported | `coverage: FAIL … anim: no longer exports a coverage counter` |
| churn (double free) | slot finalizer pushes every 97th slot twice | `churn: FAIL … 38 problems: cycle 3: two live objects share slot 16199 …` |
| churn (no reuse) | free slots ignored past 40,000 | `churn: FAIL … with forced collections, slots ever handed out grew from 42,230 … to 112,720; … slab memory grew from 24.2 MB … to 59.2 MB` |
| churn (retention leak) | slab keeps every 5th slot handle | `churn: FAIL … after the last collection 151,024 slots are still live, 19,819 were after warm-up: 131,205 never came back` |

## State

- **Merge-ready: yes** (maintainer work on the grader; the gate cannot approve its own change, so the deviations
  component will flag the grader files when graded against a base that has the gate: expected).
- Gate on the final tree: `GATE_PORTS=… node 3rs/gate/run.mjs --quick --base 7e89746` → **PASS**, 170 s:
  unit +0 −0; oracle 4985 × 3 bit-exact; diff 9 scenarios 0 mismatches; trace 25/25 identical; bundle PASS
  (largest +154 B); coverage PASS (no reference counts yet on trunk); churn PASS. Re-run on `b18c720` (final code; the next commit adds only this line): PASS, 158 s.
- Speed: not applicable (no organ code paths changed except integer increments; not measured on the GPU).
- Left undone: counters for cull, mv, shadow, submit (their owners, per README); the raycast override hole in
  Mesh.js; the natural-GC high water (a seam design question, section 3); texImage slices over-approximate.
