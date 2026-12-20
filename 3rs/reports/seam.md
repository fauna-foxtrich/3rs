# Report: branch `seam`

2026-12-19, hearth, Chrome 156.0.0.0 (`/usr/bin/google-chrome`, headless), branch `seam` at the commit that adds this file, base trunk `a9cb78b`. Machine load average was 8-12 the whole time (other agents), so single timings wander by 10-20%; every table below comes from one page that holds all variants and interleaves them.

## What changed in one paragraph

The four seam-caused unit failures, the fifth one in the addons suite, the Matrix4 slowdown that `organ/batched` saw, and the fixed-size memory that three organs worked around all had one cause: matrices were typed-array views onto wasm memory. They are not any more. `position`, `quaternion` and `scale` are still views. `matrix` and `matrixWorld` are ordinary `Matrix4` objects with ordinary Array `elements`; the slab holds the truth and a Matrix4 is filled from it when somebody asks for it. With no typed array per object left, the memory simply grows with `memory.grow()`.

## 1. Unit tests against trunk

| suite | stock r187 | trunk | seam (on) | seam (`off: true`) | seam (`growth: 'fixed'`) |
| --- | --- | --- | --- | --- | --- |
| `UnitTests.html` | 1982 pass, 0 fail, 1 todo | 1978 pass, 4 fail | 1982 pass, 0 fail | 1982 pass, 0 fail | 1982 pass, 0 fail |
| `UnitTestsAddons.html` | 145 pass, 0 fail | 1 fail (reported by the gate; not rerun by me on trunk) | 145 pass, 0 fail | 145 pass, 0 fail | 145 pass, 0 fail |

