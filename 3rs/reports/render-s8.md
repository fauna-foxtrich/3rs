# Render seam, stage S8: the geometry side of every main-pass draw

2026-12-23, hearth, Thor, summerhome. Branch `render/s8-draw`. Design: `3rs/RENDER-SEAM.md` §6-§8. Log and the interface for S9:
`3rs/LAB_NOTES-render-s8.md`. Subject: items 1 and 3 of `remaining-2026-12-23.md`.

**Result: a hit where materials change at every draw (unique 10k 0.85, unique-moving 10k 0.81, with shadows 0.90 of trunk's render()), small on
the rest.** One planned part measured as a no: letting the kernel name the VAO.

## Step 1: the ceilings, on the Mac, before building

Three unsafe trees, never committed. A: `setup` answers from a table by geometry slot, nothing validated. B: A, and every eligible run start
planned with its matrices from the kernel. C: B, and the kernel names the VAO. render() ms, one page each, several batches:

| scene | trunk | A | B | C |
|---|---|---|---|---|
| multi 10k | 17.7-18.0 | 17.1-17.6 | 16.8-17.3 | 17.5-17.6 |
| unique 10k | 28.7-30.6 | 25.8-26.0 | 24.2-25.0 | 24.2-24.8 |

- The survey put binding at 5.5 ms of 18.0 on multi. At most 1 ms of that can be removed; the rest is the GL call itself or profiler share.
  On unique its 4.9 ms is about right (3-4.5 ms).
- **Deciding the VAO in Rust (C against B) shows no gain.** The slab lookup and the command word cost what the comparison costs. So the binding decision
  stays in JS, as a live comparison, and needs no validity rule at all.
- These pages were taken before the Spotlight fix of 12:27; only the large differences are used.

## Step 2: what changed

1. **Binding records** (`src/wasm/bind.js`, new; wrapper in `WebGLBindingStates.js`). For a (geometry, program) pair three has set up, a record of fixed
   fields holds the state, the eight attributes a built-in program can use, the index and three's buffer record of the index. A draw compares those
   live with the geometry; if they hold, it binds the VAO and is done. That replaces four dictionary lookups, a for-in and a WeakMap lookup. If not,
   three's own `setup` runs, body unchanged. Records sit on the resource-space handle, not on a new property of the geometry. It serves
   every caller: three's own draws, FAST draws, and the shadow pass.
2. **HEAD draws** (`submit/plan.rs`, `submit.js`). A draw that starts a run was three's whole `renderObject`. Now, where the plan proves the geometry side
   (plain Mesh, no hook, matrices, front face, draw range), it is a FAST word with the bit `B_HEAD`: three's `setProgram` without its three matrix uploads, then
   `state.setMaterial`, then the kernel's matrices compared with that program's caches, setup, draw. This also covers Shader, Normal and Matcap materials,
   which FAST does not.
3. **User code inside a HEAD draw** (onBeforeCompile, texture.onUpdate, an index's onUploadCallback) moves the user epoch. The draw is then finished from live
   values (`headLive`) and the rest of the list is planned again.
4. **Declining.** A list without runs used to be declined by its material count. It is now planned if at least 0.6 of its rows can be HEAD draws. `__3RS.off:
   [ 'submithead' ]` turns HEAD off alone.

In-body edits to three: `setProgram` takes a sixth argument and returns before its matrix uploads if it is `true`; `WebGLAttributes.remove` marks the record it drops
(`data.version = - 1`); `createBindingState` gets a `b` field; the four release loops call `bindDrop`.

**Not exact, by choice:** a `.data` property that user code adds to a *plain* `BufferAttribute` after its record was made is not seen. three would compare it.

**Not covered:** wireframe, lines, points, sprites, skinned, morphed, instanced and batched draws, groups, two-pass and transmissive materials: three draws them as before.

## Evidence

- Submit differential against pristine r187 in its own page, now also recording every attribute, buffer and VAO call: @@DIFF@@
- New scenes: `bindings:400` (14 frames, each changing one thing `setup` looks at) and `heads:700` (3,548 HEAD draws of 7,351; user code firing inside
  `setProgram` and `setup`).
- Mutants on Thor: @@MUT@@ `mutants-s8-heads.mjs` 12 of 12 killed; `mutants.mjs` (S5) 2 of 2.
  - A correction found on the way: one S8 mutant ("any program recorded") had been counted as killed because it was a syntax error and its page never
    loaded. Made valid, it survived. The scene now replaces an attribute only a ShaderMaterial reads. The two S8 scripts no longer count a page that never
    loads as a kill; `mutants-s7.mjs` was not changed.
  - Letting a FAST draw continue a ShaderMaterial's HEAD changes nothing visible. The plan excludes it out of caution; no mutant covers that rule.
  - S5's `mutants.mjs` no longer matched its line after growth-hazards; its text is updated here.
- `node 3rs/shake-report.mjs`: Object3D KERNEL only; Scene + Mesh KERNEL GEOM; +Raycaster RAYCAST; +AnimationMixer ANIM. No new module, nothing runs on import.
- Bundle: WebGLRenderer app +2,160 B min+gzip, 112 B over the gate's 2,048 B budget. **Declared in `3rs/BUNDLE-CHANGES.md` (+3 KB)**; for the maintainer to accept.

## Speed

Mac (M1), branch against trunk 929feaa, fresh page per run, builds in rotated order, `render()` CPU and whole frame, medians of pages in ms, ratio as the
geometric mean of page pairs (lowest-highest), p from a t-test on the log ratios:

| scene | pages | render ms | ratio | frame ms | ratio |
|---|---|---|---|---|---|
@@ROWS@@

@@SPEEDNOTE@@

HEAD against binding records alone, first page of each batch: unique 24.6 against 25.0 and 25.3 against 27.5, unique-moving 24.5 against 26.8, unique-moving + shadow 43.4 against 45.6, mixed 10.4
against 10.7, multi 17.2 against 17.1. Pristine r187 and the other scenes were not timed, by the maintainer's rule of 11:20 (the full 15 run once on the combined trunk).

## For the other organs

- **s9-material:** conflicts in `plan.rs`, `mod.rs`, `submit.js`, `WebGLRenderer.js`, `BUNDLE-CHANGES.md`, the differential's `page.html` and `run.mjs`, and the built wasm (rebuild). Its B_MAT draws
  cover many of the draws HEAD covers: B_MAT should be tried first, HEAD take what is left of the "a run starts here" branch. The two gains overlap and
  **do not add up**. Both append fields to `Params`.
- **s7b-shadow:** nothing to wire: `cont()` calls `bindingStates.setup` and gets the records. It may use the returned state's `.b.ib` (null if not recorded)
  in place of `attributes.get( index )`. Conflicts: only `page.html`, `run.mjs` and the built wasm.

## State

@@STATE@@
