# Render seam, stage S9: material switches as FAST draws

2026-12-23, hearth + Thor (correctness) + summerhome (timing). Branch `render/s9-material`, off trunk 43a7ffe, trunk 5b64a53 merged.
Lab notes: `3rs/LAB_NOTES-render-s9.md`. Read first: `3rs/reports/s9-spike.md` (how Rust learns that user code changed a material:
**the values are re-read once per planned list; slab-backed views do not pay**).

## Verdict: measured, not merged (2026-12-23)

**The material side of a draw in Rust works and is correct, and on top of S8 it is not worth having.** S8 (`HEAD` draws, binding records) landed on trunk first; the two
stages save largely the same time. Mac M-series, Chrome, `render()` in ms, S8 5ab1948 against S9 on it (4dda052), fresh pages, ratio of medians with its range:

| scene | S8 | S9 on S8 | ratio | pages |
|---|---|---|---|---|
| unique 10k (every mesh its own material) | 24.37 | 23.68 | 0.970 [0.944-0.994] | 6 |
| unique-moving 10k | 24.70 | 23.32 | 0.940 [0.909-0.966] | 6 |
| multi 10k | 17.20 | 17.48 | 1.006 [0.952-1.030] | 6 |
| static 10k | 3.53 | 3.44 | 0.978 [0.972-0.986] | 3 |
| mixed 10k | 10.89 | 11.03 | **1.012** [1.009-1.018] | 3 |

Without S8 the stage took unique 10k to 0.81 of trunk. The bar was 10 %. The price is about +7.3 KB min+gzip in a WebGLRenderer app, and a second owner of per-draw state
(program, uniform caches, current material) in the code where nested renders and upload callbacks produced most of the recent bugs. S6 stopped for the same reason.

**The spike's question** (how does Rust learn that user code changed a material?): re-read the values once per planned list. 0.6 ms per 10,000 materials; slab-backed views cost
2.7 times as much to construct (13.1 against 4.9 ms per 10,000) and do not pay.

**What would change the verdict**
- Reordering or batching by material in an optimisation step: the uniform diff and the program table are then what decides which draws can be joined.
- WebGL uniform blocks: a material becomes a range of a buffer, filled from the values this stage already reads and packs. The saving is then the GL calls themselves, which this
  stage could not touch: it sent the same calls as three.
- Textures and environments. Without them a textured glTF scene gains nothing, so even a better number here would reach few apps.

**Worth reusing then**, from branch `render/s9-material` (6631250): `3rs/kernel/src/submit/mat.rs` (the switch lemma, the packed material record, the diff); `readMaterials` and
`plainValues` in `src/wasm/material.js` (the re-read, and how a getter on a material value is kept out); `materialForget` and the weak references (nothing keeps a renderer or a fog
alive); the scenes `mat*` in `3rs/test/render/submit/scenes-s9.js` and the mutants in `mutants-s9.mjs`, which are useful for any change to the submit organ.

**Correctness when it stopped.** Quick gate on 6631250: everything passes except the bundle declaration (+7,336 B, 7 KB declared, two entries over). Differential 120/120 (30
scenes, 4 modes) at 96f6ca7. Mutants 116/116 at d679e7e; the rerun after the retain merge was stopped unfinished. Retention 292 cases, none keeps more than r187. First-touch, seeds 1-3000: the same 752
differ as on trunk cce2c49. Trunk 378ab0e was not merged into the branch.

**Trunk bugs this work met**
- *A render inside a draw hook hangs the tab*: fixed on trunk (6622479). Repro: scene `nested:200` of this branch's differential, against a tree before that commit.
- *After a lost context is restored the submit organ goes on with the old context's state, bindings and attributes*: **still on trunk 378ab0e**. `_submit` in
  `src/renderers/WebGLRenderer.js` is made once and `onContextRestore` does not drop it. Found by reading; not reproduced here. To see it: `loseContext()`, `restoreContext()` (WEBGL_lose_context), then render 4 or
  more meshes that share a material. Branch `test/first-touch-2` has the fix (730d598, B20) and cases.
- The rest of what the scenes found was in this stage's own code. Its nine scenes `mat*`, `heads` and `nested` against trunk 378ab0e: no difference in the default, `--nodraw`
  and `--nodecline` modes.

