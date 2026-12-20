# parse: load-time parsing of STL, PLY and OBJ in the kernel

Branch `organ/parse`, trunk `8a7f8c0` merged in (finishing round, 2026-12-19). The organ is a feature
module of the one kernel crate (`3rs/kernel/src/parse.rs`, feature `parse`, window 4 of the memory map),
built by `3rs/build.sh` into `examples/jsm/wasm/parse.wasm.js` and instantiated on the first parse that
takes it. The earlier second crate (`3rs/kernel-addons`) is gone.

Built: STL (binary, per-face colour, ASCII, multi-solid groups), PLY (ASCII, binary LE/BE,
triangles and fan-triangulated polygons, custom property mappings, 8/16-bit colours), OBJ
(v/vt/vn/f, negative indices, polygons, o/g/usemtl/mtllib/s, lines, points, vertex colours).
Not built: GLTF accessors (see "Left on JS").

Measurements in this round: Chrome 156 headless on hearth (`/opt/google/chrome/chrome`), port 8411, a
box shared with other agents (load average about 12), so fresh-process medians of small cases scatter by
up to ±30%. The Mac was not used. Tables marked "Mac" are from the first round and are older code.

## Unit suites

The quick gate runs three's `UnitTests.html` and `UnitTestsAddons.html` on this tree and on stock r187
(`7e89746`): `unit: PASS +0 −0`. No test changed state.

## Module and memory: a deviation from the bundle rule, proposed

SEAM's bundle rule says an off-frame organ is its own wasm module loaded on first use against the shared
memory. This one is its own module, built from the shared crate into its own window, loaded on first use,
but **instantiated on a memory of its own**, not the slab's. Two reasons, both mechanical:

1. **The loaders cannot reach the slab.** They live under `examples/jsm` and import `three`, which an
   import map or a bundler resolves to the built `three.module.js`. Importing `src/wasm/slab.js` by
   relative path would instantiate a second core kernel with a second memory. Reaching the page's slab
   needs a new export from `three` (a public-API change, SEAM §1) or a hidden global channel.
2. **wasm memory never shrinks.** ASCII parsing needs O(file) scratch (input copy plus output); a 100 MB
   OBJ would grow the shared memory for the life of the page, and in `growth: 'fixed'` mode it would not
   fit at all (default `organHeapMB` 256). A private memory is dropped 2 s after a large parse.

The module is linked into window 4 (`0x170000..0x1b0000`) like any off-frame organ, imports nothing but
`memory` (the glue stubs any function import generically), so moving it onto the shared memory later is a
change to `boot()` in the glue, if the maintainer adds a channel and accepts the growth.

**Proposal for SEAM:** "Load-time organs used only by addons (loaders) may instantiate on their own
memory; their scratch must not grow the shared arena."

## Binary STL in chunks (new this round)

The first round copied the whole file into wasm memory and the whole output back out, which on a cold
first call cost more than stock (no OSR: one long call stays in the baseline tier; fresh pages fault on
first touch) and peaked at 2.7x stock's memory. Now the glue allocates the output arrays in JS and feeds
the unchanged kernel function 2048 faces at a time through one 250 kB scratch area. Scratch is touched once
and reused, the kernel function is entered often enough to tier up during a long first parse, and no copy
of the file exists in wasm memory. Chunk size from a sweep (cold, 1M faces, median of 5):
2^14 lost to stock (49 vs 43 ms), 2^10..2^13 tied or won; 2^11 chosen.

## Policy (which inputs take the kernel)

Every entry point first runs a cheap check (sizes and flags, no allocation) and returns null for stock:

- **Cold** (this kind has not been through the kernel in this page): the kernel only at or above a size
  threshold per kind. Thresholds are the Mac's crossovers from round one (Mac boot cost about 3.5 ms),
  which sit far above hearth's (under 1 ms boot): STL colour and ASCII 2 MB, PLY binary 8 MB, PLY ASCII and
  OBJ 1 MB. Below them stock runs, so no machine sees a regression; hearth leaves some speed unused.
