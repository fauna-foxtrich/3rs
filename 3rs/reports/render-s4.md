# Render seam, stage S4: `modelViewMatrix` / `normalMatrix` as accessor-backed mirrors

2026-12-20 (PST), hearth. Branch `render/s4-mv-mirrors`, off trunk 8bc567a; trunk 1bc09ee (S2, fix/shadow-draws) merged in. Design:
`3rs/RENDER-SEAM.md` §2.2, §7.3, §10 (S4); SEAM.md "The render seam (adopted)". Lab notes:
`3rs/LAB_NOTES-render-s4.md`. S2 (DrawItem table, `cull.js`, `WebGLRenderLists`) ran in parallel; none of its files
are touched here.

## What changed

1. **The two public matrices are mirrors, as `matrixWorld` is.** On a slab-backed Object3D, `modelViewMatrix` and
   `normalMatrix` are accessors on `Object3D.prototype` (installed with the other slab accessors; not enumerable, no
   setter, so they look from outside like stock's non-writable own properties: assignment throws in strict code,
   `Object.keys` and JSON do not list them). The backing `Matrix4` / `Matrix3` (`kMV` / `kNM`) is made on first
   need, so construction allocates neither, and an object that is never drawn or read (bones, groups) never has
   them. Objects without a slot (matrix organ off) keep stock's own data properties, unchanged, and carry the same
   matrices under `kMV` / `kNM` as well (the renderer reads those).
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
     bits with one state read, returns the modelView; the normal matrix is `object[ kNM ]`) and `mvW` (shadow);
   - three's upload (`setProgram`): `mvSync` brings both up to date from the column (copy out of line) and returns
     the modelView, normal again `object[ kNM ]`; no hand-out. The two are always made together, so a non-null
     `kMV` implies a non-null `kNM`;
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

- **`3rs/test/render/mirrors.mjs`** (new, Node, 34 checks, PASS): drives the glue as the draw loops do, against
  three's own math, at every step: before publication the public matrices hold the previous value on the column
  path and on the scratch path; after it, column bit or copy into a held matrix; a run over objects whose column
  is current writes the scratch (ALT); `mvSync` / `mvBoth` / `mvW` / `nmW` never hand out; the shadow pass leaves
  `normalMatrix` alone; no-slot objects keep stock's non-writable own properties (and `kMV` / `kNM` are those); nothing is made at
  construction, and the first `mvSync` / `mvBoth` makes both; assignment throws. Sensitivity:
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

| case | what it is | trunk 1bc09ee | S4 | S4 / trunk (quartiles) |
|---|---|---|---|---|
| construct | `new Mesh( geo, mat )` | 9,363 ns | 8,079 ns | x0.933 (0.746 to 1.099) |
| construct3d | `new Object3D()` + add + one updateMatrixWorld | 9,355 ns | 7,680 ns | x0.883 (0.733 to 1.087) |
| drawJS | renderObject's JS math + setProgram's upload (the default: main passes stock) | 572 / 396 ns | 603 / 387 ns | x1.055 (0.965 to 1.136); repeated as the last case x1.078 (0.971 to 1.211) |
| drawRust | main run in the kernel, publication, upload (opt-in `mvMain`) | 360 ns | 358 ns | x0.992 (0.893 to 1.076) |
| drawShadow | shadow organ walk, publication, upload | 353 ns | 300 ns | x0.897 (0.802 to 0.956) |

80 rep pairs, load 6 to 7, `3rs/bench-render-seam/s4pair.mjs` after the merge of 1bc09ee. Construction: no slower
(the two matrices are no longer made; the quartiles cross 1). Per draw against eager publication (drawRust,
drawShadow): no higher; the shadow walk is cheaper (it no longer copies 16 numbers per caster at the draw). The
JS path, which on trunk has no publication at all, pays the C-bit read twice per draw: about +5 to 8 % of the mv
part of a draw (some 20 to 30 ns), quartiles crossing 1. That is the price of exactness on a path where nothing is
computed ahead; it is below what the whole-frame harness can see (next section).

