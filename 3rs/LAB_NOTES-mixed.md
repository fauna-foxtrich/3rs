# Lab notes: mixed:10000 below pristine on the Mac

Times UTC, 2026-12-20. Worktree `/home/giblfiz/hearth/3rs-wt/mixed`, branch `fix/mixed` off trunk 5d1e133.
Mac scratch: `~/3rs/mixed/` (git-archive trees t<hash>, node_modules symlinked from ~/3rs/wt-shadow-draws; harness
`h/` = this trunk's `3rs/bench/shadow-draws/prof.*` with prof.js stats() made tolerant of trees without shadow.js).
Port 8590. Runner `run.sh TAG ROUNDS SCENE TREES...` pairs pristine r187 (own page) with each tree.

- 04:40 Trees for merge commits a8c15fd (cull r2), 76512fb (organ/shadow; the tree whole-frame measured), 939eac4
  (async), 29ced6d (S1), 2c9fd5d (S2), 1bc09ee (shadow-draws), 5d1e133 (trunk now) copied to the Mac (~3 min each).
- 04:56 Bisect run b: 3 rounds, mixed:10000, nohup, res/b.log.
- 05:00 Run b (3 rounds, stock paired): a8c15fd x0.96-1.04, every later merge x0.83-0.98. Pristine itself is bimodal per
  page (11.1-11.4 or 12.1-12.3 ms mean of the three 120-frame windows), so are the trees.
- 05:06 Added f2254a6 (organ/mv), fcbbb39 (gate2). b2 + b3 (6 trunk-only pages each): tree mean ms per page
  a8c15fd 8 of 12 pages ~11.9, 4 ~12.9; f2254a6 1 of 9 ~11.9; fcbbb39 2 of 9; 76512fb 1 of 9 (high mode ~13.1).
  Not a step: a mode whose odds changed. Profiles (incl. ms/frame): the mode is copyArray (WebGLUniforms) 0.22 vs
  0.79, setValueM4 0.82 vs 1.30, setProgram 2.15 vs 2.85; nothing else moves.
- 05:12 --trace-deopt x6 (5d1e133, all slow mode): emitStock (cull.js pushOrder closure) deopts ~560x per page
  ("Insufficient type feedback for generic keyed access" / OSR); not the mode, but noted.
- 05:18 Instrumented copyArray (--allow-natives-syntax, elements kind of cache <- value): pristine's caches are
  PACKED_DOUBLE (D16 <- D16); trunk's are PACKED_ELEMENTS (O16 <- D16, 1.28M times): every matrix uniform store boxes
  16 HeapNumbers. Cause: all SingleUniform caches come from one allocation site (`this.cache = []`); the first
  boolean uniform (isOrthographic, receiveShadow) stored into a cache that is still young (has its allocation
  memento) teaches the site PACKED_ELEMENTS, and every cache made after that starts generic. Pristine plays the same
  lottery (first such store at copy #1, site not taught in that page); whether it is taught depends on GC timing.
- 05:24 Experiment p: pristine-site fix in a copy (float caches from their own PACKED_DOUBLE literal), tP vs 5d1e133.
- 05:30 p (4 rounds): tP's copyArray 0.20-0.23 in every page (fixed), but tP 13.07 vs 5d1e133 13.0-14.2 render
  median: the lottery is ~0.6-0.9 ms of it, there is a second, like-for-like deficit. Profiles tP vs pristine in its
  fast mode: cull + sort = projectObject + sort (3.2 ms each); updateMatrixWorld -1.0 ms; the draw loop +2.3 ms
  (renderObjects/renderObject inlined self 2.37 vs 1.22, renderBufferDirect self 1.91 vs 1.02).
- 05:40 Bound experiment e1 (vs sP = pristine with the same uniform fix, so stock is always in its fast mode):
  tP 13.08, tB1 (worldOfDraw = one load, no sync; wrong pixels, timing bound) 12.18, tB2 (+ mvBoth / mvSync one load)
  11.90; sP 11.3. The four symbol loads per worldOfDraw are megamorphic here (Sprite, Line, LineSegments, LineLoop,
  Points, Mesh, InstancedMesh: 7 maps > V8's 4): ~0.9 ms; mvBoth / mvSync's two each ~0.3 ms.
- 05:50 Fix written: (1) WebGLProgram onFirstUse as a §8 wrapper, hookUniforms swaps unwritten float uniform caches
  for PACKED_DOUBLE ones; (2) slot handle gets wv / mw / mv / nm (one shape for all classes); worldOf, worldOfDraw,
  mvBoth, mvSync load object[ kSlot ] only; kWV gone (h.wv).
- 06:05 Quick gate on the working tree (fix, uncommitted): PASS (oracle, size, bundle, unit +0 -0, diff 0 mismatches,
  trace 25/25 identical, coverage, churn 19.3 MB). Committed aba15b2. build.sh: no change to generated files.
- 06:10 Tried and dropped (no measurable gain, f/g/h runs): setVisible skipping unchanged writes (set visible 0.195 ->
  0.178 ms), emitStock hoisted out of pushOrder (bailouts 322 -> 311: not the closure). Bound h (S5's functions, not
  kept): renderObjects reading object[ kLayers ], setProgram object[ kReceiveShadow ] instead of the megamorphic
  getters: 11.70 -> 11.43 ms. Bound l (LOD.update inlined in cull with kVisible reads): 11.67 -> 11.55, not kept.
- 06:20 Matrix m (8 scenes, 2 rounds, pristine paired): fix >= 5d1e133 within noise everywhere; mixed 10k 0.86-0.87 ->
  0.97, mixed 50k 0.90 -> 1.03-1.05. q (4 rounds): handle-only tree tQ still loses the lottery in 2 of 4 pages
  (12.6 ms); tF 11.55-11.66 in all.
- 06:40 Report written (3rs/reports/mixed.md), logs and scripts in 3rs/bench/shadow-draws/mixed-results/. Mac cleaned:
  ~/3rs/mixed removed, no processes of mine, muted true. Final quick gate running on b266985.
- 06:50 Quick gate on b266985: PASS (exit 0). Report filled in.
