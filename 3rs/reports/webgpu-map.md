# The WebGPU phase: a map (2026-12-23)

**Answer first.** Under WebGPURenderer trunk is slower than stock r187 today: 7 to 15% more CPU time in `render()` on 10,000 drawn
meshes. It is faster only where three skips the per-object work (static bundles, 13% less). Our submit, cull, bind, mv and shadow
organs never run there. The largest single gain for scenes of many materials is not ours to write: r188 already has it (30% less
CPU). So: stop the loss, move to r188, then cut cull, then "only the matrix changed", then "nothing changed".

Trunk 3aea1a0; stock 7e89746 (r187); upstream r188 (ef8cc6431) and dev (6f694ad36, 12-23). Measured unless marked **(read)**, meaning
I infer it from the source. Tools: `3rs/bench-webgpu/`. Rows: `3rs/reports/webgpu-data/`.

## 1. How a frame runs

`render()` → `_renderScene` (src/renderers/common/Renderer.js, 4240 lines, :1989). WebGPU and its WebGL2 fallback share everything but
the last two rows.

| phase | where (lines) | work per object, per render **(read)** |
|---|---|---|
| tree | `Scene.updateMatrixWorld` | our matrix organ on trunk |
| project | StandardDrawingPipeline (344) | visible, layers, frustum test, depth from matrixWorld, one push |
| sort | RenderList (475) | JS sort; close to free when already in order |
| objects | RenderObjects (263), ChainMap (122), RenderObject (1065) | 4 nested WeakMap lookups, clipping and geometry checks, a dynamic cache key |
| refresh | NodeMaterialObserver (1138) | world matrix against a clone, 16 numbers; material, geometry and lights once each per render |
| nodes | NodeManager (1219), NodeFrame (322) | if refreshed: 10 node updates for a standard material |
| bindings | Bindings (615), UniformsGroup (589) | if refreshed: 8 uniforms compared, one 160-byte `writeBuffer` |
| pipelines | Pipelines (514), backend `needsRenderUpdate` | about 30 state compares and a 3x3 determinant, changed or not |
| draw | WebGPUBackend (3339), WebGPUBindingUtils (656) | setBindGroup and drawIndexed; other state only on change |
| fallback draw | WebGLBackend (2878) | bufferSubData and bindBuffer per object |

- **Shadows.** ShadowNode (843) calls the whole `renderer.render( scene, shadow.camera )`, nested inside the first lit object. A shadow map
  costs one more project, sort and per-object pass. The matrix pass is not repeated.
- **Bundles.** A `BundleGroup` is recorded once. If static (the default) later frames skip its objects. If not, `needsRefresh` still walks
  each object. Neither culls its contents.
- **A moved mesh is refreshed whole.** 2 of its 8 uniforms depend on the matrix (normal matrix, world matrix); three redoes all 8.

## 2. Our organs here

Counters, 300 mixed objects with a shadow, 10 frames:

| organ | runs? |
|---|---|
| matrix | yes: 3169 passes handled, 0 declined |
| batched, skeleton, skinning | yes: 26 and 11 calls handled |
| animation, geometry, raycast | not renderer code, so unaffected **(read)**; skeleton above is the only part counted |
| cull, submit, shadow, mv, bind | **0 calls** |

**Trunk is slower than stock, for three reasons.**

1. *Handed-out matrices.* `object.matrixWorld` is read at 18 places in project, observer, model nodes and backend, for every object. After
   the first frame **every** mesh's matrix counts as held (300 of 300). From then on the matrix organ copies out and checks each one
   every frame: 45–48 ns per held matrix on hearth (seam.md). In a static scene, reading through `worldOfDraw()`, which does not hand
   the matrix out, takes the tree phase from 0.69 ms to 0.00.
2. *Accessors.* `visible`, `layers`, `frustumCulled`, `geometry` and `material` are getters on trunk. Project costs 4.7 ms against 2.6.
3. *Bytes.* A small WebGPU app is 253.6 kB min+gz against 213.4. That includes the cull, submit and shadow kernels, which never run.

**cull.js's comparison of held matrices does not run for nothing here.** Its only caller is WebGLRenderer. What runs is the matrix
organ's copy-out (reason 1). `fix/held-matrix` (0f5754d) repairs the WebGL submit path and does not touch this.

A probe with reasons 1 and 2 removed (`probe-reads.patch`; 18 matrix reads, 8 lines of flag reads) produces an identical command
stream. It removes 26 of the 37 million extra instructions in the static scene, and time comes back to stock within noise (1.02,
range 0.89–1.09, 3 rounds). In the moving scene it removes 37 of 59 million.

## 3. Measurements

