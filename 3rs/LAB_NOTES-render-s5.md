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
