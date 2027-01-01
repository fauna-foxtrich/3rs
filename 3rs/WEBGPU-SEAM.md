# The WebGPU seam: draw records

What the kernel owns of `WebGPURenderer` below `Renderer._renderObjects( list )`: from "this object's matrix" to "draw it as last time".
Plan and numbers: `reports/webgpu-plan.md`. Glue: `src/wasm/record.js`; kernel: `3rs/kernel/src/record.rs`. Switch: `off: [ 'record' ]`.
Counters: `coverage` in `record.js`: `handled` (turns answered by the kernel; `same` and `moved` apart) and `declined` (three did it, also when the object had moved and something else had changed too).
Checks: `node 3rs/test/webgpu-reads/run.mjs [--webgl2] [--pool] [--random N]` (cases `rec*`, programs `randomRecord*`), `mutants.mjs --record`. WebGPURenderer's WebGL 2 backend has the records too; `WebGLRenderer` has not.

**A record belongs to one render object**, three's own unit (object, material, render context, lights, pass), not to one Object3D: an object has another in every
context and pass. It names the object's slot. It is made by *learning*: three refreshes the object whole, by its own code, and right after that the
record takes over what three wrote. So a record never knows more than three did.

| in the record (wasm memory) | meaning | written by |
|---|---|---|
| slot, `version` | the slot's world version whose 16 numbers the uniform block shows | learn, publish |
| two halves of 25 f64, and which is current | world and normal matrix *as three compares them* (`UniformsGroup.values`), and the next ones | learn; kernel |
| `result`, for world version `rversion` | same / moved / ask three | kernel, ahead of the turn |
| `parts`, 28 f32, front face | which of the two uniforms differ, their bytes, sign of the determinant | kernel |
| `dst` | where the block lies in the uniform pool, if it is there | learn |

**One frame.** At the top of `_renderObjects` one kernel call runs the records that this list drew last time. It reads world matrices from the slab, compares them as three
does (`===`: -0 is 0, NaN is never the same) and computes the next numbers *beside* the current ones. Nothing is visible yet. At its turn an object is asked in JavaScript:

1. *Is the result still right?* The slot's world version is `rversion`, and `object.matrixWorld`, asked by its public name, is the seam's matrix and not handed
   out. If only the version moved, the kernel runs this one record again. Otherwise three.
2. *Same*: three's own observer goes on behind its comparison of the matrix, with its own notes, and decides as ever.
3. *Moved*, or *same* and three's notes say that something has changed: three would refresh the object whole. Of a moved one it looks at nothing else, so nothing else is written into three's notes here either; the records have notes of their own (material: "Values of materials" below;
   geometry, lights, target, environment: `movedOnly` in `NodeMaterialObserver`), about what the object's block and bindings really show. If they and every stamp below hold, **publish**: the halves swap, and the changed ranges go out as three would send them (no pool: `updateBinding`;
   pool: the kernel copies them into the page before the next submit, in one call).

One thing of the refresh stays: three looks at an attribute once per render call, at the first object with it (`firstOfGeometry`).
Skipping three's node updates for a moved object is right only because their results are known: its uniforms are the two matrices and plain material values.

| stamp | holds while | cleared by |
|---|---|---|
| object: slot world version | nobody wrote the matrix | every setter and matrix pass of the seam |
| own notes of geometry, row of the material (or a note of it): taken at the epoch | no user code ran since | the user epoch |
| builder state: refreshed by three at ( renderId, epoch ) | its once-a-render nodes and shared uniforms are current | the same |
| textures disposed (one count) | no texture was disposed since learning | `Textures` |
| **user epoch** (`record.js`) | three called no code that can be the user's | see below |

