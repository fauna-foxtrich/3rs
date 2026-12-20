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
