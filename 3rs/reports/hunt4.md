# Fourth review: wrong pictures, memory, state after user code

2026-12-23. Read and tested first at trunk 3aea1a0, then at integ/r4 (120fbb8, fba428f, 75ed741). Every finding was run against pristine r187 (7e89746). Programs: `3rs/reports/hunt4-data/` (`sh run.sh g1.mjs STOCK OURS`, absolute paths for the trees) and `3rs/test/random-render/`.

## Proven, worst first

| # | Where (at 3aea1a0) | What the user sees | How likely | State |
|---|---|---|---|---|
| 1 | `src/wasm/batched.js` 563, `ready()` | BatchedMesh with a custom sort, or drawn by an ArrayCamera: after `setGeometryAt` or `addGeometry` picking and bounds use the old geometry, and drawing does once the sort is taken off. `b1`, `b2` | likely enough | fixed, b262db6 |
| 2 | `src/wasm/submit.js` 226, `resync()` | Glass in the scene, and a draw hook changes the draw range, index or wireframe of a mesh earlier in the list: the main pass shows the old state for that frame. `g1` | uncommon | fixed, aaf1ef8 |
| 3 | `WebGLRenderer.renderTransmissionPass` | The same, when the hook is that of a double-sided glass mesh; also `matrixWorld` written by hand (new with held-matrix). `g2` | uncommon | fixed, fba428f |
| 4 | `src/wasm/cull.js`, `fill()` | A LOD with the user's own `update()` changes another mesh's geometry or material: an exception if groups become fewer, or one frame early or late. `g3` | uncommon | fixed, 6270d6d |
| 5 | `src/wasm/cull.js` 347 | `'boundingSphere' in mesh` is true for Mesh, Line, Points and Sprite. The value is `undefined`, as in r187, so only code that asks with `in` goes wrong. `g3` | rare | open |
| 6 | shadow pass, `cullSorted` / `cullHeldRecheck` | A sort function that is the first ever to read an object's `matrixWorld`, and writes it: that frame's shadow has the old place. `cull` had counted no held matrices, so nothing is compared again. Doors `sort / held`, `sort / matrix` | contrived | open |
| 7 | the table below, "not seen" | three's own methods replaced on an object to change other meshes from inside | contrived | open |
| 8 | `src/wasm/anim.js` | When `mixer.update()` throws, other bindings have already been applied than in r187. `fm` with `AFTERTHROW=1` | contrived | open |
| 9 | `src/wasm/cull.js` `setLayers`, `fill()` | `layers = null` and then a Layers again; a SkinnedMesh never bound, out of view, its `matrixWorld` written: exceptions. `g3` | contrived | fixed, 6270d6d |

A prototype changed with `Object.setPrototypeOf` after the first update (`p1`) also differs; `TEST-DEVIATIONS.md` has it.

## Where three runs user code during a render, and what tells the next list

Findings 2 and 3 have one root: facts read once for a frame (draw range, index, material flags, held matrices) and code of the user's in between that nobody reported. This is the list of such places, from reading `WebGLRenderer.render` and what it calls. `doors.mjs` goes through 45 of them, times 19 changes, for opaque and for transparent meshes, and compares that frame and the next.

