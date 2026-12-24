# retain: nothing 3rs holds keeps a user's object alive longer than r187

Branch `fix/retain`. Organ files: `cull.js`. Other owners' files touched, all small: `slab.js`, `shadow.js`, `render.js`, `batched.js`, `raycast.js`, `anim.js`.
The kernel source is unchanged.

## The leak

`SG` / `SM` in cull.js mapped a slot to its geometry and material, strongly, for the whole module; a FinalizationRegistry cleared them when the mesh died.
A material or geometry that led back to the mesh (onBeforeCompile, userData, a dispose listener) kept it alive for good.
first-touch's `retain.mjs`: 200 of 200 meshes kept in those four rows on the base (2039345), 0 in r187. **Now 0 in all six rows.**

## What replaced it, and why

- **By order position, on the scene's own cache** (`c.geos`, `c.bmats`; the finder's suggestion). The cycle hangs off the scene, so the collector sees all of it.
  Refilled when the order or a binding changes, reading an object only where its record names another slot.
- **shadow.js reads the object** (`object[ kGeometry ]`, `object[ kMaterial ]`): it holds the object at that point anyway, and a shadow walk may use an order
  that cull has not decided. Measured cost: none (0.997).
- Not taken: more fields on the handle (inst: about 2% of a frame through cache misses; the main list push would touch every object again), and WeakRefs in
  the table (a deref per object per frame, and one WeakRef per binding).
- **A layout effect had to be put back.** The first version cost 1.1 ms of visibility in unique-moving:10000 (4.39 -> 5.47, every page) with the same reads per
  frame. The old table was where the collector first found each geometry, which put them side by side in memory. Confirmed with four trees: writing the
  bindings to an array nobody reads brings the time back, also when a microtask empties it. So cull.js notes the last 4,096 bindings until the running
  task ends. It holds nothing after that.

## Objects that leave the scene

Stock's render list holds what the last frame drew until the next render or `renderer.dispose()`, and nothing after `updateMatrixWorld` alone.
3rs also held the scene's order and cache until the next use, so `scene.clear(); renderer.dispose()` freed everything in stock and nothing here.
Now `treeChanged` notes an order that goes stale, and one microtask after the task drops its objects and the scene's cache, unless a render has rebuilt them.
In every tested case 3rs now keeps no more than stock.

## Audit: every module-level container in src/wasm

"Pinned" = could a cycle through user data keep it alive.

| Where | Holds | Released | Pinned? |
|---|---|---|---|
| cull `SG` `SM` `ST` | geometry, material by slot | mesh's death | **yes: removed** |
| cull `_pending` | table and opaque list of an unfinished sort | next pass | until then, after a sort that threw: **fixed** (WeakRef) |
| cull `_lodDone` | LODs with their own update | next pass | same, after a throw: **fixed** (WeakSet) |
| cull `_geos` `_mats` (new) | last 4,096 bindings | end of the task | no |
| cull `_stale` `_pos` `_before` `_order` `_stockN` | numbers | | no |
| cull `_tmp` `_lists` | render items | nulled in the same call | no |
| cull `_shifted` `_shiftedOpaque` | WeakRefs | | no |
| cull `protoOK` | prototypes, classes | never | yes: being fixed on test/first-touch, not touched here |
| slab order records | objects of a tree, on its root | rebuild | root alive: held removed objects, **fixed** (`dropLapsed`) |
| slab `_lapsed` (new) | order records | next microtask | no |
| slab `_objs` `_barriers` | the build under way | same call | no |
| slab `_pendingObjs` | objects born before a fetched kernel is there | when it arrives or fails | until then only |
| slab registries, `_blockOwner`, `Space.tokens` | slot numbers, `{ ptr, cap }`, plain tokens | | no |
| shadow `WK` and run state | the last walk's scene, camera, light, renderer, material | next shadow walk | for as long as none came: **fixed** (cleared after each walk) |
| shadow `internals`, mv `originals` | WeakMaps | | no |
| render `owners` | WebGLObjects of a renderer by depth, so its context | next render at that depth | same: **fixed** (numbers) |
| render `G` `M`, submit | numbers; program contexts sit on three's programs | | no |
| batched `live` | WeakRefs to states | | no |
| batched state `mesh` | the mesh, reached from texture images that a clone shares | | clone kept the source alive: **fixed** (WeakRef) |
| raycast registry's held value | index, position and their arrays | geometry's death | **yes** (`onUpload` closure): **fixed** (WeakRefs) |
| anim `current` | the running mixer | end of update | after a listener that threw: **fixed** (`mixerThrew` clears it; a WeakRef before fix/horse) |
| anim `_src.array` | last skinned arrays | next skinned bounds or raycast | until then: **fixed** |
| anim `ms.js` | bindings, on the mixer | next update | held uncached nodes: **fixed** |
| anim `protos.seen` | functions user code put on three's prototypes | next mixer update after they are restored | until then only |
| anim `keyframes`, `pmsSeen`, `animatedQuaternions`, registries, `_kinds` | WeakMaps, a WeakSet, addresses, numbers | | no |
| geom `fresh`, `_out`, `aPos` ... | WeakSet; last arena arrays (GEOM_ARENA only) | next build | plain arrays, no way back to an object |
| shape, parse, dispose | numbers; the two slot spaces | | no |

