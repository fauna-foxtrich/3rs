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

**What declines** (three's code, whole; the record is forgotten and learned again at the next refresh): node materials with custom nodes and
everything with an object update we do not know; glass (`transmission`: its node writes per object); skinning, morphs, instancing, batching, sprites; velocity; bundles; `highPrecision`; shadow maps (their
material has a custom node, so three refreshes every object every time); matrices that user code holds, own accessors and Proxies that answer with another matrix;
NaN; objects without a slot; the first object of each builder state in each render.

**three's side stays readable.** While a record is ahead, `binding.values` and `binding.buffer` fill themselves when read, and so do the pool's words. The observer's
copy of the matrix is brought up to date when three takes over. Seen from outside, three things differ: the values of the *shared* nodes `modelWorldMatrix` and `modelNormalMatrix`
(three leaves the last refreshed object's numbers there, we the last one *three* refreshed); a raw `binding.buffer` array that user code kept from earlier; an accessor or
Proxy put on a *material*, which is read once per render and epoch, not once per moved object.
