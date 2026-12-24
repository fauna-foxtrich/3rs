# Held matrices and own accessors (release 4: F1, F2)

Branch `fix/held-matrix` from integ/r3 ca76f11. Sources: reports/ecosystem.md F1 and F2 (test/ecosystem cfc8851).

| commit | what |
|---|---|
| eddc809 | F1: a held world matrix found equal to the slab goes through the submit plan |
| b6908f4 | F2: an own renderOrder or frustumCulled accessor leaves only that object to stock |
| (this) | report and lab notes |

## F1: what changed

Before this change, plan.rs refused any mesh whose world Matrix4 had been handed to JS (`exposed & 2 == 0`). Reading `mesh.matrixWorld` once was enough, and the refusal lasted for the life of the mesh. Cull already compares every held matrix with the slab each render, and sets CF_STALE on any that differ (`heldCompare`, src/wasm/cull.js). That bit is now the plan's test: `r.cf & CF_STALE == 0` replaces the exposure test. A held matrix that is equal to the slab goes FAST. One that differs goes STOCK for that render, which is the same rule shadow.rs already followed.

The compare happens at cull. User code that runs after it and writes a held matrix could make the slab, and so the drawn matrix, wrong. Below is each place where user code can run between cull and a draw, and what covers it.

| # | where user code runs | what covers it | test (held:2000 frame) |
|---|---|---|---|
| 1 | scene.onBeforeRender | runs before cull, so the compare sees the write | 1 |
| 2 | object onBeforeRender / onAfterRender | hooked items already go HEAD or replan (factsStale); a replan reruns the compare on the rows (`cullHeldRows`), and HEAD checks the item's own matrix after setProgram (`heldMoved`) | 2 |
| 3 | onBeforeShadow / onAfterShadow in a wasm shadow walk | the walk's start reruns the compare unless nothing could have run since cull (`cullHeldRecheck`, keyed on the userEpoch stamp and shadowEpoch) | 3 |
| 4 | upload callbacks (onUploadCallback, texture.onUpdate) | bump userEpoch, so factsValid fails, the plan replans, and the rows are rechecked | 4 |
| 5 | getters three reads during submit (toneMapped etc.) on the item's own material | HEAD path: `heldMoved` compares the item's own matrix after setProgram | 5 |
| 6 | custom opaque / transparent sort comparators | `cullSorted(..., custom)` reruns the compare after the sort (`cullStats.restale`) | 6 |
| 7 | a nested render from a hook | planSeq changes, so the plan replans and rechecks | 7 |
| 8 | a user wrapper around shadowMap.render | userCode() bumps userEpoch, so the walk rechecks | 8 |
| 9 | matrixWorldAutoUpdate off, with hand writes | the cull compare sees them (pre-existing path) | 9 |
| 10 | transmission pass hooks | same as row 2 | 10 |
| 11 | onBeforeCompile (with needsUpdate) | bumps userEpoch, so the plan replans and rechecks | 11 |
| 12 | a declined shadow walk (three's own walk) running hooks | shadowCode() bumps shadowEpoch, so the next wasm walk and the plan recheck | 13 |

Frame 12 is a plain frame used as a control. Every frame of held:2000 writes absolute values (so a missed write shows up as a pixel difference), and the scene is compared with stock GL.

**Not covered.** Each of these was also outside the plan's existing facts before F1.

- A getter that three reads during submit, sitting on one object, that writes a *different* object's held matrix. Only the item's own matrix is checked per draw. A full per-draw compare was built and measured at +1.3 ms per frame (all held, read once) and +1.9 ms (held and moving) on the Mac, so I dropped it. The submit.js header says getters are not covered.
- LightShadow.getFrustum / getViewport overrides that write held matrices. They are not counted as user code.
- A write of -0 over +0 (or the reverse). The compare treats them as equal; the drawn image is the same.
- Getters that run during cull's syncInputs, as far as the cull verdict for that same render is concerned.

**modelViewMatrix and normalMatrix.** These do not take a mesh off the fast path. The test page reads mv and nm of every object every frame, and FAST stays at its minimum. A held mv or nm gets its copy through mvPublishFast. A held *local* matrix (heldmoving reads it) also stays FAST.

**Shadow walk and the matrix organ.** The shadow walk never lost held meshes: shadow.rs only checks CF_STALE. Its exposure to user code that the epochs did not count was there before F1, and row 3 and row 12 now cover it. The matrix organ's cost for held matrices is the copy-out after each seam pass (refreshList). It was there before F1, and F1 does not change it.

**Cost of the compare with all 10,000 matrices held** (Mac profile, self time per frame): cull's heldCompare 0.40 to 0.45 ms (0.32 in the shadow scene). That compare existed before F1, inline. The seam's refreshList copy-out is 0.38 to 0.41 ms, also pre-existing. F1 adds the rechecks, which cost nothing when no user code ran (the stamp key) and one compare pass when it did.

## Timing (Mac, look level: 3 pages per build)

Run under `/home/giblfiz/hearth/.3rs-mac.lock` with env.sh. Spotlight was 8.1 and load 7.2 at the start, and the build order alternated between pages. Builds: ca76f11 (old) and 599fa06 (new; same src/ as b6908f4). CPU ms per frame, 10,000 meshes.

| scene | old | new | new/old |
|---|---|---|---|
| static, nothing read | 3.48 / 3.34 / 3.36 | 3.47 / 3.39 / 3.45 | 1.01 |
| every matrixWorld read once | 5.57 / 5.65 / 5.74 | 3.65 / 3.42 / 3.53 | 0.62 |
| all held and moving | 8.83 / 8.66 / 8.87 | 7.05 / 6.95 / 6.89 | 0.79 |
| all moving, not held | 5.90 / 5.86 / 6.02 | 5.83 / 5.84 / 5.84 | 0.98 |
| held and moving, with shadow | 13.29 / 13.59 / 13.39 | 10.80 / 10.81 / 10.63 | 0.80 |

This is three pages per build, which is enough to look, not enough to claim (a claim needs six). The read-once and held-moving gains are about ten times the spread between pages; the static and not-held rows show no change I can tell apart from noise. A bench probe confirmed the mechanism: on the old tree every held list declined to STOCK; on the new one all of them went FAST (held 100,000 over 10 frames).

## F2: own accessors

Before: one object with its own `renderOrder` accessor (InstancedMesh2's addLOD defines one) set CF_SHADOW, and CF_SHADOW on any object sends the whole scene to stock (cull.js derive). Now, an own `renderOrder` or `frustumCulled` on a FAST mesh, or on a K_ESC object that is not a light, turns that one object into K_ESC. The kernel emits it as an FL_STOCKPOS row, projectStock pushes it, and the sort runs through stockKeys, which reads `item.renderOrder`, `item.z` and `item.groupOrder`. So three's sort order is kept exactly. `cullStats.ownEscapes` counts these objects.

Still sent whole to stock, by design:

- an own `renderOrder` on a Group, since it changes groupOrder for every descendant;
- own `visible` or `layers` accessors, which change the walk itself;
- objects with `ok & 1 == 0` (pre-existing).

## Tests and results

- **GL comparison** (`3rs/test/render/submit/run.mjs`, once, on Thor, on 599fa06): ALL IDENTICAL, 30 scenes, 24 of them with FAST draws, every counter at or above its minimum. The new scenes are in scenes-f1.js:
  - `held:2000`, 14 frames, one row of the table per frame;
  - `heldmoving:3000`;
  - `ownaccessor:1500`: accessor meshes, both opaque and transparent; an InstancedMesh, a Line and a Sprite; frustumCulled accessors in and out of view; a Group accessor added and removed; a hidden `visible` accessor.

  New counter minimums:

  | scene | minimums |
  |---|---|
  | held:2000 | fast 10167, held 11149, hlive 1, restale 1773, sfast 445 |
  | heldmoving:3000 | fast 7492, held 7500 |
  | ownaccessor:1500 | fast 2985, sfast 2248 |
  | exposed:2000 | fast 67, held 34 |

  These prove that held meshes are drawn FAST. Later test-only edits (frame 13, the `hid` change) were rerun on hearth: IDENTICAL, with every counter at its minimum.
- **Named suites:** gate `--quick --base ca76f11 --only unit` on Thor exits 0. No full gate was run, per the release-trains rule.
- **Mutants** (`3rs/test/render/submit/mutants-f1.mjs`, 14 mutants, run once at the end on hearth, on b6908f4): unmutated IDENTICAL, 14 of 14 killed, each with a DIFFERENT scene (held:2000 for the nine F1 mutants, ownaccessor:1500 for the five F2 mutants).

**Not run or not covered:**

- a mutant of the plan.rs CF_STALE test itself, which needs a kernel rebuild per mutant;
- the ecosystem report's own scenes, which need an ECO_LIBS install;
- a six-page timing claim.

## Confidence

| claim | confidence |
|---|---|
| held-equal meshes are drawn FAST and correctly in the tested places | 93% |
| the list above is every place user code can run between cull and draw | 75%; the getter class is the soft edge |
| F2 keeps three's exact sort for escaped objects | 88% |
| the read-once speedup holds at claim level (6 pages) | 85% |