Known small holds, left as they are:
- `scene.children`, if user code replaces the array itself: the old array until that scene's next render.
- A bone taken out of `skeleton.bones`: until that skeleton's next update.
- Trees deeper than 64 levels, and `bumpTopology`: their orders let go at the next use, not in the microtask.
- A material swapped on a mesh that is never rendered again: until the scene's next render or tree change (stock's list holds a drawn mesh's old material as long).

A latent bug went with this: an upload callback that renders, inside a run of shadow casters, overwrote `WK` before the outer walk resumed from it.
The outer walk now keeps its own copies.

## Tests

- `3rs/test/retain/run.mjs` (gate scenario `retain`, about 25 s): 292 cases, 3,218 watched objects, this tree against pristine r187 in plain Node with a fake WebGL2.
  Eleven kinds (mesh, line, points, sprite, textured, material array, instanced, skinned, batched, LOD, LOD with its own update) times seven ways back to the
  object, made / updated / drawn / raycast; render targets, scenes, removals, disposed renderers, mixers, clones, user code that throws.
  It fails where 3rs keeps more than r187. Base: 168 of the 292 fail. Now none.
- `after.mjs`, same entry: 60 seeded programs that edit the tree, let the event loop turn and render; 230,378 GL calls equal to r187's.
- Mutants, each fix undone alone: 13 of 13 caught.
- V8 sometimes needs a few more collections (in both trees), so a failing case is looked at again with 40; a real hold fails both looks.
- `3rs/test/render/drawitems.mjs` failed on trunk since cull/coverage (10,612 of 124,717; not in the gate). The table was right and the expectation old:
  rows of sprites and material arrays name a group and no geometry slot. Updated, 124,717 of 124,717.

## Speed (Mac, whole frame CPU ms, base 2039345 against branch, 6 interleaved pages a side)

| Scene | Base | Branch | Ratio | Spotlight |
|---|---|---|---|---|
| moving:10000 | 3.326 | 3.365 | 1.012 (ranges overlap; 1.001 in the run before) | 1.3 |
| unique-moving:10000 | 30.222 | 30.126 | 0.997 | 1.3 |
| moving:10000:shadow | 7.694 | 7.670 | 0.997 | 4.4 |

The shadow row was taken before the 4,096 ring was added; that code runs only when a geometry or material is assigned.

## Merge points

- fix/anim-patch (merged here): its new `mixerAfterEvent` read `current` as the state itself; it now goes through the WeakRef like the others.
- test/first-touch edits `protoOK`, `setLayers()` and one line of `resume()` in cull.js; none of those lines is touched here.
- test/first-touch (b87ee3c) conflicts in one place, the order record in slab.js `buildOrder`: take its version and add `cache: null, lapse: null`.
- `slotGeometries` / `slotMaterials` are no longer exported by cull.js. Only shadow.js and `spaces.mjs` used them.

## State

Merge-ready: **yes**. Contains trunk cce2c49. Quick gate on Thor at 16dffc4 (only this report changes after it), 680 s:

```
deviations PASS; unit PASS +0 −0; oracle PASS 4985 x 3, 45 within tolerance (Thor's figure on a clean tree)
diff PASS 17 scenarios, 1,229,047,905 cases, 0 mismatches; trace PASS 25/25 streams, 83,159 GL calls
coverage PASS, all 10 organs unchanged; churn PASS, heap 17.1 MB (bound 17.5)
bundle PASS, largest +328 B (WebGLRenderer app); speed not measured (--quick)
```

- Mac rows are from before the merge of anim-patch, which touches no render code.
- Left: `protoOK` (test/first-touch) and the small holds listed above.
