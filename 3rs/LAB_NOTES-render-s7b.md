# LAB NOTES: render seam S7b (shadow replay: point lights, local clipping, unique materials, the rest of the ceiling)

Branch `render/s7b-shadow` off trunk b90e371, worktree `/home/giblfiz/hearth/3rs-wt/s7b`. GATE_PORT 8700 (8701-8709).
Report: `3rs/reports/render-s7b.md`. Mac timing runs under `flock /home/giblfiz/hearth/.3rs-mac.lock`.

- 2026-12-23 08:15 (local) worktree made off trunk b90e371. Read brief, render-s7.md, LAB_NOTES-render-s7.md, RENDER-SEAM §6/§10,
  shadow.js / shadow.rs, mv.js publication, WebGLClipping, setProgram.
- Pre-registered guesses (before any Mac number): (a) point-light shadows through runs pay >3 % on a point-shadow scene: 65 %;
  local clipping pays like the sun scenes: 75 %; (b) unique-material shadowed scene ceiling below 3 % on the Mac (GPU process
  bound; S7's ideal there was 1.023): 70 %; (c) the remaining shared-material ceiling (publication, compare, info) > 3 %
  on at least one scene: 50 %.
- 08:30 coordinator note: Spotlight indexing ~/3rs on the Mac; driver checks mdworker/mds CPU < 20 inside the Mac lock before every run and logs it.
- 08:30 ceiling trees (unsafe, measurement only; scratch ceil/): nopub (cont skips publication), bare (+ no hook reads, no compare, no info),
  pc (runs for point lights (modelMatrix uploaded) and local clipping, + uq), uq (kernel flags FL_SFAST without geometry facts; glue takes
  the whole geometry). hearth smoke: pc point 208,780 fast / clip 209,979 fast; uq unique-moving 209,979 fast. Finding: with local clipping
  S5 declines the main lists (gated), so no geometry facts: clipping needs the fact sync of (b) too.
  hearth quick (pristine/trunk cpu ms): point 77.4/37.2 (shadow 37.1/26.9), clip 65.4/63.7 (shadow 23.3/26.4), sun 79.5/23.9.
- 08:31 Mac ceiling driver started (hearth: scratch mac/drive.sh): ceilA (point, clip: trunk vs pc), ceilB (unique-moving+sh, multi: trunk vs uq),
  ceilC (3 shared shadowed: trunk vs nopub vs bare), 3 fresh pages each.
