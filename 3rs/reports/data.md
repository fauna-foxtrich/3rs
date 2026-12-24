# Array loops of attributes, geometries, textures and image addons (branch `port/data`, from trunk cce2c49)

Rust: `3rs/kernel/src/data.rs` (in geom.wasm), `image.rs` (a module of its own, `examples/jsm/wasm/image.wasm.js`, loaded only by the addons that use it), `num.rs` (number rules both share). Glue: `src/wasm/data.js`, `examples/jsm/wasm/image.js`. Switches: `__3RS.off = [ 'data' ]`, `[ 'image' ]`.

What trunk's geom organ already did: the same loops for plain Float32 attributes, `toNonIndexed` and tangents over plain arrays. This branch adds every other typed array, normalised, half-float and interleaved layouts, and the loops nobody had ported.

## Moved to Rust

Lines are non-blank lines of three's function, r187.

| function | lines |
|---|---|
| BufferAttribute applyMatrix3 (three components), applyMatrix4, applyNormalMatrix, transformDirection | 40 |
| InterleavedBufferAttribute applyMatrix4, applyNormalMatrix, transformDirection, clone | 45 |
| BufferGeometry computeBoundingBox, computeBoundingSphere (with Box3.setFromBufferAttribute, setFromArray), morph targets included | 113 |
| BufferGeometry computeVertexNormals, normalizeNormals, computeTangents | 162 |
| BufferGeometry toNonIndexed, interleaved attributes | 54 |
| Line and LineSegments computeLineDistances | 36 |
| SkinnedMesh normalizeSkinWeights, integer attributes | 14 |
| WebGLMorphtargets.update, the texture fill | 88, of which about 45 the loop |
| WebGLGeometries, wireframe index | 43 |
| ImageUtils.sRGBToLinear, 8-bit data | 36 |
| BufferGeometryUtils mergeAttributes, interleaveAttributes, deinterleaveAttribute | 119 |
| HDRLoader RGBE conversion, UltraHDRLoader gain map, LightProbeGenerator (both functions' pixel loops) | about 170 |

## Tried in Rust, measured slower, given back to three

- applyMatrix3 on two-component integer attributes: 2.1 to 3.5x slower. applyMatrix3 on Float64: 1.07x at 2500 to 3000 vertices.
- normalizeSkinWeights on floats: 0.83 to 1.16x, no clear gain.
- sRGB to linear on float images 2.4x slower, light probes from sRGB float targets 1.57x slower: one Math.pow per value, which must be the browser's own, so each one is a call out of wasm.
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

Mac, Node, warm, microseconds trunk / branch (ratio). Medians, sides alternating, one fresh process per operation. All 93 operations: `data-mac/5-final.txt`, at 700, 1500, 2500, 8000 and 30000 elements; **the highest ratio is 1.02**, on rows where three's code runs on both sides.

| operation | 700 | 2500 | 30000 |
|---|---|---|---|
| applyMatrix4, Int16 normalised | 27.5 / 5.9 (0.21) | 96 / 19 (0.20) | 1160 / 230 (0.20) |
| applyMatrix4, Float32 interleaved | 5.2 / 3.0 (0.58) | 18.3 / 14.9 (0.81) | 226 / 124 (0.55) |
| computeBoundingSphere, Int16 normalised | 6.2 / 3.4 (0.55) | 21.7 / 10.8 (0.50) | 254 / 120 (0.47) |
| computeVertexNormals, Int16 normalised | 161 / 28 (0.17) | 877 / 94 (0.11) | 10753 / 1173 (0.11) |
| computeTangents, Int16 normalised | 274 / 24 (0.09) | 971 / 81 (0.08) | 12152 / 1012 (0.08) |
| computeLineDistances | 7.3 / 2.5 (0.34) | 26 / 6.8 (0.26) | 342 / 73 (0.21) |
| morph texture, 8 targets, positions and normals | 90 / 45 (0.50) | 289 / 113 (0.39) | 4040 / 1810 (0.45) |
| wireframe index (n triangles) | 3.6 / 1.7 (0.47) | 12.7 / 4.8 (0.38) | 141 / 47 (0.34) |
| interleaveAttributes | same (floor) | 572 / 56 (0.10) | 6804 / 346 (0.05) |
| RGBE to half floats (pixels) | same (floor) | same (floor) | 2195 / 326 (0.15) |
| Ultra HDR gain map (pixels) | same (floor) | same (floor) | 9747 / 515 (0.05) |
| light probe, sRGB bytes (pixels a face) | same (floor) | 2640 / 427 (0.16) | 31923 / 3511 (0.11) |

Floors, below which three runs: 512 elements for transforms, 256 for bounds, lines and wireframes, 64 for normals and tangents, 1024 morph vertices, 4096 for normalising and for images, 1024 for light probes and attribute merging. The image floors are set so that the first call of a page, compile included, is not slower either (worst: 0.88 at 4096 pixels). For 8-bit sRGB the first call at 4096 values is level (1.00 to 1.02) if nothing has started geom.wasm yet.

These are load-time and edit-time operations. Nothing here runs in an ordinary frame, so frame time does not change.

## Size

min+gzip against trunk: WebGLRenderer app +13,590 B (205,090 to 218,680, 6.6 %), Scene+Mesh+Box +13,029, +Raycaster +13,337, Object3D only and +AnimationMixer 0. Declared in BUNDLE-CHANGES.md. geom.wasm grows from 24.3 to 41.7 KB raw. The image module (about 4 KB gzip with its glue) is outside the core bundle.
This is the branch's real cost: a program that uses only plain Float32 geometry pays 13 KB for little (line distances, wireframes, morph textures). If that is too much, the way out is to load the attribute part on demand, as the image module is; that needs a decision about the first call, since these functions are synchronous.

## Checks

- Differential `data-ops.js`, in Chrome and in Node, on Intel and on Thor: bit-exact, about 14 million numbers a seed. It also asserts which side did the work.
- Gate parts on hearth at 1353d63 (the last commit that touches shipped code): deviations, unit (+0 -0), oracle (4985 cases x 3, bit-exact), diff (17 scenarios, 0 mismatches), bundle, coverage (no organ's share fell): PASS.
- Mutants (`3rs/tools/data-mutants.mjs`, a random sample of 240 of 1075 one-token changes in the glue and the kernel, sample 7): 206 caught, 34 survive. Of those, 29 change nothing a test of results can see (size and row floors, a second guard behind the first, chunk boundaries that give the same values), 3 disable the exits for a failed scratch allocation, which nothing here provokes, and 2 make the kernel overrun its own scratch memory without changing a result. The survivors were sorted by reading, not by proof. 13 of the 206 were caught only after cases were added for them; the last 3 were rerun one at a time by hand.
- Not run: GL trace, pixels, churn, speed. They are the maintainer's.

## Seen on the way, not changed

- Trunk's geom organ compares against the live prototypes, so a page that patches `BufferAttribute.prototype.getX` or a `Vector3.prototype` method is not noticed for plain Float32 attributes. This branch compares against copies taken at load.

## State

- Ready to merge: yes for correctness and speed; the size (+13.6 KB min+gzip for the renderer app) is the maintainer's call.
- Code: 1353d63. Later commits touch only the scenario, the mutant runner, declarations and reports.
- Left: the GL trace, pixel, churn and speed parts of the gate; a reference count for the data organ in the coverage part, which counts 0 % today because its scenes hold only plain Float32 attributes.
