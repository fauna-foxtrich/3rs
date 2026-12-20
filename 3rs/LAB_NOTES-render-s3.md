# Lab notes: render seam S3 (shadow on the seam)

Branch `render/s3-shadow`, worktree /home/giblfiz/hearth/3rs-wt/s3, off trunk 1bc09ee. Ports 8570-8579.

- 2026-12-20 Read RENDER-SEAM §5/§10, SEAM, render-s1/s2, shadow, shadow-draws, shadow.js/rs, cull.js/rs, render.js/rs,
  and S4's diff (s4 touches shadow.js/rs at the mv publication lines only; S5 untouched yet).
  Plan: (1) validity from the frame context: render.js records which depth issued the latest stamp, the order stamp
  and an owner (the renderer's `objects`) at sync; shadow takes the walk only if the latest stamp issued is a synced
  one, the epoch has not moved, same owner, same order (ptr, count, stamp). (2) cull leaves CF_STALE set until its
  next call (cleared from a module-level list) so the shadow kernel reads it directly: no lastStale handover.
  (3) cast/receive bits into byte 27 of the object column (was _pad), plus a "blind" bit from classify (castShadow /
  receiveShadow shadowed): such an object is ESC per object instead of the whole scene stock. (4) shadow_run writes
  rows into shadowDrawItems( light.shadow, face ) with the NEED_ROWS continue protocol; no GOS. (5) hooks that run
  user code in a walk bump the user epoch (replaces _hookStamp). Delete cullShared / cullLast / cullValid.
- 03:01 merged trunk 6b754c1 (S4): took my shadow.rs/shadow.js, re-applied S4's mv column path (E_MVS -> LF bit FL_MVS=64, mvColumn, mvPublishShadowAt, mvW in stockOne). Updated the two S4 shadow mutants in 3rs/test/mv/mutate.mjs to the table loop. Note: test/mv needs rollup.sync.config.js (fetched kernel = all stock, mutants then look 'missed').
- 03:03 mutate.mjs 17/18: 'upload callbacks not treated as user code' MISSED. Probed: in shadowuser the dyn geometries' upload callbacks fire in cull's objects.update (some dyn meshes are in view), not in a shadow draw; S3's walk reads only live columns after the sync (visible/castShadow/layers/frustumCulled/slab world), so act() there leaves the walk exact and the mutant unobservable in this scene. Trunk's walk depended on cull's lastStale snapshot instead.
- 03:11 shadow trace diff quick (pristine r187 / off / on), 32 scenarios: 0 differences, both trunk 1bc09ee (before) and S3. Declined walks 125 -> 79 (epoch since sync, not since the last pass); crossings 622 -> 1134 (fresh tables start at 64 rows, grow by doubling in the first frame of each new renderer; steady state 1 per walk).
- 03:21 gate (quick, base 7e89746) on 7fee598 + notes: PASS (diff 0 mismatches, trace 25/25, coverage shadow 100%, churn 19.3=19.3 MB, bundle +27 B max). spaces.mjs +9 renderCurrent checks (536/536). RENDER-SEAM §5 'as built at S3' paragraph. Mac (M1, pristine r187 in its own page, with draws, prof.mjs static/moving 10k+shadow, 3 rounds): shadow pass S3 5.88-5.91 / trunk(S4) 5.88-6.04 / stock 4.04-4.21 ms. S3 level with trunk. But trunk's shadow pass is 1.45x stock, where fix/shadow-draws left it 4.56 vs 4.11 (re-measured today): a regression after ddb35ac. Bisecting 1bc09ee / S3-pre-merge / trunk / S3 on the Mac.
- 03:35 final gate on 1124ed5: PASS (455 s; diff 0, trace 25/25, coverage shadow 100%, churn 30.3=30.3 MB, bundle +27 B). Mac scratch removed, no processes left there.
