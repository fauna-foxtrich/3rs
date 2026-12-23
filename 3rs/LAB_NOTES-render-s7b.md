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
- 08:40 ceilA (Mac, 3 pages, pc / trunk render): static 10k + point 0.824 [0.799-0.859] (p 0.01; shadow pass 6.57 -> 4.69 ms);
  static 10k + clip 0.905 (2 pages; 4.68 -> 3.38 ms). Both pay: built (34bcaca): kernel R_POINT rows of 34 f64 (world matrix for
  modelMatrix), glue uploads modelMatrix where arraysEqual fails, flushes its cache; clipping runs need the same depth material's
  clippingPlanes / clipShadows / clipIntersection (getDepthMaterial copies them from the source); clipping.setState with useCache is
  idempotent inside a run. Geometry facts for the shadow walk: kernel counts plain rows, cull syncs geometry facts for a scene whose
  recent walks asked (ord.shadowFacts, span 8 stamps). New differential scenes scenes-s7b.js (shadowpoint, shadowclip, shadowunique):
  IDENTICAL. Mutants round 1: clip-field mutants survived (an Array of planes makes a variant per source, so only array-like planes
  reach the shared depth material with clipping): scene got array-like planes on one object with differing clipShadows /
  clipIntersection, in a deterministic block; all three killed.
- 08:50 ceilB p1 (unique-moving 10k + shadow, uq / trunk): 1.020 render (shadow pass 9.55 -> 9.34 ms), even with facts free. As
  predicted: per draw a unique scene still pays getDepthMaterial and bindingStates.setup; no gain. Decline (92ae139): a walk asks for
  facts only if >= 64 plain casters share the previous plain caster's geometry and they are >= half the plain casters (kernel
  counters `same`, `plain`). unique-moving: 0 runs (trunk's path); shadowunique test scene made of geometry blocks so it still runs.
- 08:55 ceilB/ceilC cut to 2 pages (lock contention: ~3 min per run); full differential on 92ae139: 20/20 IDENTICAL.
- 09:20 full Mac run started (drive2.sh: one lock hold per page x scene, all three builds; pristine / trunk b90e371 / v2 = 92ae139), 17 scenes x 6 pages.
