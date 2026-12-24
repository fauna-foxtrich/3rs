# Render seam, stage S8: the geometry side of every main-pass draw

2026-12-23, hearth, Thor, summerhome. Branch `render/s8-draw`. Design: `3rs/RENDER-SEAM.md` §6-§8. Log and the interface for S9:
`3rs/LAB_NOTES-render-s8.md`. Subject: items 1 and 3 of `remaining-2026-12-23.md`.

**Result: a hit where materials change at every draw (render() of unique 10k 0.84, unique-moving 10k 0.81, with shadows 0.91 of trunk's), 0.93 on mixed 10k, nothing on
multi, static, moving.** One planned part measured as a no: letting the kernel name the VAO.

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
   `state.setMaterial`, then the kernel's matrices compared with that program's caches, setup, draw. This also covers Normal and Matcap materials,
   which FAST does not. (Not ShaderMaterial, as this report first said: r187 gives each one `uniformsGroups = []`, and the plan leaves any material that has
   the property to three. Letting HEAD take them is a possible later step: three's `setProgram` handles the groups.)
3. **User code inside a HEAD draw** (onBeforeCompile, texture.onUpdate, an index's onUploadCallback) moves the user epoch. The draw is then finished from live
   values (`headLive`) and the rest of the list is planned again.
4. **Declining.** A list without runs used to be declined by its material count. It is now planned if at least 0.6 of its rows can be HEAD draws. `__3RS.off:
   [ 'submithead' ]` turns HEAD off alone.

In-body edits to three: `setProgram` takes a sixth argument and returns before its matrix uploads if it is `true`; `WebGLAttributes.remove` marks the record it drops
(`data.version = - 1`); `createBindingState` gets a `b` field; the four release loops call `bindDrop`.

**Not exact, by choice (`3rs/TEST-DEVIATIONS.md`):** a `.data` property that user code adds to a *plain* `BufferAttribute` after its record was made is not seen. three would compare it.

**Not covered:** wireframe, lines, points, sprites, skinned, morphed, instanced and batched draws, groups, two-pass and transmissive materials: three draws them as before.

## Evidence

- Submit differential against pristine r187 in its own page, now also recording every attribute, buffer and VAO call: 19 of 19 scenes IDENTICAL, by default and with `--nodecline --dump-last` (Thor, on 5ab1948).
- New scenes: `bindings:400` (14 frames, each changing one thing `setup` looks at) and `heads:700` (3,548 HEAD draws of 7,351; user code firing inside
  `setProgram` and `setup`).
- Mutants on Thor: `mutants-s8.mjs` (binding) 18 of 18 killed, `mutants-s8-heads.mjs` 12 of 12 killed; `mutants.mjs` (S5) 2 of 2.
  - A correction found on the way: one S8 mutant ("any program recorded") had been counted as killed because it was a syntax error and its page never
    loaded. Made valid, it survived. The scene now replaces an attribute only a ShaderMaterial reads. The two S8 scripts no longer count a page that never
    loads as a kill; `mutants-s7.mjs` was not changed.
  - "No FAST draw continues a ShaderMaterial's HEAD" has no mutant: no such HEAD is ever planned (step 2, item 2).
  - S5's `mutants.mjs` no longer matched its line after growth-hazards; its text is updated here.
- Deopts (hearth, `--trace-deopt`, 450 renders at 10k, before the 7832685 merge): multi, trunk: `needsUpdate` 10,180, `setup` 438, `replay` 7; branch: `needsUpdate` 0,
  `setup` 2, `replay` 2. unique, trunk: `needsUpdate` 8,062; branch: `needsUpdate` 0, `replay` 2. (Replay first had 91 on unique, 88 of them from adding up the counters
  after the loop; the caller adds them now.) `cont` in the shadow walk has about 150 on multi on trunk and branch alike, "insufficient feedback", probably the same
  pattern; left to s7b.
- `node 3rs/shake-report.mjs`: Object3D KERNEL only; Scene + Mesh KERNEL GEOM; +Raycaster RAYCAST; +AnimationMixer ANIM. No new module, nothing runs on import.
- Bundle: WebGLRenderer app **+2,240 B min+gzip** against trunk 7832685 (budget 2,048 B; the other entries are within it). The reason: every renderer draws through the
  binding records (`bind.js`), HEAD's replay with `headLive`, and 1.2 KB raw of `submit_plan` in the core kernel. **Declared in `3rs/BUNDLE-CHANGES.md` (+3 KB)**, for
  the maintainer to accept.

## Speed

Mac (M1), branch against trunk, both before the cull/coverage merge (the first three rows trunk 929feaa, the others 5b64a53 with wasm-uploads), fresh page per run, builds in rotated order, `render()` CPU and whole frame, medians of pages in ms, ratio as the
geometric mean of page pairs (lowest-highest), p from a t-test on the log ratios:

| scene | pages | render ms | ratio | frame ms | ratio |
|---|---|---|---|---|---|
| unique 10k | 6 | 29.14 -> 24.31 | **0.836** (0.814-0.853) p < 0.001 | 29.29 -> 24.15 | **0.829** (0.814-0.849) p < 0.001 |
| unique-moving 10k | 6 | 30.31 -> 24.27 | **0.808** (0.790-0.822) p < 0.001 | 30.43 -> 24.40 | **0.809** (0.791-0.823) p < 0.001 |
| unique-moving 10k + shadow | 6 | 47.95 -> 43.56 | **0.909** (0.901-0.917) p < 0.001 | 48.01 -> 43.61 | **0.910** (0.904-0.914) p < 0.001 |
| mixed 10k | 6 | 10.86 -> 10.20 | **0.926** (0.864-0.948) p 0.003 | 10.15 -> 9.64 | **0.949** (0.937-0.954) p < 0.001 |
| multi 10k | 6 | 17.58 -> 17.50 | 1.004 (0.970-1.067) p 0.78 | 17.68 -> 17.57 | 1.002 (0.966-1.064) p 0.87 |
| static 10k | 6 | 3.44 -> 3.41 | 0.982 (0.889-1.033) p 0.45 | 3.55 -> 3.51 | 0.982 (0.896-1.028) p 0.42 |
| moving 50k | 3 | 19.79 -> 18.85 | 0.970 (0.933-0.995) p 0.26 | 19.86 -> 18.95 | 0.970 (0.934-0.996) p 0.26 |

The first three rows were timed again on trunk 5b64a53 with three pages each: render() 0.849, 0.799, 0.911, so wasm-uploads does not change them. Their six pages ran partly
before the Spotlight fix (up to 147 % CPU at one page start); the others ran after it, 0-36 % at page starts and 56 % at the last one (moving 50k). gltf:1 has two pages, 0.40 -> 0.39 ms,
nothing to say. **multi, static and moving 50k: no change that can be claimed.** On multi the Mac's frame is bound by Chrome's GPU process (`wasm-uploads.md`).
**Not timed:** the merged tree on trunk 7832685. Cull/coverage changes the mixed row's baseline, so do not multiply its 0.86 with the 0.93 here. One page of mine
(09:15, multi 10k, binding records only) overlapped another agent's job for 8 s; it was dropped and timed again.

HEAD against binding records alone, first page of each batch: unique 24.6 against 25.0 and 25.3 against 27.5, unique-moving 24.5 against 26.8, unique-moving + shadow 43.4 against 45.6, mixed 10.4
against 10.7, multi 17.2 against 17.1. Pristine r187 and the other scenes were not timed, by the maintainer's rule of 11:20 (the full 15 run once on the combined trunk).

## For the other organs

### Added by the nested-render follow-up: also to respect

- Anything the replay or the plan keeps in shared memory (parameter block, command words, PAY, PUB) is gone after any user code. Every plan writes every
  parameter word. After each call that can reach user code the replay compares `userEpoch` **and** `planSeq`, before it reads a word or a payload again.
- If a pending FAST run calls something that can reach user code, set `openCtx` / `openK` first: `userCode()` then brings the uniform caches up to date.

### What S9 must respect when it merges on top

In the plan (`submit/plan.rs`, `mod.rs`):

1. One word per drawn item, in PERM order. HEAD is the *last* case of the "a run starts here" branch: known program (B_MAT) first, then HEAD, then STOCK.
   Bits: S8 has 1024 (`B_HEAD`), S9 512.
2. `prev` is what the uniform caches **of the previous draw's program** hold. A FAST draw may use it only if it stays in that program. HEAD does not use it: it
   compares with its own program's caches (`headMatrix`), as any draw that switches programs must.
3. Before any word that lets three code run on the caches (STOCK, HEAD), a pending FAST run is closed with SYNC (`PS_RUN`). HEAD itself writes the caches,
   so it leaves `PS_RUN` clear. A B_MAT draw that leaves its values pending must set it, and must be synced **into the program it left** before the switch.
4. After HEAD: `PS_ELIG` only for the classes in `CLASS_OK`, `PS_STOCK` clear, because the replay already holds `material`, `program`, `ctx`.
5. `Params` is read by offset from JS. S8's `heads` is the u32 after `nsync` (Q + 20). S9's fields go after it, and the parameter block (544 bytes, twice in
   `init`) must be checked against the new size.

In the replay (`submit.js`):

6. `mp === null` means "properties not looked up since the last HEAD". The next FAST draw looks them up. Anything else that reads `mp` must do the same.
7. `userEpoch` is compared right after `setProgram` and again after `setup`. If it moved, the plan's matrices, range and program are not used any more:
   `headLive` finishes from live values, then `plan = true`. Whatever S9 runs in place of `setProgram` needs the same check, because getProgram and texture
   uploads run user code.
8. `setup` is called through `setupCall`, which returns the state. `bind.ib` holds only for this draw's index.
9. No property access after the loop (OSR deopt): counters go through module variables and are added in `submitList`.

In `WebGLRenderer.js`: `setProgram( …, head )`. The early return sits after every other upload and directly before the "common matrices", so whatever S9 adds that
stock does per draw belongs before it.

Who owns which cached state:

| state | owner | current when |
|---|---|---|
| `_currentMaterialId`, `_currentCamera`, `materialProperties.*` (except `receiveShadow`) | three's `setProgram` | after every STOCK and HEAD |
| `materialProperties.receiveShadow` | replay writes it on FAST, `setProgram` on STOCK and HEAD | always |
| the three matrix uniforms' `.cache` | replay | after SYNC, HEAD, STOCK; stale inside a FAST run |
| other uniform caches, texture units | three | always |
| front face | `state` (`setFlipSided`, `setMaterial`) | always |
| bound VAO (`currentState`) | `WebGLBindingStates`, never bound from outside | always |
| binding record (`state.b`) | `bind.js`; compared live, needs no epoch | always |

The two gains overlap and **do not add up**: many of the draws HEAD covers are B_MAT draws.

### s7b-shadow

Nothing to wire: `cont()` calls `bindingStates.setup` and gets the records. It may use the returned state's `.b.ib` (null if not recorded)
  in place of `attributes.get( index )`. Conflicts: only the differential's `page.html` and `run.mjs`, and the built wasm.

## Follow-up: renders inside renders (trunk 6622479 merged)

Checking S8 against renders inside draw hooks and callbacks found three defects in 5ab1948. All are fixed.

1. **Geometry slots leaked.** A binding record held the slot handle, whose collection is what frees the slot. Geometries dropped without `dispose()` never gave
   theirs back: 603 slots of 603 stayed, now 303, as on trunk. The meshes, geometries and attributes themselves were not held. Records now hold the array.
2. **Payload read after user code.** `replay` wrote the uniform caches from the payload after an upload callback; a render in that callback had already
   overwritten it, and saw stale caches while it ran (trunk has this one too). The caches are now written before the callback.
3. **Index record of another state.** After a render inside `setup`, the bound state may not be this draw's. Its record is used only if it names this index.

`planSeq` also catches a render started by code the epoch does not count, such as a getter on a material.

Evidence:

- New scene `nested:600` (default settings, both lists planned; mirrors, upload callbacks, onBeforeCompile, a getter): IDENTICAL, 7,125 FAST and 2,855 HEAD draws.
  Four new mutants, all killed by it. Writing the block's item count only once is an endless loop, so it is not kept as a mutant.
- first-touch: `nest.p.json` and `hang.p.json` give stock's calls, always-wasm and default. Random programs, compared seed by seed:

| seeds | settings | first-touch branch | the same + S8 |
|---|---|---|---|
| 1-4000 | known differences avoided | 0 differ | 0 differ |
| 4001-5500 | not avoided | 85 differ | the same 85, same first difference |
| 6001-7500 | not avoided, default thresholds | 97 differ | the same 97, same first difference |

  Without the first-touch fixes, seeds 1-1000: trunk's code before S8 230 differ, with S8 the same 230 (`run.mjs` itself stops at 742 cases there, so these were run by seed).
- Records in the shadow pass: found 15,232 times in `shadowpoint:1500`, 13,214 in `shadowclip:1500`, 6,183 in `shadowunique:1200`; all IDENTICAL.
- On 223192c, Thor: submit differential 23 of 23 scenes IDENTICAL, by default and with `--nodecline --dump-last`. Mutants: `mutants-s8-heads.mjs` 16 of 16 and
  `mutants-s8.mjs` 18 of 18 killed. `mutants-s7.mjs` was stopped to free the machine: 14 of its 23 run, all killed. `mutants.mjs` (S5, 2) not run again; both were
  complete on 5ab1948 or before.
- Deopts of `replay` over 450 renders at 10k: unique 5, multi 3, all from warm-up. The Mac was not timed again after the follow-up.
- The gate's churn line shows 551.8 MB high water (144.6 before). `fix/inst-regression` (03afcc9), which has no S8, shows the same 551.8 MB and the same slot
  count, so it does not come from S8; probably it depends on when gc runs. Not confirmed by repeated runs.
- Retention (`retain-s8.mjs`, 300 of each): meshes, geometries and replaced attributes alive after gc are equal in stock, trunk and S8.

## State

- **Merge-ready: yes.** Trunk 6622479 merged, wasm rebuilt from source. **Gated commit: 223192c** (before the follow-up: 5ab1948); the commits after it touch only this report and the lab notes.
- Quick gate on Thor (45 within tolerance is that host's clean-tree baseline):

```
[gate    1s] deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md  (0.8 s)
[gate    9s] oracle: PASS  4985 cases × 3 configurations, 45 within tolerance but not bit-exact  (8.1 s)
[gate   53s] size: PASS  kernel.wasm 31,210 B (new); three.core.js + three.module.js +519,843 B  (52.0 s)
[gate   72s] bundle: PASS  5 entries against 662247982: all within 2 KB min+gzip and no new wasm module; largest change +2,278 B (WebGLRenderer app); 1 declared in 3rs/BUNDLE-CHANGES.md  (70.9 s)
[gate   74s] unit: PASS  +0 −0  (72.5 s)
[gate  525s] diff: PASS  15 scenarios, 1228250637 cases, 0 mismatches, max abs diff 0  (451.3 s)
[gate  645s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)  (120.5 s)
[gate  658s] coverage: PASS  10 organs counted: anim 92% (92%), batched 100% (100%), cull 100% (100%), geom 81% (81%), matrix 90% (90%), parse 38% (38%), raycast 86% (86%), shadow 100% (100%), shape 75% (75%), submit 92% (85%)  (12.3 s)
[gate  670s] churn: PASS  952,000 objects in 56 bursts (8 with forced gc): slab memory 19.3 MB after warm-up, 19.3 MB forced, 551.8 MB high water; heap 17.1 MB after warm-up, 17.1 MB forced (bound 17.5 MB); slots 14,202 → 674,582 (0.98 of never reclaiming), 40 live at the end; survivors, tags, fresh slots, views and canaries intact  (11.9 s)
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
  tests: +0 −0
  render: GL call trace equality: pass
```

- Speed: the table above.
- Left: the 15 scenes against pristine and trunk on the combined trunk (maintainer); `cont`'s deopts (s7b); three's STOCK kinds listed under "Not covered".
