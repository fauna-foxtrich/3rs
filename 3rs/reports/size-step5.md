# Size step 5: the mv organ's old batches deleted

2026-12-23, hearth, Thor, summerhome. Branch `size/old-batches` from integ/set2 c227855, with f4ac00a (the S7c report)
merged in. Base for every comparison: 68fcf44 (that merge). Plan: `3rs/reports/size-study.md` item 5.

**Result:** the WebGLRenderer app is 3,102 B smaller min+gzip (212,064 -> 208,962), more than the study's 2,654.
Every entry shrinks by 1.2 to 1.4 KB (the kernel). kernel.wasm is 31,161 -> 29,238 B. No part was kept: the one scene
that still reached the old shadow batch is faster without it.

## What went

- **Main passes:** `mvRun` / `mvPublish` / `mvComputed`, a run of render items per kernel call. They were opt-in
  (`__3RS.mvMain`, off because they measured slower) and ran in no shipped page. `renderObjectsStock` is three's loop
  again.
- **The S4 shadow batch** in WebGLShadowMap: `renderCasters`, `collectCasters`, `flushCasters`, `resumeCasters`,
  `visitCasters`, `drawCaster`. A walk the kernel declines is now drawn by three's `renderObject`.
- **mv.js:** `mvShadowPlain` / `mvShadowFlush` / `mvPublishShadow`, `MV_SHADOW_*`, `mvOff`, `mvDisable` (only these
  read it), `mvEmitF32`, `mvScratch`, `mvStats`, the run scratch (about 39 KB of slab at the default chunk of 128) and
  `init`.
  - The mirrors, `mvColumn`, `mvPublishFast` (submit) and `mvPublishShadowAt` (the walk) stay.
- **Kernel:** `mv_update`, `mv_init`, the scratch pointers and `target()`. `mv_column`, `submit_write` and `mul4` stay.
  `lib.rs handed_out()` is now unread, but I left it: it is one inline line of the matrix seam, with no export and no
  bytes.
- **Tests and benches of the removed functions:** `test/render/mirrors.mjs`, `test/mv/f32.mjs`, `test/mv/mutate.mjs`,
  `bench/micro.mjs`, `bench-render-seam/s4bench.mjs`, `s4pair.mjs`, `s4run.mjs`.
  - In 3rs/diff, the mv crossing counter is dropped from `async-run.js`. `growth-stress.js` now counts submit's work
    instead, and the async row for mv-draw needs no organ.
  - The dead `mvMain` configurations are removed.
  - The study's own scripts (`bench/size/dead.mjs`, `cov.mjs`) and the old benches' name lists (`run-bench.mjs`,
    `vs-trunk.mjs`) still mention the names. They are records and are left as they were.

## Who still reached them (counted before the change, on 68fcf44)

- **The gate's trace scenes** (the 12 at their trace sizes, 6 frames): none.
  - static, moving, hierarchy, multi, culled, transparent, churn, mixed and unique were counted directly. lensflare,
    reflector and hooks have no shadow map (read from the code).
  - mvRun is opt-in, so no scene runs it.
- **The 27 submit-differential scenes:** mvRun none. The shadow batch ran in 10 of them, always for walks the kernel
  declined, and never through renderCasters' own stock fallback. Walks declined:
  - 28 in shadows:3000 (42,647 casters batched) and 4 in vsm:1000;
  - 34 in shadowuser:2000;
  - 28 in shadowruns:3000 and 4 in shadowvsm:1500;
  - 12 in shadowgroups, 7 in shadowgroupedge, 36 in shadowbatched, 81 in shadownested.
  These are the hook and user-code scenes. A walk declines after user code ran earlier in the same render, typically
  an onBeforeShadow hook that the first light's walk handed over at.

## Cost once three draws them (Mac, render() CPU, 3 pages, branch d191ba9 against 68fcf44, Spotlight 0-4)

| scene | base ms | branch ms | ratio |
|---|---|---|---|
| hook2 10k + shadow (sun + shadowed spot, one read-only onBeforeShadow on mesh 7: the spot's walk declines) | 15.57 | 14.59 | **0.937** [0.931-0.948] |
| sbr 10k + shadow (a read-only scene.onBeforeRender) | 7.30 | 7.33 | 1.004 [0.997-1.008] |
| static 10k + shadow (control) | 7.26 | 7.48 | 1.03 [0.997-1.071], noisy page 2 |

The declined walk is faster in three's loop than in the old batch. The batch's per-caster pre-pass (hooks, slab
world check, the queue) and its crossing cost more than three's one multiply. That is about 6 % of render() on hook2.
I claim this from 3 pages, so it is a look, not a claim. scene.onBeforeRender does not make walks decline (sbr
equals static). No ordinary scene got slower.

The scenes are in the survey harness copy (`/tmp/claude-fauna-giblfiz/s7c/survey/scenes.js`, kinds `hook2`, `sbr`):
not committed, as in S7c.

## Tests

- GL stream comparison (`3rs/test/render/submit/run.mjs`, 27 scenes, Thor): 27/27 IDENTICAL, every counter at its minimum (d191ba9).
- three's unit tests (gate `--only unit`, Thor): PASS, +0 -0 (d191ba9; the second commit only deletes files no test loads and fixes growth-stress's log line).
- Also, on hearth, because I edited them: the `growth-stress.js` scenario (BIT-EXACT; every organ's counter moves,
  submit in mv's place) and `mv-draw.js` (BIT-EXACT).
- Size and bundle (gate `--only size,bundle`, hearth): PASS, numbers above.
- No mutants (release-train rule).

## State

- Commit: this report's commit on `size/old-batches`. Not merged, not pushed.
