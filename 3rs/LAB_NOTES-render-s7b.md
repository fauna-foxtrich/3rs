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
- 09:30 coordinator: Thor for gates / diffs / mutants; trunk 152fbdf merged (b4012a4, no conflicts, wasm rebuilt identical).
  Brief now asks for the trailer `Co-Authored-By: Claude Code`; used from the merge on.
- 09:50 Thor quick gate on b4012a4: PASS (oracle 45 within tolerance = Thor's clean figure; diff 0 mismatches; trace 25/25).
- 10:00 ceilB done (2 pages): unique-moving 10k + shadow 1.014 [1.008-1.020], multi 10k 1.008 (uq / trunk render). Decline confirmed.
- 10:40 Thor: differential 20/20 IDENTICAL, mutants 23/23 killed (b4012a4).
- Mac lock contention: 8-16 waiters; one batch per ~10-30 min.
- 11:20 coordinator: new Mac rules (one queued job per agent, no pristine, only deciding scenes, <=5 min per lock, trunk 929feaa
  merge first). Killed my waiting flock jobs and the drive2/drive3 drivers; full run abandoned at p1 of 3 scenes; ceilC never ran.
- 11:40 merged trunk 929feaa (growth-hazards) as 21b1813: shadow.js conflicts resolved onto trunk's walkInputs (gains `point`) and
  slot-first read in cont; cull.js gfacts re-applied inside syncInputs; growth-hazard-mutants.py: 2 shadow patterns retargeted
  (`r * stride`, point custom-material ternary), all 4 shadow patterns match once.
- 11:50 Mac trees final (21b1813) and trunk2 (929feaa) exported; one driver queued: 6 pages point+clip (4 runs per lock),
  then 3 pages unique-moving 10k shadow + moving 50k shadow. Thor: quick gate and diff+mutants+growth mutants running.
- 12:30 coordinator: Spotlight indexed each fresh Chrome profile during Mac timings (90-180 % CPU) until env.sh moved TMPDIR at
  12:27. Rows before then carry that noise on both sides: kept where the difference is well over 5 % (point, clip pages 1-5);
  the one sub-3 % row a decision rests on, ceilB (uq / trunk 1.014, the unique-geometry decline), is queued again after the
  final runs (ceilB2, 3 pages, clean). Pages from p6 on are clean.
- 12:37 Mac final (21b1813) vs trunk2 (929feaa), 6 pages (p6 clean of the Spotlight noise): static:10000:point render 0.822
  [0.804-0.834] p<0.01 (shadow pass 6.53 -> 4.82 ms), static:10000:clip 0.912 [0.900-0.929] p<0.01 (4.71 -> 3.48 ms). As the
  ceilings said (0.824, 0.905). Thor on 21b1813: quick gate PASS, diff 20/20 IDENTICAL, mutants 23/23, growth mutants 14/14.
- 12:50 coordinator: trunk 5b64a53 (wasm-uploads: setupCall). Merged clean as 892f7b2; cont's single bindingStates.setup site
  already goes through setupCall; no other binding call sites on this branch. Thor gate + diff + mutants rerun on 892f7b2.
  The Mac rows still running (finalB, ceilB2) are on 21b1813 / 929feaa: they measure this branch's change, not setupCall.
- 13:34 Mac finalB (21b1813 / 929feaa, 3 clean pages): unique-moving 10k shadow 1.004 [0.990-1.013] (declines: trunk's path),
  moving 50k shadow 0.999 [0.989-1.015]. Level, as expected.
- 13:50 coordinator: trunk 7832685 (cull/coverage). Stopped my Thor run on 892f7b2. Merged as 2e04c37: kernel outputs rebuilt
  from the merged Rust (md5 differs from trunk's: contains shadow.rs); cull.js gfacts / slab.js shadowFacts auto-merged and read:
  still gate the geometry-facts sync. The new kinds stay off the replay (skinned/instanced K_ESC, arrays o.mat == 0).
- 14:00 Thor quick gate on 2e04c37: PASS (kernel.wasm 30,029 B, diff 0 mismatches, trace 25/25).
- 14:06 ceilB2 (uq / trunk b90e371, 3 clean pages): unique-moving 10k shadow 1.022 [1.009-1.036], shadow 9.72 -> 9.34. Decline stands.
  Mac: all my jobs done, no processes of mine left there.
- 14:55 Thor on 2e04c37: differential 20/20 IDENTICAL, mutants 23/23, growth mutants 14/14. Report and notes committed.
