# Bugs that depend on when user code first touches something

The override bug (`override-first-touch.md`) lived four days because every test read its matrices up front. This is a search for the
rest of its kind: a seeded random test of *when* user code first reads, replaces, overrides or changes something, against pristine r187.

**Result.** 25 timing differences, nearly all with default settings. 15 are fixed here and two elsewhere (F8, B5). Eight are left, as is the
late half of B19: each is named, has a minimal case, and none hangs. Two memory leaks turned up on the way, L2 fixed here and L1 by fix/retain (trunk 7edcaba).
(The numbers F5 and B7 were not used.)

## The test

`3rs/test/first-touch/run.mjs`, plain Node, no browser. A program is a list of plain operations (make an object, keep a reference to a
matrix, write into it two frames later, install an override, render, cast a ray). The same program runs on r187 and on this tree in one
process, over a fake WebGL that records every call, and everything seen is compared bit for bit:

- the GL call stream with its arguments and uploaded data, and `renderer.info`;
- the render lists: objects, order, group and render order, z;
- the order of calls into user code and what they read there;
- raycast hits; thrown errors and warnings; world and local matrices, rotations and parents at the end.

About 90 kinds of operation: transforms, Euler angles and quaternions, matrices read, kept, written, replaced and shared, tree edits,
geometry and attribute edits, disposal, material edits, instances, batches, skeletons, LOD, lights and shadow settings, mixers and
actions, clones. Any of them can run inside a hook: overrides of the three matrix methods (on an object, in a subclass, or patched into the class late),
`onBeforeRender` / `onAfterRender` / `onBeforeShadow` / `onAfterShadow`, `onBeforeCompile`, upload and dispose callbacks, tree events, custom sorts, a
wrapped `shadowMap.render` or `renderBufferDirect`, `skeleton.update`, `computeBoundingSphere`, mixer events. Hooks nest, render and
cast rays themselves. One program in four is nearly still, because a change missed after a quiet frame shows nowhere else. Some
objects are used by hand before they have a parent (detached storage), or get their parent inside an override.

    node 3rs/test/first-touch/run.mjs                                  the fixed cases and a fixed block of seeds
    node 3rs/test/first-touch/run.mjs --random --minutes 30 --jobs 4   new seeds; --default: thresholds as shipped
    node 3rs/test/first-touch/run.mjs --one SEED --shrink              one program, cut down to its minimum
    node 3rs/test/first-touch/mutants.mjs                              breaks the source in 31 places, one at a time

    node 3rs/test/first-touch/run.mjs --behind NAME                    generates one known difference again, to see what else hides there

By default every threshold is off, so that small scenes reach the kernel; `--default` runs what ships. `3rs/diff/first-touch.scenario.mjs`
puts the fixed cases, 400 seeds and 300 with shipped thresholds in the quick gate (about 25 s of CPU). One caution for hand-written cases:
the cull organ always declines trees of 4 objects or fewer.

## Seeds run

Every run printed is 0 different, known differences left out of the programs.

