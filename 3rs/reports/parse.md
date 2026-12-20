# parse: load-time parsing of STL, PLY and OBJ in the kernel

Branch `organ/parse`, based on trunk `dd33c67`. Trunk has since moved (`23dfdf0`, the seam round);
this branch was **not** rebased. A dry-run merge conflicts in two places only: the `mod` line in
`3rs/kernel/src/lib.rs` and the generated `src/wasm/kernel.wasm.js` (rebuild it).

Built: STL (binary, per-face colour, ASCII, multi-solid groups), PLY (ASCII, binary LE/BE,
triangles and fan-triangulated polygons, custom property mappings, 8/16-bit colours), OBJ
(v/vt/vn/f, negative indices, polygons, o/g/usemtl/mtllib/s, lines, points, vertex colours).
Not built: item 4, GLTF accessors (see "Left on JS").

All measurements: Chrome on the Mac bed, port 8342 (8332 was held by another agent's process).
The Mac was shared while I measured (load average 2 to 20); medians were stable between runs.

## Unit suites (Mac, final code)

| suite | tests | pass | fail | todo | against trunk |
|---|---|---|---|---|---|
| unit | 1983 | 1978 | 4 | 1 | same: Object3D translateOnAxis, updateMatrix, updateMatrixWorld, updateWorldMatrix |
| addons | 145 | 144 | 1 | 0 | same: LightMapper "Uses current world transforms without rendering the source scene first" |

No test changed state.

## Number parsing

`parseFloat`, `parseInt`, `parseInt(s, 10)` reimplemented (Clinger fast path, Eisel-Lemire, exact
big-integer fallback). Differential against JS in node on the Mac, random and adversarial strings
(halfway cases, subnormals, long digit runs, overflow, hex, junk tails), the big-integer path also
forced on its own: 55 million strings over four runs, **0 mismatches**.

## Differential against stock (`__3RS.off` vs on, same bytes, every attribute, index, group, name, userData compared bit for bit)

Max abs diff: 0 everywhere (comparison is on raw bits, NaN payloads included). A case where stock
throws passes only if the organ throws the same message.

| set | cases | identical | on kernel path | stock threw |
|---|---|---|---|---|
| STL example files | 6 | 6 | 6 | 0 |
| STL binary 1k..5M tris | 9 | 9 | 9 | 0 |
| STL ASCII 1k..5M tris | 9 | 9 | 9 | 0 |
| STL binary odd (colour headers, NaN, trailing bytes) | 4000 | 4000 | 3774 | 0 |
| STL binary truncated/broken | 4000 | 4000 | 1114 | 2885 |
| STL ASCII styles (whitespace, exponents, multi-solid) | 4000 | 4000 | 2993 | 178 |
| STL ASCII fuzz | 4000 | 4000 | 1504 | 379 |
| STL string input | 4000 | 4000 | 0 (by design) | 0 |
| PLY example files | 5 | 5 | 5 | 0 |
| PLY binary 1k..5M | 9 | 9 | 9 | 0 |
| PLY ASCII 1k..5M | 9 | 9 | 9 | 0 |
| PLY random (types, lists, quads, mappings, colours, BE) | 4000 | 4000 | 2987 | 0 |
| PLY truncated/broken | 4000 | 4000 | 1794 | 1683 |
| PLY ASCII fuzz | 4000 | 4000 | 2058 | 633 |
| PLY binary header fuzz | 4000 | 4000 | 1926 | 1901 |
| PLY string input | 4000 | 4000 | 0 (by design) | 0 |
| OBJ example files | 7 | 7 | 7 | 0 |
| OBJ 1k..5M tris | 9 | 9 | 9 | 0 |
| OBJ features (everything the format has) | 4000 | 4000 | 4000 | 0 |
| OBJ point clouds | 4000 | 4000 | 3645 | 0 |
| OBJ fuzz | 4000 | 4000 | 2835 | 0 |

The 4000-seed run was on the commit before the last small edit (the string-length guard below);
the final code was re-run at 300 seeds per set plus all files and sizes: 21 of 21 sets pass.

## Speed (ms; stock / kernel; warm medians of 21, 9, 5 runs; one fresh Chrome per row; all copies included)

| input | 100k tris | 1M tris | 5M tris |
|---|---|---|---|
| STL binary | 6.3 / 1.2 (5.3x) | 21.3 / 11.1 (1.9x) | 89.9 / 55.8 (1.6x) |
| STL binary, per-face colour | 22.9 / 2.0 (11.5x) | 173.2 / 18.9 (9.2x) | 858.3 / 92.2 (9.3x) |
| STL ASCII | 111.0 / 30.3 (3.7x) | 1102 / 301 (3.7x) | stock throws (1.08 GB exceeds V8's string limit); organ defers to stock |
| PLY binary | 15.4 / 4.9 (3.1x) | 146.2 / 43.1 (3.4x) | 598.7 / 191.2 (3.1x) |
| PLY binary, colour | 27.4 / 7.0 (3.9x) | 234.7 / 65.7 (3.6x) | 1040 / 296 (3.5x) |
| PLY ASCII | 78.6 / 21.0 (3.7x) | 859 / 206 (4.2x) | 4539 / 1084 (4.2x) |
| OBJ positions only | 83.5 / 22.7 (3.7x) | 970 / 317 (3.1x) | 5370 / 1880 (2.9x) |
| OBJ v/vt/vn | 146.4 / 35.6 (4.1x) | 1770 / 463 (3.8x) | not measured (505 MB text could not be built as one JS string) |

Stock binary STL without colour is already a tight typed loop that V8 runs at memory speed, so
the gain there is small and shrinks with size.

**Cold: the very first parse in a fresh process, 1M triangles (median of 3 processes)**

| input | stock | kernel | ratio |
|---|---|---|---|
| STL binary | 17.0 | 24.5 | **0.69x (slower)** |
| STL binary colour | 171.2 | 36.5 | 4.7x |
| STL ASCII | 1107 | 619 | 1.8x |
| PLY binary | 135.3 | 116.0 | 1.2x |
| PLY binary colour | 229.7 | 159.1 | 1.4x |
| PLY ASCII | 860 | 327 | 2.6x |
| OBJ positions | 994 | 600 | 1.7x |
| OBJ v/vt/vn | 1624 | 1048 | 1.6x |

A loader's typical use is one file, once, so this table is closer to what a user feels than the
warm one. Two causes, both measured: wasm has no on-stack replacement, so one long first call
runs wholly in the baseline tier; and first touch of fresh wasm pages on macOS costs about as
much as the parsing (node: 290 ms fresh memory vs 135 ms reused).

**Peak renderer RSS above baseline while parsing, 1M triangles (MB)**

| input | stock | kernel |
|---|---|---|
| STL binary | +69 | **+186** |
| STL binary colour | +107 | **+255** |
| STL ASCII | +586 | +358 |
| PLY binary | +161 | +78 |
| PLY binary colour | +221 | +83 |
| PLY ASCII | +451 | +114 |
| OBJ positions | +713 | +255 |
| OBJ v/vt/vn | +866 | +314 |

Binary STL costs more memory than stock because the input is copied into wasm memory. Scratch
above 64 MB is dropped 2 s after the last parse.

## Crossings

One parse call per file. Counting allocation and reset calls too: STL 4.4, PLY 4.1, OBJ 3.2 per
file on average, constant in file size (OBJ: parse, colours if present, points if a cloud).

## Columns

None. No slab use at all.

## Files

| file | lines |
|---|---|
| `src/wasm/parse.js` (new glue; in `src/wasm/`, loaders import it by relative path) | 784 |
| `3rs/kernel/src/parse.rs` (new) | 2248 |
| `3rs/kernel/src/parse_pow5.rs` (generated by `3rs/tools/gen_pow5.py`) | 654 |
| `3rs/kernel/src/lib.rs` | +2 (`mod parse;`) |
| `examples/jsm/loaders/STLLoader.js` | +58 |
| `examples/jsm/loaders/PLYLoader.js` | +108 / -5 |
| `examples/jsm/loaders/OBJLoader.js` | +15 |
| `.gitignore` | +1 |
| `src/wasm/kernel.wasm.js` (generated) | 5.4 kB to 89 kB of base64 |

`slab.js` not touched. Tools: `3rs/tools/parse-bed.mjs` (+ `parse-bed/`), `parse-numbers.mjs`,
`parse-prof.mjs`.

## Scratch memory (SCAFFOLD)

A second instance of the same kernel module on its own growable `WebAssembly.Memory`; all
allocation is behind `scratchAlloc` / `scratchReset` in the glue (`parse_alloc` / `parse_reset`
in Rust). **Proposal: do not move this organ onto the shared arena.** Parsing needs hundreds of
MB once, at load; wasm memory never shrinks, so on the shared arena one large file would
enlarge the slab for the life of the page. A separate memory can be dropped, and is.

## Left on JS, and why

- **GLTF accessors (item 4): not built.** Stock accessor handling is zero-copy typed-array views
  over the buffer; only the sparse-accessor loop computes anything. Nothing to win.
- PLY header parsing, `toNonIndexed`, bounding sphere: stock code, small.
- OBJ object/group/material state machine and geometry assembly: the kernel emits events that
  are replayed on stock `ParserState`, so the graph logic stays stock.
- sRGB to linear conversion: done in JS with three's own `Color`, so `pow` is the engine's.
- Whole inputs handed to stock (the organ returns null before producing anything):
  string input to STL/PLY; non-ASCII text in any format; ASCII STL/PLY longer than V8's maximum
  string (stock throws there, so the organ must too); truncated binary STL; ASCII STL faces
  that make stock log an error; PLY float or 32-bit colours, duplicate property names, more
  than one vertex or face element, float list counts, a custom mapping naming a missing
  property; OBJ with any out-of-range index, a bare `p`, or a cloud where only some points
  have colours.

## Hazards

1. **Stock is not deterministic on signalling NaNs.** Binary STL floats that are sNaN come out
   quieted from cold V8 and bit-copied from optimised V8. The kernel quiets. Generators avoid
   sNaN; a file containing one can differ from stock in the NaN payload depending on JIT tier.
2. **`undefined` pushed into a Float32Array** (PLY missing property, OBJ short lines) yields
   engine-internal NaN bits. Those inputs go to stock rather than guessing.
3. Cold start, above: first-parse binary STL is slower than stock. If that matters, either
   leave plain binary STL on stock below some size or warm the instance at import.
4. Memory, above: binary STL peaks higher than stock.
5. The differential cannot see timing-dependent behaviour: scratch is released by a 2 s timer
   and OBJ views by `parseRelease()` with a microtask backstop. A caller that re-enters
   `OBJLoader.parse` from inside a material callback is untested.
6. Port 8332 was in use by another agent; anything hard-coding it collides.

## Found the hard way (for the SEAM list)

- wasm has no OSR: an organ that is one long call pays baseline-tier speed on its first call.
  Measure cold as well as warm.
- First touch of fresh wasm pages on macOS is as expensive as the work. Reuse memory between
  calls; do not allocate fresh per call.
- Stock three is itself JIT-tier dependent on NaN payloads. "Bit-identical to stock" needs a
  stated rule for NaN, or generators that avoid sNaN.
- A differential log must not contain uuids or object identities, or stock fails against stock.
- An exact-rounding oracle must start from the fast answer, not from a constant (2^52 steps).
- When stock fails for an engine reason (string length), the organ has to fail too, or it is no
  longer identical; the cheap way is to hand that input to stock.

## Fusion notes

After rebasing on the seam round: `sqrt` can become `crate::exact::sqrt`, the crate-wide
`+simd128` makes the per-function attributes redundant, and `boot()` stubs imports generically
so a changed import list does not break the scratch instance.