- **Plain binary STL** (no colour): only once binary STL is warm. Cold it only ties stock
  (x0.95..x1.33 on the ladder below, all within noise), so it is not worth the risk on other machines.
- **Warm**: the kernel at every size. Warm, it wins from 100 triangles up (table below).
- Inputs the kernel cannot reproduce exactly always go to stock (list under "Left on JS").
- `__3RS.alwaysWasm = true` disables the policy (the bed and the gate scenario use it).

## Differential against stock (bit-for-bit)

This round, final code, hearth: 300 seeds per random set plus all files and size ladders (1k..5M), every
set PASS for STL, PLY and OBJ (21 of 21 sets), and the gate's `parse` scenario: 45,927,337 values, 0
mismatches, 2 runs bit-exact. The 4000-seed tables below are from round one (Mac), same kernel functions.

## Number parsing

`parseFloat`, `parseInt`, `parseInt(s, 10)` reimplemented (Clinger fast path, Eisel-Lemire, exact
big-integer fallback). Differential against JS in node on the Mac, random and adversarial strings
(halfway cases, subnormals, long digit runs, overflow, hex, junk tails), the big-integer path also
forced on its own: 55 million strings over four runs, **0 mismatches**.

## Differential, round one (Mac, 4000 seeds; `__3RS.off` vs on, same bytes, every attribute, index, group, name, userData compared bit for bit)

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

## Speed (hearth Chrome, ms, stock / kernel)

**Warm** (one fresh process per row; JIT warm-up on 20k triangles, both paths; medians of 21 / 9 runs)

| input | 100k tris | 1M tris |
|---|---|---|
| STL binary | 12.5 / 5.3 (2.4x) | 50.6 / 46.5 (1.1x) |
| STL binary, per-face colour | 43.2 / 6.2 (7.0x) | 380.6 / 74.9 (5.1x) |
| STL ASCII | 231.6 / 54.6 (4.2x) | 2393 / 579 (4.1x) |
| PLY binary | 50.6 / 6.9 (7.3x) | 356.5 / 67.6 (5.3x) |
| PLY binary, colour | 73.4 / 9.2 (8.0x) | 463.8 / 87.6 (5.3x) |
| PLY ASCII | 206.8 / 32.5 (6.4x) | 2174 / 352 (6.2x) |
| OBJ positions only | 200.5 / 38.4 (5.2x) | 2233 / 495 (4.5x) |
| OBJ v/vt/vn | 321.3 / 63.7 (5.0x) | 3503 / 774 (4.5x) |

Warm, small inputs (same method): the kernel wins at 100, 1k and 10k triangles in every format,
x1.5 to x7.8 (lab notes). 5M-triangle rows: Mac round one only (1.6x to 9.3x), not re-measured.

**Cold: the very first parse in a fresh process, policy ON (what a page gets), median of 5 processes**

| input | 1k tris | 10k tris | 100k tris | 1M tris |
|---|---|---|---|---|
| STL binary | stock both (1.00, 15 runs) | stock both | stock both | stock both |
| STL binary colour | stock both (1.12, 15 runs) | stock both | 37.5 / 9.8 (3.8x) | 401 / 71 (5.7x) |
| STL ASCII | stock both (1.04, 15 runs) | 27.1 / 20.0 (1.4x) | 279 / 137 (2.0x) | 2721 / 1715 (1.6x) |
| PLY binary | stock both (0.95, 15 runs) | stock both | stock both | 303 / 164 (1.85x) |
| PLY binary colour | stock both (1.12, 15 runs) | stock both | stock both | 469 / 238 (2.0x) |
| PLY ASCII | stock both (0.97, 15 runs) | stock both | 243 / 64 (3.8x) | 2110 / 604 (3.5x) |
| OBJ positions | stock both (1.01, 15 runs) | stock both | 196 / 76 (2.6x) | 2137 / 817 (2.6x) |
| OBJ v/vt/vn | stock both (0.79, 15 runs, see below) | stock both | 341 / 140 (2.4x) | 3490 / 1536 (2.3x) |