**The epoch moves** at every place where three may call user code inside a frame: `onBeforeRender` / `onAfterRender` that are not three's own; `onBeforeShadow` /
`onAfterShadow` likewise; the start and the end of every render; any once-a-render or once-a-frame node update that really ran (this covers nested renders and shadow maps); an object update of a node we do not know, or of a shared one that user code gave a callback of its own (`src/wasm/stockUpdate.js`);
making or rebuilding a render object; `texture.onUpdate`. It is meant to move too often. What follows then takes three's way until the stamps are made anew. Values that user code
changes are therefore read again; matrices it moves show in the version in any case.

**What declines** (three's code, whole; the record is forgotten and learned again at the next refresh): everything with an object update we do not know (materials with nodes of their own: "Node materials" below); glass (`transmission`: its node writes per object); velocity; bundles; `highPrecision`; an override material that is lent numbers or maps of the object's own
(`alphaTest`, `alphaMap`, displacement: `LENT`); what "Parts" below says; matrices that user code holds, own accessors and Proxies that answer with another matrix;
NaN; objects without a slot; the first object of each builder state in each render.

**three's side stays readable.** While a record is ahead, `binding.values` and `binding.buffer` fill themselves when read, and so do the pool's words. The observer's
copy of the matrix is brought up to date when three takes over. The *shared* nodes `modelWorldMatrix` and `modelNormalMatrix`
show the object refreshed last, as in three: they are told before user code runs or three goes on (`recordShows`, `recordShown`). Seen from outside, two things differ: a raw `binding.buffer` array that user code kept from earlier; an accessor or
Proxy put on a *material*, which is read once per render, epoch and builder state, not once per moved object.

## Node materials

Glue: `src/wasm/recordNodes.js`; the kernel's part is the same record. Three refreshes an object whose material has nodes of its own (`hasNode`) whole at every draw and keeps no notes of it.
So there is nothing to watch: whatever is not the kernel's is still done by three's own functions, at every draw, in three's order. The kernel answers for the world and the normal
matrix (computed, compared, as bytes) and for the front face.

| way | when | what three's code still does |
|---|---|---|
| `NODES` | the record is known and the seam holds the matrix | `updateBefore`, attributes, every node update but the normal matrix, every binding; in the object's block all but the two matrices (`UniformsGroup.update` -> `nodesBlock`) |
| `QUICK` | besides: no user callback per object, and the updates that this builder state makes once a render have run in this render at this epoch, for it or for a state with the same ones (`syncOf`), and its shared uniforms are written | the object's own updates (references to materials and objects, texture matrices, other objects' matrices), then every other uniform of the block by `updateByType`, and a look at each texture |
| `QUICK`, `groups` | the object has buffers, arrays, storage or video textures of its own | as `QUICK`; its own bind groups by `Bindings._update` |

*Uniform values that user code sets* are read at each draw, as in three, so it does not matter when they are set. *Callbacks* run in three's own loop. After them, before the matrices are
written, `holds()` asks again: same turn, same world version, matrix not handed out or replaced, and the two shared nodes still show what the kernel said (a callback may write into them, or a render inside it
leave another object in the node frame). If not, the turn is given back and three writes the bindings from the nodes, which show what they would in three.
*Learning* asks that the block's normal matrix belongs to its world matrix: a callback between the two may have moved the object.

*Quiet* updates (`quiet()`): references (`ReferenceNode`, `ReferenceBaseNode`, `MaterialReferenceNode`, `UserDataNode`, `RendererReferenceNode`), `Object3DNode`, `ModelNode`, and shared nodes marked by `stockUpdate()`; exactly these classes, with their own
functions. All others count as the user's: `NODES`, and the epoch moves. That includes three's skinning, morph, velocity and instancing updates.

Switches (`__3RS.off`), all on: `record-nodes` (everything here), `record-nodes-quick`, `record-nodes-shared` (states sync each other), `record-nodes-groups`, `record-nodes-loud` (objects with callbacks per object). Counters: `nodeCoverage`.
Checks: cases `nod*`, programs `randomNodes*`, `mutants.mjs --nodes`; `nodes-census.mjs` counts what three's examples ask for.

