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
3. *Moved*: three would look at nothing else and refresh the object whole. So nothing else is written into three's notes here either; the records have notes of their own (material,
   geometry, lights, target, environment: `movedOnly` in `NodeMaterialObserver`), about what the object's block and bindings really show. If they and every stamp below hold, **publish**: the halves swap, and the changed ranges go out as three would send them (no pool: `updateBinding`;
   pool: the kernel copies them into the page before the next submit, in one call).

One thing of the refresh stays: three looks at an attribute once per render call, at the first object with it (`firstOfGeometry`).
Skipping three's node updates for a moved object is right only because their results are known: its uniforms are the two matrices and plain material values.

| stamp | holds while | cleared by |
|---|---|---|
| object: slot world version | nobody wrote the matrix | every setter and matrix pass of the seam |
| own notes of material and geometry: taken at the epoch | no user code ran since | the user epoch |
| builder state: refreshed by three at ( renderId, epoch ) | its once-a-render nodes and shared uniforms are current | the same |
| textures disposed (one count) | no texture was disposed since learning | `Textures` |
| **user epoch** (`record.js`) | three called no code that can be the user's | see below |

**The epoch moves** at every place where three may call user code inside a frame: `onBeforeRender` / `onAfterRender` that are not three's own; `onBeforeShadow` /
`onAfterShadow` (their lists are not drawn by three's own function: the list declines whole); the start and the end of every render; any once-a-render or once-a-frame node update that really ran (this covers nested renders and shadow maps); an object update of a node we do not know, or of a shared one that user code gave a callback of its own (`src/wasm/stockUpdate.js`);
making or rebuilding a render object; `texture.onUpdate`. It is meant to move too often. What follows then takes three's way until the stamps are made anew. Values that user code
changes are therefore read again; matrices it moves show in the version in any case.

**What declines** (three's code, whole; the record is forgotten and learned again at the next refresh): everything with an object update we do not know
(objects whose material has nodes of its own are another matter, see below); glass (`transmission`: its node writes per object); skinning, morphs, instancing, batching, sprites; velocity; bundles; `highPrecision`; shadow maps (their
material has a custom node, so three refreshes every object every time); matrices that user code holds, own accessors and Proxies that answer with another matrix;
NaN; objects without a slot; the first object of each builder state in each render.

**three's side stays readable.** While a record is ahead, `binding.values` and `binding.buffer` fill themselves when read, and so do the pool's words. The observer's
copy of the matrix is brought up to date when three takes over. The *shared* nodes `modelWorldMatrix` and `modelNormalMatrix`
show the object refreshed last, as in three: they are told before user code runs or three goes on (`recordShows`, `recordShown`). Seen from outside, two things differ: a raw `binding.buffer` array that user code kept from earlier; an accessor or
Proxy put on a *material*, which is read once per render and epoch, not once per moved object.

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

Switches (`__3RS.off`), all on: `recordNodes` (everything here), `recordNodesQuick`, `recordNodesShared` (states sync each other), `recordNodesGroups`, `recordNodesLoud` (objects with callbacks per object). Counters: `nodeCoverage`.
Checks: cases `nod*`, programs `randomNodes*`, `mutants.mjs --nodes`; `nodes-census.mjs` counts what three's examples ask for.

*Declines, whole*: no world matrix in the block (`highPrecision`), bundles, shadow maps (their list is not drawn by three's own function), NaN, matrices in user hands, objects without a slot, the first draw of a render object.
*Not the same as three*: an accessor on an object that a reference reads is called as often as in three, but a shared node read inside it may be one object behind; a 0 in the normal matrix may be a -0 in three.
