# Lab notes: render seam S5 (submit organ: run continuation, main passes)

Branch `render/s5-submit`, worktree /home/giblfiz/hearth/3rs-wt/s5, off trunk 2c9fd5d. Ports 8560-8569.
Scratch: `scratch/` in this worktree (not committed).

- 02:45 Read RENDER-SEAM (all), SEAM, render-s2, submit-spike report + code, cull.js / cull.rs, render.js / render.rs,
  mv.js / mv.rs, shadow.js, WebGLRenderer renderObjects / renderObject / renderBufferDirect / setProgram, WebGLState
  setMaterial. Fast-forwarded to trunk 1bc09ee (fix/shadow-draws: worldOfDraw; STOCK rows keep it).
  Design decisions:
  - The plan reads the DrawItem table directly (PERM segment, rows, cull record kind / layers, meta exposed bit,
    spaces): no JS pack walk. What the plan cannot see (object hooks, receiveShadow) the replay reads per FAST item
    from the RenderItem it reads anyway for publication: a hooked FAST item becomes STOCK + epoch bump + replan.
  - Facts with readers only (R2): M_FLAGS gains side, two-pass, hook, wireframe, UBO, vertexColors, normalMap/aniso,
    class, a FACTS bit; geometry gains G_DRAW and G_FLAGS. G_SHAPE has no reader at S5 (draw parameters are
    revalidated per render through G_DRAW; a geometry change inside a render is a slot change) -> not added (R2).
  - Shadow-pass user code (onBeforeShadow / onAfterShadow, stock walk) is not seen by the epoch on trunk: shadow.js
    bumps it where it hands a walk to stock code.
  - Extended facts are synced only for tables whose lists submit will plan next render (decline state).
  (Correction to the 02:45 note: shadow.js bumps a separate counter, `shadowEpoch`, not the user epoch; see 04:10.)

- 03:40 Wrote src/wasm/submit.js (replay). Coordinator: S4 merged on trunk (3e77c89). Merged it (one conflict,
  shadow.js imports). Eager publication deleted (my SCAFFOLD). Publication now follows S4's mirrors:
  `mv::submit_write` (mv.rs) writes each part into the `mv` column where its C bit is clear, leaves it where the
  column already holds the same bits (still objects), else flags B_PUB. The glue's usual case is setting both C bits
  (one byte); B_PUB copies (held matrix or busy column, mv.js mvPublishFast). organ/mv's main-pass `mvPublish`
  stays: it is organ/mv's opt-in path (mvMain), reached only when submit declines.
- 03:55 Found the geometrySpace part of G_DRAW / G_FLAGS was never written (the cull sync read G.DRAW = null).
  Added. drawitems 124717/124717, spaces 527/527, mirrors 34/34.
- 04:00 Trace-only gate: 25/25. Coverage: shadow fell 100 -> 80%. Bisect (submitList returning false): back to 100.
  Cause: the replay called userCode() before hooked items, which bumps the user epoch (= mvEpoch), and shadowBegin
  then takes the next shadow pass stock. Trunk's loop runs object hooks without an epoch bump. Fixed: a hooked item
  is drawn, then the table's facts are invalidated locally (t.factsAt = 0) and the rest replanned.
- 04:10 submit handled ~0 on every page. Debug (reason code from the kernel): a table's first render has every row
  FL_ESC (stock-built), so the first plan's FAST share is 0 and the list went to skip for 60 renders. Decline now
  needs two low plans in a row. Then static 400: 399 FAST / 1 STOCK per render. NB the earlier trace 25/25 proved
  nothing (everything declined); rerun: 25/25. Mutant (no normal-matrix upload in FAST): trace 17/25, failing
  static, moving, hierarchy, multi, culled, churn, mixed, hooks; the trace exercises FAST.
- 04:30 organ/mv's differential (3rs/test/mv) cannot test submit: its pages load a bundle whose kernel is fetched,
  and the scenes render before it arrives (neither organ runs; its "crossings 0" column). Wrote
  3rs/test/render/submit/ (source trees, organ/mv's scenes, uploads hashed as sliced, draws with arguments,
  frontFace): stock r187 vs this tree, --nodecline (test knob __3RS.submitDecline = false):
  --dump-last 14/14 IDENTICAL, dump every frame 14/14 IDENTICAL (12 of 14 scenes with FAST draws; mixed and
  shadowuser none). Mutant (FAST publication sets no C bits): 4/4 scenes DIFFERENT.
- 05:00 (11:09 UTC) Whole-frame bench 3rs/bench/submit/ (copied from shadow-draws/wf): pristine r187, trunk 6b754c1 (=
  3e77c89 + a doc line) and this tree, each its own module graph in one page; hearth's RTX 3060 through ANGLE /
  Vulkan (chrome-wrap.sh RS3_VK=nvidia). Quick look static:10000: render() stock 15.4, trunk 13.0, s5 7.2 ms.
  Full run started (out/full1.json); load 5-7, another agent's Chrome renderers running from 11:20.
  Harness fix: out.shadow was both the scene flag and the timers object (inherited); now `shadowed`.
  anim.wasm: rebuilt bytes differ from trunk's in a trailing path string only; restored trunk's.
- 05:40 Coordinator: trunk 1e7f397 (S3: cullShared/cullLast/cullValid gone, renderCurrent, cast/receive in
  render+27, shadow tables); S3 saw the S4 merge cost ~1.4 ms in the shadow pass at 10k on the Mac; asks for a
  shadowed scene trunk vs this branch; new SEAM rule: grade on the sync build. Stopped the bench (its trunk was
  stale), committed, merged 1e7f397. Conflicts: cull.js (CF2 doc, imports, collect arrays, sync), shadow.js (S3's
  shadowWalk takes `ok`; the resume sites now call userCode() themselves, so my shadowCode() there was dropped; the
  stock-walk bump stays). Generated wasm taken from trunk, then rebuilt. drawitems / spaces 536 / mirrors PASS;
  submit differential --dump-last --nodecline 14/14 IDENTICAL; gate trace 25/25, coverage PASS (shadow 100 %).
  Sync-build rule: my differential and its mutants load the source trees (`src/Three.js`), where the kernel is
  embedded and present at the first render; each scene's FAST count shows the organ ran (12 of 14 > 0). The
  bundled-build run of organ/mv's differential (lab note 04:30) ran nothing because its fetched kernel 404'd in my
  scratch build; it was not used as evidence.
- 05:50 Full bench restarted against trunk 1e7f397 (out/full2.json).