The rest of this file is the stage as built. The lab notes, the spike's report, the scenes and the raw timings are on the branch, not on trunk.

## What changed

Until now a FAST draw continued a run: same material as the draw before. Every other draw went through three's `renderObject`, so a scene
where each mesh has its own material got nothing from the submit organ. Now a draw may also switch material.

**The switch lemma** (`3rs/kernel/src/submit/mat.rs`). Item i's material M can be drawn without `setProgram` when
1. three drew a material of the same program earlier in this stretch of the plan and refreshed its uniforms, so the program's caches, its light, fog,
   camera and shadow uniforms and its texture units are known; and
2. there is a record that three prepared M, made for M's version, facts and context as they are now.

Then stock would emit exactly: `useProgram` if the program changes; `receiveShadow` if it differs; the material uniforms whose value differs from
the last material drawn with that program; the arrays three keeps no cache for (shadow and spot matrices at every refresh, the light probe at every
program switch); the matrices that differ; `setMaterial` if the render state differs; the vertex array; the draw. The plan computes
those differences, and the replay sends them. Anything it cannot describe is a STOCK draw, after which nothing is known and the next draw of
each program is three's again.

| file | what |
|---|---|
| `3rs/kernel/src/submit/mat.rs` (new) | the lemma, the program table (127 programs), the record, the uniform diff |
| `3rs/kernel/src/submit/plan.rs`, `gl.rs`, `mod.rs` | the switch branch, what is known (`Known`), two command words: `PREP` (0x10), `MSYNC` (0x11), draw bit `B_MAT` |
| `src/wasm/material.js` (new) | the re-read (`readMaterials`), the context, the record, uploads and cache sync |
| `src/wasm/submit.js` (shared with fix/wasm-uploads and render/s8-draw) | replays `B_MAT` / `PREP` / `MSYNC`; the decline bound counts a switchable material as plannable |
| `src/renderers/WebGLRenderer.js` | the context for the plan; `materialChanged` where three prepares or releases a material; `dispose` forgets the renderer |
| `src/wasm/render.js` (2 lines), `3rs/kernel/src/render.rs` (1 word) | `stockCompileHooks` exported; `col_of` visible to the crate |

**Covered:** MeshStandardMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshBasicMaterial without textures, in a scene without an environment.
**Still three's:** any texture or environment map, `scene.environment`, MeshPhysicalMaterial, Toon and the rest, `onBeforeCompile`, light probe grids,
clipping, more than 127 programs in use. **So a textured glTF scene gains nothing from this stage yet.**

**The app's side.** No accessor, no new property on a material, no change to construction or to writes.

How the materials to read are found: the kernel walks the list once (`submit_materials`) and names each material the first time it comes up, so a list
of ten thousand draws with eight materials costs eight reads, not a walk in JS.

**Declining.** A list whose plans switch material at under 2% of its draws goes without the material side for 60 renders, then tries two plans again: until then
it costs what trunk costs. `unique` starts at its
62nd render: its first two plans are low (rows built by three, then materials being recorded), and trunk's rule declines it for 60 renders. One more plan when many
materials were just recorded would start it at the third; I took that out because the gate's `submit-lists` scenario asserts the present timing.

## Two bugs on trunk, fixed here

1. **A render inside a hook can hang the tab.** An object whose `onBeforeRender` renders another scene (Reflector, Refractor, a portal) while its list is
   being replayed: if the inner scene has a list of 4 or more items that is planned too, it overwrites the submit organ's one parameter block, and the outer
   list's loop never ends. Trunk shows it with `OVERLAY=<trunk> node 3rs/test/render/submit/run.mjs --only nested:200` ("did not end"). Now the
   whole block is written before every plan.
2. After `webglcontextrestored` the submit organ went on using the state, bindings and attributes objects of the lost context (`_submit` was made
   once). It is now dropped on restore. No test covers this one.

## What the scenes and mutants found in this work

