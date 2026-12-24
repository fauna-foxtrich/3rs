# LAB NOTES: render seam S7c (cull's caster kinds in the shadow pass)

Branch `render/s7c-casters` (trunk + inst + s7b + nested-render fix, bae0c4b). Brief: coordinator 2026-12-23 ~15:00.
Mac: survey harness (3rs/bench-survey copy with S7c scenes, /tmp/claude-fauna-giblfiz/s7c/survey), render() CPU
medians, profile phases by analyze.mjs. Spotlight 0-10 at every page start (after the 12:27 fix).

- 15:05 scenes added to the survey copy: mateach (N meshes on 50 geometries, a material each), matarr (N boxes, 6 groups,
  material arrays of 3 from a pool of 30), lod (3 levels), instmany (N/100 InstancedMeshes), batched (4 BatchedMeshes),
  batchfirst / batchlast (10k shared meshes and one BatchedMesh before / after them); skin:50 is the survey's own.
- 15:20 Mac, this tree (no S8), shadow pass by phase:
  - lod 10k: already in the replay (LOD levels are plain meshes): replay 4.2 ms (GL 2.9, glue 1.3). Nothing left.
  - mateach 10k: 5.7 ms of 28.7, stock JS 4.0 (binding 2.1, setProgram 1.1): not replayed (random geometry order: the
    S7b facts request declines). Depends on S8.
  - matarr 3000 (18k shadow draws): 5.2 ms of 18.1, stock JS 4.5 (binding 2.7, setProgram 0.8).
  - skin 50: shadow pass 0.7 ms, stock JS 0.06: GL only. No.
  - instmany 10k (100 draws): shadow pass < 0.05 ms. No.
  - batched 10k (4 meshes): shadow pass 2.2 ms, all BatchedMesh's own onBeforeShadow work ('builtin' 2.0, batched_update
    0.2): the batched organ's, not the walk's. No for this stage.