CPU ms per frame in `render()`, 10,000 visible meshes, `MeshStandardMaterial`, one light. hearth (i3-10100F, load 4 to 12, nice 15),
Chrome 156, **stub device**, unbundled. Best of 4 fresh pages, each page the 20th percentile of 40 frames. The phase rows are the median of
the better half of the pages; the last six come from a second run that cuts three's loop into one loop per phase, so columns do not
add up exactly.

| phase | static stock | static trunk | moving stock | moving trunk | unique stock | unique trunk | unique r188 |
|---|---|---|---|---|---|---|---|
| **render()** | **17.3** | **20.0** | **48.4** | **55.1** | **42.6** | **45.4** | **29.9** |
| tree | 1.1 | 0.7 | 1.0 | 1.0 | 1.5 | 0.7 | 1.5 |
| project | 2.7 | 4.8 | 2.9 | 5.1 | 3.3 | 5.2 | 3.3 |
| sort | 0.1 | 0.1 | 2.4 | 2.4 | 0.1 | 0.2 | 0.1 |
| objects | 3.6 | 4.0 | 4.5 | 5.2 | 4.5 | 5.1 | 4.3 |
| refresh | 3.0 | 2.7 | 4.1 | 5.6 | 25.7 | 27.9 | 12.8 |
| geometry, nodes | 0.1 | 0.1 | 13.3 | 14.8 | 0.1 | 0.1 | 0.1 |
| bindings | 0 | 0 | 14.1 | 14.7 | 0 | 0 | 0 |
| pipelines | 3.6 | 3.6 | 4.9 | 5.3 | 3.5 | 4.0 | 4.0 |
| draw (JS only) | 2.1 | 1.9 | 2.7 | 2.7 | 2.3 | 2.3 | 2.3 |

Paired ratios, trunk to stock (median, range): static 1.16 (0.88–1.18), moving 1.13 (1.08–1.33), unique 1.07 (1.06–1.08). The static range
crosses 1 because the box was shared. Instruction counts do not depend on load and settle the direction (stable to about 1%):

| Minstructions/frame | stock | trunk | probe | r188 | r188 + PR 35492 |
|---|---|---|---|---|---|
| static | 105 | 143 (1.35) | 117 | 109 | 109 |
| moving | 320 | 378 (1.18) | 342 | 303 | 284 |
| unique | 368 | 406 (1.10) | 380 | **203** | 205 |
| static + shadow | 276 | 358 (1.30) | – | – | – |
| static bundle | 17 | 8.7 (0.51) | – | – | – |

Instructions overstate the time lost: 35% more instructions cost about 15% more time. Other times, 3 rounds: static + shadow 47.9 stock,
52.4 trunk, of which the shadow pass is 29.3 and 31.8. Static bundle 2.3 and 2.0. **A static bundle takes the frame from 17 ms to 2; no
organ below comes near that.** Its price is that nothing in it is culled, sorted or updated.

**What the stub hides.** Dawn's client (argument checks, serialising, the copy in `writeBuffer`), the GPU process, the driver, the GPU.
On SwiftShader, same page (box loaded 12 to 18, so only the shape counts), draw rises from about 2 to 7–8 ms and bindings for moving
meshes from about 14 to 37: roughly 2 µs per `writeBuffer`. On the Mac under WebGL, multi 10k was bound by the GPU process, not the page
(wasm-uploads.md). If that holds here, saving JS will not raise the frame rate until the number of commands falls.

**For the Mac, not run.** `run.mjs --device real` is muted; its header has the form inside `.3rs-mac.lock`. By hand:
`page.html?tree=/@t/trunk/&kind=same&n=10000&moved=1&device=real`. `--perf` is Linux only.

## 4. Upstream: r187 → r188 → dev

Lines added/removed. In all, r187→r188 touches 114 files of this renderer and its nodes, +5126 −3181.

| file | r187→r188 | r188→dev | what |
|---|---|---|---|
| StandardDrawingPipeline, RenderList, RenderObjects, ChainMap | 1/1 | 0 | stable |
| Renderer | 397/220 | 49/16 | compile, timing, dispose; the loop hardly moves |
| NodeMaterialObserver | 108/86 | 0 | #35945: the saving in `unique` |
| UniformsGroup, Bindings | 58/15 | Bindings 49/29 | #35440, cheaper uniform updates |
| NodeManager, ShadowNode | 106/346 | 0 | logic moved out |
| WebGPUBackend, WebGLBackend | 154/112 | 0 | various |

**Direction.** Per-object JS is being trimmed, and the binding layer is about to be replaced. Open PR #35492 (mrdoob) pools per-object uniform
buffers behind dynamic offsets: his M5 numbers are 18.6 → 14.2 ms per frame for 10,000 moving cubes, and 20,006 buffers → 9. It did not make
r188. sunag says he is writing a class to manage bindings, as `DrawingPipeline` does for drawing. For GPU-driven work upstream already
ships `MeshletDrawingPipeline` (5571 lines) and `VisibilityBufferDrawingPipeline` (954) as addons.

