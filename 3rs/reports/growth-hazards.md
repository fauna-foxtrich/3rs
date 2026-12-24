# Growth hazards: user code that grows the memory in the middle of an operation (branch fix/growth-hazards)

Off trunk b90e371, trunk 43a7ffe and 152fbdf merged in (152fbdf's coverage-low touched anim.js and raycast.js: one conflict, in actionEvaluate's mixer-off branch, resolved as its `decline()` plus this branch's `jsTracks`). Lab notes: `3rs/LAB_NOTES-growth-hazards.md`. Follows `3rs/reports/robust.md`, which fixed H1, H2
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
| S5a | submit `resync` | getters on a geometry (`drawRange`, `index`, attributes) or a material | the geometry's draw facts are lost; the kernel draws with the old draw range | each value goes into a local before the array is named; the rows are read again (once) if the memory grew during the resync: one generation read per resync, not per geometry (the first version read it per geometry, see Speed) | drawElements count 18 vs 30 |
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
mutants fail, on hearth and again on Thor on the merged tree 1ce10fe (table above: 3 crash, 11 differ in records or self-checks). The fixed tree is BIT-EXACT: 5,557
records, 129,858 numbers.

**Later (fix/mixer-growth): H3 and H3' are fixed another way.** Evaluating the interpolant again ran the user's function twice, and
bindings, PropertyMixer methods, `fromArray` and Proxies had no such repair. Now a PropertyMixer whose buffer user code can reach has it
outside wasm memory (`evict` in anim.js), as in stock. `mixer-growth.js` forces the growth in each place; its mutants are the `anim-` ones.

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
per-page ratios. Raw data and `an.py` in `3rs/reports/growth-hazards-mac/`. The Mac trunk tree is b90e371; trunk's later commits
(43a7ffe, 152fbdf) do not touch the draw-path organs measured here.

**v2 (12efed8, the shipped code; 3 pages: the lock queue held 16 to 21 waiters and page 4 waited 70 min, so
the run was stopped while waiting, not holding):**

| scene (pages) | trunk render / frame ms | branch render / frame ms | branch/trunk render [page range] (p) | branch/trunk frame (p) |
|---|---:|---:|---:|---:|
| static 10k (3) | 3.42 / 3.53 | 3.43 / 3.53 | 0.998 [0.969-1.020] (p=0.92) | 0.998 (p=0.93) |
| static 10k + shadow (3) | 7.17 / 7.22 | 7.22 / 7.33 | 1.008 [1.007-1.011] (p=0.02) | 1.013 (p=0.03) |
| mixed 10k (3) | 10.97 / 10.28 | 10.95 / 10.16 | 1.004 [0.998-1.009] (p=0.34) | 0.990 (p=0.32) |
| unique 10k (3) | 29.45 / 29.59 | 29.28 / 29.37 | 0.997 [0.972-1.027] (p=0.88) | 0.997 (p=0.85) |

**v1 (5e7eb1d; 5 to 6 pages).** It differs from v2 only in `resync`, which read the generation per geometry:

| scene (pages) | branch/trunk render [page range] (p) |
|---|---:|
| static 10k (6) | 1.010 [0.984-1.066] (p=0.47) |
| static 10k + shadow (6) | 0.993 [0.961-1.013] (p=0.40) |
| mixed 10k (5) | 1.006 [1.000-1.013] (p=0.12), every page ≥ 1, which is why v2 exists |
| unique 10k (5) | 0.997 [0.971-1.024] (p=0.79) |

Static, shadow and unique run the same code in v1 and v2, so they can be pooled (9 pages): static 1.006 (p=0.55),
static + shadow **0.998 [0.961-1.013] (p=0.72)**, unique 0.997 (p=0.74). The v2 shadow row's 1.008 with p=0.02
is three pages that happen to agree: the six v1 pages of the same code read 0.993. Mixed cannot be pooled. On v2 it
is 1.004, p=0.34, about 0.04 ms, and that is the row to rerun if anyone wants it tighter (my estimate: 60 % that a
true effect exists there, and if one does, it is under 0.5 %).

## Bundle

`node 3rs/shake-report.mjs` (unminified bytes), trunk b90e371, then this branch:

| entry | trunk | branch | wasm kept |
|---|---:|---:|---|
| Object3D only | 347,732 | 347,732 | KERNEL |
| Scene+Mesh+BoxGeometry+camera | 699,394 | 699,992 (+598) | KERNEL GEOM |
| +Raycaster | 739,721 | 740,269 (+548) | KERNEL GEOM RAYCAST |
| +AnimationMixer | 514,079 | 515,138 (+1,059) | KERNEL ANIM |

The gate's bundle check passed: the largest change is +206 B min+gzip (+208 B after the trunk merge) and no entry gained a wasm module. Nothing
runs on import; shape's `onGrow` is registered with its first block.

## Found the hard way (proposed for SEAM.md)

- **`VIEW[ i ] = user()` writes into the view fetched before `user()` ran.** A getter that allocates detaches it,
  even when `VIEW` is a live binding. Read user-reachable values into locals first, then write.
- **A growth test must place the lost write where nothing writes it again.** A loop that rereads per row, or a
  frame where the old value equals the new one, makes the mutant pass.

## State

- Merge-ready: yes, pending the maintainer's call on the mixed 10k row (below). Branch fix/growth-hazards, not merged, not pushed.
- Gate: quick gate **PASS** on 1ce10fe (trunk 152fbdf merged; `3rs-thor-run grow2`, Thor, 719 s; commits after it
  touch only this report, the lab notes and the mutant tool's port default):
  oracle PASS 4985 × 3 (45 within tolerance, Thor's clean-tree baseline); bundle PASS against 152fbdf (+208 B
  largest, no new wasm); unit PASS +0 −0; diff PASS 15 scenarios, 1,226,265,679 cases, 0 mismatches; trace PASS
  25/25 identical (83,159 GL calls); coverage PASS (anim 92 %, raycast 86 %, cull/shadow 100 %, submit 85 %,
  shape 75 %: all equal to base); churn PASS. Earlier, on hearth: PASS on 5e7eb1d and on e394255.
- Speed: no regression shown. Pooled static 1.006 (p .55), static+shadow 0.998 (p .72), unique 0.997 (p .74); mixed 10k
  1.004 on 3 pages (p .34). Mixed is the one row worth more pages.
- Left: the patched-after-first-update interpolant (above; about 80 % sure it is real). More Mac pages for mixed
  10k. This branch has not been merged into trunk.
- Operator note: at about 09:15:18 I killed the flock parent of one of my page runs while its ssh child was still
  running. That released the lock early, and s8's `p1_multi:10000_s8` overlapped mine for about 8 s before I killed
  mine. That s8 page may be contaminated. Since then I only kill a flock that has no child (still waiting).