| tree | seeds | programs | records compared |
|---|---|---:|---:|
| 156e78c and b87ee3c (same `src/` but for trunk's anim-patch) | from 2000000001, 2010000001; shipped thresholds from 2100000001 | 78,000 | 90,976,770 |
| 1ada2ed | 1 to 700, and the gate's 300 from 900000001 | 1,000 | about 1.2 million |
| 1ada2ed merged with trunk 7edcaba | 1 to 3000 and 10000001 to 10003000 | 6,000 | 7,001,696 |

About 7% of the programs contain a thrown error, the same in both. Earlier runs of some 45,000 programs, with younger generators, are what gave B12 to B19.

**Behind the known differences** (`--behind`, 3,000 programs each, b87ee3c): nothing new. lod-level-elsewhere, tree-in-cull, nested-throw, sort-mutates, patched-in-hook and
texture-unit gave 0 differences. ancestor-world gave 1, lod-update 4 and own-transform-late 41, all of the named kind in the samples read. intersects-frustum gave 166 in 30 signatures, each printed one a call to
the user's `intersectsFrustum` in another place than r187; the samples read are F2.

## Found and fixed

One commit each, with its minimal program in `3rs/test/first-touch/cases/`. "Shipped" = also with default settings: every case was replayed
on the tree before these fixes with the shipped thresholds, as it is and with 60 more meshes in the scene; all of them differed there.

| | What the user would see | Shipped | Commit |
|---|---|---|---|
| F8 | **a mirror (a render inside `onBeforeRender`) makes the rest of the scene vanish, or the page hangs** | yes | 2039345, on trunk |
| F1 | an object with its own `updateMatrix` stands where its `position` says: the method is never called | yes | bf02e9b |
| F3 | `Mesh.prototype.updateMatrixWorld` (or the like) replaced after the first frame has no effect | yes | af50d68 |
| F4, F6, F7 | an override that adds, removes or replaces objects, methods, matrices or layers during a matrix update: the rest of the scene is updated by the old tree for a frame | yes | cabc17b |
| B1 | what a patched `renderer.renderBufferDirect` changes during the shadow pass is ignored for the casters that follow | yes | addb4d5, b3c111b |
| B2 | an override moves an object that was already updated this frame: it stays behind until something else moves | yes | 1347260 |
| B4 | `object.layers = new Layers()` in a draw hook: an object that should now be drawn (or not) is not (or is), one frame | yes | d8aa3c1 |
| B6 | a wrapped `shadowMap.render` that sets draw ranges or disposes geometry: shadows or objects drawn with the old values | yes | 3d55503 |
| B8 | an override writes the `matrixWorld` of an object already updated, reading it for the first time: the write is lost (the old bug by another door) | yes | 21666d2 |
| B9 | an `onAfterShadow` that makes the shadow pass throw: casters before it are missing from the shadow map | yes | 2797463 |
| B15 | a user's `skeleton.update` that changes a geometry: that frame's draws and shadows use its old draw range and bounds | yes | a07c6d3, d2fb5d7, 346c8f2 |
| B17 | user code run while a light places its shadow camera (`shadow.updateMatrices`, a patched `updateWorldMatrix`) changes a geometry: old values in that shadow | yes | da19baa |
| B18 | `camera.layers = new Layers()` in a draw hook: the remaining objects are tested against the old layers | yes | 426c14e |
| B19 | `Object.defineProperty( mesh, 'position', { value: shared } )` before the first render: the object stays at its old position for good (also quaternion, scale) | yes | 4d4afbc, 7f06311, 33f39e7 |
| B5 | a patched interpolant or binding of a playing action is not called | yes | on trunk with fix/anim-patch (cce2c49) |
| L2 | not timing: every class ever rendered stays in memory | yes | 1035219 |

B1, B6, B15 and B17 make the shadow pass three's own in a frame where such user code runs: right, but at stock speed. A function that only looks on (a timer,
a recorder) can say so with `fn.__3rsObserver = true` (SEAM.md, 6); the gate's page, the benches and the shadow-casters scenario do.

**Why the traces and pixels missed F8.** None of the 13 traced examples has a mirror. The gate's `reflector` scene does, and is above the
threshold, but the mirror's material is made last, so it sorts last in the opaque list and nothing is left to lose. The pixel examples with mirrors
(`webgl_mirror`, `webgl_refraction`, `webgl_shaders_ocean`) give each mesh its own material, so submit declines the list; that part is read from the source, not measured.
So it was both: small or unshared scenes decline, and the one that does not had its mirror in the harmless place. The submit test now has the missing scene (48 items, one material, mirror
in the middle, shipped settings); the old submit.js hangs on it.

## Found, not fixed

Genuine differences, all with default settings except B13. Each has a case that must go on differing (`known.mjs`), so a fix shows itself. None hangs.

| | What the user would see | Suggested fix |
|---|---|---|
| B3 | a user's `LOD.update` runs before the scene is walked, not at the LOD's turn (listed in `cull-coverage.md`); a LOD level moved to a parent ahead of its LOD misses the frame in which r187 still draws it | none proposed |
| B10 | an override that writes the `matrixWorld` of an object *above* it: its later siblings are not moved with it | compare the ancestors' mirrors after each JS-driven child; costs every such child |
| B11 | objects added or removed during culling (from `computeBoundingSphere`, `skeleton.update`, an upload callback) are drawn or missing one frame differently | walk the live tree in `resume()` |
| B12 | a render that throws inside an upload callback or `skeleton.update`, caught there: r187 and 3rs both go on broken, differently | none proposed |
| B13 | a render inside `onBeforeCompile`: a texture on another unit, the same picture; seen only with default settings | none needed |
| B14 | a custom sort function that also edits a geometry: that frame is drawn with the old values | `userCode()` after a sort that is not three's |
| B16 | `renderBufferDirect` patched from inside a draw hook takes effect at the next list, not the next draw | check `mvPatched()` after a hook |
| B19, late | the replaced `position` after the first render: ignored until the object gets a new parent. Listed in TEST-DEVIATIONS.md: noticing it costs about 80 ns per object and frame against 74 for the whole pass (hearth, busy) | none proposed |
| F2 | `mesh.intersectsFrustum = fn` after the first render: never called, the object is culled as before. An object that has its own from the start: in a later light's shadow pass it is called before the previous caster is drawn, in r187 after | an accessor on the prototype that clears the record's kind |
| L1 | not timing: a mesh whose material or geometry leads back to it is never collected (`retain.mjs`) | fixed in trunk 7edcaba |

