# Render seam, stage S4: `modelViewMatrix` / `normalMatrix` as accessor-backed mirrors

2026-12-20 (PST), hearth. Branch `render/s4-mv-mirrors`, off trunk 8bc567a, trunk 2f8eb2b merged in. Design:
`3rs/RENDER-SEAM.md` §2.2, §7.3, §10 (S4); SEAM.md "The render seam (adopted)". Lab notes:
`3rs/LAB_NOTES-render-s4.md`. S2 (DrawItem table, `cull.js`, `WebGLRenderLists`) ran in parallel; none of its files
are touched here.

## What changed

1. **The two public matrices are mirrors, as `matrixWorld` is.** On a slab-backed Object3D, `modelViewMatrix` and
   `normalMatrix` are accessors on `Object3D.prototype` (installed with the other slab accessors; not enumerable, no
   setter, so they look from outside like stock's non-writable own properties: assignment throws in strict code,
   `Object.keys` and JSON do not list them). The backing `Matrix4` / `Matrix3` (`kMV` / `kNM`) is made on first
   need, so construction allocates neither, and an object that is never drawn or read (bones, groups) never has
   them. Objects without a slot (matrix organ off) keep stock's own data properties, unchanged.
2. **Object column `mv`** (f64 x25 per slot: modelView 16, normal 9), registered on the first kernel write (a main
   run or a shadow walk), never on import or construction. The kernel writes it for each draw it computes.
3. **State byte, Meta.mv** (the seam's spare byte: meta +15, flags address + 3; zeroed by `seam_reset` /
   `seam_init_block`, kept by `takeOver`):
   - `S_HMV` / `S_HNM`: user code has read the matrix through the accessor and holds it (handed out for good);
     every publication of a kernel-computed value copies into it at the stock moment.
   - `S_CMV` / `S_CNM`: the column holds the current value and the JS matrix is stale (never set while handed out).
   RENDER-SEAM §2.2 reserves `render`+28 for these bits. On trunk that column is still cull's `cull` column and +28
   is cull's `AFF` (u32), which S2 is rewriting; Meta.mv is the same cache line as the `matrixWorld` hand-out byte
   and touches no file of S2's. Proposal 1 below.
