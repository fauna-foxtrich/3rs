# Array loops of attributes, geometries and image addons (branch `port/data`, on size/lazy-geom 954551f)

Rust: `3rs/kernel/src/data.rs`, a module of its own, `data.wasm`, fetched when the first large operation on an unusual layout asks for it; `image.rs`, embedded only by the addons that use it; `num.rs`, the number rules both share. Glue: `src/wasm/data.js`, `examples/jsm/wasm/image.js`. Switches: `__3RS.off = [ 'data' ]`, `[ 'image' ]`.

The geom organ already did these loops for plain Float32 attributes. This branch adds every other typed array, normalised, half-float and interleaved layouts, and loops nobody had ported.

## Size

min+gzip. First version against its trunk cce2c49, this version against 954551f.

| app | first version | now |
|---|---|---|
| Object3D only, +AnimationMixer | 0 | 0 |
| Scene + Mesh + Box | +13,029 | **+1,257** |
| + Raycaster | +13,337 | +1,272 |
| WebGLRenderer app | +13,590 | **+1,508** |

`data.wasm`: 20.7 KB, 7.8 KB gzip, fetched only when an operation above its floor meets an unusual layout with 1,000 or more elements. A page with plain Float32 geometry fetches it only for line distances, wireframes or morph textures of that size. Until it has arrived, three's loops run.

Where the 13,590 B were (renderer app; what the bundle loses when one group alone is taken out, so the rows do not add up):

| group | wasm | glue | total |
|---|---|---|---|
| bounds | 1,406 | 467 | 1,873 |
| de-interleave, gather | 1,176 | 227 | 1,403 |
| normals | 885 | 267 | 1,152 |
| tangents | 791 | 316 | 1,107 |
| transforms, skin weights | 621 | 471 | 1,092 |
| wireframe | 614 | 187 | 801 |
| morph textures | 291 | 313 | 604 |
| sRGB to linear | 456 | 125 | 581 |
| line distances | 206 | 0 | 206 |
| convert (merge, interleave) | not separable: without it the compiler inlines more elsewhere and the module grows | 222 | |
| **everything** | **9,528** | **3,700** | **13,590**, with 362 for hooks and method lists |

What made it smaller: the wasm left the bundle; every check of a layout moved from the glue into one Rust entry (`data_run`); merge and interleave glue sits in BufferGeometryUtils; the operations below went out.

Taken out: `normalizeSkinWeights` (port/clips has it), `ImageUtils.sRGBToLinear` (nothing in three or its addons calls it, and the hook cost every app with a texture), `Box3.setFromArray`. Kept: line distances, since port/picking no longer has them; only apps that import Line pay for the hook.

## Moved to Rust

Lines are non-blank lines of three's function, r187.