**Would we port code about to be replaced?** For project, sort and the loop: no. For the observer, NodeManager and ShadowNode: yes, they
already changed; go to r188 first. For uniform buffers and bind groups: probably (75% within two releases). Do not port those.

## 5. Proposal

Gains are CPU in `render()` on hearth with the stub, against **stock**. They overlap; do not add them.

| # | cut | static | moving | unique | evidence | confidence |
|---|---|---|---|---|---|---|
| 0 | Read matrices with `worldOfDraw`, flags without getters; leave WebGL-only kernels out of WebGPU builds | back to 1.0 | 1.05 | 1.03 | probe, instructions | 85% |
| 1 | Take r188 | 0 | −4% | **−30%** | measured | 90% |
| 2 | Cull and sort kernel behind `renderer.drawingPipeline` | −10% | −8% | −8% | phases; the kernel took 9.2 → 1.8 ms under WebGL (cull.md) | 70% |
| 3 | Only the matrix changed: 2 uniforms, not 8 | 0 | **−30%** | same if moving | measured ceiling: 25.2 → 10.4 ms | 65% |
| 4 | Nothing changed: skip objects, refresh, pipelines from slab stamps | **−35%** | −15% | −15% | phases, 10 ms of 17 less a guess at the checks | 45% |
| 5 | Uniform pool filled from wasm | 0 | −12% more, more on a real device | same | ceiling 10.4 → 4.1 ms; on SwiftShader 21 → 6 | 50% |
| 6 | Opt-in native path (below) | up to −85% | unknown | needs grouping by pipeline | the static bundle | 30% |

Cuts 2 and 4 serve the shadow pass as well, 60% of the shadowed frame. Together 0 to 4 might bring static to 0.5 of stock and moving to 0.45
(my arithmetic from the table, 50%). Cut 2 can use upstream's own seam: a subclass of `StandardDrawingPipeline`, though three calls it
experimental. Cut 3 needs a proof per node graph that the other uniforms cannot see the matrix; any custom `onObjectUpdate` declines.
Cut 4 is the hard one: material properties are plain fields without versions, so the material must still be checked once per render.
Cut 5 waits for upstream's binding class, then plugs into it.

**A native design and exact equality.**

| idea | command stream | resolved draws | pixels |
|---|---|---|---|
| cuts 0, 2, 3, 4 | same | same | same |
| pool with dynamic offsets | differs | same | same |
| render bundles made by us | differs | same, if invalidated correctly | same |
| indirect draws, arguments written by the CPU | differs | same | same |
| one storage buffer of matrices | differs | shader and layout differ | should be the same |
| GPU culling | differs | not visible to a stub | same, except f32 against f64 at the frustum's edge |

Matrices can go from wasm memory to one buffer in one `writeBuffer`: the kernel holds f64, so it needs an f32 copy. GPU culling breaks more than
pixels: `onBeforeRender` of culled objects, `info` counts and transparent order. It belongs in an opt-in class, or upstream.

**Testing equality.** Three levels:

1. **Command stream** (works now, `compare.mjs`): a recording device logs every call and its arguments, objects named by kind and creation
   order, data hashed. Stock and trunk are identical on 6 scenes, the largest with shadows at 19,515 calls. A change of one unit in the last
   place of a uniform is caught. Stock against r188 differs at call 6, so compare only within one version.
2. **Resolved draws** (to be written, before cut 5): replay the log and compare each draw's pipeline, shader, vertex, index and uniform bytes.
   All `queue.writeBuffer` calls land before the submit, so a draw sees the last write, not the one before it in the log.
3. **Pixels** on SwiftShader into our own texture. Presenting a canvas there kills the GPU process, on every tree.

For the fallback use the existing GL comparison with `forceWebGL` **(not tried)**. Every cut also needs a counter showing that its fast path ran.

## 6. Risks, and what would show them early

| risk | early sign | when to look |
|---|---|---|
| The frame is bound by Dawn or the GPU process, not JS | On the Mac, cut 0 or stock + PR 35492 changes `render()` but not rAF-to-rAF; GPU process near 100% | **before cut 2**, about ten minutes of Mac time |
| Upstream lands its binding class or pool | A merge touching Bindings.js or UniformsGroup.js | each release; before cuts 3 and 5 |
| Cut 4's checks cost what they save (as S9's did) | Prototype in JS: under 4 ms saved of 10 | first two days of cut 4 |
| Users' node materials decline cut 3 | Count declines over three's `webgpu_*` examples; above half is bad | before writing any Rust |
| `drawingPipeline` changes, or a user sets their own | Class or signature moves in dev | each release |
| Nested renders during a shadow pass corrupt kernel state | The zoo + shadow stream differs | every commit of cuts 2 to 4 |

**The biggest doubt** is the first row. Everything here measures the page's JavaScript on a slow desktop CPU with no device behind it.
