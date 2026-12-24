# fix/slot-identity: a copy made by hand is its own object

A material or geometry copied with `Object.assign`, spread or `Object.create` after its source had been drawn was drawn as its source: own colour, `visible = false` and `drawRange` ignored. `clone()` was fine. Now all of these draw as in r187, and so do objects made with `Object.create( mesh )`.

## Cause and fix

`Space.claim` (slab.js) kept an owner's slot under an enumerable symbol property. `Object.assign` copies such a property and `Object.create` inherits it, so two owners shared one record. The slot is now a private field stamped on the owner with the return-override trick (`src/wasm/stamp.js`, 34 lines with comments). A private field is neither copied nor inherited, and holds nothing alive but the note, so the leak fixed in fix/retain does not come back.

Choice, measured on the M1, 10,000 owners, ns per operation:

| | read | write |
|---|---|---|
| symbol property (before) | 6.9 | 76 |
| **private field** | **10.2** | **142** |
| symbol + hasOwnProperty | 12.4 | |
| WeakMap | 16.2 | |

Nothing reads a stamp per object and frame except bind.js, per draw that changes geometry or material.

## Everything that was keyed on the object

| Where | Before | Now |
|---|---|---|
| slab.js `slotOf`, `claim`; dispose.js; bind.js (2 readers) | `owner[ space.key ]` | `space.handles.of( owner )` |
| raycast.js, a geometry's triangle copy | symbol; a copy went on using it after the source died and its memory was given back. Wrong hits only with `trustVersion`; by default the comparison noticed | stamp |
| raycast.js, a frozen geometry | threw "object is not extensible" | three's own raycast |
| render.js, a `LightShadow`'s draw tables | symbol; a copy kept tables freed with the source's shadow. No wrong frame provoked, but it wrote into memory it no longer owned | stamp |
| Skeleton | symbol | unchanged: checked per call, and registered on the skeleton itself |
| `kFace`, `kFaceStamp` (raycast) | numbers | unchanged, harmless |

A Proxy around a material or geometry gets a slot of its own, and draws as in r187.

## Object3D

- `Object.assign( new Mesh(), mesh )`: throws in r187 (`position` is read-only) and throws the same error here, for all nine classes tried. No slot is ever copied.
- `Object.create( mesh )` works in r187, and here it shared the mesh's flags and record: writes to the child changed the mesh, draws were wrong, one case crashed. Such an object now becomes one without a slot, i.e. three's own code (`lent()` in slab.js). That is asked when it is added to a tree, when it is the root of a matrix pass, and when a setter changes something. A scene with one in it takes three's own path.
- It is **not** asked per object and frame: not in `matrixWorldNeedsUpdate`, not in the order walk. An object pushed into `children` by hand, never written to and never `add()`ed, is therefore still taken for its source.
- Tried and dropped: private address fields on Object3D itself. Slower than `hasOwnProperty` (visible toggle 31 ns against 19, needsUpdate 31 against 5, make +8%).

Not covered, as before: `Object.assign( {}, mesh.rotation )` and the like lose their values, because the views (position, rotation, quaternion, layers) keep them in accessors on the prototype; for the same reason `Object.create( mesh.position )` writes through to the mesh. `clone()` and `copy()` are right.

## Speed (M1, headless Chrome, six interleaved fresh pages a side: trunk 378ab0e against the merge of it, 7bc6e70)

| CPU ms/frame | base | branch | |
|---|---|---|---|
| unique:10000 (own geometry and material each: bind.js per draw) | 25.601 | 25.526 | 0.997 |
| unique-moving:10000 | 26.395 | 25.964 | 0.984 |
| moving:10000 | 3.445 | 3.430 | 0.996 |

All within the spread of the pages; before the merge, against f43a02b, 1.004 / 0.994 / 1.009. Single operations in Node do cost more, best of 9, four runs, before the merge, ns per object:

| | base | branch |
|---|---|---|
| make a Mesh | 2134-2354 | 2234-2420 |
| `add()` | 26 | 40 |
| first update / rebuild of the order | 49 / 26 | 50 / 27 |
| `visible` changed | 5.4 | 19 |
| `matrixWorldNeedsUpdate = true` | 4.1 | 4.9 |
| a material never seen, bound | 94 | 119 |
| another known material, bound | 38 | 66 |

So 10,000 objects hidden or shown in one frame cost 0.14 ms more, 10,000 materials swapped 0.28 ms more. Writing the value a property already has costs nothing extra. If that is too much, the `borrows()` check in cull.js can go: `Object.create( mesh )` is then right only when it is added before it is changed.

## Tests

- `3rs/test/identity/run.mjs` (new): 99 cases against pristine r187, every draw with its program and matrices: 0 differ. The base differed in 27 of the first 63. Runs in the gate through `3rs/diff/retain.scenario.mjs`.
- The reviewer's `m02.mjs`: SAME. first-touch (from trunk): 47 fixed cases as expected, 1500 seeds, 0 different.
- retain 292 cases, 0 worse than r187; after 60 programs, 0 differ; spaces 536/536, mirrors 35/35, drawitems 124,717/124,717. That last expectation was stale on trunk and is updated.
- Thirteen mutants. Six are caught: the slot and the raycast cache back under a symbol, and the checks in `add()`, the plain setters, the two flags and `_kernelDriven`. Seven are not: the shadow tables under a symbol, the not-extensible test (this Node accepts a private field on a frozen object), and `lent()` at the root of a pass and in the setters of `layers`, `matrix`/`matrixWorld` and `pivot`. In those setters the scene falls back to three's code anyway. The checks stay, as consistency, but no test proves them.

## Other owners' files

slab.js, dispose.js, bind.js, raycast.js, render.js, shadow.js, mv.js (`kMV`, `kNM` moved to slab.js and re-exported), Object3D.js. Kernel untouched.

## Merge note

Trunk 378ab0e is merged. In `setLayers()` (cull.js) the `lent( o )` test has to stay in front of first-touch's new lines: they write into the record, which for an `Object.create( mesh )` is the mesh's.

## State

Merge-ready: **yes**. Contains trunk 378ab0e. Quick gate on Thor at 82b5979 (only this section comes after it), 571 s, exit 0:

```
deviations PASS; unit PASS +0 −0; oracle PASS 4985 x 3, 45 within tolerance (Thor's figure on a clean tree)
diff PASS 18 scenarios, 1,229,077,691 cases, 0 mismatches; trace PASS 25/25 streams, 83,159 GL calls
coverage PASS, all 10 organs unchanged; churn PASS, heap 17.1 MB (bound 17.5)
bundle PASS, largest +538 B (+Raycaster); speed not measured (--quick)
```

- Not run: pixels and `--full`.
- Open for the maintainer: whether `Object.create( mesh )` is worth 14 ns per changed `visible` / `material` / `geometry` write.
