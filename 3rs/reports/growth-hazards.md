# Growth hazards: user code that grows the memory in the middle of an operation (branch fix/growth-hazards)

Off trunk b90e371. Lab notes: `3rs/LAB_NOTES-growth-hazards.md`. Follows `3rs/reports/robust.md`, which fixed H1, H2
and H8 and left six rare hazards open.

## The shape of the bug

In the default growth mode (`'grow'`) `memory.grow()` detaches every typed array over the old buffer. Writes
through a detached array are dropped without an error, and reads give `undefined`. Each hazard below has the same
three steps: an organ reads `slab.F64` (or another view) into a local, runs user code that can allocate (a getter,
a patched method, a hook), then keeps using the local. One JS rule makes it worse: `F64[ i ] = obj.x` fetches `F64`
before the getter runs, so the write is lost even when the view is read on that same line (anim.js's header has
said so since the anim organ, but four sites still did it).

## What was found, what was done

S5 (submit) and S7 (shadow draws through replay) are newer than robust.md and were audited with the same rule.
They added four sites (marked S5/S7). One more S7 site turned out to be unreachable; see "Not done".

| # | site | user code that grows the memory | effect before | fix | mutant (fix undone) |
|---|---|---|---|---|---|
| H3 | anim, JS-path tracks (`actionEvaluate`) | a patched `interpolant.evaluate` | its own result and those of later JS tracks go to a dead view: the value is lost | `jsTracks()`: after an evaluate during which the memory grew, the buffers are repointed and that interpolant is evaluated again, into its current buffer | anim a1 0.51 vs 0.34 (24 numbers) |
| H3' | anim, same, with the mixer organ switched off at run time | same, in stock's own loop over buffers that are still in wasm memory | same | an action whose buffers are in wasm memory runs `jsTracks()` (all tracks) instead of stock's loop; an action with only JS buffers still gets stock's loop | anim a1 0.68 vs 0.51 (15 numbers) |
| H4 | cull, per-render inputs | getters on a geometry (bounds, draw range, attributes), a material (flags), the camera (layers) | the rest of the inputs (material flags, frustum, stamp, parameters) go to dead arrays; the kernel runs on the last render's | the writes moved into `syncInputs()`; if the memory moved during it, it runs again with fresh arrays; if it moved again, the render is stock's | mv differs (2,567 numbers) |
| H5 | shadow, a walk's inputs | a getter on the light camera's `matrixWorldInverse` or on `layers` | the walk runs on the previous walk's frustum or view matrix | `walkInputs()`, same retry-then-stock rule | mv differs (2,160 numbers) |
| S7a | shadow walk loop | getters on a caster's `onBeforeShadow`, `onAfterShadow`, `isMesh`, `intersectsFrustum` | the row's slot is read from a dead array: `undefined`, then a TypeError | the slot is read with the row's other fields, before those tests | crash |
| S7b | shadow `cont()` (run continuation) | getters on `customDepthMaterial` / `onBeforeShadow` | same | same | crash |
| S7c | shadow `cont()`, after `getDepthMaterial` | a getter on the source material (`displacementMap`, `alphaTest`, `map`, ...) that getDepthMaterial reads | the model-view comparison reads `undefined`: the upload is skipped and the draw gets `undefined` arguments | the views are fetched again at the end of that branch (taken only when the material changes inside a run) | record count differs, 22,740 numbers |
| S5a | submit `resync` | getters on a geometry (`drawRange`, `index`, attributes) or a material | the geometry's draw facts are lost; the kernel draws with the old draw range | each value goes into a local before the array is named; `geometryFacts` runs again if the memory grew during it | drawElements count 18 vs 30 |
| S5b | submit `replay`, view block | a getter on the camera's `matrixWorldInverse` or `layers` | the segment's model-view matrices use the last segment's view (the previous frame's camera) | the camera is read before the view | mv differs (756 numbers) |
| H6 | raycast, per-range side modes | a getter on a group material's `side` | later ranges keep the last query's modes: wrong hits | each mode is written through `slab.U8` after the read | box hits 6 vs 0 |
| H9 | raycast, per-hit loop (re-entrancy, not growth) | user code inside a query (`index.getX`, a `side` getter, ...) that raycasts again | the inner query overwrites the ray, mode and hit blocks; the outer one reads the inner's hits | a busy flag (try/finally) around each query: an inner one takes the stock path, which shares nothing | hit objects "ball2,ball2" vs "ball2" (49 records) |
| H7a | shape, every phase | getters on user points (`triangulateShape`, `earcut` input, an extrude path's points) | the module's views stayed dead until the next `alloc()` | the views also follow `slab.onGrow` (registered with the module's first block, not on import) | crash (slice on a detached array) |
| H7b | shape, `F64[ o ] = v.x` in the extrude path, `_areaKernel_`, earcut hole indices | same | the line's own write is lost (the view was fetched before the getter) | values into locals first | extrude differs (204 numbers); area 13.54 vs 13.72 |

A retry calls the same getters a second time. A double evaluate (H3) calls a patched evaluate twice. Both happen
only when the memory actually grew inside the first call; nothing changes on the normal path.

## The scenario

`3rs/diff/scenarios/growth-hazards.js`, gate entry `3rs/diff/growth-hazards.scenario.mjs`, same configuration as
`growth.scenario.mjs`. It aims one growth at each of 13 sites. The growth is fired by user code (an accessor in
place of a plain property, or a patched method) and only when the stack shows the organ function to hit, so it
lands at that site and nowhere else. A self-check fails if any site did not grow. A re-entrant raycast is
counted (`raycastStats().reentered`). Draw calls are recorded with their arguments, plus model-view uploads,
animated values, hits, triangulations and extrusions, all compared bit for bit with stock.

It is a second scenario in its own page and not more cases in growth-stress.js, because every growth adds at least
a quarter to the memory. growth-stress already takes it from 4 to 226 MB against its 192 MB cap, and 13 more
growths would be over 1.5 GB. The new page goes from 4 to 145 MB. growth-stress itself is unchanged and still
BIT-EXACT (33,370 records, 3,039,292 numbers).

Three lessons from making each mutant fail (all in the scenario's comments):
- **A later write can heal a lost one.** `resync` rereads a geometry at each of its rows. When the growing geometry
  appeared again further down the list, its second row rewrote the lost facts, and the mutant passed. The case now
  uses a geometry that has only one mesh.
- **Frames 0 and 1 hide lost writes.** Rows are drawn by three's own code first, and writes lost then equal what
  is already there. Sites are armed from frame 2 (shadowRow from frame 1, because later its rows are drawn by runs).
- **A getter can grow at any read.** The extrude path reads each point twice, a type check first, and the first
  read refreshed the views. The case's getter grows at its second read.

`python3 3rs/tools/growth-hazard-mutants.py [name ...]` undoes one fix at a time and runs the scenario. All 14
mutants fail (table above: 3 crash, 11 differ in records or self-checks). The fixed tree is BIT-EXACT: 5,557
records, 129,858 numbers.

## Not done

- **A refresh after `bindingStates.setup` in `cont()`: dropped, unreachable.** setup can upload an index and so
  run an `onUploadCallback`. A run row's geometry has been drawn before in the walk, though (FL_UPDATE breaks the
  run), so its index cannot be dirty unless user code ran since, and that moves the epoch, which already hands the
  walk to stock. I could not build a case for it, so it is not in the branch.
- **Found, not fixed: an interpolant patched after its action's first update is not honoured on the kernel path**
  (about 80 % sure of the reading). The action's track table was built with the stock evaluate, and the kernel
  keeps evaluating that track until the table is rebuilt. Here, the patched evaluate never ran on side B until a
  rebuild two frames later. Stock calls the patch from the next update. The values only match because the patch
  wraps stock. The scenario now patches before the first update. Fix proposal: compare each JS-visible
  interpolant's `evaluate` against `stockEvaluate` when a table is reused, or bump the table generation from an
  accessor. That costs per-update work on the fast path, so it needs a Mac measurement of its own.
- cull's `fill()` generation refresh is still not reached (robust.md's last row): every escape there returns
  through three's code, which refreshes.

## Speed

Every per-frame change is a function call or a reordered read: `syncInputs` once per render, `walkInputs` once per
walk, a generation compare in `cont()` only when the material changes, two reads moved in replay, and a
try/finally per raycast. Before measuring, the expected ceiling was about 0 (tens of ns per frame).

Mac (M1 Max, ANGLE Metal), whole-frame driver (`3rs-bench-wholeframe`, muted Chrome 159), trunk b90e371 against
this branch. Each page is a fresh browser per build per scene, build order rotated, and each page batch ran
under `flock /home/giblfiz/hearth/.3rs-mac.lock`. Median render() CPU ms; the ratio is the geometric mean of the
per-page ratios. Raw data: `~/3rs/grow2/res/` on summerhome, copied to `3rs/reports/growth-hazards-mac/`.

SPEED_TABLE

## Bundle

`node 3rs/shake-report.mjs` (unminified bytes), trunk b90e371, then this branch:

| entry | trunk | branch | wasm kept |
|---|---:|---:|---|
| Object3D only | 347,732 | 347,732 | KERNEL |
| Scene+Mesh+BoxGeometry+camera | 699,394 | 699,992 (+598) | KERNEL GEOM |
| +Raycaster | 739,721 | 740,269 (+548) | KERNEL GEOM RAYCAST |
| +AnimationMixer | 514,079 | 515,138 (+1,059) | KERNEL ANIM |

The gate's bundle check passed: the largest change is +206 B min+gzip and no entry gained a wasm module. Nothing
runs on import; shape's `onGrow` is registered with its first block.

## Found the hard way (proposed for SEAM.md)

- **`VIEW[ i ] = user()` writes into the view fetched before `user()` ran.** A getter that allocates detaches it,
  even when `VIEW` is a live binding. Read user-reachable values into locals first, then write.
- **A growth test must place the lost write where nothing writes it again.** A loop that rereads per row, or a
  frame where the old value equals the new one, makes the mutant pass.

## State

- Merge-ready: STATE_READY
- Gate: `GATE_PORT=8730 node 3rs/gate/run.mjs --quick --base 7e89746` **PASS** on 5e7eb1d (the code commit; the
  report commit after it changes no code):
  oracle PASS 4985 × 3 bit-exact; size PASS; bundle PASS (+206 B largest, no new wasm); unit PASS +0 −0;
  diff PASS 15 scenarios, 1,226,265,679 cases, 0 mismatches; trace PASS 25/25 identical (83,159 GL calls);
  coverage PASS (cull 100 %, shadow 100 %, submit 85 %, raycast 37 %, anim 47 %, shape 75 %, as base);
  churn PASS (40 live at the end, heap 17.4 MB forced, bound 17.8 MB).
- Speed: SPEED_HEADLINE
- Left: the patched-after-first-update interpolant (above). This branch has not been merged into trunk.
