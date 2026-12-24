# LAB NOTES render S8: the geometry side of every draw

Branch `render/s8-draw`, off trunk 43a7ffe. Worktree `/home/giblfiz/hearth/3rs-wt/s8`.

## INTERFACE for S9 (render/s9-material) — draft 1, may shrink, will not move the split

**One new command word, `HEAD` (opcode 4).** Today every draw that starts a run is `STOCK`: three's whole
`renderObject`. S8 adds `HEAD`: a draw whose *geometry side* the kernel has proved (hooks absent, matrices, front face,
draw range, VAO) and whose *material side* is not. The replay (`src/wasm/submit.js`) runs a HEAD in stock's order:

| step | what | owner |
|---|---|---|
| 1 | publish modelViewMatrix / normalMatrix (C bits or copy) | S8 |
| 2 | `program = R.setProgram( camera, scene, geometry, material, object, true )`: everything stock's setProgram does **except** the three matrix uploads at its end (the last argument says "the caller uploads the matrices"); returns the WebGLProgram | **S9 replaces this call** |
| 3 | the three matrix uniforms of `program`, from the kernel payload, where `arraysEqual` fails against that program's caches | S8 |
| 4 | `R.state.setMaterial( material, frontFaceCW )` | **S9 may replace this call** (keep: it is after the matrices, before the VAO) |
| 5 | VAO bind / attribute setup | S8 |
| 6 | draw call, `renderer.info` | S8 |

What S9 may assume at step 2 (all proved by the plan, `submit/plan.rs`): the object is a plain `Mesh` (not skinned, instanced, batched,
morphed), not hooked; the material is not wireframe, has no `onBeforeRender`, no `uniformsGroups`, is not two-pass and not
transmissive; no clipping, no override material, no node handler (the whole-list gates in `submitList`).
What S9 must leave: exactly the JS-side state stock's setProgram leaves (`_currentMaterialId`, `materialProperties`,
uniform caches, texture units), because the next draw may be `STOCK`. If S9 keeps any of that in wasm memory it must write it back
before a STOCK word, as S8 does for the matrix caches with `SYNC`.
User code inside step 2 (getProgram hooks, texture.onUpdate) moves `userEpoch`; the replay finishes the draw and replans, S9 need do nothing.
Kernel side: S9's own words go **directly before** the HEAD word they belong to, opcodes `0x10-0x3f` (RENDER-SEAM §6). `plan.rs`
has, per HEAD, the material slot `mat`, the previous drawn material slot `prev_mat` and the program facts `pb`: call your encoder there.

**Update 09:20 (read this first).** Binding is done without the kernel and needs nothing from you: `bindingStates.setup( object, material,
program, geometry, index )` keeps its name and arguments, is now a wrapper that answers from a per-(geometry, program) record compared live
(`src/wasm/bind.js`; no stamps, no epoch), and returns the binding state. `state.b` (null if not recorded) `.ib` is `attributes.get( index )`:
no WeakMap lookup for the index type. Your `B_MAT` + `B_GEO` draws get it by calling `setup` as FAST draws do. HEAD (above) is **not built yet**:
your B_MAT draws cover the same items; HEAD would only serve draws you leave to STOCK.

**Update 09:50.** HEAD is built, as a FAST word with bit 1024 (`B_HEAD`), not as opcode 4: one replay branch, one payload. Bits always set with it:
B_GEO, B_DRAW; B_FLIP is the frontFaceCW of `setMaterial`; no B_RUN0 on the draw after it. `Params.heads` (u32 after `nsync`) turns it on.
For the merge: your B_MAT goes first (a known program), HEAD takes what is left of the "a run starts here" branch in `plan.rs`.

LOG below (newest last).
## 2026-12-23 08:43 PST start
- Unsafe ceilings (Mac, whole-frame harness, trees outside the repo). ceilA: `setup` answers from a table by geometry slot on the program,
  nothing validated. ceilB: A + HEAD draws (every eligible draw planned; three's setProgram without its matrix uploads; matrices from the payload,
  caches not kept). ceilC: B + the kernel names the VAO (no setup call, no geometry load, no `attributes.get`).
- First page, render() ms: multi trunk 17.9-18.0, A 17.1-17.6, B 16.8-17.1, C 17.6; unique trunk 29.4-30.6, A 25.8-26.0, B 24.9, C 24.8.
  So the survey's 5.5 ms on multi is not there (1 ms at most), unique's 4.9 is, and naming the VAO in Rust (C against B) shows nothing.
- s8 v1 (d0): the live record. Submit differential 17/17 IDENTICAL.

- 09:50 HEAD built: plan emits it for every run start whose geometry side it can prove (also Shader / Normal / Matcap classes). User code inside
  setProgram: `headLive` finishes the draw from live values, the rest is planned again.
- 10:00 Thor: submit differential 18/18 IDENTICAL, both modes. New scene `heads:700` IDENTICAL with 3548 HEAD draws. mutants-s8-heads 12/12 killed.
  One planned mutant (a FAST draw after a ShaderMaterial HEAD) is not visible in GL: dropped, the rule is only caution.
- 10:12 Quick gate on Thor: bundle over its 2,048 B by 152 B (WebGLRenderer app); everything up to trace passes. Trimmed to +2,157 B.
- 11:25 Trunk 929feaa merged. Coordinator: the 09:15 Mac page `p1_multi:10000_s8` overlapped another job; dropped (moved to j1/dropped on the Mac), multi timed again
  at 11:36 (0.969, binding only). Mac rules changed: one job, no pristine, only deciding scenes.
- 11:20-11:37 Mac: HEAD pays on unique (see report). Kept; bundle growth declared.
- 12:15 One S8 mutant's kills were a syntax error (page never loads, timeout). Valid, it survived; scene `bindings` now swaps a custom attribute at frame 3; 18/18.
- 12:27 Spotlight indexing fixed on the Mac; small-difference scenes (static, mixed, multi, moving 50k) timed again in dir `clean`.
- 13:35 Trunk 5b64a53 (wasm-uploads) merged. hearth --trace-deopt, 450 renders: multi trunk needsUpdate 10180, setup 438, replay 7; s8 needsUpdate 0, replay 4. unique s8 had 91 in replay (88: the counters after the loop have no feedback under OSR): moved to the caller, now 2; multi 2.
- 14:30 Gate PASS on 5ab1948 (trunk 7832685 merged). Final Mac rows in the report; raw results in 3rs-bench-wholeframe/results/s8-mac.

- 15:20 Follow-up: trunk 6622479 merged. Defects found in 5ab1948: records held the slot handle (slots never freed), payload read after an upload callback, bind.ib of another state. Fixed in 9e9ec55.
- 15:35 Random programs of first-touch by seed: seeds.mjs in chunks of 500 (one process for 3000 runs out of heap in both trees). touch and touch+S8 give the same output line for line, 7000 seeds.
- 16:00 Scene `nested` and its mutants. A getter on a ShaderMaterial never fired inside a HEAD: r187 ShaderMaterials all have uniformsGroups, so MF_UBO makes them STOCK. Report corrected.
- Gate PASS on 223192c, differential 23/23 both modes, S8 mutants 34/34. S7 mutants stopped at 14 of 23 (all killed) and S5's not started: Thor's slots were needed.