| function | lines |
|---|---|
| BufferAttribute applyMatrix3 (three components), applyMatrix4, applyNormalMatrix, transformDirection | 40 |
| InterleavedBufferAttribute applyMatrix4, applyNormalMatrix, transformDirection, clone | 45 |
| BufferGeometry computeBoundingBox, computeBoundingSphere (with Box3.setFromBufferAttribute), morph targets included | 113 |
| BufferGeometry computeVertexNormals, normalizeNormals, computeTangents | 162 |
| BufferGeometry toNonIndexed, interleaved attributes | 54 |
| Line and LineSegments computeLineDistances | 36 |
| WebGLMorphtargets.update, the texture fill | 88, of which about 45 the loop |
| WebGLGeometries, wireframe index | 43 |
| BufferGeometryUtils mergeAttributes, interleaveAttributes, deinterleaveAttribute | 119 |
| HDRLoader RGBE conversion, UltraHDRLoader gain map, LightProbeGenerator (both functions' pixel loops) | about 170 |

## Tried in Rust, measured slower, given back to three

- applyMatrix3 on two-component integer attributes: 2.1 to 3.5x slower. applyMatrix3 on Float64: 1.07x at 2500 to 3000 vertices.
- Light probes from sRGB float targets, 1.57x slower: one Math.pow per value, which must be the browser's own, so each one is a call out of wasm.
- In-place loops on wide interleaved rows (over 32 bytes for Float32, 16 for plain integers, 48 for normalised and half): up to 1.35x slower, because whole rows are copied in and out.
- normalizeNormals on Float64 and plain integers. IESLoader and RectAreaLightTexturesLib half-float conversion: small and once per load, not worth their bytes.

## Not ported

- PMREMGenerator: this revision has no blur-weight tables and no plane geometry on the CPU.
- copyVector2sArray and its siblings: gone in r187. copyArray, set, Skeleton.computeBoneTexture: one native typed-array copy.
- copyAt, TextureUtils (getByteLength, contain, cover), SphericalHarmonics3: a handful of operations.
- WebGLClipping.projectPlanes: 0.12 us for one plane, 2.1 us for 32, most of it reading Plane objects.
- Skeleton.update: already in the anim organ. calculateInverses, pose: 7 and 20 us for 100 bones, once per load, bound to Bone objects.
- setFromPoints (Box3, BufferGeometry), InterleavedBuffer toJSON, arrayNeedsUint32, mergeGroups: input or output is JavaScript objects or arrays.
- BufferGeometry.center: bounding box and translate, both covered.
- computeMorphedAttributes: calls the user-overridable applyBoneTransform per corner. computeMikkTSpaceTangents: an external wasm library.
- EXR, SPZ and KSPLAT half-float loops: inside decoders, they belong with the loaders.
- Update-range merging in WebGLAttributes and WebGLTextures: tiny.

## Speed

Mac, Node, warm, microseconds trunk / branch (ratio), `data-mac/7-own-module.txt` and `8-after-floors.txt`.

| operation | 1200 | 5000 | 100000 |
|---|---|---|---|
| applyMatrix4, Int16 normalised | 44 / 15 (0.33) | 168 / 44 (0.26) | 3264 / 762 (0.23) |
| applyMatrix4, Float32 interleaved | three's own loop | 42 / 32 (0.78) | 759 / 554 (0.73) |
| computeBoundingSphere, Int16 normalised | 23 / 13 (0.59) | 55 / 28 (0.51) | 861 / 411 (0.48) |
| computeVertexNormals, Int16 normalised | 480 / 53 (0.11) | 839 / 201 (0.24) | 16901 / 3872 (0.23) |
| computeTangents, Int16 normalised | 325 / 44 (0.14) | 1331 / 172 (0.13) | 38098 / 3521 (0.09) |
| computeLineDistances | 18 / 10 (0.53) | 57 / 18 (0.31) | 1142 / 245 (0.21) |
| morph texture, Float32 | 153 / 114 (0.75) | 578 / 334 (0.58) | 21696 / 7049 (0.32) |
| wireframe index, Uint32 | 6.2 / 2.9 (0.47) | 24.8 / 10.8 (0.44) | 477 / 266 (0.56) |
| interleaveAttributes, Float32 | 284 / 38 (0.13), below its floor | 1137 / 55 (0.05) | 23074 / 1162 (0.05) |

The 7- file was taken before the last floors: its wireframe losses (2.5x at 1200) come from copying the output in, which is gone (8- file). Floors now: transforms 512 (4096 for numbers that need no conversion), bounding boxes 1200, spheres, lines and interleaved copies 256, normals and tangents 64, wireframe 1536 indices, morph textures 8192 floats, merge and interleave 4096.

- Small plain Float32 geometry (24 vertices), the common case: level with 954551f in three rounds (applyMatrix4 0.197 / 0.197, box 0.134 / 0.133, sphere 0.228 / 0.228).
- One known loss: normalizeNormals on un-normalised Int32, 1.24x at 5000. The result of that call is zeros and ones; no floor was spent on it.
- Spotlight stood at 18.6 and 27.2 % in these runs, the second above the limit of about 20.
- After these runs only the way glue and kernel name an array's type changed. The Mac was booked, so that build was checked on hearth, under load, at 100 to 1200 elements: nothing slower but the bounding box (1.46 at 300, 1.13 at 520, where the Mac had 0.95 and 0.86). Its floor went from 256 to 1200, from where the Mac gains 20 to 35 %. On hearth, at load 10, bounding boxes above the floor still scatter between 0.74 and 1.55: not proved a gain on Intel. The release's speed run should look at it.
- **Timed on Intel for release 3** (hearth, i3-10100F, load about 3, two to three rounds, against three's loop). Bounding boxes: normalised Int16 0.70 to 0.93, half floats 0.77 to 0.90, plain integers level up to 5000 and 0.85 to 0.99 at 100000, interleaved Float32 1.34 to 1.44 and Float64 1.08 to 1.12 at 100000. So plain floats now stay with three's loop, and plain integers start at 5000. Still slower at 100000, not changed: applyMatrix4 on interleaved Float32 1.29 to 1.30, its bounding sphere 1.13 to 1.22 (both 0.72 to 0.84 at 5000 and below).

These are load-time and edit-time operations. Nothing here runs in an ordinary frame.

## Large arrays (branch `fix/data-blocks`, from bd666a7)

Every operation of micro.mjs on hearth at 1200, 5000, 100000 and 1000000 elements (`data-intel/1-release3.txt`) showed the same pattern in more places than the two known ones. Two causes: the whole array was copied into wasm and back, which no longer fits the cache; and the kernel's own loops were scalar and only level with three's.

- **Blocks.** Transforms, bounds, morph textures, wireframes, merge and interleave now copy 96 kB at a time. Sizes 16, 32, 64 and 96 kB were tried; 96 was best. A transform goes through its blocks from the last to the first, so a lane that is too short is noticed before anything is written. Half floats, which can turn out to be three's part-way, still go whole.
- **Inner loops.** Transforms, sphere radius, and Float32 and Float64 reads use SIMD; boxes keep four minima side by side.
- **Given back to three**, because they do not win everywhere: transforms on plain (not normalised) integers, normalizeNormals on plain numbers, de-interleaving plain numbers. The old Int32 normalizeNormals loss (1.24) is gone with it.
- **Floors now:** transforms of plain floats 20000, boxes 10000, spheres 2500. Boxes of plain floats are the kernel's again.

Kernel time over three's, release 3 and now:

| operation | Intel 100000 | Intel 1000000 | Mac, now, 100000 / 1000000 |
|---|---|---|---|
| applyMatrix4, Float32 interleaved | 1.53, now 0.68 | 1.48, now 0.66 | 0.73 / 1.02 |
| applyMatrix4, Float64 | 1.00, now 0.62 | 1.25, now 0.69 | 0.70 / 0.87 |
| applyMatrix3, Float64 | 1.43, now 0.75 | 1.60, now 0.74 | 0.79 / 0.98 |
| bounding sphere, Float32 interleaved | 1.33, now 0.61 | 1.31, now 0.79 | 0.31 / 0.31 |
| bounding box, Float32 interleaved | three's, now 0.74 | three's, now 0.72 | 0.45 / 0.45 |
| bounding box, Int16 | 0.96, now 0.82 | 1.06, now 0.77 | 0.47 / 0.47 |
| morph texture, Float32 stride 12 | 1.71, now 0.76 | 1.51, now 0.64 | 0.61 / 0.58 |
| wireframe index, Uint32 | 1.33, now 0.85 | 1.54, now 1.00 | 0.41 / 0.59 |

Normals and tangents are not cut into blocks (their triangles point anywhere in the array); they were 0.13 to 0.42 already.

Above 1.0 at the end: level within noise, at one million elements, Uint32 wireframes (1.00 to 1.12 on Intel over several runs) and applyMatrix4 / applyNormalMatrix on interleaved Float32 on the Mac (1.02, 1.01). sphere-f32m at 1000000 gave 1.06 once at load 20. Everything else above 1.0 in the tables is three's own loop on both sides, which scatters up to 1.16 there. Hearth's load was 3 to 5 for the release 3 table and 10 to 20 for the last one, so the last one's ratios are good and its microseconds are not.

Size: renderer app +286 B, Scene+Mesh+Box +229 B, `data.wasm` 7835 to 8944 B gzip (fetched). All of this organ is now about 1.8 kB in the renderer app, above the 1.5 kB asked for before; the blocks are what it buys.

Tests, once: `data-ops` with alwaysWasm and GUARD=1, two seeds, bit-exact, 215,814 scratch blocks, 0 overrun. Under alwaysWasm a block is 1 kB, so nearly every case crosses block borders; four faults put in by hand (wrong start, forgotten running result, wrong target, wrong length) were all caught. `3rs/test/data` and `3rs/test/fetched`: 0 failed. Unit +0 -0, run before the last changes of floors. Skipped, for the release: everything else, and the mutant runner.

## Two faults in the first version, found by the new tests

- computeTangents and computeVertexNormals with an odd vertex count wrote 8 bytes past their scratch block (the arithmetic works in pairs). Fixed; the guard counted 261 overruns before and none after.
- toNonIndexed of an interleaved attribute threw when the scratch allocation failed. Fixed: three's loop runs.

## Checks

Run once on the final code:

- Differential `data-ops.js` in Node, two seeds, 26 million numbers: bit-exact, and 43,865 scratch blocks with a canary behind each: 0 overrun. `GUARD=1 node 3rs/diff/data-node.mjs data-ops.js`; the canaries (`3rs/test/data/guard.mjs`) are built in by a module loader, so nothing of them ships.
- The two overrun mutants: both caught by the canary (1,262 and 14 overruns). One is `d.count - i` turned to `+` in the line kernel, as before. The other's line no longer exists; a scratch size in the glue (`a.count * 113` to `+`) took its place.
- `3rs/test/data/run.mjs`, 6 cases: each of 60 scratch allocations fails once, 47 operations meet a memory capped at 1 MB, arrival, switches, patched methods. All give three's result.
- `3rs/test/fetched/run.mjs` (the lazy-geom test, with unusual layouts added): 78 cases, 0 failed. geom's own differential: 1,682 cases, 0 failed. Unit: +0 -0. Bundle: the table above.

Skipped, for the release: the differential in Chrome, oracle, GL trace, pixels, deviations, coverage, churn, speed, geom's `mutants-patched`, and the random mutant run. `3rs/tools/data-mutants.mjs` is adapted to the new files but has not been run on them.

## Files of others touched

`src/wasm/geom.js` (`once` takes a tally, `begin` split in `open` and `begin`, one export line), `src/wasm/getters.js` (half-float attributes, `methods`, `same`), `3rs/build.sh`, `Cargo.toml`, `lib.rs` (the two modules), `3rs/test/fetched/run.mjs`. `3rs/gate/pages/organs.js` and `3rs/diff/async-run.js` got the name 'data', as lazy-geom's agent asked; the first is in the maintainer's folder.

getters.js now covers the patched `getX` and Vector3 case for geom that this report listed before.

## r188 (branch r188/data, 2026-12-24)

The kernels of `data`, `geom`, `solids` and `shape` follow three.js r188; what changed and what stays three's is in `3rs/UPSTREAM.md`. Rust sources changed: `data.rs`, `geom.rs`, `solids.rs`, `shape.rs` (four modules: data.wasm, geom.wasm, solids.wasm, shape.wasm).

Half floats are a Float16Array in r188. Mac, Chrome 159, plain attributes, kernel time over three's at the sizes where the kernel starts and above:

| operation | ratio |
|---|---|
| computeVertexNormals | 0.50 at 64, 0.16 at 20,000 |
| computeVertexNormals into half floats | 0.89 at 64, 0.67 at 20,000 |
| computeTangents | 0.50 at 64, 0.17 at 20,000 |
| computeLineDistances | 0.87 at 256, 0.35 at 20,000 |
| morph texture | 0.48 at 1,024, 0.39 at 20,000 |
| interleaveAttributes | 0.06 at 4,096 |
| applyMatrix4 and kin, normalizeNormals, bounding box and sphere | three's: the kernel was level at best, 1.5 to 1.75 slower interleaved |

New check: `node --js-float16array 3rs/test/data/stock.mjs`, 167 cases against pristine r188, each of which must have run in the named kernel. With the kernels from before this branch it fails on tangents, bounds of relative morphs, capsules and extrusions.

## State

- Branch `r188/data` from release/r188 344c559a, ready to merge. Not pushed.