- 15:28 Mac, scratch tree s7c + S8 e09a938 (scratch merge, never committed; submit.js conflict: Q+20 in the per-plan write):
  - mateach 10k + shadow: now replayed (S8's HEAD draws plan the lists, so facts are synced): stock JS left 0.6 ms of 23.6
    (2.5 %). No more to take.
  - matarr 3000 + shadow: 14.35 ms (no shadow 7.97); shadow stock JS 2.9 ms (setProgram 1.2).
- 15:34 ceiling A (unsafe: a group after the first that gets the same depth material is a bare drawElements): matarr 3000
  + shadow 14.40 -> 12.29 ms, **0.853** (3 pages, 14.41/14.43/14.35 against 12.21/12.50/12.17). Build.
- 15:38 ceiling B: batchfirst 9.83/9.93/9.94 against batchlast 8.88/8.68/8.96 ms: a BatchedMesh (three's own
  onBeforeShadow) before the meshes hands the rest of the walk to stock: **0.89**. Build (run three's BatchedMesh hook in
  place when it is the prototype's, keep the walk).
- 15:45 coordinator: agreed; BatchedMesh hook only when three's own, unpatched, on an unpatched prototype; merge S8 e09a938
  now (done: 87418c3, same resolution as the scratch tree); read first-touch 2797463 / addb4d5 / 3d55503 / da19baa (they
  touch WebGLShadowMap.render's caster queue, walk's renderCurrent guard, WebGLRenderer's shadowMap.render wrap: not the
  lines this stage edits); run first-touch's random test before the final gate.
- 15:50 built (1a2a85f): groupDraw for material-array groups (same depth material and fields as the previous group's
  draw, plain Mesh, after a draw that bound the geometry); stockOneHooked for BatchedMesh's own hook (batchedOwn: exact
  prototype, its methods as _stock captured them, no own overrides, no customSort, no material array).
  Found while writing shadownested: a getter in getDepthMaterial that renders (inside a run's material switch) broke the
  run (DIFFERENT, with or without a guard against nested walks): renderBegin at depth > 0 now bumps the user epoch, and
  cont checks it after getDepthMaterial (draws that caster stock's way, then resumeAfter). Walks inside a walk decline.
- 15:58 hearth: S7c scenes IDENTICAL (shadowgroups 17,810 group draws; shadowbatched 4 hooks run in place, 1,124 FAST
  after them; shadownested 13 nested walks declined).
- 16:01 Mac c7 (1a2a85f) against b7 (87418c3), 6 pages: matarr 3000 + shadow 14.34 -> 12.32 ms **0.859** [0.851-0.870];
  batchfirst 10k + shadow 9.88 -> 8.39 **0.848** [0.835-0.866]. 3 pages: static 10k + shadow 0.983 [0.973-0.994],
  mateach 10k + shadow 1.008 [0.998-1.015], skin 50 0.998. Spotlight 0-9.
- 16:05 Thor: full differential 25/25 IDENTICAL on 1a2a85f; mutants running.
- 16:09 first-touch random (`--cases 3000 --keep 40`, stopped at 498 cases on its signature limit): branch and base (the
  scratch s7c + S8 tree) give the same 160 signatures, the same 132 differing cases: all pre-existing (first-touch's own
  fixes are not in this tree). Reran both with --keep 100000 for the full 3000 (3 jobs each on hearth: too many; the
  coordinator reniced them at 16:30, new compute rules: nice -n 15, at most 2 processes per agent on hearth, long runs
  on Thor with 1 slot). Not starting more like that.
- 16:45 review bug (coordinator, from the reviewer's f04 repro): cont() held F across setupCall; an index
  onUploadCallback that allocates grew the memory, drawElements( 4, undefined, 5123, NaN ). Reproduced on 1a2a85f, fixed
  in 2a8f50e (views re-read after setup). Audit of the other views shadow.js holds across calls that can run user code:
  cont: getDepthMaterial (re-read since growth-hazards), setupCall (now), property reads of the row's object (slot read
  first, then break), material.visible (continue: re-read at the loop top), mvPublishShadowAt (JS heap only). walk: every
  user-code call (stockOne, stockOneHooked with BatchedMesh's hook and the batched organ, objects.update,
  getDepthMaterial, renderBufferDirect) is followed by the loop top's re-read before the next view read; `b`, OSLOT,
  OPOS, LF are offsets; the group loop reads no views; walkInputs retries; flush reads slab.F64. Why growth-hazards missed
  it: all its sites are getters an organ reads, none a callback that three's code fires inside an organ's call; S7's
  upload-callback mutant did not allocate. New site contSetup + mutant shadow-cont-setup-refresh: BIT-EXACT / DIFFERS.
- 17:05 Thor mutants on 1a2a85f: 6 SURVIVED of 36 run (groups: identity, clipping fields, user code between groups,
  empty first group, morph; batched: own hook not called). Thor run then stopped (superseded; it held 2 slots, should
  have been 1). hearth first-touch --keep 100000 runs: both trees out of memory (the harness, not the trees): no result.
- 17:23 merged trunk 378ab0e (d72a52e): nested guard keeps trunk's end-of-walk release in the outer walk only; cont's
  hand-over uses the captured fields and object[ kGeometry ] read before getDepthMaterial.
- 17:30 found: on trunk every shadow walk in run.mjs's scenes was stock's (shadowruns:3000 0 shadow FAST). S8's page
  wraps shadowMap.render to count bindings, unmarked; since 3d55503 WebGLRenderer takes that for user code. Marked
  (__3rsObserver): 7697. Also: multi_draw calls were not recorded (BatchedMesh's draws invisible): recorded now.
  shadowgroupedge scene for the group cases (a displacement variant has the shared material's side and version; clipping
  fields alone on a customDepthMaterial / array-like planes; empty first group; a getter that renders between groups).
  All five group survivors and the batched one killed on hearth; morph is equivalent (same influences to the same
  program, every call cached) and is dropped from the list; the exclusion stays. (ea58015)
- 17:55 run.mjs: per-scene minimum counters (half of d72a52e's), below one or no entry: exit 1; mutant 'page: counter
  unmarked' killed by them. shadows:3000 takes no shadow FAST by design: its first walk per render hands over at its
  first hooked caster (onBeforeShadow 1 in 53, i = 7 first); the hook is user code, the sync goes stale, the other 7 walks
  of the frame decline at renderCurrent (probed: walks ".DDDDDDD" per frame). bench/cull/frames timer marked; no report
  since 3d55503 used that page (cull-coverage.md last changed 13:50). (0a23bf6)
- 18:10 Thor on ea58015: differential 27/27 IDENTICAL; quick gate PASS; first-touch 3000 cases 0 different (branch:
  shadow organ 15286 of 17461 records; trunk 13982 of 17478); growth-hazard contSetup mutant DIFFERS. Mutant step
  stopped as superseded by the integ/fixes merge.
- 18:12 merged integ/fixes d7c8840 (64531a8): conflict only in shadowWalk (ord.busy, walk( ok, ord )), kept inside the
  nested guard. Thor (1 slot): differential, first-touch, growth-hazard mutant, mutants-s7.
- 18:40 merged integ/fixes 86d757f (8d6113b; no conflicts; f8448db fixes shadowuser). Thor: differential 27/27
  IDENTICAL, every counter at its minimum; first-touch 3000 cases 0 different; unit and oracle PASS. mutants-s7 running.
  The 64531a8 run was stopped before its mutant step had printed anything.
- 19:10 mutants stopped by the coordinator after 5 (all killed); the rest run with the release. Report final.
