# RENDER SEAM: how the render half of a frame shares memory

Draft for review, 2026-12-19. Branch `render-seam`, off trunk 9823f08. Written for the maintainer to adopt into
`SEAM.md`; nothing here is in force yet. Inputs: the Gemini review (quoted as "the review"), `reports/submit-spike.md`,
the cull, mv and shadow reports, r187 `src/renderers/**`, and one small measurement (§10). Claims that come from code
reading say so. Numbers not measured here are marked.

## 0. Decision in one page

The Object3D seam gave every node one slot and one memory scheme. The render half needs the same before submit is
ported, or the cull, shadow, mv and submit organs will each keep their own resource records and their own copy of the
draw list, as the transform organs did. Three tables, owned by the seam, are the whole render seam:

1. **Resource spaces.** Geometry and Material get slots in their own index spaces, built on the slab's existing column
   directory (one more allocator, not a second memory scheme). Slots carry a generation. Day-one columns are the few
   facts per resource that cull and submit read, not field mirrors.
2. **The DrawItem table.** One SoA table per three render list (and per shadow pass), written by cull and sort, read by
   shadow and submit. It is the only handoff between visibility and drawing. It replaces cull's `cullTake` /
   `cullValid` / `cullShared` and the spike's JS pack loop.
3. **The command buffer.** Rust plans a list into a u32 command stream and an f32 payload; a short JS loop replays it.
   Day-one opcodes are at the level of three's decisions (`STOCK`, `FAST`, `SYNC`), not of GL calls.

Where this differs from the review, and why:

| review proposal | verdict | reason |
|---|---|---|
| slot tables for Geometry / Attribute / Material / Texture / Camera / Light | **Geometry and Material now; the rest deferred** (§9) | Continuation draws touch no texture, light or attribute state (spike, 11 scenes). Cameras already have object slots; a per-pass view block is enough. |
| u32 dirty versions per resource | **Stamp + epoch instead; versions stay JS-owned** | three's versions miss exactly what broke the spike: `setDrawRange`, `geometry.attributes.x = ...`, `setIndex`, and every material value (no `needsUpdate` needed). A version cannot gate them; a once-per-render sync can (§4). |
| SoA RenderList / DrawItem table | **Yes**, with two changes | One table per render-list object, not global (nested renders, §7); stock-built items get rows too, so the table is complete. |
| u32 opcode stream + payload arena + JS handle table + `OP_FALLBACK_JS` | **Yes** | `OP_FALLBACK_JS` is `STOCK`. The spike measured that encoding does not matter: fused one-word-per-draw and generic per-GL-call replay cost the same (17.3 vs 18.5 ms, 50k draws). So pick opcodes that make exactness easy to prove. |
| Rust render IR with a thin r187 WebGL emitter at the edge | **As a module boundary, yes; as a contract, not yet** | Inside Rust, keep "decide" (`submit/plan.rs`) apart from "encode" (`submit/gl.rs`). Do not freeze a backend-neutral IR before a second backend exists: nothing could falsify its design, and `SEAM.md` forbids changing the stream until the render path is fused. |
| hooks only at the top of stock functions | **Yes, in two forms** (§8) | Every user-code site the seam must watch has a function top to hook. Five in-body `worldOf` lines and the cull call site on trunk are grandfathered and listed. |

## 1. Rules