Each was a difference in the GL stream, each has a scene now, and (1)-(4) and (6) a mutant:
(1) the program table filled up for good when settings change: idle and dead programs give their place back;
(2) a material whose fog is switched off, or whose colour becomes null, went back to three with old uniform values: they are written back (`leave`);
(3) tone mapping, fog or environment changed by a hook: the context is taken again; (4) the texture unit counter three leaves behind is visible when a PMREM is
made in the middle of a list; (5) MeshBasicMaterial was never recorded again after a light change;
(6) a material drawn again in the same list with other program facts (vertex colours, instancing, morphs) makes three look its program up again, and then
three also sees a side, blending or premultipliedAlpha changed without a version bump: the record is dropped at plan time (`unsure`).

**Known gap** (inherited, not new): a material field replaced by a getter with side effects, or a Proxy, is read at the list, not at each draw.
Code that edits `renderer.properties` internals by hand is not seen. A material that loses its fog without `needsUpdate` after more than 128 different fog values
since its last draw can show an older fog colour.

## Tests

- `3rs/test/render/submit/scenes-s9.js`: matswitch, matshadow, matuser, matmany, nested, matleave. The page records the **whole GL stream** (every call and value, NaN by
  identity) and compares it with pristine r187, per frame. 23 scenes x 4 modes (default, never decline, last frame only, full stream everywhere).
- `3rs/test/render/submit/mutants-s9.mjs`: one mutant per material field read (per class), per render state field, per part of the record and the context, per cache the
  replay writes, per kernel condition. Not mutated, with reasons in the file: unknown uniforms, another shadow map signature, two renderers.