"stock both": under the threshold, both sides run the same stock code; their ratios on the 5-run ladder
scattered from x0.54 to x1.48 with no pattern (shared box). At 15 runs: x0.95..x1.12, except OBJ at 1k
(x0.80, x0.79); OBJ positions at 1k re-run at 15 gave x1.01, and x0.99 with the glue's check removed
entirely, so the declined path costs nothing measurable. Full ladder in `3rs/LAB_NOTES-parse.md`.

**Cold, kernel forced (POLICY=0): where the crossovers are on hearth, median of 5 processes**

| input | 1k | 3k | 10k | 30k | 100k | 1M |
|---|---|---|---|---|---|---|
| STL binary | 1.21x | 1.27x | 1.12x | 1.33x | 1.01x | 1.05x |
| STL binary colour | 1.38x | 1.35x | 3.90x | 4.11x | 5.45x | 4.45x |
| STL ASCII | 1.15x | 1.05x | 1.85x | 1.91x | 1.73x | 2.11x |
| PLY binary | **0.89x** | 1.23x | 1.29x | 2.02x | 1.41x | 1.23x |
| PLY binary colour | **0.78x** | 1.24x | 1.63x | 1.58x | 2.13x | 1.75x |
| PLY ASCII | 1.35x | 1.69x | 2.35x | 2.65x | 2.86x | 3.83x |
| OBJ positions | 1.46x | 1.67x | 2.95x | 2.54x | 1.96x | 2.56x |
| OBJ v/vt/vn | 1.41x | 2.29x | 2.78x | 2.26x | 2.22x | 2.12x |

Only PLY binary at 1k triangles loses with the kernel forced; the policy's thresholds sit far above that.

## Memory (peak renderer RSS above baseline while parsing, 1M triangles, MB, kernel forced)

| input | stock | kernel (round one, Mac) | kernel (now, hearth) |
|---|---|---|---|
| STL binary | +69 | +186 | **+70** |
| STL binary colour | +105 | +255 | **+104** |
| STL ASCII | +576 | +358 | +355 |
| PLY binary | +163 | +78 | +78 |
| PLY binary colour | +219 | +83 | +82 |
| PLY ASCII | +451 | +114 | +112 |
| OBJ positions | +536 | +255 | +246 |
| OBJ v/vt/vn | +595 | +314 | +308 |

Stock column is hearth's. Scratch above 64 MB is dropped 2 s after the last parse; binary STL scratch is
250 kB and stays.

## Crossings

One parse call per file for ASCII STL, PLY and OBJ; binary STL is one call per 2048 faces (so 489
for 1M faces), by design, see "Binary STL in chunks". Counting allocation and reset calls too, the
300-seed differential averaged STL 4.3, PLY 4.1, OBJ 3.2 per file. Load-time only: nothing per frame.

## Columns

None. No slab use at all.

## Files

| file | lines |
|---|---|
| `3rs/kernel/src/parse.rs` (moved from `3rs/kernel-addons`) | 2235 |
| `3rs/kernel/src/parse_pow5.rs` (generated by `3rs/tools/gen_pow5.py`) | 654 |
| `3rs/kernel/src/lib.rs` | +3 (`mod parse` declared last, so the core and anim wasm stay byte-identical to trunk), 2 comments edited |
| `3rs/kernel/Cargo.toml` | +1 (feature `parse`) |
| `3rs/build.sh` | +5 / -2 (parse module; optional output dir for `module`) |
| `examples/jsm/wasm/parse.js` (glue; imports nothing from three) | 882 |
| `examples/jsm/wasm/parse.wasm.js` (generated, 64,818 B of wasm) | 2 |
| `examples/jsm/loaders/STLLoader.js` | +58 |
| `examples/jsm/loaders/PLYLoader.js` | +103 / -5 |
| `examples/jsm/loaders/OBJLoader.js` | +15 |
| `3rs/diff/parse.scenario.mjs`, `3rs/diff/scenarios/parse-files.js` (gate scenario) | 4, 111 |
| `.gitignore` | +1 |