*Declines, whole*: no world matrix in the block (`highPrecision`), bundles, NaN, matrices in user hands, objects without a slot, the first draw of a render object.
*Beside "Parts" below*: a shadow material always takes the shadow turn, never this one. Skins, morphs, instances and batches with user nodes get `NODES`, never `QUICK`; the assist only while they have no record.
*Not the same as three*: an accessor on an object that a reference reads is called as often as in three, but a shared node read inside it may be one object behind; a 0 in the normal matrix may be a -0 in three.

## Values of materials

Glue: `src/wasm/recordValues.js`; kernel: `compare` and `put_values` in `record.rs`. Switch: `off: [ 'record-materials' ]`. Counters: `partCoverage.materials` (refreshes answered with the material's row), `partCoverage.values`
(of these, with values that had changed), `valueCoverage` (rows read, odd ones, compared at the turn). Cases `val*`, programs `randomValues*` (`run.mjs --values`: only those), floors `valueFloor`, `mutants.mjs --values`.

What three would *write* when it refreshes an object of a plain material is now the kernel's: its numbers, colors, vectors and texture matrices, beside the world and normal matrix. *Whether* three would refresh it is decided as before, by three's own notes
for an object that has not moved (so blocks that go stale in three go stale here).

| in wasm memory | one for | |
|---|---|---|
| row: a number, then the values as f64 | material and builder state | read from JavaScript once per user epoch, only the properties this state shows. The number is another one whenever a value is (told apart by `Object.is`) |
| layout: length and offset of each uniform | builder states with the same ones | never given back |
| `Values`: two halves of f64, which uniforms differ, which are due in the page, which `binding.values` lacks | record | compared with the row as `!==` does; if one number of a uniform differs all of it is taken, as in `UniformsGroup.update*` |

- *One call.* At the top of a list the rows that it needed the last time are read, then `record_run` compares matrices and values. A row read again in the middle of a list (the epoch moved) has the kernel asked once more at the turn, if a value is another.
  In practice each row is read twice a render: at the top, and again at its first object, since the once-a-render updates of the list's first object move the epoch. The comparison is still made once.
- *Publishing* is that of the matrices: the halves swap, `record_put` writes into the pool's page before the submit. Without the pool, or if user code has the block's buffer, the changed uniforms are copied into `binding.buffer` in JavaScript, one range each.
- *What is not in the row* but would show in a refresh has a count of its own (`structure`): textures of the material and their versions, `wireframe`, and for states with an environment `envMap`, `envMapIntensity`, `envMapRotation`. If it moved: three, whole.
- `texture.matrix` is computed beside it, and brought up to date (`updateMatrix()`) only where three would do so: at the turn of an object it would refresh.
- *Lent values*: a material that ever was an override material and shows `alphaTest`, `alphaMap` or displacement is three's (`wasLent`), also where it is drawn for itself: three leaves the last object's values in it.

*Declines* (three's refresh, and the old way: notes of the material, "has nothing of it changed?"): NaN; what is not a number, a `Color`, a `Vector2` or a texture's matrix; an `updateMatrix()` of the user's; an accessor that throws; more than 64 uniforms; a uniform of the block that we
do not know. And all that declines above: the first objects of each builder state in every render, skins, morphs, batches, transmission, materials with an `envMap` of their own, bundles.
*Not here*: materials with nodes of their own (`QUICK` reads their references at each draw, as three), shadow maps (`recordScalars` compares the one or two lent numbers in JavaScript), environment values.

Still JavaScript for each material: three's own look at some forty properties, once a render, for objects that have not moved. Its notes cover properties that no uniform shows, and when it notices a change decides which stale blocks are refreshed: it cannot be left out.

## Parts: what is drawn otherwise than a plain mesh in a plain pass

A switch each, all on by default: `off: [ 'record-shadow' ]`, `'record-instances'`, `'record-skins'` (skins and morphs), `'record-sprites'`. `off: [ 'record' ]` ends them all, and "Values of materials". Counters: `partCoverage` in `record.js`.
Cases `kind*`, programs `randomKinds*` (`test/webgpu-reads/kinds.mjs`), `mutants.mjs --kinds [--short]`.

**Shadow maps: a record, as in a plain pass.** The shadow material has a node of three's own (black), so three refreshes every object in every shadow map, moved or not. `NodeMaterialObserver.shadowTurn` answers instead, for SAME and for MOVED.
The material is shared, and `Renderer.renderObject` lends it numbers of each object's own material; so no notes: every number in the block is compared at every turn (`recordScalars`). What is left of three's refresh is the look at the attributes.
The list is known because three's own function for shadow objects says so (`shadowFunction` in `ShadowBaseNode`); own `onBeforeShadow` / `onAfterShadow` move the epoch. The first object of each shadow map goes to three.
Declines: a texture or a value of the user's in the block (`map` with `alphaTest`, displacement maps, `castShadowPositionNode` with a uniform), skins, morphs, batches (these get the assist).

**InstancedMesh and sprites: the plain record**, with one more note: which instance attributes and which versions, or the sprite's center. The attributes are looked at at every turn, since another object's look does not cover them.
Declines: instance data in a uniform or storage buffer, a morph texture, dynamic usage in a plain pass (three refreshes those every time: assist).

**Skins, morphs, batches, dynamic instances: the assist.** three refreshes them whole at every draw for what else they bring, and goes on doing so. Only two answers come from the kernel, from the same call at the top of the list: "has the world matrix changed",
with its numbers (`assistWorld`, in `UniformsGroup.updateMatrix4`), and the normal matrix (`assistNormal`, in `modelNormalMatrix`), and with them the front face. It is a record of its own (`renderObject._assist`) and depends on no epoch: each number is checked where it is used
(slot version, the uniform shows the object's own matrix). After the refresh the halves swap if three used both; if not, the record is learned from the block, unless the object moved meanwhile. The rest stays JavaScript:
`bindMatrix` and its inverse, influences, a batch's draw list in a nested render.

**Bone matrices are not computed twice.** WebGPURenderer calls `Skeleton.update` once per frame and skeleton, and that is the anim organ's (`skeletonUpdate`); `kindSkinned` asserts it. The bone texture's upload is three's.

## Its own module

The records and the pipeline states are `webgpu.wasm` (3.6 kB, feature `webgpu` in `3rs/kernel`, window 4 of the memory map), instantiated at the first render list. In the core module every page with
`WebGLRenderer` carried them: + 2,239 B min+gzip against a limit of 2,048, now + 814 B. New kernel code that only WebGPURenderer calls belongs there (`kernel` of `record.js`), what the walk needs in `cull.rs`.
A fetched module is not there for the first lists: they are three's, whole (`run.mjs --late N`).

## The state of a pipeline (organ `pipestate`)

three asks for every object it draws whether some forty values are still those its pipeline was made for. 27 belong to the material, four to the render context. Now
`src/wasm/pipestate.js` reads them once per user epoch into a row (480 bytes per material); the kernel (`state_put`) compares the row with what it held, as `!==` does, and gives a new
content a number that no other row ever had. An object keeps the numbers from the last time three's own code looked. Same numbers, same front face, geometry version and clipping
key (and topology and strip format, if it is not a mesh): nothing has changed. That is the only answer given; for all else `needsRenderUpdate` runs as it is and keeps its own notes, so the two never disagree.

- It holds inside lists in which every call of user code moves the epoch (`listKnown`). Elsewhere, and for values that are neither number, boolean, null nor undefined: three's.
- three writes `side` (double pass) and the override material itself, without the epoch: `materialWritten` marks the row there. A new place that does so needs the call too.
- Seen from outside: an accessor on a material field is read once per material and epoch, not once per object.
- Switch: `__3RS.off: ['pipestate']`; counters `pipeCoverage`. With `record` off it is off too. WebGL2 backend: three has no such check there.
- three/tsl can be the first thing a page loads: nothing under `src/nodes` may import `record.js` where the node classes are made (`answers` in `stockUpdate.js`). The unit tests find it.
- Checks: `run.mjs` (cases `pipe…`, floors `pipeFloor`, random programs `randomPipe`), `mutants.mjs --pipestate`, `pixels.mjs`.

## Many lights (organ `lights`)

Glue: `src/wasm/lights.js`; the grid: `src/wasm/lightgrid.js` (plain JavaScript, no kernel: 0.3 ms for 256 lights, 1.1 to 1.6 ms for 1024). Switch: `off: [ 'lights' ]`. Numbers: `__3RS.lights = { on: 16, off: 10 }`. Counters: `coverage` in `lights.js`, also at
`__3RS.lightStats`: `handled` / `declined` (renders with more than `off` lights), `reasons`, `materials` (draws in clustered renders that took three's node), `full` (materials that left no room for the buffer).
Checks: `test/webgpu-lights/`: `grid.mjs` (Node, no GPU), `run.mjs [--real]` (pixels against stock), `mutants.mjs`. Timings: `bench-lights/run.mjs`.

three's shader writes out every light and computes all of them at every fragment. With enough *plain* point and spot lights in a render, those lights lie in one storage buffer, and the shader loops over the lists of the fragment's cell. What is left out is exactly 0 in three.
The lights that reach everywhere come first in the buffer and are computed without a question, as three does; then those of the cell, each after a test of its range. View positions are three's, so sums differ in the last bit at most.

*How many are enough*: a light counts 1, one that reaches everywhere two thirds; the grid begins at 16 and ends at 10. So 16 near lights, or 24 without a range. "Everywhere" is here: no range, or a range of half the diagonal of the box around all plain lights. That does not ask the camera, so looking around switches nothing, and lights that only move together and apart never switch it off.
 Not three's addon `ClusteredLighting`: that one drops lights above 64 in a cell, takes the picture's height rounded up to whole tiles for the height, and expects a symmetric projection with near > 0.

**A light cannot be lost**, by construction:

- *The cell comes from the view position, not from the pixel.* Viewport, size of the target, several cameras, depth encodings and `vertexNode` do not enter. The shader reads the projection's numbers from the same buffer as the lists, so both always speak of the same grid.
- *What the grid does not cover reads the list of all lights*: beside the picture, nearer than the grid. `camera.near` is only a hint. Beyond the lights' own depths the list is empty, because none reaches there.
- *Lists have any length.* A light in more than 256 cells goes into cells four times as large each way, one in more than half of those into a list for everywhere. So 256 entries per light always suffice.
- What is not understood (no range, NaN, a cone of 90 degrees or more, a penumbra outside 0..1) is everywhere or a full sphere.

**three's `LightsNode` stays.** `Lighting.getNode()`, render lists and callbacks show it. `choose()` runs when a render's lights are known and puts our node beside it (`_clustered`), one per call depth: a scene drawn inside its own render must not write over a buffer that is not submitted yet.
`clusteredFor()` picks per draw. Lights with a shadow, `map`, `colorNode` or another light node are computed by three's nodes, in the same shader. Plain lights without a range are in the list for everywhere. Plain lights that come, go, or change range compile nothing any more.

| three's way | why |
|---|---|
| the whole render: `few` | not enough plain lights, see above |
| `lighting` | `renderer.lighting` is a subclass, or patched |
| `backend`, `limits` | the WebGL 2 backend; compatibility mode; a device with too few or too small storage buffers |
| `array camera`, `projection`, `scene` | each sub-camera has a view space of its own; a skewed matrix; a root that is neither Scene nor Group |
| a draw: materials | other lighting models than Lambert, Phong, Standard, Physical. Toon uses `fwidth` per light, volumes and shadow materials want the light itself, the user's may. Also materials with their own `lightsNode`, and unlit ones |
| a draw: `full` | the material's own storage buffers fill the fragment stage of this device (8, unless the application asked for more). `crowded()` counts the bindings of the finished shader, before a pipeline is made; the material is tried again when its version changes. No other limit comes nearer with our node than with three's: it adds no texture, sampler, uniform buffer, varying or bind group |
| a draw: static bundles | they keep what they were recorded with |

*Derivatives.* In a loop whose lists differ from pixel to pixel, implicit derivatives mean nothing. What lighting models fetch at their first light (normal, specular map) is therefore built before the loop; `run.mjs` reads every shader for samples and derivatives inside it.

*Crossing the threshold* builds the lit materials anew, as one light more does in three. Both sets of render objects are kept, so the second crossing and all later ones build nothing (three builds anew each time), and there are at most twice as many as in three. 54 crossings: cases `crossings`, `crossingsUneven`.
*The import comes last in `Renderer.js`*: earlier, three's shared nodes were made in another order and its own shaders got another text (`webgpu-reads/run.mjs` notices).

## What of the per-object path is still JavaScript

With both organs on (`project`: the lists; `record`: the matrices), in the order in which three gets there. Taken from the source with `3rs/graph touch`. *Can go*: data and rules
that could live in the kernel. *Stays*: it calls WebGPU, calls user code, or hands out JavaScript objects.

| function | what it still does for each object | |
|---|---|---|
| `project.js` `check`, `fill`; `RenderList.pushItem` | asks `visible`, `layers`, `renderOrder`, `geometry`, `material` by their public names; writes one render item (nine fields) | *stays* while `scene.onBeforeRender`, sort functions and `renderObject` functions may see the items. The kernel has the same rows: a list nobody else sees could be drawn from them, the items made when asked for |
| `Renderer._renderObjects`, `renderObject` | the loop; `onBeforeRender` / `onAfterRender`; the override material; two draws for a double side | the hooks *stay*, and so does looking whether there is one: they are plain properties, set at any time (the WebGL path looks at each object too). The rest of the loop *can go* for runs without any; the double draw is a rule the kernel's list knows (`FL_TWO_PASS`) |
| `RenderObjects.get` | finds the render object (guess: the one after the last), sets `camera`, looks at versions, clipping and `needsGeometryUpdate` | the lookup *can go*: record address in the list row, by (slot, material, context, lights, pass). Versions first need a place in wasm memory (below). Making one *stays* |
| `NodeManager.getNodeFrameForRender` | points the frame at the object, material, camera | *stays* for nodes with an update of their own; not needed for an object the kernel answers for |
| `NodeMaterialObserver.needsRefresh`, `equals` / `movedOnly` | once per render: material, geometry, lights against notes. Per object: some ten version compares | the compares *can go* once notes are numbers in wasm memory. **Moved**, for refreshes: the material's values ("Values of materials"). three's own notes read public fields of materials (colors, textures, plain numbers without setters): they *stay*, once per material. three's own notes go stale in ways that have to be kept: `recStale` in `record.mjs` |
| `NodeManager.updateBefore`, `updateForRender`, `updateAfter` | nothing for an object the kernel answers for; else every node's `update()` | custom nodes *stay* (callbacks). **Moved** for plain materials: `MaterialReferenceNode`, `textureMatrix`. The environment nodes *can go* the same way (the scene's values are in them). Skinning, morph and instancing nodes the same, one kind at a time; the shadow material's custom node is the largest group that declines today |
| `Bindings.updateForRender` | as above: only for objects three refreshes. Compares values, collects ranges, `updateBinding` | **moved** for the values of plain materials. For uniforms of the user's nodes reading each into the kernel is more JavaScript than comparing it. Textures, samplers and bind groups *stay*: WebGPU objects |
| `recordTurn`, `recordPublish` | is the result still right; swap; without the pool 16 to 28 floats copied into `binding.buffer` and one `writeBuffer` for each range | with the pool the copy is the kernel's already; the write *stays*, but is one per page. The pool is on by default since 2027-01-01 |
| `Geometries.updateForRender` | attribute versions, once per call and attribute | *stays*: uploads; it is not per object for objects the kernel answers for |
| `Pipelines.getForRender`, `needsRenderUpdate` | **moved: organ `pipestate`, below.** Left: five compares of numbers | reading the material's fields *stays*, once per material and epoch (`depthTest` and the like have no setters); so do the pipeline's cache key and its creation |
| `WebGPUBackend.draw`, `_draw` | draw range and counts; which of pipeline, bind groups, index and vertex buffers differ from what is set; `drawIndexed`; `info.update` | the calls *stay*: a kernel cannot call WebGPU without JavaScript. The decisions *can go* (a plan of commands as in `submit_plan` of the WebGL path, played by a small loop), once buffers and bind groups have numbers. Blend constant and stencil reference read the material: with its state number |

What nearly all of it waits for is the same: **materials and render objects as rows in wasm memory** (values, versions, pipeline state). Materials have three rows: what the lists and the WebGL path need (id and flags: `materialSpace` in `render.js`), the pipeline state (`pipestate.js`) and the uniform values (`recordValues.js`). Render objects have records, without their versions. Then find, compare, and plan become one kernel
pass over a list, and JavaScript keeps hooks, creation, uploads and the WebGPU calls. In order of what it unlocks: the record's address in the list's rows; the draw plan.

# The lists: projection and sort

What the kernel owns of `WebGPURenderer` above `_renderObjects( list )`: which objects are in a render list, in what order. Glue: `src/wasm/project.js` (its header has every
rule that differs from `WebGLRenderer`'s), on top of `cull.js`; kernel: `3rs/kernel/src/cull.rs` with `R_COMMON`. Hooks: `Renderer._renderScene`, `Renderer.compileAsync`.
JavaScript keeps the render items (three's shape, three's order of creation), lights, and every object the kernel cannot decide, in its place in the walk.
Checks: `node 3rs/test/webgpu-lists/run.mjs [--webgl2] [--random N] [--off part,...]` compares the lists item by item; `mutants.mjs` beside it; `webgpu-reads/pixels.mjs --lists` draws the same scenes.

| part | switch in `__3RS.off` | counter in `projectStats` | default | how |
|---|---|---|---|---|
| all of it | `project` | `coverage` | on | |
| `ClippingGroup` | `project-clip` | `clips` | on | the kernel walks it as a Group; the glue finds each row's clipping context by its position (`Clips`) |
| `LineLoop` | `project-loop` | `loops` | on | a position of three's (the error message); what is below it is walked |
| `BundleGroup` that must be recorded | `project-bundle` | `records` | on | a kernel run of its own over the bundle's part of the order, after the scene's list: no frustum test, no sort; its LODs are updated just before, by their own `update()` |
| `ArrayCamera` | `project-array` | `arrays` | on | seen by one of its frustums (`R_ARRAY`) |
| `compileAsync` | `project-compile` | `compiles` | on | the walk without the sort |
| `LOD.transition` | `project-lod` | none | on | `updateLods`: the band and its progress |

**Still three's, whole:** a drawing pipeline of the user's or with a method replaced; scenes of at most 24 nodes (`TINY`); scenes of which half or more is in bundles; LODs with an
`update()` of the user's; objects with accessors of their own over `visible`, `layers` or a Group's `renderOrder`. **In part:** a bundle in a bundle (three walks that subtree); sort functions of
the user's (the walk is the kernel's, the sort three's); from the first user code in the walk that may have changed something, the rest of it.