How this got there: after the merge, a first run gave drawJS x1.13 to x1.16 (quartiles 1.10 to 1.21). An ablation
on this tree alone (paired, scratch script) put the cost in the glue's shape, not in the symbol-keyed fields:
reading `o[ kMV ]` / `o[ kNM ]` directly costs the same as trunk's own properties; `mvBoth` handing the normal
matrix out through a module `let` (and `mvSync` two of them) cost 7 to 20 %; returning only the modelView and
reading the normal as `object[ kNM ]` costs the same as the direct reads. The glue was changed to that form. (The
first case in a run is also biased upward by warm-up, so drawJS is run again as the last case.)

A first attempt that ran the trees in separate processes, interleaved (`s4run.mjs`), resolved nothing at this
load (rounds 0.65 to 1.73); a second that called the S4 functions through the module namespace measured the
namespace (drawJS x1.22 with tight quartiles), not the code. Both are kept for the record, not as results.

### Whole frame, Chrome on hearth's GPU, interleaved with trunk

`node 3rs/bench/vs-trunk.mjs`: Chrome pages open side by side, taking turns in blocks of 40 frames, median of
render() per block, ratio per round to trunk. Taken on the code before the last glue change and before the merge
of 1bc09ee (trunk = 8bc567a sync build); hearth load 6 to 17 throughout. `mv` = this tree as shipped (main passes
stock, shadow in the kernel); `mvAll` = main passes in the kernel too; the trunk page runs the bench default
(`mvMain: true`).

| scene | trunk ms | mv | mvAll |
|---|---|---|---|
| static:1000 | 2.47 | x1.056 | x1.052 |
| static:10000 | 21.14 | x1.035 | x1.040 |
| static:50000 | 94.02 | x1.107 | x1.042 |
| moving:1000 | 2.20 | x0.984 | x1.108 |
| moving:10000 | 13.01 | x0.957 | x1.054 |
| moving:50000 | 75.87 | x1.068 | x1.080 |
| hierarchy:10000 | 18.81 | x1.056 | x1.080 |
| multi:10000 | 54.67 | x1.035 | x1.054 |
| culled:10000 | 2.67 | x1.043 | x1.109 |

Round-to-round spread was 0.6 to 1.8 everywhere, so I added controls to the harness (`--null`: a second trunk page,
`trunkB`; `--rotate`: page order turned each round; `--ship`: every page with the main passes stock):

| run | scene | trunkB (same code as trunk) | mv | mvAll |
|---|---|---|---|---|
| --null --rotate | static:10000 | x0.935 | x0.970 | x1.015 |
| --null --rotate | static:50000 | x0.946 | x1.046 | x1.044 |
| --null --rotate --ship | static:10000 | x1.008 | x0.932 | |
| --null --rotate --ship | moving:10000 | x1.107 | x1.055 | |
| --null --rotate --ship | static:50000 | x1.009 | x1.038 | |

The null page moves by up to 11 % against identical code, so on hearth at this load the whole-frame harness does
not resolve S4 from trunk: S4 measured x0.93 to x1.11, inside the null band. The first table's steady +4 % is most
likely page-order bias (trunk always went first). The per-draw figures above are the instrument that resolves the
change. A quiet-box or Mac run (`--null --rotate`) would tighten this; I did not use the shared Mac.

### Bundles

`node 3rs/shake-report.mjs` (unminified bytes; trunk 8bc567a -> this tree, before the last merge): Object3D only 331,374 -> 334,686
(+3,312), Scene+Mesh+BoxGeometry+camera 681,508 -> 684,824, +Raycaster 721,835 -> 725,151, +AnimationMixer 496,660
-> 499,976. No new wasm module in any entry (KERNEL / GEOM / RAYCAST / ANIM as before). Gate bundle check (min+gzip
vs 1bc09ee, final commit): Object3D only 37,500 -> 37,937 B (+437), largest +466 B (Scene+Mesh+BoxGeometry+camera),
within the 2 KB budget, no new wasm module. Where it comes from:
the accessors' glue (`mvHand` / `nmHand` and the copy helpers) is reachable from `Object3D`, and kernel.wasm is 18,521 B.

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

## Three's files touched (against trunk 1bc09ee)

