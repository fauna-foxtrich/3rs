# Seam robustness: memory growth and the churn check (branch fix/robust)

Off trunk 939eac4. Trunk merged twice since: 8bc567a (render seam S1) and dcc5e35 (fix/mixed).
Lab notes: `3rs/LAB_NOTES-robust.md`. Raw churn runs: `3rs/reports/robust-churn-*.jsonl`.

## 1. Stale views after a memory grow

**What async saw was not a batched bug (about 90%).** The async report's failing record ("matrices: length 53824
vs 0") came from the test, not from batched. `3rs/bench/batched/diff.mjs` `snapshotDraw` holds references to the
mesh's arrays. `tapDraw` then records them one key at a time. In `async-run.js` an arrival happens inside a
`record()` call, and takeOver grew the memory between two keys, so the snapshot's `matrices` reference was dead
when it was recorded. Batched had already refreshed its own arrays through `slab.onGrow` → `review()`. Any code
that holds `mesh._matricesTexture.image.data` across an allocation sees the same thing. That is the documented
cost of the 'grow' mode (batched.js header), not a missing refresh. The rest of this section looks for real misses.

**Audit.** I read every place where `src/wasm/*.js` holds a view onto memory, plus `examples/jsm/wasm/parse.js`.
The long-lived views are all refreshed. Each module keeps a different mechanism:

| module | mechanism |
|---|---|
| anim | `onGrow` → `takeViews`; `PropertyMixer.buffer` accessor checked against a generation |
| batched | `onGrow` → `review()` |
| mv | `onGrow`, registered in `init` |
| geom | `sync()` at every entry and after each allocation |
| shape | views re-read in `alloc()` |
| cull, shadow | generation checks after three's code runs |
| raycast | re-reads after its mallocs |
| slab | live bindings only |
| parse | its own memory, views made after its last allocation |

The real hazards all have one shape. A function reads a view into a local variable, then runs user code that may
allocate, and keeps using the local.

| # | where | user code that can grow the memory | effect | state |
|---|---|---|---|---|
| H1 | BatchedMesh `_updateDrawParameters` stock body, on the organ's arrays | `customSort`, an overridden `getMatrixAt` or `getBoundingSphereAt` | that frame's draw list is written into dead arrays; the previous frame's list is drawn | **fixed**, see below |
| H2 | `PropertyMixer.saveOriginalState` | the bound property's getter, or a `toArray`, called from `binding.getValue` | the original value is saved as 0, so `restoreOriginalState` writes 0 | **fixed**: `mixerSaveOriginal` (anim.js) calls getValue into a JS array, then copies into the current view |
| H8 | batched `adopt` | getters on plain `_instanceInfo` objects (ObjectLoader, copy) | detached views handed out; on a first adopt, `review()` reads a null image and throws inside heapAlloc's listener loop | **fixed**: the infos are read before the block is taken; `review()` checks for null |
| H3 | anim action loop | a user-patched `interpolant.evaluate` / `accumulate` | later interpolants write into dead result buffers | open (very low) |
| H4, H5, H6 | cull run setup; shadow walk setup; raycast side modes | getters on a user material, camera or plane that allocate | one wrong frame or query | open (very low) |
| H7 | shape `triangulateRings`, `_areaKernel_`, extrude | getters on user point objects that allocate | wrong triangulation | open (very low) |
| H9 | raycast | an overridden `getVertexPosition` that raycasts again (re-entrancy, not growth) | the outer query reads the inner query's results | open (low); proposal: a re-entrancy guard |

The H1 fix is `stockOnCopies` (batched.js). When stock's body is going to run user code on the organ's arrays, the
organ points the mesh at JS copies, runs stock's own body (taken from the class through `_stock`, one line added in
BatchedMesh.js), and copies the results into the arrays that are current afterwards. The edit in BatchedMesh.js is
a single `updateDrawParameters` entry in the existing `_stock` table, not a change to a stock body.
`PropertyMixer.js` gains one top-of-function `// 3RS-HOOK: anim` line.

