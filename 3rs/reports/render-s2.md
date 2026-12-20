# Render seam, stage S2: the DrawItem table

2026-12-20 (PST), hearth. Branch `render/s2-drawitems`, off trunk 8bc567a, trunk 2f8eb2b merged in. Design:
`3rs/RENDER-SEAM.md` §5 and §10 (S2). Lab notes: `3rs/LAB_NOTES-render-s2.md`. Not here: S3 (shadow still reads
`cullShared` / `cullLast` / `cullValid`), S4 (mv mirrors, done in parallel elsewhere; no Object3D accessor or mv.js
touched), S5.

## What changed

1. **The table** (`src/wasm/render.js` class `DrawItems`, `3rs/kernel/src/render.rs` struct `DrawItems`, seam-owned).
   One per `WebGLRenderList` object, hung on it as `list[ kDrawItems ]`, made by cull on the first render it
   handles for that list; nested renders use three's per-depth list objects, so they get their own tables (test:
   an inner pass at depth 1 leaves the outer table valid). A fixed 96-byte header block (cap, n, nk, stamp, epoch,
   depth, len[3], flags `DI_LIVE` / `DI_PERM`, then the 12 column addresses; stable for the table's life) and one
   SoA column block, **54 bytes per row**: GO, RO, Z (f64); OSLOT, OPOS, GEO, MAT, GROUP, OID, PERM (u32 / i32);
   LF, VAR (u8). Both blocks are `slab.mallocFor( list )`, so a dropped list (or `renderLists.dispose()`) frees
   them. Grown by doubling; shrunk to twice the peak when a 128-render window used under a quarter of it.
   `shadowDrawItems( lightShadow, viewport )` makes the per-(light, viewport) tables S3 will fill (structure only;
   tree-shaken until used).
2. **cull's scratch became the rows and PERM.** The kernel writes one row per entry of its walk straight into the
   list's table (what VIS / VZ / VGO held, plus slot, resource slots, id, renderOrder) and its sort result into
   PERM (list 0 at [0, len0), then 1, then 2). Sort keys read the rows (OID, RO, GO, Z, MAT) instead of the object
   records. The index ping-pong now ends in PERM itself (the pass count picks the start buffer), and the spare
   index buffer is the dead half of the (z, id) keys: sort scratch 52 -> 36 bytes per row.
3. **Sized by rows, not positions.** When the table (or the sort scratch) is full the kernel stores where it was
   (position, row count, list counts, sortable) and returns `NEED_ROWS` / `NEED_KEYS`; the glue grows and calls
   again (`cullStats.grows`). Steady state is one crossing per render (test asserts it; the first render of a
   5,000-object scene took 6 growths). cull's per-position scratch is now GOS only: **84 -> 8 bytes per order
   position**; a mostly culled scene holds a small table.
4. **Stock-built items get rows** (`FL_ESC`; GEO / MAT 0; the RenderItem is in the table's side array at the same
   row; GROUP is its index in `geometry.groups`): items stock code pushes for escaped positions, the tail after a
   resume, and items already in the list when cull starts (XR's depth-sensing mesh). After a resume the kernel rows
   it voided are marked not-items, so **rows with list < 3 are exactly the lists' items**.
5. **PERM always final** (`DI_PERM`): from the kernel when the lists are the kernel's items in its order; rebuilt
   from push order when a list is unsorted (or holds one stray stock item); after a JS sort (custom sort, NaN keys,
   stock items merged) from each RenderItem's row (`kRow`, set only on that path) through a **`sort` wrapper** in
   WebGLRenderLists.js; **`unshift` wrapper**: background's item (added after the sort) gets a row and is inserted
   at the front of its list's PERM segment.
6. **RenderItems still pushed** (`pushItem`, SCAFFOLD, unchanged). Shadow's walk wrote its output into cull's VIS;
   it now writes into GOS (`cullShared.vis()`, dead once cullProject returns; SCAFFOLD until S3).
7. `LIST` and `FL` of the draft are **one byte `LF`** (list in bits 0-1, flags above), and the push order of rows
   is not recorded per item but rebuilt when needed: the first cut (two u8 columns, a row store and a counter per
   kernel item) made cull's JS 4.6 -> 6.3 ms at 50k/100% in Chrome (node showed +0.1 ms). A symbol store per
   RenderItem cost +1.6 ms at 50k even in node; that is why `kRow` is only written on the JS-sort path.

RENDER-SEAM.md §5 is rewritten to match (forced by implementation, as allowed): rows are entries not push order,
LF byte, header, growth and shrink, PERM layout, who writes PERM. `FL_TWO_PASS` is reserved, not written: it needs
`side` / `forceSinglePass` in `M_FLAGS`, whose reader is S5 (R2).

## Tests

- `node 3rs/test/render/drawitems.mjs`: **124,717 / 124,717**. 27 seeded scenes from cull's differential
  generator (sprites, lights, material arrays, instanced, LODs, overrides, NaN keys, reversed depth, transmission,
  custom sort, sortObjects off), 4-6 mutated frames each: for every list position, its PERM row describes that
  item (list, id, groupOrder, renderOrder, z bits, variant; kernel rows: order position, slot, geometry and
  material slots; stock rows: side array, group index); every item row is in PERM once; header in memory = JS.
  Plus unshift, growth with one crossing after, nested lists, organ off leaves the table invalid (stamp 0),
  resume from user code inside `objects.update`, shrink after a quiet window, shadow tables. Every PERM path
  taken: kernel 19, push order 24, after a JS sort 113. It caught one bug: `t.nk` was never set in JS, so the
  kernel-PERM fast path was never taken (the slower path gave the same answer).
- `node --expose-gc 3rs/test/render/spaces.mjs`: 527/527.
- Gate: see State.

## Speed (cull phase, Chrome 156 headless, interleaved, vs trunk 2f8eb2b)

`TREES=before=<trunk>,after=. node 3rs/bench/cull/speed-ab.mjs 9 '^(shared|unique|one add)'`, one page per tree,
order rotating, medians. Load average 6-8 from other agents' gates: cells move ±20% between runs, so the
headline is the pattern, and the cells that came out low were re-run with `prof-ab.mjs` (9 rounds).

| scene | n | in frustum | trunk ms | S2 ms | S2 vs trunk |
|---|---|---|---|---|---|
| shared | 1,000 | 100% | 0.190 | 0.140 | timer noise |
| shared | 10,000 | 10 / 50 / 100% | 0.520 / 0.765 / 1.845 | 0.420 / 1.125 / 1.370 | 1.24 / 0.68* / 1.35x |
| shared | 50,000 | 10 / 50 / 100% | 2.095 / 4.640 / 9.085 | 1.725 / 4.525 / 9.350 | 1.21 / 1.03 / 0.97x |
| unique geometry+material | 50,000 | 10 / 50 / 100% | 11.15 / 23.74 / 46.48 | 9.67 / 27.34 / 43.76 | 1.15 / 0.87* / 1.06x |
| unique, materials shuffled | 50,000 | 10 / 100% | 11.90 / 49.02 | 10.25 / 43.54 | 1.16 / 1.13x |
| one add+remove per frame (churn) | 50,000 | 50% | 5.725 | 5.765 | 0.99x |

\* re-run, `prof-ab.mjs` 9 rounds, render-time median of cull: shared 10k/50% **0.865 vs 0.890 ms (0.97x)**,
shared 50k/50% **4.225 vs 4.180 ms (1.01x)**; 50k/100% (7 rounds) 8.48 vs 7.11 ms (kernel 4.24 vs 4.50, JS 4.66 vs
3.89). Node micro (`micro.mjs` style, min of 400 frames, 6 alternating runs, 50k/100%): total 5.95 vs 5.99 ms.
Reading: level with trunk (no cell reproducibly slower; the shared 10k/50% JS share may be ~0.05 ms heavier, within
noise). Crossings: 1 per render in steady state, +1 per growth.

## Memory and the churn check

Per order position 84 -> 8 bytes; per table row 54 bytes; sort scratch 36 bytes per row of the largest table
sorted (one shared block). Gate churn: first gate (80cfe21) **30.3 MB after warm-up = 30.3 MB forced** (S1 reported
30.3 = 30.3); final gate (4a808e8) **19.3 = 19.3 MB** (the page's reclaim pattern varies run to run, as S1 found). The
headroom is not used up; a mostly-culled scene (the churn bursts are) now holds less than trunk did. No
change to the churn bound was needed.

## Bundle

WebGLRenderer app **+2,875 B min+gzip** against 8bc567a (budget 2,048): the DrawItems class, cull's row / PERM
bookkeeping, the two wrappers, and ~400 B of embedded kernel growth (Object3D-only +397 B is all kernel).
Declared in `3rs/BUNDLE-CHANGES.md` (+3 KB). Other entries +350-440 B (kernel). `shake-report`: tree-shaking
intact (Object3D only keeps KERNEL only). Nothing runs on import.

## Three files touched (against trunk)

| file | lines | form |
|---|---|---|
| `webgl/WebGLRenderLists.js` | +1 import; `sort` -> wrapper + `sortStock` (body unchanged); `unshift` -> wrapper + `unshiftStock` (body unchanged) | §8 wrapper form, organ cull |

`pushItem` (cull's grandfathered SCAFFOLD) is unchanged. No new in-body edits.

## What S3 and S5 should read

**S5 (submit)**: `drawItemsOf( currentRenderList )` (JS) or the header address `t.h` (Rust `render::DrawItems`).
Valid for this render when `flags == DI_LIVE | DI_PERM` and `stamp` equals the frame context's stamp at `depth`
(rows hold push-time facts, so the epoch need not match; `M_*` / `G_*` facts still need `render::valid`).
`renderObjects( opaque / transmissive / transparent )` maps to PERM segments 0 / 1 / 2 (the transmission pass
re-draws segment 0 and 1's items); guard with `len[ l ] === array.length`, since user code can edit the arrays.
For each row in PERM order: `LF & FL_ESC` -> `STOCK` with `t.side[ row ]` (a RenderItem); else a kernel row:
object `orderOf( scene ).objs[ OPOS ]` (or a slot handle table), `XF` by OSLOT, geometry / material by GEO / MAT
slot (JS objects: cull's `SG` / `SM` by OSLOT until S5's per-render handle array), GROUP -1, VAR 0. `FL_TWO_PASS`
is S5's to write once `M_FLAGS` carries `side` / `forceSinglePass`.

**S3 (shadow)**: replace `cullValid` by `renderValid( depth, c.stamp )`; take a table per (light, viewport) from
`shadowDrawItems( light.shadow, face )` (`begin()`, `reserve()`), have `shadow_run` write rows the way `cull_run`
does (same `Rows` writer, `FL_STOCKPOS` / `FL_UPDATE`, the same `NEED_ROWS` continue protocol), and stop using
`cullShared.vis()` (GOS). Shadow walks the scene order, not the main table: casters outside the camera frustum
are not in the main list.

## Hazards / holes

- PERM after a JS sort depends on every item in the lists having been seen by cull this render; `permFrom` drops
  the table if an item carries no row of this table (e.g. user code pushes into the list between cull and sort).
- Only `background.addToRenderList`'s `unshift` is followed; any other edit of the arrays after the sort is not
  (S5's length guard).
- A table never shrinks below 64 rows; growth or shrink may move the column block (the header address does not).
- Memory full mid-walk: the pass goes to stock and cull's cache is withheld from shadow (`_last = null`).

## Proposals (not edited: maintainer-only files)

1. SEAM.md "found the hard way": in Chrome, per-item bookkeeping in organ glue that node shows as free can cost
   ~30 ns per item (here 1.6 ms at 50k); measure glue changes in Chrome, not only node.
2. RENDER-SEAM §10 S2's "expected: none" holds; §11 could record the table's per-row cost (54 + 36 B).

## State

- Merge-ready: **yes**. Not pushed. Trunk 2f8eb2b merged; tree clean.
- Gate (`GATE_PORT=8521 node 3rs/gate/run.mjs --quick --base 7e89746`) on **4a808e8** (final code; the next commit
  adds only this report and lab notes): **PASS**, 446 s. deviations PASS; oracle 4985 x 3 bit-exact; size
  kernel.wasm 18,266 B; bundle PASS (largest +2,875 B WebGLRenderer app, declared); unit +0 -0; diff 12 scenarios
  0 mismatches; trace 25/25 identical (83,159 GL calls); coverage PASS (cull 100%, shadow 100%); churn PASS
  (19.3 MB after warm-up = forced).
- Earlier gate on 80cfe21: all PASS except bundle (+2,655 B, then undeclared).
- Speed: cull level with trunk (0.97-1.01x on the re-run cells; most cells of the full run 1.03-1.35x, noisy box).
- Left undone, by design: S3 (shadow on tables, delete `cullShared` / `cullLast` / `cullValid`), S5 (`FL_TWO_PASS`,
  handle table, readers), §9 item 9 (RenderItems still built).
