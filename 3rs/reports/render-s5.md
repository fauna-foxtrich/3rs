# Render seam, stage S5: the submit organ (run continuation, main passes)

2026-12-20 (PST), hearth. Branch `render/s5-submit`, off trunk 2c9fd5d; trunk 1bc09ee (fix/shadow-draws) and
3e77c89 (S4, mv mirrors) merged in. Design: `3rs/RENDER-SEAM.md` §6, §7, §10 (S5). Lab notes:
`3rs/LAB_NOTES-render-s5.md`. Spike it grew from: `3rs/reports/submit-spike.md` (branch submit-spike).

## What changed

1. **Plan in Rust, replay in JS.** `renderObjects` is a §8 wrapper (three's loop renamed `renderObjectsStock`,
   body unchanged); it hands each main-pass render list to `submitList` (`src/wasm/submit.js`), which returns false
   when it does not take the list. The kernel (`3rs/kernel/src/submit/`: `plan.rs` decides, `gl.rs` encodes,
   `mod.rs` the format) reads the list's DrawItem table directly (PERM segment, rows, the cull record's kind /
   layers / plain-Mesh bit, the seam's meta, world matrices, the resource spaces) and writes up to FAST_CAP = 2048
   continuation draws per call as command words:
   - `STOCK pos`: three's `renderObject` draws the item (a run start, or an item the plan cannot prove);
   - `FAST pos bits [start count]`: a draw that continues the previous one (same material, same program facts,
     no user code between): the replay issues only what stock would, in stock's order: receiveShadow if it
     changed, the modelView / normal / model matrix uploads whose value differs (`arraysEqual` semantics, from the
     kernel's f32 payload with the `(data, srcOffset, srcLength)` overload), `state.setFlipSided` if the front face
     flips, three's `bindingStates.setup` if the geometry changed, the draw, `renderer.info`;
   - `SYNC k`: the three matrix uniforms' caches take FAST draw k's values before three code runs again.
   The matrix math mirrors three operation for operation (modelView, normal matrix with three's `det === 0`
   branch, `determinantAffine` for the front face), and the draw range clamp mirrors JS `Math.max` / `Math.min`.
2. **Facts in cull's existing sync, only for tables the organ plans.** `M_FLAGS` gains the facts stock reads of
   a material at each draw (side, two-pass, own onBeforeRender, wireframe, uniformsGroups, vertexColors,
   normalMap / anisotropy, class) behind an `MF_FACTS` bit; the geometry space gains `G_DRAW` (f64 x4: draw range,
   index count, position count) and `G_FLAGS` (index, position, 4-component color, tangent, morph, instancing).
   Cull writes them in the loop it already runs over the distinct resources, and only when `DrawItems.facts` is
   set (some list of that table is planned next render); a declined table syncs the old cull bits only. No second
   walk. `G_SHAPE` (brief) was **not added**: at S5 it has no reader (the draw parameters are revalidated every
   render through `G_DRAW`, and a geometry change inside a render is a slot change); R2 says no column without a
   reader.
3. **User code.** The plan reads only memory, so it stops being valid where user code can run:
   - after every STOCK draw whose object or material has a hook, the table's facts are invalidated and the rest of
     the list is planned again; after every STOCK, if the user epoch moved (three's top-line hooks:
     onBeforeCompile, customProgramCacheKey, upload callbacks, texture.onUpdate), the same;
   - a FAST draw whose `bindingStates.setup` moved the epoch (an index upload callback) ends its plan there;
   - at most 4 replans per list (`MAX_REPLANS`), then the rest of the list is three's loop;
   - object hooks are not in memory yet (SCAFFOLD until S6's hook bits): the replay reads `onBeforeRender` /
     `onAfterRender` of each FAST item and draws a hooked one through three, then replans. Hooked items do **not**
     bump the global user epoch: trunk's loop does not, and `shadowBegin` would then take the next shadow pass
     stock (found by the coverage check: shadow fell from 100 to 80 %; lab notes 04:00).
   - The shadow pass's user code (onBeforeShadow / onAfterShadow, an overridden intersectsFrustum) is not seen
     by the user epoch on trunk. A second counter, `shadowEpoch` (render.js), is bumped by the shadow glue
     wherever three's own walk takes over; the organ re-reads its facts when either counter moved since cull's
     sync.
4. **Publication through S4's mirrors (the eager SCAFFOLD is deleted).** S4 landed first, so the planned draws
   publish `modelViewMatrix` / `normalMatrix` the S4 way, with no copy in the usual case: the kernel
   (`mv::submit_write`) writes each part into the slot's `mv` column where its C bit is clear, leaves it where the
   column already holds exactly these bits (an object that did not move), and otherwise flags the draw `B_PUB`. At
   the draw, the glue sets the slot's two C bits (one byte); a `B_PUB` draw copies (`mvPublishFast`: into a
   matrix user code holds, or into a busy column). So FAST draws skip S4's per-draw state read in `mvBoth` /
   `mvSync` and the 25-number copy alike. organ/mv's own main-pass publication (`mvPublish`, opt-in `mvMain`) is
   untouched: it is organ/mv's path, reached only for lists this organ declines.
5. **Declining to stock.** Per list (opaque, transmissive, transparent of one table): a plan whose FAST share is
   below `DECLINE_SHARE` (0.2) on two plans in a row sends that list to three's loop for `PROBE_EVERY` (60)
   renders, then it is planned once more. One low plan is not evidence: a table's first render has only
   stock-built rows. While all three lists of a table decline, cull syncs none of the organ's facts. Whole lists
   go to three's loop for: organ off, no kernel yet, table not complete for this render (cull did not take the
   pass, ArrayCamera / XR), the list edited after the sort, clipping planes, an override material, a
   WebGLNodesHandler, a replaced `renderBufferDirect`, fewer than 4 items.
6. **Coverage counter** (`export const coverage` in submit.js): unit, one draw item of a main-pass list;
   handled, a FAST draw; declined, every other item (a run start, an unproved item, a hooked item, every item
   of a declined list).

STATE_AND_NUMBERS_BELOW