**The scenario.** `3rs/diff/scenarios/growth-stress.js`, run by the gate as `3rs/diff/growth.scenario.mjs`, puts
every organ in one scene: cull, mv (`mvMain`), shadow (dir, spot, point), batched (three BatchedMeshes and an
InstancedMesh), anim (TRS tracks, a custom property, a skinned mesh), raycast (BVH meshes), geom and shape. It
makes the memory grow on the Rust side in 14 kinds of place, and checks that each one happened:
- between frames
- inside cull (an LOD whose `update()` allocates)
- in the middle of the draw loop (from GL calls, which keeps mv on its fast path)
- in onBeforeShadow
- in a property setter bound by the mixer
- in a custom `raycast()` between BVH meshes
- inside geometry, shape, BVH-rebuild and batched re-adopt operations started with the memory full
- after a BatchedMesh's own hook has written its list
- in a `customSort`
- in an overridden `getMatrixAt`
- in a getter read by `saveOriginalState`

It also checks that every organ did wasm work and that nothing it hands out is detached. Everything else is
compared bit for bit with stock: draws, mv/nm uploads, multi-draw arrays, world matrices, animated values, raycast
hits, geometry and shape output.

| run | result |
|---|---|
| final tree | BIT-EXACT, 33,370 records, 3,039,292 numbers, memory 4 → 226 MB |
| H1 and H2 unfixed | DIFFERS: `multi bmSort` 552 vs 0; `glow restored` 7.5 vs 0 |
| batched `onGrow` removed | caught (crash) |
| anim `onGrow` removed | caught (crash) |
| shadow generation refresh removed | caught (crash) |
| mv `onGrow` removed | caught (4,262 numbers differ) |
| cull `fill()` generation refresh removed | **not caught** |