| Place | What tells the readers | Result |
|---|---|---|
| `scene.onBeforeRender`, `scene.onAfterRender` | before the facts are read; after the last list | same |
| `intersectsFrustum`, `computeBoundingSphere`, `skeleton.update` | `userCode()` | same |
| `LOD.update` | the frame is three's | same since 6270d6d |
| sort functions | `shadowCode()` and a compare of held matrices, new in r4 | same but for finding 6 |
| background, texture `onUpdate`, `onUploadCallback`, `onBeforeCompile`, `customProgramCacheKey`, `onShaderError` | `hookTexture`, `hookUpload`, `hookProgram`, `hookUniforms` | same; `onShaderError` read only |
| environment and PMREM | the same hooks; its nested renders move the epoch | read only: my door did not fire |
| `shadow.updateMatrices`, the shadow camera's update | `placed()` | same |
| `onBeforeShadow`, `onAfterShadow`, a BatchedMesh's sort while casting | `shadowCode()` where three's walk takes over | same, also with two lights |
| `shadowMap.render` or `renderBufferDirect` replaced | `userCode()`; the list is declined | same |
| object and material hooks inside a list | `factsStale()`, then the rest is planned again | same since finding 2 |
| hooks of the back faces of glass | `shadowCode()` | same since finding 3 |
| a render inside a hook | its begin, its end and `planSeq` | same |
| `skeleton.computeBoneTexture`, a getter of a uniform | run in a draw of three's | same |
| clipping | the list is declined; planes have no callback | read only |
| XR, ArrayCamera | cull and submit do not take it | ArrayCamera in the random scenes; XR read only |
| **not seen**: `info.reset`, `info.update`, `renderer.clear`, `renderer.setRenderTarget`, `shadow.getFrustum`, `shadow.getViewport`, `updateMatrices` of a SpotLight with a map, `updateMatrix` of a background or a map, `update` of a video texture, each replaced on the object | nothing | that frame differs |

The last row needs someone to replace a method of three's and to edit other meshes from in there. One call of `shadowCode()` just before the main pass's lists would cover those that run before them, at the cost of reading the facts twice in every frame; I would not.

## What ran

All the same as r187 unless named above.

| Program | At integ/r4 | With guard bytes and Rust assertions | and moving memory |
|---|---|---|---|
| random scenes, 5 modes (`random-render/scenes.mjs`) | 60 to 120 seeds a mode, 41 more after the last merge | 60 seeds, 3 modes | 14 seeds, 3 modes |
| picking with an index built late, `r3` | 300 | 60 | 14 |
| animation, morph influences, growing memory, `fm` | 2200 | 60 | 14 |
| large arrays, `fw` | 250, and 250 with alwaysWasm | 60 | 14 |
| shapes `fs`; animation `fa`; clips `fc` | 250 each | `fs` 60 | `fs` 14 |
| geometry `fg`; files `fp`; BatchedMesh `fb` | 150; 2500; 600 | at 3aea1a0 only | at 3aea1a0, not `fb` |

`3rs/test/random-render/run.mjs` is fit to stay: about four and a half minutes for 60 seeds in 5 modes and all doors, and it fails on 3aea1a0 for findings 2 and 3. It is not in the gate. Its weakness: finding 2 showed in 1 seed of several hundred, so on a release give it a few hundred seeds.

## Second reader

Gemini read cull.js, bind.js, submit.js and the plan and cull kernels at 3aea1a0, and named nine differences without knowing mine. I ran them: findings 2 and 3 (it found both; I had tested the second wrongly, over too few frames for the submit organ to be planning, and passed it), 4, 5, 9 and a LOD that removes a later one (fixed with 4) are real. One is refuted: `layers.test` replaced late is honoured. One is below.

## Unproven

- `fill()` in cull.js: if counting items that were in the list before cull began makes the memory grow, the local arrays are stale. Only XR depth sensing puts any there, and XR's ArrayCamera does not reach cull, so I know of no way in.
- `shape.js`, `free( p )`: a scratch block may be kept longer than needed when a lower one ends where it starts. Harmless if so.

## Not read, or read in part

- `render.js`, `shadow.js`, `slab.js`, `raycast.js`, `pickrays.js`, `anim.js`, `data.js`: the changes of r4 and the parts they touch; not whole. `geom.js`: not read. The table in `parse_pow5.rs`: its first lines.
- The Rust of shape, geom, data, image, raycast, pick and parse was read whole at 3aea1a0, but not line by line beside r187's. r4's changes to `data.rs` were tested, not read.
- `TEST-DEVIATIONS.md`: searched, not read whole. No browser, no GPU and no XR session: the calls to WebGL were compared, not pixels.

## Is there still a bug a real app would meet?

I know of none left at 75ed741 that an ordinary app would meet, but two of the three worst came out of rare random seeds, so another uncommon one is more likely than not.