- **R1. Same machinery.** A resource space is a set of slab columns with its own slot counter. The directory,
  `Column.at/ptr`, `crate::col(id, i)`, growth, `generation` and OOM behaviour are the slab's. No organ keeps
  per-resource records of its own (cull's `mallocFor` geometry and material records move into the spaces).
- **R2. No mirror without a reader that stops reading the original.** mv found that a second copy of the world matrix
  made its phase slower, however fast the kernel was. A column is added only when the code that read the JS field
  now reads the column.
- **R3. Validity is (stamp, epoch).** Rust trusts a per-render fact only if it was synced at this render's stamp and no
  user code has run since (§4). Versions are used only by caches that outlive a render.
- **R4. Stock order, stock caches.** The replay visits items in stock's order and, at every command boundary, every
  cache three consults holds what stock would hold there (§6).
- **R5. User code runs in JS, in order, and ends the plan.** Rust never decides past a point where user code can run
  (§7).

## 2. Tables

### 2.1 Resource spaces (`src/wasm/slab.js`, seam-owned)

`slab.space( name )` returns `{ slotOf( owner ), addColumn( name, type, width ), gen( slot ) }`. The Object3D slab is
space `object`, unchanged. Each space has its own block count (1,024 slots per block; the object space keeps 4,096. Smaller blocks were adopted at S1, because whole 4,096-slot blocks held about 175 KB more than the exact-size records they replaced and used up the churn headroom), free list,
FinalizationRegistry and a `GEN` column. Columns of all spaces share the 64-entry directory (object space uses 4–6 today,
the two resource spaces 5 each). In resource spaces **slot 0 is never handed out**, so a zeroed column means "none",
the convention cull's record addresses already use.

**Geometry space** (per `BufferGeometry`, 80 bytes):

| column | type | content | written by | when | read by |
|---|---|---|---|---|---|
| `GEN` | u32 | generation | seam | `dispose` event, finalization | caches that outlive a render |
| `G_STAMP` | u32 | render stamp of the last sync | cull glue (sync) | first use in a render | every reader (validity) |
| `G_SPHERE` | f64×4 | `boundingSphere` centre, radius | cull glue (sync) | same | cull, shadow |
| `G_DRAW` | f64×4 | `drawRange.start`, `drawRange.count`, `index.count` or −1, `position.count` or −1 (f64: `count` defaults to `Infinity`) | cull glue (sync) | same | submit (draw parameters) |
| `G_FLAGS` | u32 | index type (2 bits: none/u8/u16/u32), 4-wide `color`, `tangent`, any morph attribute, `groups.length > 0`, `isInstancedBufferGeometry` | cull glue (sync) | same | cull, submit (eligibility, the two program facts) |
| `G_SHAPE` | u32 | bumped when the sync sees a different attribute object, data object or index than last time | cull glue (sync) | same | submit (run rule "geometry changed"), deferred VAO cache |

**Material space** (per `Material`, 16 bytes day one; cull's 16-byte record moves here):

| column | type | content | written by | when | read by |
|---|---|---|---|---|---|
| `GEN` | u32 | generation | seam | `dispose`, finalization | caches |
| `M_STAMP` | u32 | render stamp of the last sync | cull glue (sync) | first use in a render | every reader |
| `M_ID` | u32 | `material.id` | slot allocation | once | sort |
| `M_FLAGS` | u32 | `visible`, `transparent === true`, `transmission > 0`, `side` (2 bits), `forceSinglePass`, `wireframe`, `allowOverride`, own `onBeforeRender`, class (4 bits: Basic, Lambert, Phong, Standard, Physical, Toon, Depth, Distance, Shader, RawShader, Node, other), `uniformsGroups`, non-default `onBeforeCompile` / `customProgramCacheKey`, `vertexColors`, `normalMap \|\| anisotropy > 0`, clipping planes, `alphaToCoverage`, shadow-depth facts (`shadowSide`, "needs a depth variant" per `getDepthMaterial`) | cull glue (sync) | first use in a render | cull (lists), submit (eligibility, run rule) |

A packed render-state block (blending ×10, depth ×3, stencil ×8, polygon offset ×3) and uniform values are **not** day
one (§9).

### 2.2 Object column `render` (object space, 32 bytes; fuses cull's `cull` column)

| off | type | content | written by | read by |
|---|---|---|---|---|
| 0 | f64 | `renderOrder` | Object3D accessor | cull, sort |
| 8 | i32 | `layers.mask` | Layers view | cull, shadow, submit (stock re-tests layers at draw) |
| 12 | u32 | `object.id` | slot init | sort |
| 16 | u32 | geometry slot (0 none) | Mesh/Line/Points `geometry` accessor | cull, shadow, submit |
| 20 | u32 | material slot (0 none or array) | `material` accessor | same |
| 24 | u8 | cull flags (visible, frustumCulled, odd renderOrder, in an order, layers reassigned, stale world) | accessors, cull | cull |
| 25 | u8 | kind (none, Group, fast Mesh/Line/Points, stock) | order build | cull, shadow |
| 26 | u8 | `castShadow`, `receiveShadow` (shadow's two accessors move here) | accessors | shadow, submit (`receiveShadow` upload) |
| 27 | u8 | own hooks: `onBeforeRender`, `onAfterRender`, `onBeforeShadow`, `onAfterShadow`, `intersectsFrustum` | hook accessors, class check at construction | cull, shadow, submit (stage S6) |
| 28 | u32 | cull's AFF on trunk. The `modelViewMatrix` / `normalMatrix` handed-out bits went to the seam's spare meta byte (+15) at S4 | cull | cull |

Plus, at stage S4, column `mv` (f64×25: modelView 16, normal 9), written by Rust at each draw it plans, read by the
`modelViewMatrix` / `normalMatrix` accessors when user code asks (the `matrixWorld` mirror pattern, §7.3).

### 2.3 Per-plan blocks (scratch, rewritten every plan)

- **View block**: f64×16 `camera.matrixWorldInverse`, camera layers mask, flags (`isOrthographicCamera`, reversed
  depth). JS writes it once per plan (and again after a replan, because a hook may move the camera; stock reads
  `camera.matrixWorldInverse` at every draw).
- **Frame context** (Rust static, one per `render()` nesting depth): render stamp (a seam counter bumped at the top of
  every `render()`, global across renderers), the user epoch at sync time, the scene order pointer.

## 3. Slot lifecycle

- **Create**: lazily, on the first `geometry` / `material` assignment to a slab-backed object (cull does this today) or
  the first sync. A frozen resource gets no slot; its objects take the stock path (cull's rule).
- **Dispose** (`'dispose'` event): three frees GPU objects but the JS object stays usable and is re-uploaded on next
  use. So the slot is **kept** and `GEN` is bumped: every cache keyed by (slot, gen) misses, per-render facts are
  re-synced anyway.
- **Finalization**: a handle object held by the resource under a symbol is registered, as the slab does for Object3D;
  when it is collected the slot goes on the free list, `GEN` is bumped and the columns are zeroed.
- **Reuse**: free list first. Tables that live only within a render (DrawItem rows, object `render` column) store bare
  slots: every resource they name is strongly held by an object of that render. Anything kept across renders stores
  (slot, gen) and checks `GEN`.
- **Churn faster than GC** (cull hazard 8): allocation failure sends the object to the stock path, as now.

## 4. Versions, stamps and the user epoch

| three signal | what it means in r187 | render-seam rule |
|---|---|---|
| `BufferAttribute.version`, `InterleavedBuffer.version` | upload on next `attributes.update` | JS-owned. Uploads stay in three (`objects.update` in cull, `attributes.update( index )` in `bindingStates.setup`). A Rust organ that writes vertex data returns a dirty list; its glue sets `needsUpdate = true` / `addUpdateRange` in JS before the render reads them. This is the rule CONTRIBUTING says renderable-state writers wait for. |
| `Texture.version`, `Source.version` | upload at the next `setTexture*` | JS-owned; uploads happen only inside `STOCK`. |
| `Material.version` | program re-check at the next `setProgram` | JS-owned. A bump can only come from user code (epoch) or three's own double-sided / transmission paths, which are `STOCK` by eligibility. Rust does not need it until material switches move (§9). |
| none: material values, `drawRange`, attribute set, index, groups, morph attributes, hook methods, camera matrices | read live at each draw | **Per-render sync**: written once per distinct resource per render, in the pass that already touches it (cull's sync), stamped. Valid while `stamp == frame.stamp && epoch == frame.epochAtSync`. |
| Object3D transforms | slab dirty bits | unchanged; handed-out world matrices compared before each plan (`CF_STALE`, as cull does). |

**User epoch**: one integer in the render seam's glue, bumped at every site where user code can run inside a render
(§7.1). A plan records the epoch it was built under; the replay compares after every `STOCK`.

## 5. The DrawItem table

One table per `WebGLRenderList` object (and one per shadow (light, viewport) pass), SoA inside. As built at S2
(`src/wasm/render.js` class `DrawItems`, `kernel/src/render.rs` struct `DrawItems`): a fixed 96-byte header block
(address stable for the table's life: cap, n, nk, stamp, epoch, depth, len[3], flags, then the 12 column addresses)
and one column block of 62 bytes per row, grown by doubling, shrunk when a 128-render window used under a quarter
of it; both `slab.mallocFor` the owner (the list, or the `LightShadow`).

**Rows are entries, not draw order** (changed at S2; the draft said "written in push order"). The cull kernel
writes one row per entry of its walk, in traversal order: items, and entries that are not items (list 3: a
position stock code decides, `FL_STOCKPOS`, or an invisible material). The glue appends a row for every item stock
code pushed (`FL_ESC`). Rows with list < 3 are exactly the lists' items; `PERM` is the order. When the table
is full the kernel returns with the order position it stopped at and the glue grows it and calls again, so the
table is sized by rows (what is visible), not by scene positions.

| column | type | content | written by |
|---|---|---|---|
| `OSLOT` | u32 | object slot (0xffffffff: an object without one) | cull kernel; cull glue for stock-built items |
| `OPOS` | u32 | position in the scene order (`orderOf( scene ).objs[ pos ]` is the JS object; 0xffffffff not known) | same |
| `GEO`, `MAT` | u32 | resource slots (0: resolve from the JS side array; always 0 on `FL_ESC` rows) | same |
| `GROUP` | i32 | index into `geometry.groups`, −1 none | same |
| `GS`, `GC` | u32 | a group's start and count, where `GROUP` ≥ 0 and `GEO` ≠ 0 (a plain Mesh, Line or Points): 2³²−1 is Infinity, 2³²−2 is what three draws (negative, a fraction, NaN) | same; read again by the submit organ's resync |
| `LF` | u8 | list in bits 0–1 (0 opaque, 1 transmissive, 2 transparent, 3 not an item) and flags: `ESC` (4: stock-built, its RenderItem is the list's JS side array at the same row), `TWO_PASS` (8: reserved, written from S5 when `M_FLAGS` gains `side`), `STOCKPOS` (16: a position stock code decides), `UPDATE` (32: first user of its geometry this render). One byte, not the draft's two columns: a second u8 read per item cost the cull glue measurably in Chrome (S2 report) | same |
| `GO`, `RO`, `Z` | f64 ×3 | groupOrder, renderOrder, z (sign already flipped for reversed depth) | same |
| `OID`, `VAR` | u32, u8 | `object.id`, `materialVariant` | same |
| `PERM` | u32 | rows in draw order: list 0 at [0, len0), list 1 next, list 2 after | kernel sort; the glue from the lists after a JS sort (a `sort` wrapper) or when unsorted; background's `unshift` (wrapper) inserts |

The header's `stamp` is the render stamp the table was built at (0: not valid), `flags` `DI_LIVE` (rows complete)
and `DI_PERM` (`PERM` final). Rows hold what stock fixes at push time, so they stay valid for the whole render
whatever user code does later; `epoch` is recorded for readers that also read per-render space facts.

Who touches it, per `render()`:

| phase | reads | writes |
|---|---|---|
| cull (`projectObject`) | `XF` world, `render` column, scene order, spaces | syncs spaces (stamp); rows for main lists; JS RenderItems (SCAFFOLD until §9 item 9) |
| sort | rows | `PERM_k` |
| shadow (`shadowMap.render`) | scene order, `render` column, `G_SPHERE` (validated by stamp in Rust) | one shadow table per (light, viewport) |
| submit (`renderObjects`, ×3 lists, + transmission) | rows, `PERM_k`, `XF`, spaces, view block | command buffer, payload, `mv` column |

mv is no longer a phase: modelView and normal matrices are computed by the submit plan, and by the shadow plan
from S7. **`cullTake` / `cullValid` / `cullShared` disappear**: shadow and submit validate by the frame context's stamp,
held in Rust, so a render that throws between cull and shadow leaves tables the next render rejects (shadow hazard 2).
Nested renders (a Reflector's `onBeforeRender` rendering another scene) get their own lists and frame context because
the tables hang off three's own per-depth `WebGLRenderList` objects.

**As built at S3.** The shadow pass gets no depth from three, so it asks `renderCurrent( objects, orderOf( scene ) )`
(render.js): the depth whose sync is the last thing that happened, that is, the stamp last issued is that sync's
(no `render()` began since; a sync after a nested render takes a fresh stamp), the user epoch has not moved since,
the sync was made by the same renderer (`objects`, kept JS side) for the same order (address, count, and the build
stamp, added to the frame context as `ostamp`: an order is rebuilt in place). cull leaves `CF_STALE` set until its
next pass, so the shadow kernel reads cull's verdict on handed-out matrices directly. Shadow tables
(`shadowDrawItems( light.shadow, face )`, face = the k-th walk of that LightShadow at this stamp) hold one row per
entry in traversal order, which is draw order: items (list 0; OSLOT, OPOS, GEO, MAT, GROUP −1, `FL_UPDATE`,
`FL_MVS` = 64: the modelView went to the walk's block, not the `mv` column) and `LIST_NONE | FL_STOCKPOS`
entries (OSLOT, OPOS only). `PERM` is not written; `len[0]` counts the items. A material array is one row (MAT 0),
its groups expanded by the glue; with `FL_SFAST` it continues an open run (shadow.js `contGroups`) and can start one. The shadow bits are byte 27 of the object column (the cull record's spare byte;
byte 26 is cull's `CF2`): 1 `castShadow`, 2 `receiveShadow`, 4 one of them shadowed by a class or own property
(that object's test is stock's; it was the whole scene before). User code run by a shadow walk (a hook resume)
bumps the user epoch, which ends the kernel's part of the pass.

## 6. Command buffer and the replay contract

**Format.** u32 words; opcode in bits 0–7, row index in bits 8–31 (lists over 16M rows are planned in chunks).
Payload: f32 arena, 41 per `FAST` draw (modelView 16, normal 9, model 16, in the layout `uniformMatrix*fv` takes);
`SYNC` block, f64×41 per run end. JS handle tables: the scene order's `objs` (objects), the list's side array (stock
items), and a per-render array of resources filled by the sync (`H[ slot ]` set when a resource is synced, emptied
at the next render, so it pins nothing beyond one render).

| op | operands | replay does |
|---|---|---|
| `END` | | return |
| `STOCK` (= `OP_FALLBACK_JS`) | row | three's own `renderObject` for the item, layers test included. If the row has hook bits, bump the epoch first. Afterwards, if the epoch moved: replan from row + 1. |
| `FAST` | row; 1 word of bits | upload modelView / normal / model from the payload if the bit says the value differs from the previous draw; `state.setFlipSided` if the front face flips; `receiveShadow` upload and `materialProperties.receiveShadow` write if it changed; three's own `bindingStates.setup` if the geometry changed, else nothing; the draw call with mode, type, start and count from `G_DRAW`; copy to the public matrices only if user code holds them (S4). |
| `SYNC` | | write the last `FAST` item's 41 values into the three `SingleUniform.cache` arrays; add the run's counts to `renderer.info`. Emitted before every `STOCK` that follows a `FAST`, and at the end. |
| reserved `0x10–0x3f` | | uniform and state deltas at material switches (deferred) |
| reserved `0x40–0x5f` | | raw bind / draw primitives (deferred) |

**Why the GL trace is identical by construction.** Three things, each checkable:

1. *Order*: the replay visits rows in `PERM_k` order, which equals stock's sort (cull's sort is already graded
   bit-exact), and runs `STOCK` for every row it does not prove.
2. *Cache coherence*: at every command boundary the caches three consults hold stock's values: `WebGLState`'s closure
   variables (only `frontFace` moves in a continuation, set through three's own setter), the three matrix
   `SingleUniform.cache` arrays (written by `SYNC` before three code runs again), `bindingStates.currentState`
   (moved only by three's `setup`), `_currentMaterialId` / `_currentCamera` (unchanged in a run),
   `materialProperties.receiveShadow`, `renderer.info` (bulk-added before any user code can read it).
3. *The continuation lemma*: if item i−1 and item i are eligible plain Meshes with the same material slot, the same two
   program facts (`vertexAlphas`, `vertexTangents`), and no user code ran between them, then stock's `setProgram` /
   `setMaterial` / `bindingStates.setup` for item i emit only: the three matrix uniforms where `arraysEqual` fails,
   `receiveShadow` where it changed, `frontFace` where the flip changed, the VAO bind and setup where the geometry
   changed, and the draw. Side paths checked by reading r187: `environments.get` converts an equirect or cube map only
   on its first call, or when a render target's `pmremVersion` moves (user code); shadow-map sampler uniforms re-bind
   the same units, so `setValueT1` and `state.bindTexture` emit nothing; `textures.resetTextureUnits` emits no GL.
   The spike's 11 scenes, `mixed` included, are the evidence; the lemma is the argument.
4. *The shadow form* (S7, extended by S7b). In a shadow walk the per-draw state is the depth (or distance) material,
   not the source material. If casters i−1 and i are plain single-material Meshes (the kernel's `FL_SFAST`: geometry
   facts of this render, no morph, not instanced, a plain draw range), `getDepthMaterial` gives both the same
   depth-material object with the same `side`, `version` and clipping fields (`clippingPlanes`, `clipShadows`,
   `clipIntersection`, which it copies from the source), it is not wireframe, neither has a custom depth (or, for a
   point light, distance) material or a shadow hook, and no user code ran between them, then stock's
   `renderBufferDirect` for i emits only: `modelViewMatrix` where `arraysEqual` fails, `modelMatrix` likewise (a point
   light's distance material; the row carries the world matrix), `frontFace` where the flip changes, the VAO bind and
   setup where the geometry changes, and the draw. With local clipping, `clipping.setState( material, camera, true )`
   (same camera, same material id) rewrites the values the run's first draw left. A depth program has no
   `receiveShadow` uniform; `materialProperties.receiveShadow` is still written, with the uniform caches, before three
   code runs again. Evidence: `3rs/test/render/submit/scenes-s7.js`, `scenes-s7b.js` and `mutants-s7.mjs`.

What the comparisons must mirror: `arraysEqual` semantics (NaN differs, −0 equals 0); `setValueV1i` compares with
`===`, so its caches stay JS arrays (the spike's finding); the `cmdT` result: draw parameters are revalidated every
render.

**The gate cannot see this yet.** `3rs/gate/pages/gl-recorder.js` (line 28, by reading, not run) serialises a typed
array argument as its whole view. The spike uploads with `gl.uniformMatrix4fv( loc, false, slab.F32, offset, 16 )`;
the recorder would hash the entire wasm memory for every call and report a difference where the GL command is the same.
The recorder must hash `(data, srcOffset, srcLength)` overloads as the selected slice (the spike's own recorder does).
That is stage S0, maintainer-only.

**Declining to stock.** Planning costs 100–230 ns per draw (spike) and wins nothing when every draw starts a run
(`unique:10000`: 1.05x of stock). Each list keeps its last FAST share; below a threshold it replays stock without
planning, and re-probes every N renders. Threshold and N: not measured; S5 sets them.

## 7. What stays in JS, and user code mid-frame

### 7.1 User code inside a render, and how each is seen

| user code | where stock calls it | how the plan learns of it |
|---|---|---|
| `object.onBeforeRender` / `onAfterRender`, `material.onBeforeRender` | `renderObject` | hook bits (`render` column, `M_FLAGS`); the item is `STOCK` and the replay bumps the epoch |
| `onBeforeShadow` / `onAfterShadow` | shadow `renderObject` | hook bits; shadow ends its walk there (shadow organ, as today) |
| `onBeforeCompile`, `customProgramCacheKey` | `getProgram` | epoch hook at the top of `getProgram`; the memo of cache keys (src/wasm/programs.js) leaves a user's `customProgramCacheKey` to three and calls `onBeforeCompile` as three does. The material's `programs` are read after the key, as in three: a render inside `customProgramCacheKey` may have made them |
| `attribute.onUploadCallback` | `WebGLAttributes` `createBuffer`, `updateBuffer` | epoch hook at the top of both, when the callback is not the default |
| `texture.onUpdate` | `WebGLTextures` `uploadTexture`, `uploadCubeTexture` | epoch hook at the top of both, when `onUpdate` is set |
| `renderer.debug.onShaderError` | `WebGLProgram` `onFirstUse` (lazy, can be frames later) | epoch hook at the top of `onFirstUse` |
| `renderer.renderBufferDirect` called from a hook (Lensflare), `renderer.render` from a hook (Reflector), `renderer.state.*` | inside a hooked `STOCK` | covered by that item's hook bit; nested render has its own frame context |
| `renderBufferDirect` replaced, `WebGLNodesHandler` installed, `scene.overrideMaterial`, clipping on | everywhere | whole list stock (spike and mv rules) |
| getters, Proxies, prototype patches after class definition, uniform objects with getter `value` | anywhere | **not seen**: documented hole, inherited from mv |

### 7.2 The plan ends where user code can begin

A plan is a prefix of the list that ends at the first row that can run user code. After that row's `STOCK`, if the
epoch moved, JS replans from the next row (one crossing). Replanning re-reads what stock reads at draw time and not at
push time: the view block, the remaining rows' materials and geometries (re-sync), hook bits and `receiveShadow`
(columns, current), handed-out world matrices. What stock fixed at push time (which object, geometry, material and group
the item has) is not re-read; stock does not re-read it either. After four replans in one list the rest of the list is
`STOCK` (mv's cap), so the worst case stays O(n).

### 7.3 Public matrices

`modelViewMatrix` and `normalMatrix` are public, and stock writes them at every draw (main and shadow; the shadow pass
writes no normal matrix). The spike left them stale; that is not allowed. S5 publishes eagerly (mv's `mvPublish`,
measured by mv at about the cost of the arithmetic it replaces). S4 then makes them mirrors as `matrixWorld` is: the plan
writes the `mv` column for each draw it plans, in draw order and only within the plan's prefix, so no user code sees a
value from its future; the accessor fills the Matrix4 when user code reads it; once handed out, the replay copies at
the draw. Cost: 25 stores per draw in Rust (not measured), 200 bytes per drawn object.

### 7.4 Stays JS, and why

Programs, VAOs, buffers, textures and uniform locations are JS objects and stay so; Rust names them by index into JS
tables. Program choice (the 24-branch `needsProgramChange` chain), compiles, texture uploads, light setup, render
targets, background, transmission set-up and XR run at run starts or outside the lists, so they are `STOCK`.
`getDepthMaterial` copies source-material fields into a shared depth material before every shadow draw; S7 keeps calling
it for every `STOCK` row and lets `FAST` only continue a row whose depth key (shared material, side, wireframe) equals
the previous one.

## 8. Hooks in three's files

Two forms only. **Top line**: a first statement marked `// 3RS-HOOK: <organ>`. **Wrapper**: the stock function is
renamed `<name>Stock` with its body byte-identical, and a new `<name>` holds the hook and calls it. An upstream merge
then conflicts only on those lines.

| file | function | form | organ |
|---|---|---|---|
| `WebGLRenderer.js` | `render` | top line: push frame context, stamp | render seam |
| `WebGLRenderer.js` | `renderObjects` | wrapper | submit |
| `WebGLRenderer.js` | `getProgram` | top line: epoch; `programCache.memo.find` in front of `getParameters` / `getProgramCacheKey` | render seam; programs |
| `WebGLAttributes.js` | `createBuffer`, `updateBuffer` | top line: epoch | render seam |
| `WebGLTextures.js` | `uploadTexture`, `uploadCubeTexture` | top line: epoch | render seam |
| `WebGLProgram.js` | `onFirstUse` | wrapper: epoch before, uniform-cache representation after (fix/mixed) | render seam |
| `WebGLShadowMap.js` | `renderObject` | wrapper | shadow |

The top line sits inside the renderer's closure and passes `renderStateStack.length`, the depth this call is about
to use; contexts are kept by depth and overwritten by the next `render()` at that depth, so `render` needs no exit
hook. Grandfathered
in-body edits on trunk: the `cullProject` call in `render()` and five `worldOf( object )` reads in `projectObject` (2),
`renderObject`, `renderBufferDirect` and `setProgram`. Each new in-body edit needs a line in the PR's report saying why
no function top would do. The mv branch's 204-line `renderCasters` inside `WebGLShadowMap.js` moves to
`src/wasm/shadow.js` behind the wrapper.

## 9. Deferred, and what brings each in

| deferred | trigger |
|---|---|
| 1. Full `WebGLState` mirror, packed material state block | material switches move to Rust (item 3) and a profile shows state deltas as a measurable share |
| 2. `WebGLPrograms` cache keys, program choice in Rust | `needsProgramChange` checks above about 5% of submit in a real scene, or phase 2 needs grouping by program before drawing |
| 3. Material uniform values in memory | a real scene (a many-material glTF, not the bench's `unique`) spends ≥ 30% of draws at material switches, **and** a seam spike settles views vs per-render re-read (the spike's unsolved refresh problem) |
| 4. Texture space | with item 3: textures enter only as material uniforms |
| 5. Light tables | light uniform upload in Rust (with 3), or Rust-side light assignment in phase 2 |
| 6. Camera table | XR / `ArrayCamera` on the fast path (several views per pass); until then, the view block |
| 7. Attribute space (data pointer, length, version mirror) | the first organ that writes vertex data from Rust every frame (CPU skinning or morphs, batched instance buffers); until then, dirty lists (§4) |
| 8. Backend-neutral IR, WebGPU emitter | phase 2 starts (render path wholly Rust and fused, gate green) and a second emitter is being written |
| 9. Stop building JS RenderItems (lazy `opaque` / `transparent` arrays) | after S6, `pushItem` measured ≥ 5% of `render()` |
| 10. Cross-render VAO / draw validation (`cmdT`) keyed by (slot, gen, `G_SHAPE`) | per-render validation measured ≥ 10% of submit |
| 11. Instanced, skinned, batched, Points, Lines, Sprites, groups, override material, clipping on the fast path | per-kind measurement shows a win, kind by kind |
| 12. simd128 and tuning of the plan | after S6, when the plan is the largest remaining piece |

## 10. Staging plan for the submit organ

Each stage passes the gate alone, sits behind `__3RS.off`, and keeps the draw stream identical. Gains are the spike's
paired ratios of the submit loop (measured on a loaded box) or are marked.

| stage | what | depends on | lane | expected |
|---|---|---|---|---|
| **S0** | Gate: recorder hashes `(data, srcOffset, srcLength)` as the slice; add trace scenes `mixed`, `unique`, a Lensflare, a Reflector (nested render), `texture.onUpdate`, `onUploadCallback`, `setDrawRange` inside a hook | — | maintainer, parallel with S1 | none |
| **S1** | Spaces in `slab.js`; `src/wasm/render.js` + `kernel/src/render.rs` (frame context, stamp, epoch, the top-line hooks); cull's geometry and material records become space columns | — | maintainer, serial | cull no slower (`unique`, churn rows) |
| **S2** | DrawItem table: cull's VIS / VZ / VGO / SORTED scratch becomes the rows and `PERM_k`; stock-built items get rows; JS RenderItems still pushed (SCAFFOLD) | S1 | maintainer or cull owner, serial | none |
| **S3** | Shadow on the seam (organ/shadow rebased): frame context instead of `cullTake` / `cullValid` / `cullShared` (deleted); cast/receive bits in `render` | S2 | parallel A | today's shadow numbers |
| **S4** | mv mirrors: `modelViewMatrix` / `normalMatrix` accessors, handed-out bits, `mv` column; shadow-pass matrices from Rust (organ/mv's shadow half) | S1 | parallel B | shadow pass −3% (mv report) |
| **S5** | Submit, run continuation, main passes: plan + replay (`STOCK` / `FAST` / `SYNC`), `G_DRAW` / `G_FLAGS` / `G_SHAPE` added to the sync, JS pack (SCAFFOLD), eager publication until S4, decline-to-stock | S0, S2 | parallel C | submit 0.38–0.43, render() 0.53–0.76 (spike) |
| **S6** | Fuse: the plan reads rows directly; hook bits by accessor; JS pack deleted | S4, S5 | serial | submit about 0.32–0.38 (estimate: spike's pack share removed; not measured) |
| **S7** | Shadow draws through the same replay (depth key continuation) | S3, S5 | parallel with S6 | **done, merged (b90e371)**: Mac render() 0.85–0.88 of trunk on shared-material shadowed scenes, the rest level (render-s7.md) |
| **S7b** | The rest of S7: point lights (modelMatrix), local clipping, geometry facts asked by the shadow walk for scenes whose main lists submit declines | S7 | any | **done** (render-s7b.md): Mac render() 0.82 of trunk with a point-light shadow and 0.91 with local clipping; unique-geometry and shared-material shadowed scenes level (1.00) |
| S8 | (optional, an optimisation PR) item 10 above | S6 | any | only with its trigger |

S3, S4 and S5 touch different functions (shadow `renderObject`, Object3D accessors, `renderObjects`), so three people
can hold them at once. S4 and S5 meet at the publication step: whichever lands second deletes the other's SCAFFOLD.

## 11. Measured here, and not measured

**Measured** (Node 22.23 / V8 on hearth, load average 2–3, 300 frames after 100 warm-up, distinct resources visited in
shuffled order; `3rs/bench-render-seam/syncbench.mjs`): the per-render JS sync this design relies on, reading the
facts in §2.1 from r187 objects and writing SoA typed arrays:

| distinct resources | material sync | geometry sync |
|---|---|---|
| 1,000 | 0.05 ms (47 ns each) | 0.05 ms (49 ns each) |
| 10,000 | 1.45 ms (145 ns each) | 1.82 ms (182 ns each) |
| 50,000 | 9.9 ms (197 ns each) | 13.8 ms (277 ns each) |

The cost is per distinct resource, so sorted scenes with few materials pay almost nothing. In `unique:10000`, 3.3 ms
is about 7–8% of stock's 43 ms submit loop (spike, loaded box), so S5's decline rule matters there. At 50k distinct
geometries the geometry sync is cache-bound; it must be the same pass as cull's sphere sync (one read of each geometry),
never a second walk. Chrome numbers: not measured.

**Not measured**: everything in §10's "expected" column except where it cites the spike or mv; the S4 column write
cost; the decline threshold; the gate recorder change (found by reading); hook-accessor costs for S6; memory for the
spaces at scale (by arithmetic: 96 bytes per geometry-material pair before block rounding).
