# Render seam, stage S1: resource spaces, frame context, hooks

2026-12-20 (PST), hearth. Branch `render/s1-spaces`, off trunk f2254a6, with trunk 6bfbbd6 (gate2), 76512fb
(organ/shadow) and 939eac4 (seam-async) merged in. Design: `3rs/RENDER-SEAM.md` §2.1, §2.3, §3, §4, §8, §10 (S1). Lab notes:
`3rs/LAB_NOTES-render-s1.md`. Nothing of S2+ is here.

## What changed

1. **Resource spaces in `slab.js`** (`slab.space( name, init )`, RENDER-SEAM §2.1, §3). A space is the slab's
   column machinery with its own slot counter: own blocks (**1024** slots each, allocated on demand; see 8), own
   free list, a `GEN` column; columns share the 64-entry directory and are named
   `<space>.<column>`. Slot 0 is never handed out. `slotOf( owner )` hands a slot out on first call (frozen owner,
   or memory full: 0, the stock path for good); `init( owner, slot )` runs for each new slot (material: `M_ID`).
   - **dispose** keeps the slot and bumps `GEN`. Done by a top-line hook in `BufferGeometry.dispose` /
     `Material.dispose` (`src/wasm/dispose.js`, which knows the spaces without importing the slab), not by a
     `'dispose'` listener: a listener creates `_listeners` on the resource before stock would, and three's own
     `BoxHelper > Standard geometry tests` (clone compared property by property) failed on it in my first gate
     run. Cost: a `dispatchEvent( { type: 'dispose' } )` made by hand, without `dispose()`, does not bump GEN
     (nothing reads GEN yet; S8 must know).
   - **finalization** (the handle the owner holds under the space's symbol is collected): GEN bumped, the other
     columns zeroed, slot onto the free list. The registry's held value is a token that must still be the slot's
     current one, so a late callback can never write a slot that was handed out again. The registry is the slab's
     owner registry (`mallocFor`'s, unused since cull's records left it), not one per space (see 7).
   - **`seam_reset` fix** (lib.rs): recycling an Object3D slot zeroed slot *i* of every column c >= 2, which
     would have zeroed geometry/material slot *i*. `Globals.res_mask` (u64, one bit per resource column, written by
     slab.js) is skipped. ABI 4 -> 5.
2. **`src/wasm/render.js` + `3rs/kernel/src/render.rs`.**
   - Frame context per `render()` depth (Rust static `FRAMES[32]`: stamp, epoch at sync, synced, order ptr,
     count). `renderBegin( renderStateStack.length )` (top line of `render()`) gives the depth a fresh render stamp
     from a counter global across renderers. `renderSync( depth, order, count )` is what the per-render sync
     (cull's pass) takes its stamp from. **Found here**: a render nested from `scene.onBeforeRender` (or an
     `updateMatrixWorld` override) runs at the *same* depth, because the stack is pushed after those hooks; it
     overwrites the context, and the outer render's sync would have reused its stamp, so the kernel's `G_SEEN`
     (objects.update once per geometry per render) would have skipped geometries the outer render must update.
     `renderSync` therefore takes a fresh stamp when the depth's stamp was already used by a sync. Depth >= 32:
     no context, cull declines.
   - User epoch (`userEpoch`, JS glue as §4 says) and `renderValid( depth, stamp )` / Rust `render::valid()`
     (R3). Nothing reads validity yet besides the test; cull and shadow still compare stamps as before.
   - Hooks, all top-line `// 3RS-HOOK: render seam`: `render` (frame context), `getProgram`,
     `WebGLAttributes.createBuffer` / `updateBuffer`, `WebGLTextures.uploadTexture` / `uploadCubeTexture`,
     `WebGLProgram onFirstUse`, plus `BufferGeometry.dispose` / `Material.dispose` (GEN; not in §8, see 1).
     mv's five **in-body** hook lines (`mvUserCode` / `mvCompile` / `mvUploadCallback`) are gone; mv re-exports
     the seam's counter as `mvEpoch` / `mvUserCode`, so organ/shadow's `mvEpoch` reads are unchanged. A hook fires
     at the top of the function, before the user code can run (conservative: it also fires when the upload
     returns early). onFirstUse bumps when `checkShaderErrors` and `onShaderError` is a function.
   - Rust accessors for organs: `render::space_cols()` (hoisted columns: the directory row in a register, block 0's
     base for slots < `SPACE_SLOTS`, widths constant; `crate::col` is never used on a space column, it assumes
     4096-slot blocks) and slot-at-a-time `g_stamp( s )`, `g_sphere`, `g_seen`, `m_stamp`,
     `m_id`, `m_flags`, `g_gen`, `m_gen`.
3. **cull's records moved into the spaces.** The `cull` column's `GEOM` / `MAT` fields hold resource slots
   (0 none / array), not `mallocFor` addresses. Columns (R2: only what cull reads):

   | column | type | written by | read by |
   |---|---|---|---|
   | `geometry.GEN`, `material.GEN` | u32 | slab (dispose hook, finalization) | nobody yet |
   | `geometry.G_STAMP` | u32 | cull glue (sync) | cull, shadow kernels |
   | `geometry.G_SPHERE` | f64 x4 | cull glue (sync) | cull, shadow kernels |
   | `geometry.G_SEEN` | u32 | cull, shadow kernels (first E_UPDATE per render) | same |
   | `material.M_STAMP` | u32 | cull glue (sync) | cull kernel |
   | `material.M_ID` | u32 | slot init | cull kernel (sort) |
   | `material.M_FLAGS` | u32 (1 visible, 2 transmissive, 4 transparent) | cull glue (sync) | cull kernel |
   | `geometry.cull_mark`, `material.cull_mark` | u32 | cull glue (collect dedupe) | cull glue |

   The sync is still the one pass in `cullProject` over the distinct resources `collect` found (no second walk);
   `collect` keeps each resource's column indices, so the sync writes by index. `kGS` / `kMS` / `mallocFor` are
   gone from cull.
4. **Speed work to stay level with trunk** (the first cut was 6-10% slower on shared scenes, kernel 1.0 -> 1.5 ms
   at 50k/10%): the per-object `crate::col()` directory and width loads were the cost. Fixed by hoisting
   (`space_cols()`), and by reading the material only for an object that passed the frustum test (as stock does;
   a culled object no longer escapes for a stale or array material). A last-slot memo was tried and was slower
   (mispredicts on random assignment). Collect's marks use block 0's base too.
5. **cull coverage counter** (gate README "coverage"): `coverage = { handled, declined }` in cull.js; unit = one
   render's visibility pass; handled when the kernel ran, declined for each whole-pass return to stock.
6. `cullProject` takes the render depth (11th argument); WebGLRenderer's grandfathered call line now passes
   `_this.info.render.frame, renderStateStack.length - 1` (the frame argument is what organ/shadow passed).
7. **Churn gate fix: 1024-slot space blocks** (commit 2b0583c). The gate on the shadow merge (185194f) failed
   `churn`: with forced collections the slab memory grew 19.3 -> 24.2 MB after warm-up (slots flat, survivors
   intact; not a leak). Measured per cycle: the burst scene holds ~6,000 geometry slots at its peak, because a
   geometry outlives its mesh by one collection (cull's `SG[ slot ]` holds it until the mesh's finalizer runs, same
   as trunk). With 4096-slot blocks that took a second geometry block (196 KB) plus a mostly empty material block
   (82 KB): ~175 KB more than cull's exact-size `mallocFor` records, and that was the heap headroom the next
   burst needed (slack 630 KB vs trunk's 787 KB), so the heap grew by its 25% step. With 1024-slot blocks the
   spaces hold 314 KB on this workload (trunk's records: ~300 KB) and the slack matches trunk (790-800 KB, no
   growth). The design text says "4096 slots per block, as now"; this is a deviation, proposed below.
   Also found: the per-cycle pattern of which burst is reclaimed by the page's `gc(); tick; gc()` depends on
   finalization-callback timing (with the space callbacks disabled objects came back one cycle sooner; I could not
   pin the mechanism, instrumenting it changed it). Both patterns pass now; the gate's forced-memory check has
   ~150 KB of headroom on trunk itself, and S2's 80-byte geometry slots will press on it again.
8. **seam-async** (merge 89a350f). Before a fetched kernel arrives `slab.kernel` is null (SEAM.md rule):
   - `RES_MASK` comes from the memory map (`KERNEL_MAP.resMask`; `3rs/build.sh` records `seam_res_mask()`, and
     `install` checks it against the kernel). `Globals` lives in SHARED, never in a data segment, so mask bits a
     space column sets before arrival survive instantiation. `seam_init_block` (takeOver) resets core columns only.
   - Spaces need no kernel: slots, blocks, GEN, finalization and `M_ID` are JS writes into the slab's memory, which
     exists from the start. The column ids reach the kernel through `slab.onKernel` (`render_geometry_cols` /
     `render_material_cols`), at once if it is there.
   - `render.js` looks up the frame contexts only once the kernel is there (`renderBegin` does nothing and
     `renderSync` returns 0 before; cull is stock then anyway). The first version cached "no kernel" for good.
   - `addBlock` keeps both changes (space columns skipped; pending blocks queued for takeOver).
9. Bench: `3rs/bench/cull/prof-ab.mjs` (phase split per tree in one browser; `churn` option); `micro.mjs` passes
   the depth (without it cull now declines); `cullStats.msDerive` / `msPre` under `__3RS.prof`.

## Tests

- `node --expose-gc 3rs/test/render/spaces.mjs`: **527/527**. A space crossing three blocks keeps every slot's cells. Slot 0 never handed out; live owners never share a
  slot; dispose keeps slot + bumps GEN + leaves columns; frozen -> 0; no visible property added; 500 materials
  finalized: all slots zeroed and GEN bumped; freed slots reused; **the old owner's finalizer called after reuse
  never writes the new owner** (columns, GEN, token, free list all intact); Object3D slot recycling leaves
  resource columns alone; frame context stamps, fresh stamp on a second sync at one depth, user code invalidates.
  It caught a real bug at once (the first block of a space was never allocated: every column resolved to
  address 0).
- Gate (below): unit +0 −0, 10 differential scenarios bit-exact incl. cull and shadow, GL trace 25/25 incl. the
  new `unique`, `mixed`, `reflector`, `lensflare`, `hooks` scenes, churn intact.

## Speed (cull phase, vs trunk, interleaved)

`TREES='before=<trunk 6bfbbd6>,after=.' node 3rs/bench/cull/speed-ab.mjs 9 '^(shared|unique|one add)'`, one
Chrome 156 headless, one page per tree, page order rotating, 9 rounds, median. Code: 7bdb158 (the cull code is
unchanged by the shadow merge after it). Load average 4-6 from other agents; repeat runs moved cells by ±10%.
Data: `3rs/bench/cull/results-speed-render-s1.json`.

| scene | n | in frustum | trunk ms | S1 ms | S1 vs trunk |
|---|---|---|---|---|---|
| shared | 1,000 | 10 / 50 / 100% | 0.050 / 0.070 / 0.170 | 0.040 / 0.070 / 0.105 | timer-resolution noise |
| shared | 10,000 | 10% | 0.240 | 0.255 | 0.94x |
| shared | 10,000 | 50% | 0.665 | 0.670 | 0.99x |
| shared | 10,000 | 100% | 1.040 | 1.045 | 1.00x |
| shared | 50,000 | 10% | 1.760 | 1.850 | 0.95x |
| shared | 50,000 | 50% | 3.430 | 3.425 | 1.00x |
| shared | 50,000 | 100% | 5.965 | 5.780 | 1.03x |
| unique geometry+material | 50,000 | 10% | 9.520 | 7.075 | 1.35x |
| unique geometry+material | 50,000 | 50% | 23.735 | 22.085 | 1.07x |
| unique geometry+material | 50,000 | 100% | 46.605 | 42.795 | 1.09x |
| unique, materials shuffled | 50,000 | 10% | 12.275 | 9.130 | 1.34x |
| unique, materials shuffled | 50,000 | 100% | 48.370 | 45.115 | 1.07x |
| one add+remove per frame (churn) | 50,000 | 50% | 5.135 | 5.460 | 0.94x |

Node micro (`micro.mjs`, min over 300 frames, cull kernel alone), three alternating runs at 50k/10%: S1 1.076 /
1.138 / 1.068 ms, trunk 1.107 / 1.149 / 1.094 ms (parity). Churn in node (`--cpu-prof`, 600 frames): collect
166 vs 160 ms total, derive 1105 vs 1140 ms (parity).

**After the churn fix (1024-slot space blocks, 2b0583c), against trunk 76512fb, same method**: 5 rounds,
shared 1k-50k all cells 0.95-1.18x (50k: 0.99 / 0.96 / 0.98x; 10k: 0.98 / 0.97 / 0.99x), churn row 1.00x,
unique-shuffled 1.28x / 1.18x; unique geometry+material re-run alone at 9 rounds 1.16x / 1.17x / 1.36x (a 5-round
0.90x at 50% did not reproduce). Data: scratch runs, summarised here; the table above is the committed file.

Reading it: unique scenes are faster (no 100k `mallocFor` records and registrations; SoA columns read in slot
order). Shared scenes at 50-100% are level. **Two cells stay about 5% under trunk in Chrome: shared at 10% in
frustum and the churn row** (the kernel's G_STAMP read for culled objects is one more cache line than the old
record; the churn row's extra is in derive + collect, +0.1-0.15 ms by `prof-ab`, and does not show in node).
Both are within this box's run-to-run spread today but were consistent across four runs, so I report them as
real until a quiet-box run says otherwise. A decline cannot recover them (the stock path is far slower).

## Bundle (gate's bundle check, against 6bfbbd6)

PASS, all within 2 KB; largest change +1,862 B min+gzip (Scene+Mesh+BoxGeometry+camera): render.js, the Space
class and dispose.js. Not declared in BUNDLE-CHANGES.md (not flagged). Nothing runs on import: frame contexts'
address on the first `render()`, spaces on the first bind, stock defaults through a `/*@__PURE__*/` expression.

## Three files touched (against trunk)

| file | lines | what |
|---|---|---|
| `WebGLRenderer.js` | +2 import, +2 hook, call line (args) | `renderBegin` top of `render`; `hookProgram` replaces mv's line at top of `getProgram` |
| `webgl/WebGLAttributes.js` | import, 2 hooks; 2 in-body mv lines removed | `hookUpload` |
| `webgl/WebGLTextures.js` | import, 2 hooks; 2 in-body mv lines removed | `hookTexture` |
| `webgl/WebGLProgram.js` | import, 1 hook; 1 in-body mv line removed | `hookFirstUse` |
| `core/BufferGeometry.js`, `materials/Material.js` | import + 1 hook each | `spaceDispose` (GEN) |

New in-body edits: none. In-body edits removed: five (mv's).

## For organ/shadow (merged into trunk while this ran; already adapted here)

Shadow is merged and this branch carries the changes it needs (commit 185194f): in `shadow.rs` the `GeomRec`
import is gone; `o.geom` is a geometry slot (0 none); `g_stamp` / `g_sphere` / `g_seen` come from
`crate::render::space_cols()` (`sc.g_stamp.at( g )` etc.); `world_sphere_of( i, sc.g_sphere.at( g ) )`. In JS
nothing changes: `cullShared` (`kStock`, `R_CF`, `CF_STALE`, `vis()`, `geometryAt`, `materialAt`), `cullLast`,
`cullValid` keep their meaning; `c.stamp` is now the render stamp `renderSync` gave (unique per sync, global
across renderers); `cullShared.geometrySlotAt( c, k )` / `materialSlotAt( c, k )` are new. `mvEpoch` is now the
seam's user epoch (same name, live binding). For S3: replace `cullValid` by `renderValid( depth, c.stamp )`.

On the maintainer's note (`worldOf` 21% of a shadowed frame, twice per caster in stock `renderObject`): the frame
context does not make that read cheaper by itself; it is S4/S5/S7 work (the plan computes modelView from `XF` and
the replay never reads the Matrix4). Noted for S5.

## Hazards / holes

- `dispatchEvent( { type: 'dispose' } )` without `dispose()`: GEN not bumped (see 1).
- A resource space never shrinks; 1024 slots x (48 B geometry, 20 B material) per block.
- The churn gate's forced-memory check sits ~150 KB from failing on trunk itself (heap grows in 25% steps).
- Frame contexts are per depth and overwritten (as designed); readers of later stages must validate by stamp.
- `GEN` and `userEpoch` have no Rust reader yet (S5/S8).

## Proposals for SEAM.md / RENDER-SEAM.md (not edited)

1. §8: add `BufferGeometry.dispose` / `Material.dispose` as top-line hook sites (GEN), and say why not a listener.
2. §2.3 / §3: write down the same-depth nested render (scene.onBeforeRender) and the fresh-stamp rule.
3. §2.1: name `G_SEEN` (cull/shadow's objects.update mark) as a geometry column.
4. SEAM "found the hard way": `seam_reset` zeroed every column of a slot; any column not indexed by Object3D slot
   must be in `res_mask`.
5. §2.1: resource-space blocks of 1024 slots (not 4096), and one FinalizationRegistry for all spaces (see 7).

## State

- Merge-ready: **yes**. Not pushed.
- Gate (`GATE_PORT=8690 node 3rs/gate/run.mjs --quick`, base 939eac4; 8690 because 8495, in this branch's
  assigned range 8490-8499, is held by an unrelated long-running household service) on **89a350f** (final code;
  the next commit adds only this report and lab notes): **PASS**, 335 s. deviations PASS; oracle 4985 x 3
  bit-exact; size kernel.wasm 17,927 B (+1,403); bundle PASS (largest +1,767 B, not flagged); unit +0 -0; diff
  12 scenarios (incl. async takeover) 0 mismatches; trace 25/25 identical; coverage PASS (cull 100%); churn PASS
  (30.3 MB after warm-up = forced).
- Earlier gate on 185194f failed churn (section 7); fixed in 2b0583c (gate PASS there too, 204 s).
- Speed: unique 1.07-1.36x of trunk; shared level (0.95-1.03x across runs); churn row 0.94-1.00x.
- Left undone (by design): S2+ (DrawItem table, deleting cullShared/cullLast/cullValid), Rust readers of GEN and
  the epoch; `worldOf` cost under shadow (noted for S5); RENDER-SEAM text for 1024-slot space blocks (proposal 5).