- Proposal for the gate (maintainer's path, not touched): add the six scenes to its GL part; they take under a minute.

Results (Thor): differential 92/92 identical, mutants 105/105 killed, both on the code of this report. Quick gate on the final commit: in the reply that
hands this branch over.

## Speed

Mac (summerhome, M1 Max), whole-frame bench, fresh browser per page, interleaved, this branch against trunk; ratio of paired pages, geometric mean [range].
Raw rows and Spotlight per page: `3rs/reports/render-s9-mac/`.

| scene | trunk render / frame ms | S9 render / frame ms | S9/trunk render | pages | build |
|---|---:|---:|---:|---:|---|
| unique 10k | 29.44 / 29.61 | 23.83 / 23.92 | **0.811** [0.797-0.826] | 6 | wf3 |
| unique 10k | 29.13 / 29.33 | 23.71 / 23.85 | **0.816** [0.804-0.829] | 3 | wf5 |
| unique-moving 10k | 29.83 / 30.05 | 23.72 / 23.86 | **0.800** [0.773-0.836] | 6 | wf3 |
| unique-moving 10k + shadow | 47.73 / 47.90 | 43.96 / 43.85 | **0.921** [0.920-0.922] | 2 | wf3 |
| static 10k | 3.46 / 3.56 | 3.42 / 3.52 | 0.992 [0.951-1.080] | 6 | wf5 |
| moving 10k | 3.54 / 3.65 | 3.56 / 3.66 | 1.000 [0.964-1.048] | 6 | wf3 |
| mixed 10k | 13.15 / 10.32 | 13.32 / 10.43 | 1.009 [1.000-1.022] | 6 | wf5 |
| gltf | 0.40 / 0.48 | 0.39 / 0.47 | 0.975 [0.956-0.987] | 3 | wf4 |

wf5 has trunk 5b64a53 on both sides and is the final code but for the extra plan at start-up (above), which these warmed-up numbers do not see. wf3 and wf4 are earlier builds of this branch against trunk 929feaa: they lack the 2% rule and the one-loop replay.
unique-moving 50k: x0.80 on one page of an earlier build, trunk 152fbdf.
**mixed 10k is not settled**: +0.1 ms (0.9%), five of six pages slower, one of them with Spotlight at 50%. The material side is off in that scene (no records, no
switches, profile on hearth shows no function that grew), so I read it as noise or code layout, not as work; the maintainer's combined run decides it.
Not run: the other rows of the 15 (the maintainer's one run on the combined trunk covers them).

`--trace-deopt`, 450 renders on hearth: `replay` deopts 11 times on unique, 10 on multi, 3 on static (trunk 0, 5, not run): first use and tier-up, no churn.
Seen on the way, not mine: cull's `emitStock` deopts about once a render on mixed 10k, on trunk too (772 there, 518 here, in 750 renders).

## With S8

**On top of S8 this stage is worth 3 to 6 % of the frame where every draw changes material, not 19 %.** Mac, S8 against S9 on S8, `render()`, 6 fresh pages:

| scene | S8 | S9 on S8 | ratio |
|---|---|---|---|
| unique 10k | 24.37 | 23.68 | 0.970 [0.944-0.994] |
| unique-moving 10k | 24.70 | 23.32 | 0.940 [0.909-0.966] |
| multi 10k | 17.20 | 17.48 | 1.006 [0.952-1.030] |
| static 10k (3 pages) | 3.53 | 3.44 | 0.978 [0.972-0.986] |
| mixed 10k (3 pages) | 10.89 | 11.03 | 1.012 [1.009-1.018] |

Either stage alone brings unique from 29 to 24 ms. That is under the 10 % the spike had to clear (it was measured against a trunk without S8), for about +6.8 KB in the app bundle.


Merged by meaning with `render/s8-draw`, tip 223192c. It fits. A run start is S8's HEAD draw; if this stage has no record of its material the HEAD
word carries `B_PREP` (2048) and the glue records the material after it, as after a PREP; the next such draw is a switch (`B_MAT`). A HEAD counts as three's own draw for what the
plan knows of the programs. `heads` is the last field of `Params`. State one side sets and the other counted on, each with a mutant that is caught:

- **receiveShadow per material** (three keeps it in the material's properties): after a HEAD the glue holds no properties object. The same hole was in S9 alone, where one plan ends
  in a switch and the next goes on with that material (lists over 2,048 draws); fixed here, still in 10be9be.
- **the texture unit counter**: three counts a HEAD itself, so the end of a plan must leave it (scene `matheads`: a PMREM in the next render sees it).
- **the early stop** (`syncEarly`) walks HEAD words: they use a payload slot, name a program, and leave the caches current.
- **user code inside a HEAD's setProgram**: the material values are read again (scene `matheads`).
- **every program with unwritten caches** is written before a HEAD, not only the last.
- **user code inside three's `setup`** (S8's `flushOpen`, for a render started by an upload callback): FAST draws may have left several programs' matrices and material values and three's current
  material behind, not one program's matrices; it runs the early stop instead.
- **a record made after user code ran inside the draw** could name the program a nested render prepared for its own target; it is not made. (10be9be had this too.)
- **a getter on a material's value** (S8's scene `nested`, a getter that renders): the read before the plan would call it too early, and the nested list overwrote the read. Such
  materials stay with three; what is left of this is in `3rs/TEST-DEVIATIONS.md`.

Rows the cull stage now builds for sprites, skinned, instanced, batched meshes and material arrays (no geometry slot) are three's draws and make their material three's for that list.
Declining: a list is planned if switches, runs or HEAD draws promise enough; a list without runs in a table three built is declined as before, so `unique` starts after 60 renders.

## Next

1. **Textures and environment**: the samplers, their matrices and `envMap` as ops that run through three's own `setValue`. Until then textured glTF is unchanged.
2. **One undescribed draw loses everything**: every program must be drawn by three once more after it. Knowing which programs and units such a draw touches would keep the
   rest. Matters for mixed scenes.
3. MeshPhysicalMaterial after 1.


## State

- **Stopped, not merged** (verdict on top). Code merged with S8 223192c and trunk 7edcaba, tree clean. The commit before S8 was 10be9be (gate PASS, 92/92, 105/105).
- **Decided no**: 3 to 6 % on scenes of all-distinct plain materials, with nothing on the others and mixed 10k possibly 1 % slower, for about +7 KB and two caches that must stay in step.
- **Tests on the merged tree**: S9 mutants 116/116 at d679e7e and one added since, killed; S8's HEAD mutants all killed with `matshadow` added to their scenes; the differential's result
  is in the lab notes. First-touch random programs, seeds 1-3000: 752 differ from r187, the same 752 at the same record as on trunk cce2c49.
- **Not done**: textures, environments, MeshPhysicalMaterial (textured glTF gains nothing yet).
- Mac: `~/3rs/s9` holds the trees and rows; no process left.