No test file was edited. `test/unit/UnitTests.html` is back to stock (the spike's one-line change is removed); the only remaining change under `test/` is the two harness lines in `puppeteer.unit.js` that trunk already had. Run with `node 3rs/diff/unit.mjs --cfg='{}' --page=UnitTests.html` (and `UnitTestsAddons.html`); the config is injected from outside the page.

Cause of the fifth failure (`LightMapper > Uses current world transforms...`): the test does `matrix.elements.slice( 12, 15 )` and compares with `[ 7, 9, 11 ]`. On trunk `slice` returned a Float64Array. Nothing was stale; it was the typed `elements` again.

## 2. Differential result

`node 3rs/diff/run.mjs --seeds=6 matrix-tree.js matrix-dirty.js` in Chrome: 12 of 12 runs bit-exact, 35,959,637 numbers compared, 0 differ. Also exact with `growth: 'resizable'` and `growth: 'fixed'` (3 seeds each), and 60 of 60 seeds of `matrix-dirty` in Node. `--selftest` (one flipped bit) is detected.

- `matrix-tree`: the spike's exactness test, ported.
- `matrix-dirty`: 260 nodes, 420 steps drawn from about 65 operations: position/quaternion/rotation/scale writes, flag flips, reparenting, attach, pivots, replaced matrices, an instance that overrides `updateMatrixWorld`, clone/copy, hand-called `updateMatrix` / `updateMatrixWorld` / `updateWorldMatrix`, direct writes to `matrix.elements` and `matrixWorld.elements` through fresh and through long-held references. Half of each run reads matrices rarely, so most nodes stay un-handed-out for long stretches.
- Mutation check: 11 deliberate semantic errors in the glue and the kernel (16 seeds each), all 11 caught. A twelfth mutation that should only cost speed stays exact, as it should.

Not covered: NaN payloads (a NaN in a matrix compares equal whatever its bits), and scenes over 260 nodes in the adversarial scenario.

Gate convention: adapted. `3rs/diff/matrix.scenario.mjs` exports `name` and `run( page, env )` as `3rs/gate/lib/diff.mjs` on branch `gate` wants, through a small adapter `3rs/diff/gate.mjs` that any organ can use in three lines. It runs both sides in one module graph (`env.rust`) and flips the switch between them, which is valid because objects keep the path they were born on; `/@stock/` is not needed. Checked with `node 3rs/diff/gate-check.mjs` (a stand-in that serves the tree the way the gate does): cases 35,959,637, mismatches 0. I did not run the gate itself, because it writes into its own worktree.

## 3. Speed

Median ms, 5 interleaved rounds, Chrome 156, cross-origin isolated page. `trunk` is `a9cb78b`. Ratio in brackets is against stock. `cr` = wasm crossings per update.

| update of a tree | stock | trunk | seam | cr |
| --- | --- | --- | --- | --- |
| flat 100k, 100% moved | 9.41 | 3.59 (0.38x) | 3.91 (0.42x) | 1 |
| flat 100k, 10% moved | 10.16 | 3.68 (0.36x) | 1.75 (0.17x) | 1 |
| flat 100k, 1% moved | 9.70 | 3.61 (0.37x) | 0.56 (0.06x) | 1 |
| flat 100k, nothing moved | 10.36 | 3.63 (0.35x) | 0.00 (below timer resolution) | 0 |
| flat 100k, after add/remove of one node | 9.67 | 7.49 (0.77x) | 3.60 (0.37x) | 1 |
| depth-20 100k, 100% moved | 11.77 | 3.68 (0.31x) | 4.15 (0.35x) | 1 |
| depth-20 100k, 10% moved | 11.53 | 3.69 (0.32x) | 3.29 (0.29x) | 1 |
| depth-20 100k, 1% moved | 12.43 | 3.60 (0.29x) | 0.95 (0.08x) | 1 |
| depth-20 100k, nothing moved | 12.57 | 3.91 (0.31x) | 0.00 | 0 |
| depth-20 100k, after add/remove | 11.97 | 14.06 (1.17x) | 3.92 (0.33x) | 1 |
| flat 100k, every `matrixWorld` read by user code each frame, 100% moved | 10.30 | 3.91 (0.38x) | 8.70 (0.84x) | 1 |
| same, 10% moved | 10.05 | 3.91 (0.39x) | 6.69 (0.67x) | 1 |
| same, nothing moved | 10.05 | 3.66 (0.36x) | 4.82 (0.48x) | 0 |
| depth-20 100k, every `matrixWorld` read, 100% moved | 11.61 | 3.60 (0.31x) | 8.88 (0.76x) | 1 |
| same, nothing moved | 11.52 | 3.53 (0.31x) | 4.61 (0.40x) | 0 |

In depth-20 at 10% moved, moving a tenth of the nodes makes most of the tree's world matrices change, so the saving is small by nature.

The last five rows are the price of the new design and the thing to know about it. Once user code has read `obj.matrixWorld`, it holds a Matrix4 it may write at any time, and stock would overwrite such a write on the next update. To stay exact the seam copies every handed-out matrix out again on every pass (about 45 ns each at 100k, memory-bound). Trunk did not pay this because JS and Rust shared the bytes. The stock renderer reads `matrixWorld` of every visible object, so until three's own read sites use `worldOf( obj )` (which does not hand the matrix out), a rendered scene sits on these rows, not on the rows above. With `__3RS.trustMatrices = true` the copy is skipped (flat 100k: 0.85 ms when nothing moved, 3.88 at 10%), at the cost of one deviation: a hand-write into a matrix that three auto-updates stays visible in that Matrix4 until the object next moves. Default is exact.

| ordinary code | stock | trunk | seam |
| --- | --- | --- | --- |
| plain `Matrix4.multiplyMatrices` (20k, no Object3D involved) | 0.59 | 1.10 (1.86x) | 0.59 (1.00x) |
| plain `Matrix4.invert` (20k) | 0.87 | 1.17 (1.34x) | 0.86 (0.98x) |
| plain `Matrix4.clone` (20k) | 2.64 | 1.23 | 2.16 (0.82x) |
| plain `new Matrix4` (100k) | 2.20 | 1.98 | 2.19 (1.00x) |
| plain `Vector3.applyMatrix4` (20k) | 0.38 | 0.39 | 0.35 (0.91x) |
| plain `Vector3.addScaledVector` (100k) | 0.75 | 0.64 | 0.53 (0.70x) |
| `InstancedMesh.computeBoundingBox` (20k instances) | 3.60 | 3.62 (1.01x) | 3.59 (1.00x) |
| `InstancedMesh.computeBoundingSphere` (20k) | 1.51 | 1.52 (1.01x) | 1.48 (0.98x) |
| Raycaster on InstancedMesh (20k boxes) | 2.71 | 4.21 (1.55x) | 2.94 (1.08x) |
| Raycaster on Mesh (12k triangles) x20 | 12.59 | 13.09 (1.04x) | 12.69 (1.01x) |
| `multiplyMatrices` on object matrices (20k) | 1.59 | 1.82 (1.14x) | 1.68 (1.06x) |
| `getWorldPosition` (10k) | 3.57 | 5.09 (1.43x) | 3.19 (0.89x) |
| read `matrixWorld.elements[12]` (100k) | 5.22 | 6.08 (1.16x) | 5.73 (1.10x) |
| leaf `updateMatrixWorld()` (10k calls) | 3.12 | 3.81 (1.22x) | 2.70 (0.87x) |
| `updateMatrix()` by hand (10k) | 2.30 | 2.39 (1.04x) | 2.03 (0.88x) |
| `rotation.y += 0.01` (100k) | 22.71 | 22.83 | 22.74 (1.00x) |
| `position.x += 1` (100k) | 6.19 | 3.73 (0.60x) | 6.41 (1.04x) |
| `position.addScaledVector` (100k) | 6.12 | 4.58 (0.75x) | 7.17 (1.17x) |
| `quaternion.multiply` (100k) | 18.24 | 19.80 (1.09x) | 19.88 (1.09x) |
| read `matrixAutoUpdate` + write `matrixWorldNeedsUpdate` (100k) | 1.09 | 1.38 (1.27x) | 1.55 (1.42x) |
| `new Object3D` (100k) | 232.89 | 264.10 (1.13x) | 315.19 (1.35x) |

Polymorphism tax (task 3): gone. Before: multiply 1.86x, invert 1.34x, InstancedMesh raycast 1.55x, getWorldPosition 1.43x. After: 1.00x, 0.98x, 1.08x, 0.89x. The route the brief suggested (monomorphic typed storage) was measured and rejected: typed `elements` for every Matrix4 makes `new Matrix4` 21.6x slower (4x with a pooled buffer).

Still slower than stock, in order of size:
- **Construction 1.35x** (0.8 us per object). Slot allocation plus six own accessors for position/scale x, y, z at about 170 ns each in V8. Putting those on the prototype would bring it to about 1.1x and fail `translateOnAxis` again.
- **Flag accessors 1.42x** (5 ns per read+write pair). They live in the slab so the kernel needs no per-node JS loop.
- **Position setters 1.04-1.17x.** Each write also marks the slot dirty. Trunk was faster than stock here because it did not track.
- **`quaternion.multiply` 1.09x**, `matrixWorld` getter 1.10x, InstancedMesh raycast 1.08x (one run; I have not established whether that last one is noise).

Growth paths compared (one earlier run, same bench): with `growth: 'resizable'` in the view design, plain `multiplyMatrices` was 5.5x stock, `updateMatrix()` by hand 4.9x and construction 1.74x; resizable buffers make every typed-array access slower in Chrome 156. Resizable mode in the current design: correct (tests above), speed not measured.

Not measured: Firefox, Safari, any real GPU frame, memory footprint per object, `trustMatrices` under the unit suite.

## 4. Crossings per frame

`scene.updateMatrixWorld()`: 1 crossing; 0 when nothing was touched since the last pass over the same tree. Plus one pass per JS-driven child subtree reached (camera, SkinnedMesh and other classes that override `updateMatrixWorld`, objects with a pivot or a replaced matrix): the kernel pass is split around each, so a scene with k such objects costs up to 2k+1 crossings. `updateWorldMatrix` / leaf `updateMatrixWorld`: 1 per call. A recycled slot: 1 at construction; a new block of 4096 slots: 1. Counted in `slab.crossings`.

## 5. API for organs

JS, from `src/wasm/slab.js`. Everything trunk exported is still exported under the same name (`kI kF kSlot kOrder kForeign kPivot kMatrixWorld kMatrix kO kH MAX_NODES ALWAYS_WASM allocSlot slabStats positionView scaleView quaternionView matrixView matrixWorldView flagsOffset FLAG_BYTES F_* bumpTopology updateTree _kernel`), with these meaning changes: `matrixView / matrixWorldView` return a plain Matrix4; `FLAG_BYTES` is a live binding that is replaced on growth; `MAX_NODES` defaults to 4,194,304, so nothing may be sized by it.

| name | meaning |
| --- | --- |
| `slab.addColumn( name, ArrayType, width )` | per-object column, zero-filled, zeroed when a slot is recycled; returns `{ id, array, at( slot ), ptr( slot ), width, bytesPerSlot }`. Same name returns the same column. Can be called at any time. |
| `slab.column( name )` | look up a column (`'xf'`, `'meta'` are the core ones) |
| `slab.alloc( bytes )` (also exported as `organAlloc`) | zeroed, 8-aligned memory that is never freed; returns the byte address |
| `slab.malloc( bytes )`, `slab.free( ptr )` | shared arena: zeroed, 8-aligned block that never moves, up to 1 GiB; freed blocks are reused for the same size class (25% steps); double free is harmless |
| `slab.mallocFor( owner, bytes )` | same, freed when `owner` is garbage collected |
| `slab.F64 F32 I32 U32 U16 I16 U8 I8`, `slab.buffer` | typed arrays over the whole memory. **Replaced when the memory grows**: read them where you use them, never store them |
| `slab.generation`, `slab.onGrow( fn )` | counter of, and callback after, each such replacement |
| `slab.crossings` | number of wasm calls so far; organs add 1 at each of their own |
| `slab.kernel`, `slab.memory` (`MEMORY`) | the one instance's exports and its memory |
| `slab.markTRS( obj )` | position/quaternion/scale of `obj` were written behind the views (by Rust): required, or the update skips the object |
| `slab.matricesWritten( obj )` | an organ wrote `obj`'s local/world matrix in the slab: refreshes the Matrix4 user code may hold |
| `slab.capacity slotsUsed growable growth` | bookkeeping |
| `worldOf( obj )`, `localOf( obj )` | the object's Matrix4 for code that only reads and does not keep it; does not hand the matrix out, so the object stays free in later passes. Use this in every organ and, eventually, in three's own read sites |
| `organOff( name )`, `matrixOff()` | kill switch, read live |
| `topologyVersion()` | changes on any add/remove/pivot/replaced matrix (same name anim and cull chose) |
| `XF_POS XF_QUAT XF_SCALE XF_LOCAL XF_WORLD` | Float64 offsets inside a slot's record: `slab.F64[ obj[ kSlot ].x + XF_WORLD + 12 ]` |

Rust, from `3rs/kernel/src/lib.rs` (ABI 3): `crate::pos / quat / scale / local / world( slot ) -> *mut f64`, `parent( slot )`, `flags( slot )`, `col( column_id, slot ) -> *mut u8`, `mark_trs_written / mark_local_written / mark_world_written( slot )`, `compose`, `mul`, `mul_to`; `crate::host::js_sin` and 18 more host math imports (sin cos tan asin acos atan atan2 pow exp log log2 log10 sinh cosh tanh cbrt hypot expm1 log1p), provided by slab.js; `crate::exact::sqrt / sqrtf / floor / ceil / trunc / abs`, single wasm instructions equal to the JS functions bit for bit.

Columns added: none beyond the two core ones. `xf` (42 f64: position 3, quaternion 4, scale 3, local 16, world 16) and `meta` (16 bytes: parent slot i32, world version u32, parent version u32, flags u8, handed-out bits u8, local version u8, 1 spare). Writers and readers are stated at the top of `slab.js`.

Static config (`globalThis.__3RS`, read at load): `maxNodes`, `growth` (`'grow'` default, `'resizable'`, `'fixed'`), `organHeapMB` (fixed mode only), `trustMatrices`, `verifyTopology`, `finalizer`.

## 6. The shared arena: what works, on which browsers

One wasm instance, one memory, starts at 2 MB, grows on demand to the wasm32 limit of 4 GiB. `3rs/diff/slab-selftest.mjs` (6016 checks) passes in Chrome 156 and Node 22: 40,000 objects over ten blocks, a column added before and one after them, 3000 arena blocks of 8 bytes to 200 kB with frees, one 96 MB block, memory 2 MB to 272 MB in 19 growth steps; contents, held position views and held Matrix4 objects all survive; freed blocks are reused; `mallocFor` blocks are released on garbage collection.

- Default (`growth: 'grow'`): plain `WebAssembly.Memory.grow()`. Needs nothing beyond wasm itself. Tested in Chrome 156 and Node 22 only; Firefox and Safari not tested, and I know of no reason they would differ.
- What I did not deliver as asked: **JS typed-array views that survive growth by default.** They can (`growth: 'resizable'`, tested in Chrome 156, needs `WebAssembly.Memory.prototype.toResizableBuffer`, absent in Node 22; other browsers not checked), but I measured them 3-5x slower per access, so the default replaces the eight whole-memory arrays instead and organs must re-read `slab.F32` and friends at the point of use. Addresses and indices never change.
- The whole kernel is now built with `simd128` (floor: Chrome 91, Firefox 89, Safari 16.4, taken from the coordinator's ruling, not verified by me). If instantiation fails for any reason, the page runs stock code and warns once.
- Limits: allocator has no coalescing (a freed size is reused for that size class only); the slab's own blocks are never returned; `malloc` over 1 GiB throws.

## 7. Fusion plan

Merge order: seam first, then cull, anim, batched, raycast (smallest memory rework to largest). Each organ drops its own edits to `slab.js` and takes the seam's file whole.

1. **seam -> trunk.** Kernel ABI goes 2 -> 3; every organ's Rust that used `A_WORLD`, `A_*` or `b_update` must move to the accessors above.
2. **cull.** `organAlloc` works as is (alias). `MEMORY` and `topologyVersion` unchanged. Replace the 176 x maxNodes region with `slab.addColumn` per field (with the new default that region would be 704 MB). Stop caching views of `MEMORY.buffer`. Read world matrices with `crate::world( slot )`.
3. **anim.** Delete `ORGAN_HEAP / ORGAN_HEAP_END` and its sub-allocator: variable data -> `slab.malloc / free`, the `heapAlloc( MAX_NODES )` stale-rotation column -> `slab.addColumn( 'anim_rot_stale', Uint8Array, 1 )`. Drop its `js_sin / js_acos` env edit (same names are provided). `A_WORLD.add( slot * 16 )` -> `crate::world( slot )`. After writing a quaternion from Rust call `crate::mark_trs_written( slot )`: new and required. Rename its `registerObject3D` (the seam exports one with that name). Its lazy `rotation` Euler agrees with dirty tracking as far as I can tell from reading it: reads do not touch setters, writes go through the quaternion setters; not run together.
4. **batched.** Replace the multi-Memory arena and its JS allocator with `slab.malloc / free`; `sqrt` via `crate::exact::sqrt`.
5. **raycast.** Delete the second kernel instance. BVH and geometry copies -> `slab.mallocFor( geometry, bytes )`, pointer passed to the one kernel; read world matrices in place.

Asked for by cull, not done:
- (a) One shared traversal order. The seam's order exists (`root[ kOrder ]`: pairs of slot and subtree end in pre-order, JS-driven subtrees excluded) but is not exported and has no parent position. Next seam step: export it with a third word per entry.
- (b) A world bounding-sphere column written during the matrix pass.
- (c) Per-root invalidation. Any add/remove still rebuilds each root's order on its next update (3.6 ms at 100k, was 7.5-14 on trunk).
- (d) sqrt helper: done (`crate::exact`).

`src/wasm/kernel.wasm.js`: proposal. Commit it on trunk only. Organ branches leave it out of their commits (or the integrator takes trunk's side in every conflict) and the integrator runs `sh 3rs/build.sh` after each merge. The build reproduced byte for byte here across rebuilds, so the gate can check "committed file equals fresh build" cheaply. `lib.rs` conflicts are the one-line `mod <organ>;` additions.

Proposed contract changes (SEAM.md not edited): say that matrices are Matrix4 mirrors and name `worldOf`; replace "views stay valid" with the re-read rule for whole-memory arrays; add `mark_trs_written` as an obligation for any organ writing TRS; record ABI 3 and the simd128 floor.

## 8. Remaining deviations from stock

Visible to code that looks:
- `matrix`, `matrixWorld`, `matrixAutoUpdate`, `matrixWorldAutoUpdate`, `matrixWorldNeedsUpdate`, `pivot` are enumerable accessors on `Object3D.prototype`, not own properties: missing from `Object.keys( obj )` and `hasOwnProperty`, present in `for-in` (last instead of in place). `Object.assign( {}, obj )` and spread lose them.
- `Object3D.prototype.updateMatrixWorld` / `updateWorldMatrix` are accessors that return the methods (needed to notice an instance being given its own).
- `position` / `scale`: x, y, z are own enumerable accessors (JSON, spread, structuredClone, keys behave as stock); prototype is one step below `Vector3.prototype`. `quaternion`: `_x`..`_w` are prototype accessors, so `Object.keys( quaternion )` lacks them.
- Nine symbol-keyed own properties per object.
- All of the above disappear with `__3RS.off` set before the object is constructed, except that once any slab-backed object exists the prototype accessors stay installed (stock objects shadow them with own properties).

Behaviour:
- Assigning a new array to `matrix.elements` after the matrix was read is not followed.
- Redefining `position.x` on an instance is not seen by the kernel.
- Editing `.children` or `.parent` directly, without add/remove, is not seen until the next real topology change; `__3RS.verifyTopology = true` rebuilds every time for finding such code.

## 9. Hazards

- A rendered scene pays the handed-out-matrix cost (section 3) until three's read sites move to `worldOf`. This is the first thing a renderer organ should do.
- Organs that cache a typed array over wasm memory read `undefined` after growth (the old array is detached, length 0), silently. `slab.generation` exists for asserting.
- An organ that writes TRS without `mark_trs_written`, or matrices without `slab.matricesWritten`, is silently ignored or overwritten.
- Slots are recycled by FinalizationRegistry, which lags: a loop creating and dropping millions of objects without yielding can reach the 4,194,304 cap (in `'fixed'` mode, 524,288).
- A JS-driven child whose `updateMatrixWorld` changes the tree during the pass sees the old order for the rest of that pass.
- Order caches keep references to their subtree's handed-out matrices until the root is next updated or collected.
- Inline wasm needs `wasm-unsafe-eval` under a strict CSP.
- Statements of the form `U32[ i ] = slab.alloc( n )` are wrong in any file: the array is fetched before the call that may replace it.

## 10. What stays on the JS path

Objects constructed with the switch off; objects whose `matrix` or `matrixWorld` was assigned, and their direct children; objects with a pivot; any class or instance overriding `updateMatrixWorld` / `updateWorldMatrix` (its own node step; `super.updateMatrixWorld` re-enters the kernel for the subtree). Composition of `rotation` <-> `quaternion`, `lookAt`, `applyMatrix4`, `decompose` and the rest of Object3D's methods are stock JS reading and writing through the views.

## Files touched in three's tree

Against r187 (`7e89746`): `src/core/Object3D.js` +180 -24; `src/wasm/slab.js` new, 1147 lines; `src/wasm/kernel.wasm.js` generated, 2 lines; `test/unit/puppeteer.unit.js` +2 -2 (trunk's). Against trunk: `Object3D.js` +172 -59, `slab.js` +1007 -114, `3rs/kernel/src/lib.rs` +383 -152, `test/unit/UnitTests.html` -1.

Tools left in the tree: `3rs/diff/` (`run.mjs`, `lib.js`, `node-run.mjs`, `unit.mjs`, `gate.mjs`, `gate-check.mjs`, `slab-selftest.mjs`, `scenarios/`), `3rs/bench-matrix/` (results in `results/seam-2026-12-19.json`), `3rs/LAB_NOTES-seam.md`, `3rs/TEST-DEVIATIONS.md`.

---

# seam2: follow-ups from adopters (2026-12-19, branch `seam2`)

Confined to `src/wasm/slab.js`, the core of `3rs/kernel/src/lib.rs`, and tests. Chrome 156 and Node 22.

## Items 1-3 and the geom addendum: done

| item | what was wrong | fix | test |
| --- | --- | --- | --- |
| 1 `mallocFor` | the finalizer was never cancelled: free a block early, the address goes to a new owner, the first owner's collection frees the new owner's live block. Reproduced on trunk `9623630` in Node with `--expose-gc` | each block gets a token; `free` unregisters it, and the finalizer also checks the token is still the address's current one | `slab-selftest.js`, "collecting the first owner does not free the block of the second owner" (fails on the old code, passes now) |
| 2 exhaustion | plain `Error`, undocumented | every allocation failure throws `slab.OutOfMemory` (exported class `SlabOutOfMemory`, a RangeError, `code: '3RS_OOM'`) and changes nothing; a refused `memory.grow()` is turned into the same error; `slab.tryMalloc( bytes )` returns 0 instead. Existing `try / catch` in raycast keeps working | "malloc beyond the limit throws", "tryMalloc returns 0", "a failed malloc changes nothing" |
| 2 workspace | a build's workspace could not be given back | `slab.scratch( bytes )`: one shared block for the duration of a synchronous call, not zeroed, only grows. `slab.shrink( ptr, bytes )`: gives back the tail of a block, head keeps its address. `malloc` now splits a larger free block when its own size class is empty, so a freed tail is usable by any smaller request. A block freed at the very top of the heap lowers the top | shrink, scratch and top-of-heap checks |
| 3 signed shifts | `>> 2` on a byte address above 2^31 gives a negative index: 19 places in `slab.js`, plus `& ~ 7` in the bump allocator. geom hit the RangeError at 2.1 GB | all are `>>>` or plain arithmetic now | `--high` mode: pads the heap past 2 GiB, then builds 9000 objects, a column, arena blocks and a traversal order up there and updates the tree. With the shifts put back the test does not pass (it hangs). Runs in the gate as `3rs/diff/slab.scenario.mjs` |
| b host imports | `#[link(wasm_import_module = "env")]` from geom | it is right; kept | kernel export `seam_host_call( which, x, y )` calls each of the 19; the selftest compares every one with `Math.*` over 8 inputs with `Object.is`. `seam_exact_call` does the same for `crate::exact` |
| c zero fill, 1 GiB cap | | `slab.mallocRaw( bytes )` skips the fill; size classes are computed without 32-bit operations, so a block can be anything the 4 GiB memory can hold | "mallocRaw leaves a reused block as it was" |
| d memory never returns to the page | a wasm memory cannot shrink | not fixable; said so in the API comment. `scratch`, `shrink` and block splitting are what keeps the high-water mark down | |

Selftest: 6046 checks, 0 failed, in Node 22 (`--expose-gc --high`) and Chrome 156 (`--chrome --high`), memory 2 MB to 2640 MB; `growth: 'fixed'` 6035 / 0. Differential `matrix-dirty` 20 of 20 seeds exact. Quick gate against trunk `23dfdf0` (after the anim merge): PASS (unit +0 -0, oracle, 5 differential scenarios including the new `slab`, 319,708,698 cases, 0 mismatches, GL trace 20 of 20 identical; kernel.wasm +1,346 B for the two test hooks; three.core.js + three.module.js +7,615 B).

Limits that remain: the arena never merges neighbouring free blocks; `scratch` is one block shared by all organs, so it must not be held across a call into another organ; the two garbage-collection checks run only where `gc()` exists, not in the gate.

New names: `slab.tryMalloc`, `slab.mallocRaw`, `slab.shrink`, `slab.scratch`, `slab.OutOfMemory` (`SlabOutOfMemory`); kernel exports `seam_host_call`, `seam_exact_call`.

## Still open on seam2

Item 4 (shared order arena, per-root invalidation, bounding-sphere column), item 5 (bundle size), and the anim adopter's list (Rust setter for `matrixWorldNeedsUpdate`, `isHandedOut`, the `worldOf` sweep of `src/`, live-binding typed arrays).

Gate ports: two gate runs at once collide on 8310-8319. The gate already honours `GATE_PORT` (ten ports from there; I ran with `GATE_PORT=8330`). The README line saying so has to be added by the gate's maintainer: the gate fails any change that touches its own files, so I left `3rs/gate/README.md` alone. Suggested text: "Two gate runs on one machine at the same time collide on these ports: give each its own range, e.g. `GATE_PORT=8330`."

## seam2 (a): what the anim adopter asked for

New names (nothing renamed):

| name | where | what |
|---|---|---|
| `mark_needs_update(slot)` | `kernel` crate root | `matrixWorldNeedsUpdate = true` from Rust (F_NEEDS + ANY). Organs no longer need the flag byte address passed from JS. |
| `handed_out(slot)` | `kernel` crate root | the exposed byte: 1 local, 2 world. |
| `isHandedOut(obj)` / `HANDED_LOCAL`, `HANDED_WORLD` | `src/wasm/slab.js` | same answer from JS; stock and foreign objects answer 3. Replaces reading `U8[obj[kF] + 1]`. |
| `needsWorldUpdate(obj)` | `src/wasm/slab.js` | the JS side of `mark_needs_update`, without the accessor. |
| `MEM_F64, MEM_F32, MEM_I32, MEM_U32, MEM_U16, MEM_I16, MEM_U8, MEM_I8` | `src/wasm/slab.js` | live bindings of the whole-memory typed arrays (as `FLAG_BYTES`), for hot accessors. |

`worldOf` / `localOf` sweep of `src/` (read-only sites that do not keep the reference). Moved, 19 files, 46 sites:
AudioListener (decompose), PositionalAudio (decompose), Camera (getWorldDirection, updateMatrixWorld, updateWorldMatrix: 4 sites), StereoCamera (reads of `camera.matrixWorld`), Raycaster (setFromCamera, setFromXRController), Box3 (expandByObject: 2), Frustum (intersectsObject, intersectsSprite: 3), LightShadow (updateMatrices: 2), Points / Line (raycast: 4), LOD (getObjectForDistance, update: 3), Sprite (raycast: 3), InstancedMesh (raycast), BatchedMesh (raycast, onBeforeRender: 5), DirectionalLightHelper (2), SpotLightHelper (4), HemisphereLightHelper (1), SkeletonHelper (3), `Object3D.toJSON` (`localOf`).

Left, with the reason:
- `Vector3.project/unproject` (`camera.matrixWorld`): Vector3 cannot import slab.js. slab.js extends Vector3, so a program whose entry is `src/math/Vector3.js` would hit the class before it exists. Consequence: `Raycaster.setFromCamera` still hands out the camera's world matrix through `unproject`. The fix belongs in Raycaster (inline the two multiplies) or in a split of slab.js; not done, to keep the diff small.
- `BufferGeometry.lookAt` (`_obj.matrix`): one module-private object, handed out once; same import-cycle question, no gain.
- Helpers that alias (`this.matrix = light.matrixWorld`: DirectionalLight, HemisphereLight, PointLight, Skeleton, Camera helpers): a hand-out by design.
- Writes: `Object3D.applyMatrix4`, `Skeleton.pose`, `ObjectLoader`, StereoCamera's `cameraL/R.matrix`, `_mesh.matrixWorld = …` in InstancedMesh / BatchedMesh raycast.
- Object3D's stock (kill switch / foreign) paths, `NodeMaterialObserver`, everything under `src/renderers/` and `src/nodes/` (organ/mv).

Checked: unit `UnitTests.html` 1982/0 and `UnitTestsAddons.html` 145/0 for `{}` and `{"off":true}`; node matrix-dirty 60 seeds bit-exact; Chrome matrix-tree + matrix-dirty 6 seeds bit-exact; selftest 6055 checks 0 failed with `--high` (new: Box3.setFromObject, Frustum.intersectsSprite, toJSON, LOD.update leave `isHandedOut` at 0; `needsWorldUpdate`; `MEM_*` follow growth); every touched module loads as a program entry; quick gate PASS (size: kernel.wasm +0 B, bundles +31 B; trace 20/20).
Not measured: whether the sweep moves any benchmark. It removes hand-outs, which cost per pass only for objects that were not already handed out by the renderer.

## seam2 (b): one order, per-root invalidation, world spheres

**One order.** The block the matrix update walks is now the block cull asked for: 3 u32 per position in
`Object3D.traverse()` order: slot, position one past the subtree, position of the parent (0 for the root). That is
cull's own layout (`cull.rs` reads `order.add(k * 3)`), so cull can pass `orderOf(scene).ptr` where it passes its own
`c.ptr` today and drop its walk and its block.

- `orderOf(root)` (also `slab.orderOf`) returns `{ ptr, count, objs, partial, stamp }`, building it if the tree changed; null for an object without a slot. `objs[k]` is the Object3D at position k (cull's `c.objs`). `stamp` is unique per build: an adopter keeps it next to what it derived and rebuilds its own side when it differs.
- The kernel only reads the order now (`seam_update(order: *const u32, ...)`). The two flag bits the old pairs carried in `end` are gone: whether a JS-driven child gets `force` is `position < u_until`, which the glue already had.
- JS-driven subtrees (pivot, replaced matrix, camera and other overriding classes) are in the order, because cull needs every node; the matrix pass steps over their positions and calls them as before.
- `partial` is true if something below the root is not listed: an object born with the matrix organ off, a non-Object3D child, a child whose `.parent` is not the node listing it. cull's `c.stock` case.
- ABI 4 (the order layout changed; nothing outside slab.js called `seam_update`).

**Per-root invalidation.** New `treeChanged(node)`: add, remove, attach, pivot on/off, a replaced matrix or an instance override now mark only the cached orders of `node` and its ancestors (at most 64 levels up; deeper than that, every order is rebuilt as before). `topologyVersion()` still changes on every such event and `bumpTopology()` still invalidates everything, so anim and cull work unchanged. Node 22, 100k-node tree, one child added and removed per frame in a different tree: update of the untouched tree 5.4 to 6.6 ms before, 0.36 to 0.59 ms after (two runs each, machine shared with other agents; the tree that changed still pays its own rebuild, about 5.5 to 7.7 ms). What is left of the untouched tree's cost is the kernel pass looking at every node once, because any write anywhere ends the "nothing changed" shortcut; that shortcut is still global.

**World spheres.** `setLocalSphere(obj, x, y, z, r)`, `clearLocalSphere(obj)`, `worldSphereOf(obj)` (index into `slab.F64`, or -1), and in Rust `kernel::world_sphere(slot) -> *const f64` (null if none). Column `sphere`, 72 bytes per slot, created the first time a sphere is set. Result is `Sphere.copy(local).applyMatrix4(matrixWorld)` bit for bit, projective matrices included.
One deviation from the brief, on purpose: the sphere is not written during the matrix update. It is recomputed when asked for, if the slot's world version has moved since it was last computed. Same answers, and objects nobody culls cost the update nothing; the price is one u32 compare per read. If the eager form is wanted (a consumer that reads the column without calling), it is a few lines in `node()`; say so.
Not covered: an object whose matrix was replaced (`kForeign`) answers -1 from JS, and from Rust the caller must not ask (its world is not in the slab); cull already routes those to stock.

**Raycaster.setFromCamera** no longer hands out the camera's world matrix: the two `unproject` multiplies are inlined with `worldOf(camera)`. Bit-identical to `unproject` (selftest compares both camera kinds).

Names for cull's agent, nothing it uses was renamed or changed in meaning: `kI, kF, kSlot, kForeign, kMatrixWorld, XF_WORLD, FLAG_BYTES, slab, organOff, worldOf, topologyVersion, bumpTopology` are as they were.

Checked: unit core 1982/0 and addons 145/0 for `{}`, `{"off":true}`, `{"growth":"fixed"}`; node matrix-dirty 60 seeds bit-exact (pivots, replaced matrices, cameras, reparenting all go through the new order); selftest 6076 checks 0 failed in Chrome 156 with `--high`, 6067 in Node 22. New checks: order equals a traversal (400- and 300-node random trees with cameras, pivots, replaced matrices); add / remove / pivot / replaced matrix rebuild their own root and leave another root and an unrelated subtree alone; 100-deep chain; stock object gives `partial`; 399 world spheres bit-equal to stock, none recomputed when nothing moved, hand-written projective world matrices; setFromCamera.
Not done: cull itself is not moved onto `orderOf` (its tree, its agent). The matrix differential does not exercise `orderOf` readers other than the matrix update; the selftest does.

## seam2 (c1): bytes, measured; custom sections stripped; why the optimisation level stays

Tool: `node 3rs/size-report.mjs [tree ...]` (new). It builds with the tree's own rollup configuration through the gate's build worker, minifies with terser (`--module --compress --mangle`), and reads every `src/wasm/*.wasm.js`.

three.core.js (three.module.js is byte-identical to stock in all three: 658,900 raw / 374,551 min / 87,827 min+gzip):

| | raw | gzip | minified | minified + gzip |
|---|---|---|---|---|
| stock r187 | 1,474,799 | 290,444 | 395,485 | 103,477 |
| trunk f2e2bdc + seam2 (b) | 1,771,079 | 393,088 | 566,464 | 173,657 |
| this commit | 1,767,743 | 391,477 | 563,128 | 172,310 |
| over stock, this commit | +292,944 | +101,033 | +167,643 | +68,833 |

Kernel: 78,129 B -> 75,627 B (gzip 32,840 -> 31,725); as embedded base64 104,280 -> 100,944 B (gzip 44,773 -> 43,349). The change is `strip = true` in the release profile: the name, producers and target_features sections go; code is untouched.

Where the +168 kB minified is: the embedded kernel is 101 kB of it (base64 costs a third over the binary and compresses worse: 43 kB gzipped against 32 kB for the binary). The rest, about 67 kB minified, is glue JS of five organs and the seam.

Size-conscious flags, whole crate, measured before choosing (Node 22, three rounds interleaved, min / median ms; machine shared with other agents, so read differences under about 5% as noise):

| opt-level | kernel bytes | matrix update, 100k nodes all moved, flat | same, fan-out 8 | BatchedMesh cull 200k, unsorted | sorted |
|---|---|---|---|---|---|
| 3 (kept) | 78,129 | 3.67 to 4.14 / 3.96 to 4.61 | 3.64 to 3.82 / 3.86 to 4.40 | 5.46 to 5.54 | 8.47 to 8.72 |
| 2 | 69,846 | 4.33 to 4.37 / 4.51 to 4.84 | 4.40 to 4.57 / 4.56 to 5.12 | 5.38 to 5.43 | 8.53 to 8.75 |
| s | 55,837 | 5.34 to 5.46 / 5.69 to 5.75 | 5.39 to 5.54 / 5.85 to 5.97 | 7.88 to 7.94 | 9.17 to 9.26 |
| z | 58,137 | not measured | | | |

So opt-level 2 costs the matrix update about 15% and `s` about 40%; neither is allowed. BatchedMesh's cull is unchanged at 2 and 45% slower at `s`. A flag is per crate, so nothing more is free while everything is one crate. After the split (c2) each module has its own profile, and each off-frame organ can take 2 or `s` if its own benchmark holds; that is where the remaining kernel bytes are.

Not done, offered: embedding the kernel deflated (base64 of a raw-deflate stream plus a small synchronous inflater in JS, about 1.5 kB minified). Estimated from the numbers above: about 57 kB less raw and about 10 kB less gzipped for the whole kernel, for roughly a millisecond at load. Browsers have no synchronous built-in inflate, so it means shipping one. Not measured; say if wanted.

## seam2 (c2): the kernel split into a core module and one module per off-frame organ

**What ships now.** Five wasm modules from one source tree, all importing the same `WebAssembly.Memory`:

| module | file | wasm bytes (gzip) | instantiated |
|---|---|---|---|
| core (seam, matrix update, world spheres) | `src/wasm/kernel.wasm.js` | 7,125 (3,346) | when three loads |
| anim | `src/wasm/anim.wasm.js` | 13,316 (5,434) | first Skeleton.update / skinning bounds / mixer evaluation in wasm |
| batched | `src/wasm/batched.wasm.js` | 13,283 (6,233) | first BatchedMesh / InstancedMesh call that reaches the kernel |
| geom | `src/wasm/geom.wasm.js` | 24,349 (9,495) | first geometry operation above its size threshold |
| raycast | `src/wasm/raycast.wasm.js` | 18,246 (8,212) | first BVH build |

Before: one module of 75,627 B compiled at import. Decode + compile at import, Node 22, median of 20: 6.3 ms before, 0.44 ms now (raycast's module alone: 1.7 ms, paid at its first use). A selftest check holds this: building and updating a scene leaves `slab.loaded` empty.

**How.**
- `3rs/kernel` is still one crate. Cargo features `core`, `anim`, `batched`, `geom`, `raycast` select what a build contains; `3rs/build.sh` builds once per feature and writes `src/wasm/<name>.wasm.js`. Organ sources are untouched (`crate::world`, `crate::mul`, `crate::host::js_sin` still resolve: the shared inline layer of `lib.rs` is compiled into every module).
- One memory, one allocator. Separately linked modules cannot share Rust statics, so the two things they shared moved to fixed addresses: the column directory and a small `Globals` record (the ANY byte, the sphere column id). Each module's own stack and statics sit in a window fixed at link time (`--global-base`). The map is in `3rs/kernel/src/lib.rs` ("memory map"): core below 0x20000, shared 0x20000, organ windows of 0x40000 from 0x70000 (anim, batched, geom, raycast; four free), heap from 0x270000. `3rs/build.sh` instantiates each module after building it and fails the build if its statics leave its window. All dynamic memory still comes from slab.js.
- `slab.loadOrgan(name, base64)` instantiates synchronously against the slab's memory with the same host Math imports; `slab.loaded` lists what has been instantiated. Each glue file got four lines: an import of its `*.wasm.js` and `K()`, which loads on first call; its kernel calls go through `K()`.
- The initial memory is 3 MiB instead of 2 (the first 2.4 MiB are the fixed map; untouched pages cost address space only).

**For organ agents.** A render-path organ (cull, mv, submit) goes in the core: `#[cfg(feature = "core")] mod cull;` in lib.rs, exports reached through `slab.kernel` as before. An off-frame organ gets a feature in `Cargo.toml`, a `module` line in `3rs/build.sh` with the next free window, and the `K()` pattern in its glue. `slab.kernel.<organ>_fn` no longer exists for anim, batched, geom, raycast (`3rs/bench/batched/micro.mjs`'s second half used `st.ex`, which was already broken before this change; its first half is what I measured with).

**Bytes** (three.core.js; three.module.js unchanged):

| | raw | gzip | minified | minified + gzip |
|---|---|---|---|---|
| before the split (c1) | 1,767,743 | 391,477 | 563,128 | 172,310 |
| after the split | 1,770,922 | 397,507 | 564,564 | 178,304 |

The single-file bundle got 6 kB bigger gzipped, not smaller: five base64 strings compress worse than one, and the shared inline layer and one sort routine are now in more than one module (wasm total 76,319 B against 75,627). What the split buys in this commit is load time, not bytes.

**Speed, no regression** (Node 22, three interleaved rounds against trunk fe575eb, min ms): matrix update 100k all moved, flat 3.59 to 3.88 trunk / 3.58 to 3.64 split; fan-out 8: 3.72 to 3.96 / 3.61 to 3.82; BatchedMesh cull 200k unsorted 5.51 to 5.83 / 5.39 to 5.52; sorted 8.42 to 11.08 / 8.49 to 8.71.

**Tree-shaking: measured, and not what the brief hoped.** Rollup, entry importing from `src/Three.Core.js`:

| app imports | stock r187 | this commit | wasm strings kept |
|---|---|---|---|
| Object3D only | 206,963 B | 788,504 B | core, batched, geom, raycast |
| Scene, Mesh, BoxGeometry, camera | 476,855 | 814,888 | core, batched, geom, raycast |
| the same + Raycaster | 471,445 | 809,624 | core, batched, geom, raycast |
| Scene + AnimationMixer | 327,560 | 932,366 | all five |

Two separate findings:
1. Only anim's wasm drops out when unused. The others stay because the glue is called from methods of classes every page keeps (`Mesh.raycast`, `BufferAttribute`, `Box3`), and a bundler cannot drop a method. Next step below fixes this for raycast and batched by having the feature's own class hand the wasm to the glue (`Raycaster`, `BatchedMesh`, `InstancedMesh`); geom cannot be fixed that way, it is used by `BufferGeometry` itself.
2. Much larger, and not about wasm: an app that imports only Object3D gets 788 kB where stock gives 207 kB. The organ glue files have module-level side effects (prototype reads such as `BufferAttribute.prototype.getX`, `Mesh.prototype.raycast`, `slab.onGrow(...)`, `slab.addColumn(...)`, `animRegisterObject3D`), and Object3D imports anim.js, which imports the interpolants and BufferAttribute. That defeats tree-shaking for most of core. This predates the split (the organs' merges brought it) and is each organ's glue to fix; it is the biggest byte item on the list for anyone who bundles from source. Not measured: the same through the published `build/` files, where three itself shakes poorly.

Checked: unit core 1982/0 and addons 145/0 for `{}`, `{"off":true}`, `{"growth":"fixed"}`; node matrix-dirty 20 seeds bit-exact; selftest Chrome 156 `--high` 6080 checks 0 failed, `{"growth":"resizable"}` 6070/0, Node 6071/0; quick gate PASS (6 differential scenarios, 437,887,124 cases, 0 mismatches; trace 20/20). The gate's size line reads only `kernel.wasm.js` (7,125 B, -68,502): see the proposal in (c3).

Options not taken: embedding the modules deflated with a small synchronous inflater (estimated about 57 kB raw and 10 kB gzipped less across all modules; not measured); a per-module optimisation level (each off-frame module can now be built at 2 or `s` by changing the last argument of its line in `3rs/build.sh`, once its own benchmark is shown to hold; whole-crate numbers are in (c1)).

## seam2 (c2b): raycast and batched wasm are droppable by a bundler

The glue of an organ is reached from methods every page keeps, so importing the wasm there puts it in every bundle. Now the class the feature belongs to hands the module's bytes to the glue in its constructor: `Raycaster` calls `raycastWasm(RAYCAST_WASM_BASE64)`, `BatchedMesh` and `InstancedMesh` call `batchedWasm(BATCHED_WASM_BASE64, ...)`. Until one has been constructed the organ counts as off and three's own code runs (same results; that is the kill-switch path). A bundle without the class has no reference to the string.

For batched that needed one more thing: `batchedRegister(BatchedMesh)` and `instancedRegister(InstancedMesh)` were module-level calls, which keep both classes, and everything they import, in every bundle. The stock methods they recorded are now taken by a pure-annotated expression at module load and handed over in the constructor with the wasm. Same snapshot moment as before, so a page that replaces `InstancedMesh.prototype.getMatrixAt` still gets stock behaviour. `batchedRegister` / `instancedRegister` still exist, unused.

Rollup, tree-shaking on, entry importing from `src/Three.Core.js` (`node 3rs/shake-report.mjs [tree ...]`, new), bytes unminified:

| app imports | stock r187 | trunk fe575eb (one kernel) | split (c2) | c2b, before cull's merge | c2b on trunk 5c731fe (with cull) | trunk 5c731fe itself |
|---|---|---|---|---|---|---|
| Object3D only | 206,963 | not measured | 788,504 | 382,684 | 657,672 | 841,972 |
| Scene, Mesh, BoxGeometry, camera | 476,855 | | 814,888 | 645,473 | 684,052 | 868,351 |
| the same + Raycaster | 471,445 | | 809,624 | 684,957 | 723,538 | 863,089 |
| Scene + AnimationMixer | 327,560 | | 932,366 | 526,512 | 801,540 | 967,758 |

Wasm strings kept after c2b: core and geom always; raycast only with Raycaster; anim only with the mixer; batched in none of the four. geom stays because `BufferGeometry`, `BufferAttribute` and `Box3` call it; it costs bytes but is still compiled only on first use.

What the table also shows: cull's merge put 275 kB back into the Object3D-only app (382,684 to 657,672). `Object3D.js` imports `cull.js`, and something at its module level keeps a large part of core alive, as batched's registration calls did. I did not chase it (cull's file, merged while I worked); the method is the one used here: no module-level call that takes a class, snapshots through a pure-annotated expression. The same audit is due for `anim.js` (prototype reads at module level, `slab.addColumn`, `slab.onGrow`) and `geom.js`.

Final bytes on trunk 5c731fe (`node 3rs/size-report.mjs`), three.core.js / three.module.js:

| | raw | gzip | minified | minified + gzip |
|---|---|---|---|---|
| stock r187 | 1,474,799 / 658,900 | 290,444 / 129,714 | 395,485 / 374,551 | 103,477 / 87,827 |
| trunk 5c731fe (one kernel, 80,880 B) | 1,804,812 / 660,362 | 403,797 / 130,057 | 580,858 / 374,945 | 179,357 / 88,001 |
| this branch | 1,809,622 / 660,362 | 411,511 / 130,057 | 582,449 / 374,945 | 186,114 / 88,001 |

Modules on this branch, wasm bytes (gzip): core 12,391 (6,082), now including cull; anim 13,316 (5,434); batched 13,283 (6,233); geom 24,349 (9,495); raycast 18,246 (8,212). Sum 81,585 against 80,880 in one piece.
So for the single prebuilt file the split is a cost of about 7 kB minified + gzip, and what it buys is 0.4 to 0.9 ms instead of about 6 ms of compile at import (Node 22; the with-cull core was not timed separately) and bundles from source that leave out what they do not use.

Checked on the commit before the rebase over cull: unit core 1982/0, addons 145/0 for `{}` and `{"off":true}`; selftest Node 6071/0; quick gate PASS. After the rebase: see the state paragraph.

## seam2 (c3): proposal for the gate's size component

Today the component reads `src/wasm/kernel.wasm.js` and the two bundles, reports deltas against the base, and never fails. After the split its kernel line sees one module of five. Proposal (I did not touch `3rs/gate/`):

1. **Read every module.** For each `src/wasm/*.wasm.js`: decode the `*_WASM_BASE64` string, report bytes and gzip, head and base. `3rs/size-report.mjs` has the loop (regex `_BASE64\s*=\s*"([A-Za-z0-9+/=]*)"`).
2. **A budget file in the repo, not in the gate:** `3rs/size-budget.json`, changed only by a commit that says why, for example

   ```json
   { "wasm": { "kernel": 16000, "anim": 15000, "batched": 15000, "geom": 27000, "raycast": 20000, "*": 12000 },
     "bundle": { "three.core.js": { "minGzipOverStock": 90000 }, "three.module.js": { "minGzipOverStock": 1000 } },
     "shaken": { "Object3D only": 700000 },
     "stock": { "three.core.js": { "minGzip": 103477 }, "three.module.js": { "minGzip": 87827 } } }
   ```

   The numbers above are today's sizes plus about 10% (core: 12,391 now; it will grow with mv and submit, so its budget is the one to argue about each time). `"*"` is the budget of a module nobody listed, so a new organ has to state its size.
3. **Fail thresholds.** FAIL if a module is over its budget; FAIL if `three.core.js` or `three.module.js`, minified + gzip, exceeds stock by more than its budget (minified + gzip because that is what a page downloads; the raw number the gate prints now is dominated by comments and base64); FAIL if any single commit grows the sum of all wasm modules by more than 4,096 B or minified + gzip core by more than 2,048 B without the budget file changing in the same commit. Otherwise PASS and print the table.
4. **Track tree-shaking as a number.** Run the four entries of `3rs/shake-report.mjs` against head and base and report bytes and which wasm strings survive; FAIL if "Object3D only" grows by more than 5% against base, or if a wasm string appears in an entry where the base did not have it. This is the check that would have caught the 207 kB to 842 kB regression when it happened. It costs four rollup runs, about 10 s.
5. **Core stays small by rule.** FAIL if an export whose name does not start with `seam_` or a render-path organ's prefix (`cull_`, later `mv_`, `submit_`) appears in `kernel.wasm.js`: an off-frame organ built into the core by mistake shows up there first.
6. Minification needs terser, which is already in `node_modules`; `--quick` can afford it (3 s per file).

### State and next step (for whoever continues)

State: branch `seam2`, worktree `/home/giblfiz/hearth/3rs-wt/seam2`, rebased on trunk 5c731fe (cull merged). Items (a), (b), (c1) are on trunk. (c2) the split, (c2b) droppable raycast / batched wasm and (c3) the proposal above are committed on `seam2` as one commit on top of trunk and not yet merged. Rebuild all modules with `sh 3rs/build.sh` (on a rebase conflict in any `src/wasm/*.wasm.js`, take either side and rebuild; a render-path organ's `mod` line in `3rs/kernel/src/lib.rs` needs `#[cfg(feature = "core")]`). Quick gate: `GATE_PORT=8330 PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome node 3rs/gate/run.mjs --quick --base trunk`.
Next, in order: (1) the coordinator merges `seam2`; organ agents on older bases must rebuild with `3rs/build.sh` after merging and move any `slab.kernel.<anim|batched|geom|raycast>_*` call to their glue's `K()`. (2) Audit module-level side effects in `src/wasm/cull.js`, `anim.js`, `geom.js` with `node 3rs/shake-report.mjs` until "Object3D only" is near the 382,684 B it reached before cull's merge; stock is 206,963. (3) Per-module optimisation level: try `2` and `s` for geom and raycast (last argument of their lines in `3rs/build.sh`), keep only what their own benchmarks (`3rs/bench/raycast`, geom's) show as no slower. (4) Optional: deflate-embedded modules with a synchronous inflater (estimate in (c1)).

## Tree-shaking (branch `shake`, on trunk 491b086)

**What was a side effect.** A bundler keeps every module-level statement it cannot prove harmless in every module the entry graph reaches, and `Three.Core.js` reaches all of them. So one registration call anywhere kept its class, and everything that class imports, in every bundle:
- in three's files: `geomBind( BufferAttribute.prototype )` (kept BufferAttribute, all of `geom.js` through its hooks object, and GEOM's wasm), `registerPropertyBinding( PropertyBinding.prototype )` (PropertyBinding and anim's glue), `markStockFrustumTest( X.prototype.intersectsFrustum )` in Mesh, Line, Points (the three classes, BufferGeometry, Material, Ray, Triangle ...), and the three `register*( Object3D.prototype )` calls at the bottom of Object3D.js;
- in the glue: `batched.js` (`Mesh.prototype.raycast` read at load, `defineFlag` / `defineProperty` on InfoView's prototype, `slab.onGrow(...)`, a bare `new FinalizationRegistry`), `anim.js` (stock-getter snapshots of BufferAttribute, InterleavedBufferAttribute, the interpolants, Vector3, Quaternion; a bare registry), `geom.js` and `raycast.js` (bare reads of `globalThis.__3RS` and its fields, `GATHER_TYPES.add`, the geomArena warning), `cull.js` (an unannotated `new Vector4()`).

**What changed.** No behaviour change; wasm modules byte-identical (`3rs/build.sh` reproduces them).
- Snapshots of stock members stay at module load (same moment, so a page that patches a prototype later still gets stock behaviour) but are written as `/*@__PURE__*/` IIFEs, and are handed to the glue by the class's constructor on its first construction: Object3D (`_organStock` + `_bindOrgans()`), PropertyBinding (`registerPropertyBinding( proto, stock )`, new optional second argument), Mesh / Line / Points (mark on first construction). Before the first construction there is no instance for the glue to test, so nothing it decides can differ.
- `BufferAttribute`: the `Symbol.for( '3rs.geom' )` hook is still installed when BufferAttribute.js loads (BufferGeometryUtils reads it at its own load), as a plain `Object.defineProperty` on the class's own prototype, which rollup drops together with the class. `geom.js` exports `geomHooks` and `kGeom`; `geomBind` now only records the prototype, on the first construction; the three `BAp` tests say "not eligible" while it is null.
- batched: InfoView is built inside a pure IIFE; `slab.onGrow` is registered when the first block is handed out (`adopt`), not at load (before that `live` is empty, so the listener had nothing to do); `meshRaycast` is a pure snapshot.
- Config reads (`__3RS`, `alwaysWasm`, `geomArena`, `raycastMinTriangles`, `raycastTrust`) and `GATHER_TYPES` are pure IIFEs; registries and `_v4` are annotated. The geomArena misconfiguration warning moved inside `GEOM_ARENA`'s IIFE: still printed at load, but only by a program that contains the geom organ.

Rollup, entry from `src/Three.Core.js` (`node 3rs/shake-report.mjs`), bytes unminified:

| app imports | stock r187 | trunk 491b086 | shake | wasm kept, trunk | wasm kept, shake |
|---|---|---|---|---|---|
| Object3D only | 206,963 | 657,672 | 296,613 (1.43x stock) | KERNEL GEOM | KERNEL |
| Scene, Mesh, BoxGeometry, camera | 476,855 | 684,052 | 637,937 | KERNEL GEOM | KERNEL GEOM |
| the same + Raycaster | 471,445 | 723,538 | 678,116 | KERNEL GEOM RAYCAST | KERNEL GEOM RAYCAST |
| Scene + AnimationMixer | 327,560 | 801,540 | 461,066 | KERNEL ANIM GEOM | KERNEL ANIM |
| Vector3 only (not in the script) | 52,708 | 657,689 | 108,360 | KERNEL GEOM | KERNEL |

What remains over stock in each case is organ code the app actually reaches: for Object3D only, slab.js 52 kB (half of it comments), the core wasm string 17 kB, Object3D's seam lines 9 kB, cull 7 kB and anim 5 kB (the cull column and the SlabEuler/Layers views every slab-backed object uses). With a Mesh: geom.js + its wasm 61 kB (BufferGeometry's methods call it; a bundler cannot drop a method) and raycast.js 3 kB (Mesh._computeIntersections). BATCHED is kept by none.

**Not made lazy, and why.** `slab.js` instantiates the core kernel at import (the seam; three's import stays synchronous, and every page with an Object3D needs it). Three column/arena allocations still run at load: cull's column, its 400-byte params block and `cull_init`; anim's `anim_rot_stale` column; anim's 32 kB mixer command buffer (`CMD`). They keep almost no code (slab is kept anyway) and moving them would change the memory map every organ was tested against; the command buffer is the one worth moving later (it is used only by the mixer). They are why even a Vector3-only app carries KERNEL: the price of the seam, 55 kB unminified over stock.

Bytes of the prebuilt file (`node 3rs/size-report.mjs`), three.core.js: trunk 1,809,622 raw / 411,511 gzip / 582,449 min / 186,114 min+gzip; shake 1,814,544 / 413,098 / 583,299 / 186,417 (+303 B min+gzip: comments and IIFE wrappers). three.module.js unchanged.

Checked: quick gate PASS against trunk (unit +0 −0; oracle 4985 cases × 3 configurations bit-exact; diff 7 scenarios, 438,711,428 cases, 0 mismatches; GL trace 20/20 identical); a Node smoke (geom hook present at load, geom / anim / raycast / batched all reach wasm, same numbers as trunk).

### State and next step

State: branch `shake`, worktree `/home/giblfiz/hearth/3rs-wt/shake`, one commit on trunk 491b086, not merged. Next: (1) merge; organ agents adding glue follow the rule now in practice here — no module-level statement in `src/wasm/<organ>.js` or in a three file may call into glue, write a prototype other than the class's own, or read a global; stock snapshots are pure IIFEs handed over by the owning class's first construction. (2) Put the shake check in the gate (proposal (c3) item 4; budget "Object3D only" at about 310,000 B and fail on any new wasm string per entry) so this does not regress silently again. (3) Optional: allocate anim's command buffer on the mixer's first update, and consider whether cull's column could be added on the first slot (the seam already adds the sphere column late), which would leave a math-only bundle with only slab.js and the kernel.