## Mutants

31 mutants, each run on 1,500 seeds and the fixed cases: 29 caught. The other two are equivalent, so nothing can differ, and the script lists them with
the reason: half of the old override fix (since B8 either half is enough), and a dirty bit that is set at birth anyway.

| organ | mutants | caught |
|---|---:|---:|
| matrix, among them the old override bug | 11 | 9 |
| cull | 3 | 3 |
| submit, uniforms, uploads | 5 | 5 |
| shadow | 4 | 4 |
| animation | 5 | 5 |
| raycast | 2 | 2 |
| batched | 1 | 1 |

Seven were missed at some point and showed gaps in the test, not in 3rs: a draw hook or an upload callback that changes a draw range, an action bound but not yet active, the angles of an animated
object set, reordered or given a callback before anyone reads them, positions written without `needsUpdate`. The generator now makes these, but 1,500 seeds hit them rarely: about a third of the mutants are caught by a fixed case only. (24 ran in one go on 398bcef, whose `src/` is the final one; that run was stopped to free Thor. The other seven ran one by one or in the run before.)
The mutant for batches had put the organ in its fallback instead of making it stale; corrected.

## Cost

Against trunk, on the Mac under the lock, Spotlight at 3 to 10%. Whole frames, CPU ms, medians of fresh pages, builds interleaved:

| scene | trunk | this branch | ratio [95%] | pages |
|---|---:|---:|---|---:|
| moving:3000 | 1.153 | 1.150 | 0.998 [0.961-1.032] | 12 |
| moving:10000 | 3.460 | 3.452 | 0.998 [0.963-1.032] | 12 |
| moving:3000, shadows | 2.267 | 2.256 | 0.995 [0.964-1.019] | 12 |
| inst:10000 | 1.495 | 1.493 | 0.998 [0.993-1.003] | 6 |
| skin:50 (one merge earlier) | 1.546 | 1.562 | 1.011 [0.965-1.105] | 6 |

A 6-page run minutes before the 12-page one gave moving:3000 1.046 [1.014-1.080] and moving:10000 1.023 [0.971-1.053]; the longer run did not repeat it. So these pages
would miss a change of 3%. B19's first version made inst:10000 1.112 [1.093-1.127]; that is why a scratch object is looked at once and not at every `updateMatrix()`.

The matrix pass alone, Node on the Mac, 10,000 objects, ns per object, 9 alternating rounds (`tree-micro.mjs`):

| | trunk | this branch | |
|---|---:|---:|---|
| tree changed, order rebuilt | 25.4 | 29.0 | +14%: 36 us per frame, only in frames that change the tree |
| all moved | 18.6 | 18.6 | |
| nothing moved | 0.0 | 0.0 | |
| 1,000 skinned meshes, a tenth of the bones moved | 11.4 | 11.9 | |
| 1,000 skinned meshes, nothing moved | 8.6 | 9.9 | +15%: 13 us per frame, 13 ns per JS-driven object |

## Not covered

- Anything the fake GL cannot show: pixels, shader compile errors, real driver state, context loss.
- WebGPU, WebXR, transmission passes, async loading and streaming (`renderer.compileAsync`, loaders, wasm uploads), and memory growth in the middle of a frame (growth-hazards covers that).
- Several renderers over one scene, and objects collected while a program runs.
- User code outside the hooks above: getters and Proxies on three's own objects, subclassed attributes, arrays or materials.
- What the known differences mask, but for a look with `--behind` (above): 3,000 programs for each, read by hand.

- Overrides reached through the event loop: programs run in one go, so work that 3rs queues for the end of a task (`queueMicrotask`: lapsed orders, raycast epochs) is not
  timed against anything. An operation for it exists on branch test/first-touch-2.

## State

- Merge-ready: yes, and merged by the maintainer as fcbfa41 (integ/touch, on trunk 7edcaba and integ/s8); that tree's full gate is his.
- Gate: quick gate **PASS on b87ee3c** (Thor, 681 s). The head of the code, **1ada2ed**, was not gated in full: it differs from b87ee3c only in files under `3rs/test/first-touch/`, and the
  gate's first-touch part passes on it (47 fixed cases, 700 seeds, 0 different). This file and the lab notes are one commit more.
- Undone: the eight differences left and the late half of B19, above. The long run on the merged tree waits for Thor.