cull's refresh is not reached in this scene: every render resumes after the LOD's writes, and getting a growth
with no write or kernel call into an escape takes a getter that allocates (H4's class).

## 2. The churn check

**On 939eac4: 1 failure in 32 runs**, "3.9 MB of arena live after the last collection, 2.9 after warm-up". Two
causes, plus a third found while testing a leak mutant:

1. **One `gc()` and two ticks do not finish collecting.** FinalizationRegistry callbacks run in later tasks, and
   one freed block can release another owner. The final arena is 2.612 MB in 28 of 32 runs and 0.4 to 1.3 MB more
   in 4; the warm-up value itself varies by 0.1 MB. This is timing, not a leak: settled, the outliers vanish. The
   page now settles: `gc()` until live arena, free slots and slots handed out are unchanged twice in a row (3 or 4
   rounds).
2. **The warm-up baseline held a whole burst.** The cycle's own block scope still referenced the burst when the
   cycle was measured, so "live after warm-up" was about 14,100 slots and about 0.3 MB of arena higher than the
   survivors'. A mutant that loses 1 slot in 64 (10,779 slots live at the end) **passed** the old check. Each
   burst now lives in its own function, so warm-up live is 104 slots. The final measurement is now taken like
   the forced cycles: one frame rendered without the burst, settled, renderer alive. Disposing the renderer then
   frees 0.46 MB of its caches, which would otherwise mask a leak of that size. The disposed state is measured
   too, and must not hold more than the state before disposal.
3. **The forced-memory limit was a 10% slack on memory that grows in quarter steps**, which is what S1 ran into.
   It is replaced by a bound on the heap's high water, read from the slab's layout through new `slabStats()`
   fields (`heapHigh`, `blocks`, `blockBytes`, `spaces[]`): warm-up `heapHigh`, plus the object slot blocks that
   the 5% slot slack could add, plus one block of each resource space, plus 256 KB of arena. S2's wider geometry
   rows widen that space's block and the bound with it. Memory is reported, not graded.

**A real retention on trunk dcc5e35, found by the tightened check.** cull.js (fix/mixed) kept the last finished
DrawItem table and its opaque list in module variables (`_shifted`, `_shiftedOpaque`). The last frame's objects
therefore stayed alive after `scene.remove` and `renderer.dispose()`. The gate failed: 13,940 slots never came
back, 2 of 2 runs. The old check could not see this, because its baseline held a burst. Both are now `WeakRef`s,
which costs about 80 ns per render (39 ns per WeakRef, measured in Node).

**Distributions** (raw lines in `3rs/reports/robust-churn-*.jsonl`; arena is live arena bytes):

| tree, check | runs | pass | final arena | notes |
|---|---|---|---|---|
| 939eac4, old check | 32 | 31 | 2.612 MB ×28; +0.39 / +1.08 / +1.27 MB | warm-up 2.86–2.97 MB |
| 8bc567a, settled only | 32 | 32 | 2,636,336 B ×32 | warm-up 2,898,656 (28) / 2,908,736 (4) |
| 8bc567a, settled, scoped burst, heap bound | 32 | 32 | 2,665,440 B ×32 | heap 13.2 MB forced = warm-up, bound 13.5 MB |
| fix/robust on dcc5e35, final check | 32 | 32 | 2,255,936 B ×32 | warm-up 2,282,304 B ×32; live slots 40 ×32; disposed 1,797,088 B ×32; heap 13.2 MB forced = warm-up, bound 13.5 MB |

Mutants on the final check:

| mutant | result |
|---|---|
| batched blocks never freed | fail: arena 2.7 MB vs 2.2 MB |
| 1 slot in 64 never returned | fail: 7,144 never came back (3 of 3 runs, identical) |
| cull retention (trunk dcc5e35 before the fix) | fail: 13,940 never came back |

## Files

| file | lines | what |
|---|---|---|
| `src/wasm/batched.js` | +70 | stockOnCopies, adopt reads infos early, review null guard |
| `src/wasm/anim.js` | +17 | mixerSaveOriginal |
| `src/wasm/cull.js` | +7 | WeakRefs |
| `src/wasm/slab.js` | +8 | slabStats fields |
| `src/objects/BatchedMesh.js` | 1 changed | `_stock` entry |
| `src/animation/PropertyMixer.js` | +2 | hook |
| `3rs/gate/pages/churn.js`, `3rs/gate/lib/churn.mjs`, `3rs/gate/README.md` | | the churn check |
| `3rs/diff/scenarios/growth-stress.js`, `3rs/diff/growth.scenario.mjs` | | the growth differential |
| `3rs/tools/churn-repeat.mjs` | | repeats the churn component N times, one JSON line per run |

## Speed and bundle

No per-frame path changed except cull's two WeakRefs per render (about 80 ns). stockOnCopies runs only where stock
already did with user code in it, and it adds one copy of five arrays. mixerSaveOriginal runs once per binding
activation. Speed was not measured beyond that.

`shake-report`, against trunk dcc5e35:

| entry | trunk | this branch |
|---|---|---|
| Object3D only | 338,668 B | 338,668 B |
| Scene+Mesh+BoxGeometry+camera | 689,406 B | 689,406 B |
| +Raycaster | 729,733 B | 729,733 B |
| +AnimationMixer | 503,958 B | 505,015 B (+1,057 B, mixerSaveOriginal) |

Gate bundle: +85 B min+gzip at most, no new wasm.

## Proposals for the maintainer
- **SEAM.md, "Found the hard way":** never hold a view in a local across user code (a hook, a getter or setter,
  customSort, an overridable method). Either re-read after it, or let the user code write into JS memory and copy.
- **H3–H7 and H9** stay open. Each needs a user getter or override that allocates (re-entrancy for H9). A cheap
  general guard: in each organ's run setup, compare `slab.generation` before and after the user-visible reads, and
  redo the setup if it moved.

## State
- **Merge-ready: yes.** Branch `fix/robust` contains trunk dcc5e35; working tree clean.
- **Gate:** `--quick --base 7e89746` PASS on 2b51e5c.
  - deviations: PASS
  - oracle: PASS, 4985 × 3, all bit-exact
  - size: PASS
  - bundle: PASS, +85 B max (+AnimationMixer)
  - unit: PASS, +0 −0
  - diff: PASS, 13 scenarios, 1,226,078,161 cases, 0 mismatches (growth: 3,039,292 numbers, bit-exact)
  - trace: PASS, 25/25
  - coverage: PASS, unchanged
  - churn: PASS, heap 13.2 MB after warm-up and forced (bound 13.5 MB), 40 slots live at the end
- **Churn:** 32/32 passes on the final check, every number identical across runs. It still fails three leaks:
  the two mutants and cull's real retention, which is fixed here.
- **Speed:** no per-frame path changed except cull's two WeakRefs per render (about 80 ns). Not measured on the
  frame clock.
- **Left undone:** H3–H7 and H9. Each needs a user getter or override that allocates (re-entrancy for H9).
  Proposals are above. cull's `fill()` generation refresh is not exercised by growth-stress.
