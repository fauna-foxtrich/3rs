# WebGPU: the plan (2026-12-24, release 9 on r188)

**Answer.** With 10,000 moving meshes a frame takes 37 ms on the M1 Max and could take 20; that is the whole prize, and it needs two cuts:
(A) the uniform blocks of objects share a few buffers, one write per submit, in plain JavaScript; (B) the kernel takes the
object from matrix to "draw it as last time". Static and unique scenes already sit within 3 ms of Chrome's floor: B frees the page there but
hardly raises the frame rate. Users see no API change. A comes first, behind a switch.

## The path of one object in r188, and who would own it

| step | r188 | static / moving, ms per 10,000 | after B |
|---|---|---|---|
| project | StandardDrawingPipeline: visible, layers, frustum, depth | 3.2 / 2.7 (stock 1.5) | kernel (the WebGL cull organ, same answers) |
| sort | RenderList | 0.1 / 1.7 | kernel; a user's sort function: three |
| find the object | RenderObjects.get: 4 WeakMaps or our guess; cache key | 1.3 / 1.7 | slot → draw record |
| what changed? | NodeMaterialObserver: matrix, material, geometry, lights | 1.3 / 2.4 | kernel stamps for the matrix; material, geometry, lights checked once per render by three's own code |
| node updates | NodeManager.updateForRender, about 10 closures | 0 / 6.3 | kernel, if the graph's object uniforms are only world and normal matrix |
| bindings | UniformsGroup compares; one `writeBuffer` per changed range (2 per moved mesh) | 0 / 6.1 + about 13 in Chrome | A: into the page's copy; B: the kernel writes there itself, the copy lives in wasm memory |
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

59 cases of `webgpu-reads`, new ones for the pool (slots reused, disposal and nested renders in mid-frame, int and NaN bits, bundles,
compute, all of the section above), 10,000 random programs, mutants.

## Numbers (M1 Max, Chrome 159, r188, 10,000 draws, 3 pages, medians, ms)

| | frame | page's JavaScript | floor: same calls without three | JavaScript of that floor |
|---|---|---|---|---|
| static | 19.8 | 11.7 | 18.0 | 6.9 |
| moving | 37.2 | 38.8 | 28.7 | 27.0 |
| moving, small writes made one | | | **20.1** | **8.0** |
| unique materials | 20.6 | 20.3 | 17.4 | 1.9 |

| cut | static | moving | unique | sure? |
|---|---|---|---|---|
| A, shared pages | 0 | JavaScript −13 at most, frame 37 → about 26, then bound by the page | 0 | 75% |
| B, matrix to draw | JavaScript 12 → 8, frame unchanged | frame → 20–22 with A; without A the floor is 29 | JavaScript 20 → 8 at most, frame → 17–18 | 50% |
| B without its sort and cull half | JavaScript −4 | −12 of the page | −9 | 55% |
| under 17 ms at 10,000 draws | only with fewer draws (instancing, batching) | | | 90% |

B's ceiling is an upper bound: it takes the kernel's own work as free. Before any Rust: a JavaScript mock of B that replays records, on the Mac.
**B stops if the mock does not bring moving + A under 24 ms.**

**Upstream.** Open PR #35492 pools uniforms with dynamic offsets and changes layouts. If it lands, A is dropped for it at that merge; A touches two of three's files
in about 60 lines beside its own. B only needs "where is this object's block", which either answers.