| file | + | - | what |
|---|---|---|---|
| `src/core/Object3D.js` | 18 | 2 | two prototype accessors beside `matrixWorld`; the constructor makes `kMV` / `kNM` null on a slab-backed object instead of the two own properties (a no-slot object keeps them and points `kMV` / `kNM` at them) |
| `src/renderers/WebGLRenderer.js` | 6 | 5 | `renderObject`'s stock branch (already mv's in-body edit) uses `mvBoth`, `object[ kNM ]` and `worldOfDraw` (a per-draw site, as fix/shadow-draws did for the other two); `setProgram` uses `mvSync` and `object[ kNM ]` |
| `src/renderers/webgl/WebGLShadowMap.js` | 4 | 4 | three modelView multiplies use `mvW`: two in organ/mv's `renderCasters`, one in the stock `renderObject` |

In-body edits, and why no function top would do: `setProgram`'s two uniform reads and `renderObject`'s two lines
are the reads and writes of the field itself, mid-function; and the stock shadow `renderObject`'s multiply is one
line inside its tests. Reading the public property there instead would hand every drawn object's matrices out on
its first draw, after which every kernel publication must copy (the eager cost S5 / S6 exist to remove), so these
three sites must not go through the accessor. Glue: `src/wasm/mv.js` (+257 -30), `src/wasm/shadow.js` (13 / 13),
`src/wasm/slab.js` (3 / 2: `takeOver` keeps the state byte; header). Kernel: `mv.rs` (+84 -12), `shadow.rs` (+8 -18),
`lib.rs` (+8 -2). Tests and benches: `3rs/test/render/mirrors.mjs` (new), `3rs/test/mv/` (mutate, run, page,
scenes), `3rs/bench/rollup.sync.config.js`, `3rs/bench/vs-trunk.mjs` (controls), `3rs/bench-render-seam/s4*.mjs`.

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
3. Maintainer's suggestion from fix/shadow-draws (world-matrix read as one lookup on the slot handle): not done
   here; it changes slab.js's object layout and the `matrixWorld` mirror, which S4 only mirrors. The same move
   would serve S4: the mv state byte and the column offset could ride on the slot handle (`kSlot`), so that
   `mvBoth` / `mvSync` read one field instead of `kF` and `kI`. Worth doing together, measured with s4pair's drawJS.
4. SEAM "found the hard way": in glue on the draw path, return the one value and let the caller read the second
   from the object; a module `let` written per draw cost 7 to 20 % of the mv part of a draw in V8.
5. SEAM "found the hard way": a micro-benchmark that calls glue through a module namespace object measures the
   namespace: generate the loop as a module with static imports.

## State

- **Merge-ready: yes.** Final commit: the one adding this State section, on `render/s4-mv-mirrors`; its code is 30e10dc's, which the gate graded (trunk 1bc09ee merged; not pushed).
- **Gate** (`GATE_PORT=8530 node 3rs/gate/run.mjs --quick --base 7e89746`, on 30e10dc, the code of the final commit):
  PASS. oracle 4985 x 3 bit-exact; size kernel.wasm 18,521 B; bundle 5 entries within 2 KB vs 1bc09ee, no new wasm
  module, largest +466 B, Object3D only +437 B; unit +0 -0; diff 12 scenarios, 1,223,038,869 cases, 0 mismatches;
  trace 25/25 identical (83,159 GL calls); coverage PASS; churn 30.3 = 30.3 MB; deviations PASS.
- **Tests:** mirrors 34/34; organ/mv differential 14/14 IDENTICAL, default and `--dump-last`; mutants 18/18 caught.
- **Speed:** construction x0.93 (`new Mesh`), x0.88 (Object3D), quartiles crossing 1; per draw against eager
  publication x0.99 (main run) and x0.90 (shadow walk); the default JS path x1.06 to x1.08 (quartiles crossing 1),
  about 20 to 30 ns per draw; whole frame on hearth not resolvable (S4 x0.93 to x1.11, null control x0.94 to x1.11).
- **Adoption rule:** construction no slower: met. Object3D-only bundle: +437 B min+gzip (no slower to load, but
  bigger, within budget). Per draw no higher than eager publication: met on both publishing paths; the JS path,
  which had no publication, pays the state read.
- **Left undone:** whole-frame numbers on a quiet box or the Mac (with `--null --rotate`); hand-out bits in Meta.mv
  instead of `render`+28 (proposal 1); the slot-handle lookup (proposal 3).
