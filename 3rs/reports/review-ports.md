# Review of release 2: solids, clips, pickrays, geom, raycast (integ/ports at 08c045a, 2026-12-23)

Method: read against r187 by Claude; second readers GPT (gpt-6-astra) and Gemini (gemini-4-neon-high), four and three
parts, given the code and no findings. Every row marked "run" was reproduced in Node, r187 against this tree; the
same scripts were run on trunk 37ae54b to tell new from old. Scripts: `3rs/reports/review-ports/` (absolute paths to the
two trees are in `lib.mjs`). `cases-N.mjs` prints `r187 | ours`. No gate, mutants or scenario suites were run, except
`picking.js`, 3 seeds, for the fix.

## Fixed on this branch (after merging ebdc610)

Rows 3 to 12 and the count below 0: each now goes to stock's loop. Cases: `picking.js` (3, 4, 8, 9, 10, 12 boxes, count below 0),
`clips.js` (7, 11), `solids-ops.js` (5), `solids-paths.js` (6, 12 `setIndex` and plain points). All failed before the fix,
except the count below 0, whose damage does not show in the hits. Rows 5 and 10 go wrong with the organ off too, so
those cases compare with r187's known answer and not with side A. Row 7 costs nothing unless user code holds a bone's `matrixWorld`; for 64 held
bones the difference (0 to 7 us of about 40) is within the noise of a loaded machine. The table below is as found.

## Confirmed (run), most likely first

| # | New? | What | r187 / ours | Cause | Fix | Script |
|---|---|---|---|---|---|---|
| 1 | on trunk | Keyframe array edited in place, when the user passed it in or took it before the mixer's copy: edit ignored | 2 / 1 | `keyframesHandedOut`, `src/wasm/anim.js`: retires only a copy that already exists | release 3, fix/keyframes | cases-3 |
| 2 | on trunk | `computeVertexNormals` with `normal.count` lowered by hand writes old scratch memory past the count | 7,7,7 / garbage | `geomNormals_`, `src/wasm/geom.js`: `stageOut` + whole-array `unstage` | fix/hunt2 | cases-1 |
| 3 | **new** | Interleaved `geometry.index` on Points, Line, or a morphed / skinned / integer Mesh: hits lost | [60] / [] | `load`, `src/wasm/pickrays.js:107,158`: `subarray` ignores stride and offset | decline when `index.isInterleavedBufferAttribute` (raycast.js already does) | cases-4 |
| 4 | **new** | Mesh with a material array, group start and draw range start both below 0: hits lost, old scratch read | 25 / 1 | `triangles`, `pickrays.js:286` | **fixed here, b188043**, with a case in `picking.js` | cases-1 |
| 5 | **new** | EdgesGeometry / WireframeGeometry of a position attribute without an array throws | 0 / throws | `indexKind`, `positionOk`, `src/wasm/solids.js:335,342`: `a.array.constructor` | test `a.array` for null and undefined first | cases-6 |
| 6 | **new** | CurvePath.getSpacedPoints with path lengths that are out of date gives NaN points | throws / 41 points | `shape_path_spaced`, `shape.rs`: u below 0, `NaN as usize` is 0 | return 0 (stock) when u is not >= 0 | cases-6 |
| 7 | **new** | `Skeleton.pose` when an inverse *is* another bone's `matrixWorld` | 2 / 0 | `clips_pose` reads all inverses before it writes | decline, or leave | cases-2 |
| 8 | **new** | `SkinnedMesh.skeleton = null` and a ray that misses | throws / no hits | `load`, `pickrays.js:115`: null also means "not skinned" | decline when skinned and there is no skeleton | cases-4 |
| 9 | **new** | Skinned, ray direction (0,0,0), index past the vertices | throws / no hits | `pick_tris` returns before it reads the indices | decline a zero direction | cases-3 |
| 10 | **new** | `InstancedMesh.raycast` with `count = -1` computes the geometry's bounding sphere | no / yes | `src/wasm/batched.js`, `instancedRaycastCandidates_` | test `count <= 0` first | cases-4 |
| 11 | **new** | `validate()` with `values = null` and an own `getValueSize` throws | true / throws | `src/wasm/clips.js:102` | test for null too | cases-2 |
| 12 | on trunk | TubeGeometry does not call a subclass's `setIndex`; CatmullRomCurve3 of plain `{x,y,z}` works where stock throws; `InstancedMesh.computeBoundingBox` with count 0 throws if the geometry makes no box | | `TubeGeometry.js:76`; `shape.js`; `batched.js` | list or fix | cases-4, cases-6 |

New, needs a contrived caller (run): Lathe reads a point's getter once, stock 27 times; Polyhedron reads vertices no face
uses; an own `quaternion.setFromRotationMatrix` on a bone is not called by `pose` (cases-2, 3, 5).

## By reading only, not shown by a script

- `pickrays.js` `load`: an indexed geometry whose `position.count` was set below 0 passes the checks, and the index copy is
  then written before the block (cases-5 gives the right hits, so the damage is not visible there). Add `n < 0` to the
  test that declines. Both this and row 3 belong in one line.
- `clips.js` `copyIn` / `reference`: `MEM_F64[ i ] = e[ k ]` takes the view before a getter runs. Needs an accessor on a matrix element.
- `solids.js`: a block over 1 MB stays allocated when a slice throws for lack of JS memory, until the next shape. Bounded.
- Readers' further points on the older code of anim, batched, shape and raycast (BatchedMesh info objects, own
  `matrixWorld` getters, `setValue` during growth, and others) were not checked.

## Claimed by a reader and wrong

- SphereGeometry( 1, 255, 255 ) index type: same (cases-1).
- ExtrudeGeometry dropping two leading points, with the reader's example: same (cases-6).

## Random comparison, no difference

After replacing a weak random generator (the first runs repeated themselves and are not counted). With `alwaysWasm` and with the normal sizes:

| Script | Comparisons per mode | Kernel handled (always / normal) | Differences |
|---|---|---|---|
| fz-solids: 14 shape classes, Lathe, Polyhedron, edges, wireframe, CurvePath | 17,460 | 6,667 / 5,972 | 0 |
| fz-clips: tracks, subclip, additive, order, weights, pose | 7,700 | 8,031 / 2,935 | 0 |
| fz-pick: all kinds | 1,500 | 663 / 399 | 0 |
| fz-pick, skinned / points / segments only (variant, not kept) | 12,000 | 5,557 / 3,569 | 1: row 9 |
| fz-geom: bounds, normals, tangents, transforms, merges | 3,000 | 2,975 / 1,270 | 0 |

These cannot show rows 1 to 8: none of those inputs were in the generators.

## Clean by reading

solids.rs, clips.rs and pick.rs arithmetic against r187, operation for operation; index width; edge and wireframe order and
hashing; scratch sizes in solids.js, clips.js and pickrays.js (Gemini agrees for solids); views fetched after growth; blocks freed on a throw in clips.js.

## Nobody read

The diffs of `shadow.js`, `submit.js`, `render.js`, WebGLObjects and WebGLShadowMap (outside this task: seen, not checked);
the size of the wasm files; asynchronous module loading; behaviour when memory runs out. The BVH kernel `raycast.rs`
and `geom.rs` are unchanged in this release and were read by the second readers at most.