No file under `src/` differs from trunk. Tools: `3rs/tools/parse-bed.mjs` (+ `parse-bed/`; this round
added `VARIANTS=` and a Linux RSS probe), `parse-numbers.mjs`, `parse-prof.mjs`.

## Bundle

No work on import (the glue's module-level statements are constants and an empty stats object; the wasm
is decoded, compiled and instantiated on the first parse the policy sends to it). `node 3rs/shake-report.mjs`
gives the same four entries as trunk 8a7f8c0: Object3D only 296,613 B (KERNEL); Scene+Mesh+BoxGeometry+camera
637,937 B (KERNEL GEOM); +Raycaster 678,116 B (KERNEL GEOM RAYCAST); +AnimationMixer 461,066 B (KERNEL ANIM).
A rollup bundle of `STLLoader` alone keeps KERNEL GEOM PARSE; nothing from three's core keeps PARSE.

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
3. Cold start: fixed by the first-parse policy and by chunking binary STL (see "Cold" and "Policy").
4. Memory: binary STL now peaks at stock's level (chunked); see "Memory".
5. The differential cannot see timing-dependent behaviour: scratch is released by a 2 s timer
   and OBJ views by `parseRelease()` with a microtask backstop. A caller that re-enters
   `OBJLoader.parse` from inside a material callback is untested.
6. Port 8332 was in use by another agent; anything hard-coding it collides (the bed takes PORT).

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

- (finishing round) A long first call is cheaper as many short calls through one small reused scratch:
  the function tiers up between calls and no fresh pages are touched. Binary STL went from x0.52 to
  parity-or-better cold this way, and its peak memory from 2.7x stock to stock's.
- (finishing round) Fresh-process cold medians of a few-ms case scatter by ±30% on a shared box; use 15+
  processes, or a control where both sides run the same code, before calling a small case a regression.

## Fusion notes (applied this round)

`sqrt` is `crate::exact::sqrt`; the per-function `#[target_feature(enable = "simd128")]` attributes are
gone (crate-wide `+simd128` in build.sh); `boot()` stubs any function import generically. Left for
fusion: the scratch allocator (`parse_alloc` / `parse_reset`) is private to this module; if the
maintainer adopts a shared-memory channel for addons, it would become `slab.scratch` for the binary
paths only (bounded), with ASCII scratch staying private.

## State

**Merge-ready: yes**, with one deviation for the maintainer to accept or reject (own memory, above).

Gate on `88db64b` (clean tree; the commit after it changes only this report and the lab notes),
`GATE_PORT=8410 node 3rs/gate/run.mjs --quick --base 7e89746`, exit 0:

    deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md
    oracle: PASS  4985 cases × 3 configurations, all bit-exact
    size: PASS  kernel.wasm 12,391 B (new); three.core.js + three.module.js +341,207 B
    unit: PASS  +0 −0
    diff: PASS  8 scenarios, 484638765 cases, 0 mismatches, max abs diff 0
    trace: PASS  20/20 call streams identical to base (7 scenes × 6 frames, 13 examples, 54,363 GL calls)
    PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed

Speed headline (hearth Chrome, 1M triangles, stock / kernel ms): warm 1.1x (plain binary STL) to 5.3x
(PLY binary); cold first parse as a page gets it, 1.6x (ASCII STL) to 5.7x (colour STL), and exactly
stock wherever the policy declines (all inputs under the thresholds, and cold plain binary STL). No
measured case is slower than stock beyond fresh-process noise. Peak memory at or below stock in every
format.

Left undone:
- Thresholds are the Mac's from round one (conservative); the Mac was not re-measured with the
  chunked binary STL, so cold plain binary STL stays on stock even though hearth shows it at parity or
  better. A Mac cold ladder could lower the thresholds and admit it.
- Shared-memory instantiation, pending the maintainer's decision on a channel from addons to the slab.
- 5M-triangle rows not re-measured on hearth (round one, Mac: 1.6x..9.3x warm).
