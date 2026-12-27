# WebGPU: the plan (2026-12-24, release 9 on r188)

## Where this stands (2026-12-26)

Everything is on branch `webgpu/seam`, not merged and not pushed. The switch is off by default, so nobody's frame changes.

**Works:** cut A, the uniform pool (`src/renderers/webgpu/utils/WebGPUUniformPool.js`), with `globalThis.__3RS = { webgpuPool: true }` set before the
renderer starts. No difference is open.

**Random program 4218 was our mistake, now fixed.** User code had written to the GPU buffer of a block and then disposed the material from a callback, after the
frame had drawn it. The pool dropped that buffer at once, so the draw already recorded read the slot without the user's bytes. It now goes at the submit, with the slot.
In 4218 itself nobody could see it: both sides also submit a destroyed shared buffer, and WebGPU refuses that submit in both (Chrome's software adapter,
`pixels.mjs --only none --random 1 --seed 4218 --log`). Where only the pooled block is disposed, the pool draws the frame, and there the wrong
bytes would have shown: case `writtenThenGone`. The checker was not relaxed but made stricter: it used to skip the bytes of random programs in refused draws and now compares them.

| tested | result |
|---|---|
| `run.mjs --pool`, bytes read by every draw | 79 cases, 0 bad; between frames the pool is at rest (nothing open, no free slot without a page) |
| `--pool --random` | 15,000 programs, all after the fix: seeds 1000–10999 and 500000–504999, 0 bad |
| `mutants.mjs --pool` | 21 of 21 killed. At first 15 of the 20 written, plus the new one: two cases were so far away that nothing was drawn, and others were missing |
| `run.mjs`, switch off, WebGPU and WebGL2 | 59 cases and 300 random programs each, 0 bad |
| `pixels.mjs --real`, M1 Max | 79 cases and 1,150 random programs, 0 bad |
| `pixels.mjs`, Chrome's software adapter | 79 cases and 100 random programs, 0 bad |
| three's examples, `examples.mjs` | 218, all that three itself tests, 4 frames each, software adapter: 214 the same (208 show a picture, 6 are of one colour), 0 different. Two are not steady in stock (`compute_birds`, `gaussian_splat`), two video ones draw in neither tree there (external textures). The pool ran in 216 |
| the gate, `--quick --base trunk` | passes: tests +0 −0, 1.4 billion compared cases without a mismatch, 25 of 25 WebGL call streams identical, no byte more in the WebGL bundles |

**`disposals`, and pictures that came out two ways.** The reason was not a late error message or the adapter. The page let the browser's animation frames tick three's own
loop; whether a tick fell between two frames was chance, and it decides if three draws the shadow map again. The page now ticks once before each frame, as the
stub does. Since then stock draws every frame the same way every time, `disposals` is right 12 times of 12 on the Mac (before, about half), and the six
replays that `pixels.mjs` allowed a doubtful frame are gone.

**Can the pool be on by default?** For correctness yes: nothing found speaks against it. What does, for the maintainer to weigh:

- Time is not measured where it might lose: shadows, partly moving scenes and very small scenes on the Mac, switch off against release 11. 500 static meshes were level (table below).
- A page is 16 KB at least and a block takes 256 bytes at least, so small scenes use more GPU memory: 0.08 → 0.33 MB at 500 meshes.
- Code that wraps the device, counts buffers or reads their labels sees other buffers. A block whose buffer somebody asked for costs a copy at every submit, for good.
- One behaviour is better than stock, not equal: a frame that stock loses because something was disposed while drawn is drawn (`TEST-DEVIATIONS.md`).
- It has a switch of its own; on by default it should listen to `__3RS.off` like the organs. It counts its writes, not what it declines.
- `three.webgpu.js` is 3.1 KB larger (gzip, not minified; 292.9 against trunk's 289.8), for everybody.
- Upstream's PR #35492 does the same in another way.

**Next, unchanged:** confirm why static scenes gain (`run.mjs … --device real --pace 0 --split` on a tree called `pool`; it has never run) before the number is published, and measure
the floor with the pool on in the same job. B's limit comes from that floor.

## The answer

**Answer.** Two cuts: (A) the uniform blocks of objects share a few buffers, one write per submit, in plain JavaScript; (B) the kernel takes the
object from matrix to "draw it as last time". Measured with A on the M1 Max at 10,000 draws: static 18 → 11 ms a frame, moving 38 → 33. After A both are limited by the
page's own JavaScript, which is B's ground. Users see no API change.

## The path of one object in r188, and who would own it

| step | r188 | static / moving, ms per 10,000 | after B |
|---|---|---|---|
| project | StandardDrawingPipeline: visible, layers, frustum, depth | 3.2 / 2.7 (stock 1.5) | kernel (the WebGL cull organ, same answers) |
| sort | RenderList | 0.1 / 1.7 | kernel; a user's sort function: three |
| find the object | RenderObjects.get: 4 WeakMaps or our guess; cache key | 1.3 / 1.7 | slot → draw record |
| what changed? | NodeMaterialObserver: matrix, material, geometry, lights | 1.3 / 2.4 | kernel stamps for the matrix; material, geometry, lights checked once per render by three's own code |
| node updates | NodeManager.updateForRender, about 10 closures | 0 / 6.3 | kernel, if the graph's object uniforms are only world and normal matrix |
| bindings | UniformsGroup compares; one `writeBuffer` per changed range (2 per moved mesh) | 0 / 6.1 + about 6 in Chrome | A: into the page's copy; B: the kernel writes there itself, the copy lives in wasm memory |
| pipeline | needsRenderUpdate, about 30 compares | 1.6 / 3.3 | skipped while the record's stamps hold |
| draw | setBindGroup, drawIndexed | 0.9 / 1.2 + Chrome | stays JavaScript: WebGPU is only callable from there |

(Trunk, stub device, M1 Max, CPU of `render()`. geometries: 0 / 0.8. A shadow map is the same path again, as a nested render.)

**The seam is `Renderer._renderObjects( list )`**: above it the kernel gives the sorted list, below it each object is either *known* (its
record says pipeline, bind groups, vertex buffers and draw arguments; JavaScript issues them) or *three's*. Not the middle of the
path: under WebGL each half-cut paid for a crossing and saved little.

## What stays three's

| | rule |
|---|---|
| custom nodes (`hasNode`), `onObjectUpdate`, node `updateBefore/After`, morphs, skinning, velocity (MRT) | the object goes three's way, always; A still serves its uniforms |
| `onBeforeRender` / `onAfterRender` | three's way for that object; it may change others, so stamps are read again for each object after it |
| instancing, BatchedMesh | one draw each, nothing to win: three's way |
| bundles | static: three skips them already. Dynamic: A works (the slot does not move); B declines |
| compute | A serves its uniform blocks; no kernel |
| camera, lights, uniform arrays, blocks over 1 KB, storage | buffers of their own, as in three |
| override material, clipping groups, transmission, XR, array camera, user's `drawingPipeline` | the whole render goes three's way |
| WebGL2 backend | A is WebGPU only. B serves it later, if at all; until then untouched |

Per object the answer is a flag that any setter in the seam clears; per scene it is asked once in `_renderScene`. A decline costs a counter, and tests
assert the counters: a fast path that never runs fails its test.

## The risk: code that has three's uniform buffers in its hands

The binding classes are not exported from `three/webgpu`; the way in is `renderer.backend.get( binding ).buffer` and render objects seen through
`backend.draw` or the inspector. None of three's examples does it. With A:

- **Reads or writes the GPU buffer.** `.buffer` is a getter. The first use gives that block a buffer of its own with its present contents; from then
  on three writes there at once, and before every submit it is copied into the slot. So whatever is written by whatever means is seen by
  every draw, recorded bundles included. The block costs one small copy a frame, for good.
- **Changes the CPU side** (`binding.buffer`, `addUpdateRange`, `updateBinding`): as in stock, taken over at the moment of `updateBinding`.
- **What still differs:** the number, size and labels of buffers, for code that wraps the device or a GPU debugger; `COPY_SRC` in the usage of a
  buffer asked for; memory in steps of a page (16 KB, 64 KB, 256 KB, 1 MB). `renderer.info` counts as before.
- **One frame is better than stock:** if a callback disposes a material that this frame has already drawn, stock submits a destroyed buffer, and
  WebGPU drops the frame. With A it is drawn. Not reproduced on purpose.

## How "same as stock" is checked

1. **Calls**, as today (`webgpu-reads`), switch off: every call on the device, in order.
2. **Resolved draws**, switch on, since merged writes differ on purpose. The recording device keeps the real bytes of uniform buffers. Creating, writing
   and destroying them is not compared; at each submit, for **every draw and dispatch**, bundles included, the bytes its bind groups show at that
   moment are. All other calls are compared as in 1. A misaligned offset, a range outside its buffer or a destroyed buffer is an error.
3. **Pixels**, stock against switch on, on a real adapter: this shows what the stub cannot, that WebGPU accepts it and reads what we think.

59 cases of `webgpu-reads`, 20 new ones for the pool (slots reused, disposal and nested renders in mid-frame, int and NaN bits, bundles,
compute, all of the section above), 15,000 random programs, mutants.

## Numbers (M1 Max, Chrome 159, r188; medians, ms)

Switch off against on, same tree. Rows: `webgpu-data/pool/` (t1, a1, c1; profile prof; old floors r188). **Few pages: 5 a side for static and moving 10,000 (2 + 3), 3 a side for the rest; 6 were planned.**

| | frame, off → on | ratio | page's JavaScript | GPU process, CPU per frame |
|---|---|---|---|---|
| moving 500 | 1.6 → 1.4 | 0.87 | 1.5 → 1.2 | 2.0 → 0.8 |
| moving 2,000 | 6.3 → 5.3 | 0.84 | 6.1 → 5.1 | 6.8 → 1.7 |
| moving 10,000 | 38 → 33 | 0.87 | 39 → 34 | 63 → 6 |
| static 500 | 0.7 → 0.7 | 1.00 | 0.5 → 0.5 (1.02) | 1.4 → 0.9 |
| static 2,000 | 2.1 → 2.0 | 0.99 | 1.9 → 1.8 | 4.8 → 1.6 |
| static 10,000 | 18 → 11 | 0.61 | 11.8 → 10.8 | 43 → 6 |
| unique materials 10,000 | 20.1 → 18.9 | 0.94 | 20.2 → 19.2 | 43 → 6 |

| memory at 10,000 | off | on |
|---|---|---|
| GPU buffers | 10,007, 1.5 MB | 12, 3.3 MB (at 500: 507, 0.08 MB → 9, 0.33 MB) |
| JavaScript heap / array buffers | 55.5 / 6.8 MB | 55.9 / 10.1 MB |
| GPU process, resident | 160 to 219 MB | 131 to 136 MB |

**The first version of this plan was wrong about static scenes.** It said that Chrome's GPU process needs about 17 ms for 10,000 draws whatever the page does. That floor came from
replaying the calls with 10,000 uniform buffers still in place. **Explanation, not confirmed:** most of that time goes into keeping track of the buffers, not into the draws. The replay named at the end of
the first section tests it. It was also too hopeful about moving scenes (26 ms): `writeBuffer` costs the page about 6 ms, not 13 (profile, 2 pages a side).

The old floors, with one buffer per object (3 pages): static 18.0, moving 28.7, moving with the small writes made one 20.1, unique 17.4. The floor with the pool on is not measured,
so B's gain has no upper bound yet. By the profile with A on (moving 10,000, 2 pages), finding, checking and updating the objects takes about 25 ms
of the page's 32, project and sort another 5; B aims at these.

**Upstream.** Open PR #35492 pools uniforms with dynamic offsets and changes layouts. If it lands, A is dropped for it at that merge; A touches two of three's files
in about 60 lines beside its own. B only needs "where is this object's block", which either answers.