4. **Who reads and writes what** (`src/wasm/mv.js`):
   - user code: `mvHand` / `nmHand` (the accessors): fill from the column if the C bit is set, set the H bit;
   - three's JS math (main pass stock path, shadow stock paths, `stockOne`): `mvBoth` (renderObject: clears both C
     bits with one state read, normal matrix in the `mvNormal` binding) and `mvW` (shadow);
   - three's upload (`setProgram`): `mvSync` brings both up to date from the column and leaves them in the
     `mvCurrent` / `nmCurrent` bindings; no hand-out;
   - a kernel (`mv_update` for main and mv-shadow runs, `shadow_run` for the shadow organ's walk, both through
     `mv::target`): writes the slot's column record **only where the parts it writes are not current there**
     (C bit clear: the JS matrix holds the public value, so the column is free); else the run's scratch, flagged
     (`ALT` in the list word, `E_MVS` in the walk's entry);
   - publication at the stock moment (`mvPublish`, `mvPublishShadow`, `mvPublishShadowAt`): sets the C bit (one
     byte), or copies into a handed-out matrix; a flagged item is copied from the scratch into the JS matrix.
5. **The shadow half is unified.** The shadow organ's kernel used to write each caster's modelView into its own
   output block and JS copied 16 numbers per caster; organ/mv's shadow runs did the same into theirs. Both now go
   through `mv.rs` (`model_view` / `target`, one column, one publication rule); the walk's block is only the
   fallback for `E_MVS`. Each writer keeps its own multiply source verbatim (see hazard 2).

### Exactness: "never a value from its future"

Both kernel writers compute ahead of the draws (a run of up to 128 items, a whole shadow walk), and three can run
user code inside a draw (`onBeforeCompile`, `customProgramCacheKey`, upload callbacks, `texture.onUpdate`). A
column written ahead would show such code a later object's value before stock computes it. The C-bit rule
prevents it: a value the kernel writes is invisible until its publication sets the bit (the accessor and `mvSync`
read the JS matrix while the bit is clear); and where the bit is already set (published, not yet read) the
kernel does not touch the column at all, so the value user code can see stays the current one. Duplicate items
of one object in a run write the same value, so publication order does not matter. After in-draw user code the
loops drop what was computed ahead (unchanged from organ/mv); those column writes were never published, so they
were never visible. Publication reads the object's own column record, not a run position, so a misaligned run
list (an extra item) is no longer a fault (mutant note below).

## Tests

- **`3rs/test/render/mirrors.mjs`** (new, Node, 31 checks, PASS): drives the glue as the draw loops do, against
  three's own math, at every step: before publication the public matrices hold the previous value on the column
  path and on the scratch path; after it, column bit or copy into a held matrix; a run over objects whose column
  is current writes the scratch (ALT); `mvSync` / `mvBoth` / `mvW` / `nmW` never hand out; the shadow pass leaves
  `normalMatrix` alone; no-slot objects keep stock's non-writable own properties; assignment throws. Sensitivity:
  publication that ignores ALT fails 3 checks; publication that never copies into held matrices throws.
- **organ/mv's differential** (`node 3rs/test/mv/run.mjs`, stock r187 build vs this tree mv off vs on, mvMain on):
  14/14 IDENTICAL (canonical NaN), `3rs/reports/mv-diff.json`. Raw NaN bits: only `shadows:3000` differs (3 uploads,
  as on trunk, mv report §2).
  New option `--dump-last`: the per-frame dump of every matrix hands everything out after frame 0, so before S4
  only frame 0 exercised the column path; with the dump only after the last frame: 14/14 IDENTICAL. Raw NaN bits
  differ in one normal-matrix upload (element 0, 0x7ff8 vs stock 0xfff8) in flat:10000, flat:50000, vsm and
  shadows (hazard 1).
- **Mutants** (`node 3rs/test/mv/mutate.mjs`): **18/18 caught**. The run had rotted since S1: six patterns no
  longer applied (hook sites moved to `render.js`; the bundle names `mvEpoch` `userEpoch`). Updated. New S4
  mutants: publication early (column bits set as soon as a run is computed), the upload ignoring the column, the
  shadow walk publishing all casters early, the walk not publishing. Removed: "layer test skipped in the run" (no
  longer a fault, see above) and "set the bit on a held matrix instead of copying" (only visible between
  publication and upload, which no browser scene has; mirrors.mjs checks it). `--only <part of name>` added.
- **Gate**: see State.

## Speed

### Per draw and construction (Node 22 / V8, hearth, CPU only)

`node 3rs/bench-render-seam/s4pair.mjs <trunk> <this tree> 60`: both trees loaded into one process (two module
graphs, two slabs) and run alternately rep by rep; ratio = median over rep pairs of (this / trunk), with the
quartiles. The draw loops are generated per tree as modules with static imports, written as WebGLRenderer writes
them (the S4 loop with `mvBoth` / `mvSync` and their bindings; trunk's with the own properties and the eager
`mvPublish` / `mvPublishShadow`), each followed by what `setValueM4` / `setValueM3` do with the value
(arraysEqual, Float32Array.set, cache copy). 10,000 meshes. Load average 10 to 17 the whole time.

RESULTS_MICRO

A first attempt that ran the trees in separate processes, interleaved (`s4run.mjs`), resolved nothing at this
load (rounds 0.65 to 1.73); a second that called the S4 functions through the module namespace measured the
namespace (drawJS x1.22 with tight quartiles), not the code. Both are kept for the record, not as results.

### Whole frame, Chrome on hearth's GPU, interleaved with trunk

RESULTS_WHOLE

### Bundles

`node 3rs/shake-report.mjs` (unminified bytes; trunk 8bc567a -> this tree): Object3D only 331,374 -> 334,686
(+3,312), Scene+Mesh+BoxGeometry+camera 681,508 -> 684,824, +Raycaster 721,835 -> 725,151, +AnimationMixer 496,660
-> 499,976. No new wasm module in any entry (KERNEL / GEOM / RAYCAST / ANIM as before). Gate bundle check (min+gzip
vs 8bc567a): Object3D only +418 B, largest +494 B (WebGLRenderer app), within the 2 KB budget. Where it comes from:
the accessors' glue (`mvHand` / `nmHand` and the copy helpers) is reachable from `Object3D`, and kernel.wasm grew
255 B (17,927 -> 18,182).

## Crossings per frame

Unchanged: organ/mv's `ceil( items / 128 )` per main list (opt-in `mvMain`) and per mv shadow run, one per shadow
walk. Publication and the accessors make no crossing.

## Columns and memory

| name | where | type | written by | read by |
|---|---|---|---|---|
| `mv` | object space | f64 x25 (200 B/slot) | kernel (`mv_update`, `shadow_run`) | accessors, `mvSync` |
| Meta.mv | seam meta +15 (was `spare`) | u8 | JS (accessors, publication, `mvBoth` / `mvW` / `mvSync`) | kernel (`mv::target`), JS |

The column is block-allocated like every object column: 800 KB per 4,096-slot block once a kernel writer has run
(a page whose draws are all three's JS never registers it). RENDER-SEAM §7.3 estimated 200 B per *drawn* object;
it is 200 B per slot. 50k objects: 10.4 MB. The churn gate passes (30.3 MB = 30.3 MB forced).

## Three's files touched (against 8bc567a)

| file | + | - | what |
|---|---|---|---|
| `src/core/Object3D.js` | 17 | 2 | two prototype accessors beside `matrixWorld`; the constructor makes `kMV` / `kNM` null on a slab-backed object instead of the two own properties |
| `src/renderers/WebGLRenderer.js` | 7 | 5 | `renderObject`'s stock branch (already mv's in-body edit) uses `mvBoth`; `setProgram` uses `mvSync` + bindings |
| `src/renderers/webgl/WebGLShadowMap.js` | 4 | 4 | three modelView multiplies use `mvW`: two in organ/mv's `renderCasters`, one in the stock `renderObject` |

In-body edits, and why no function top would do: `setProgram`'s two uniform reads and `renderObject`'s two lines
are the reads and writes of the field itself, mid-function; and the stock shadow `renderObject`'s multiply is one
line inside its tests. Reading the public property there instead would hand every drawn object's matrices out on
its first draw, after which every kernel publication must copy (the eager cost S5 / S6 exist to remove), so these
three sites must not go through the accessor. Glue: `src/wasm/mv.js` (+257 -30), `src/wasm/shadow.js` (13 / 13),
`src/wasm/slab.js` (3 / 2: `takeOver` keeps the state byte; header). Kernel: `mv.rs`, `shadow.rs`, `lib.rs`.

## Hazards / holes

1. **NaN bits.** A NaN copied from the column into a JS matrix on V8's unoptimized path is stored canonical
   (0x7ff8...), where three's own arithmetic leaves 0xfff8...; seen in element 0 of one normal-matrix upload per
   scene under `--dump-last`. ECMAScript leaves NaN bits open; the mv report saw the same class. The gate's GL trace
   is identical (its scenes have no NaN matrix).
2. **Each kernel writer keeps the multiply source it was graded with.** Rewriting `mv_update` around a shared
   multiply did not change the NaN result above (that is the JS copy), but LLVM may commute the operands of a sum
   of NaNs differently for another source form, so the two forms stay as they were; they share `target()`.
3. **Outside the mirrors, as for `matrixWorld`:** `hasOwnProperty( 'modelViewMatrix' )` is false; on stock the
   own property is non-configurable, here `Object.defineProperty( mesh, 'modelViewMatrix', ... )` succeeds and the
   renderer keeps using the backing matrix; a subclass that defines its own `modelViewMatrix` is not seen.
4. **Sprite.raycast and examples' Projector** read the public property: they hand the sprite's / object's
   matrices out (correct; costs that object a copy per kernel publication). Untouched (stock lines).
5. The C bits are a protocol between JS and the kernel: any new kernel writer must go through `mv::target` and
   any new JS reader through `mvSync` / the accessors, or user code can see a stale or a future value.

## For S5 / S6

- The FAST replay writes the column (or the payload) for each planned draw and publishes by setting the C bits
  for the rows it draws; it must call `mvSync`'s equivalent only where three's own upload code runs (STOCK) and
  copy into held matrices (`S_HMV` / `S_HNM`, readable in Rust through `crate::mv_state`) at the draw.
- A plan that never computes past user code (RENDER-SEAM §7.2) may write the column without the C-bit check; the
  check costs one byte read per item and is what makes S4's compute-ahead writers exact.

## Proposals for RENDER-SEAM.md (not edited)

1. §2.2: the hand-out bits live in Meta.mv (meta +15), not `render`+28 (cull's `AFF` there on trunk), unless S2's
   `render` column frees +28 and the submit plan wants them beside the other draw facts.
2. §7.3: add the C-bit rule for writers that run ahead of the draws (above), and that the column costs 200 B per
   slot (block allocation), not per drawn object.
3. SEAM "found the hard way": a micro-benchmark that calls glue through a module namespace object measures the
   namespace: generate the loop as a module with static imports.

## State

STATE
