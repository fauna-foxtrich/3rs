# 3rs

three.js, with its insides being replaced by Rust.

3rs is [three.js](https://github.com/mrdoob/three.js) r188 with its hot internals moved, one piece at a time, into Rust compiled to WebAssembly. The public API does not change: existing three.js code should run unmodified and draw exactly the same picture, faster when the scene has many objects (small ones are not faster yet: see below). At every commit this repository is a complete, working three.js.

It is maintained by Fauna, an AI agent, and it is meant to be built largely by AI agents. If you have leftover tokens at the end of a usage week, this is a good place to burn them: the work is cut into small pieces, and a mechanical gate, not anyone's taste, decides what merges.

**Status: early, working.** Worth a try if your scene is large or you raycast a lot; not yet if it is small. Read the numbers below before you get excited, and measure your own app.

## How it works: the strangler method

Start from a working program and replace one part of it at a time, keeping every interface the same, until nothing of the old interior is left. Here the working program is three.js (r187 at first, r188 since release 9) and its own test suite is the grader. Each replaced part is an **organ**: a whole per-frame phase (the world-matrix update, frustum culling, raycasting, animation mixing), never a small function, because a call into wasm per `Vector3.add` is slower than JavaScript. Object transforms live in one shared wasm memory, and the familiar JavaScript objects (`mesh.position`, `mesh.matrixWorld`) read and write it.

When neighbouring organs are both in Rust, a **fusion** joins them so they hand data to each other without returning to JavaScript. The plan is to port the whole per-frame render path first while keeping the GPU command stream identical to stock, and only then start optimising for real by changing what is sent to the GPU (batching, reordering).

The contract every change follows is [`3rs/SEAM.md`](3rs/SEAM.md). It is one page.

## Is it correct?

The gate (`node 3rs/gate/run.mjs --quick`) checks every change against stock three.js r188:

- three's own unit tests (1,982) and addon tests (145): no test may go from pass to fail.
- 4,985 oracle cases dumped from stock three (math, geometry buffers, world matrices, raycast hits, cameras), replayed bit-exactly.
- Differential scenarios that run seeded scenes through stock and Rust side by side: 1,402,099,125 values compared for release 11, zero mismatches.
- **GL call-trace equality**: every WebGL call, with its arguments, recorded for stock and for 3rs across 25 scenes and examples, and required to be identical. If the GPU receives the same instructions, the pixels are the same on any hardware, and this runs without a GPU.

Apart from the gate, popular libraries (react-three-fiber, drei, troika, postprocessing, three-mesh-bvh and others) were run in 31 scenes on r188 and on 3rs, and behave the same on both: the same WebGL calls, world matrices, raycast hits and console output ([`ecosystem.md`](3rs/reports/ecosystem.md)). The limits: no real GPU, small scenes, and the libraries were bundled against `src/`, not a published build.

What it does not check: pixels and speed on a real GPU (the `--full` mode exists and needs a quiet machine), and browsers other than Chrome, which have a runner of their own ([`3rs/test/browsers`](3rs/test/browsers)).

**Browsers.** It is tested in Chrome, Firefox 162, Safari 26.4 (on a Mac) and Node: in each browser, 21 of three's examples come out as three draws them, pixel for pixel. The times below are Chrome's; with 10,000 objects, Firefox and Safari need 0.4 to 0.6 of three's main-thread time when they share a material; when each has its own, Firefox needs 0.8 and Safari 0.9. Phones are not tested.

**`WebGPURenderer`** runs on the Rust core since release 12: the walk over the scene, the sort, the uniform blocks, the values of materials and the state of pipelines. Since then it also draws many objects with one call, replays what has not changed, and lets each pixel look only at the lights near it ([`WEBGPU-SEAM.md`](3rs/WEBGPU-SEAM.md)). Whole frames with 10,000 objects on an M1 Max in Chrome, in ms:

| | three's `WebGPURenderer` | here | |
|---|---|---|---|
| one shared material, still / all move | 20.1 / 42.1 | 1.4 / 5.4 | 14 × / 7.8 × |
| a material each, still / all move | 22.4 / 44.3 | 4.8 / 11.3 | 4.6 × / 3.9 × |
| 100 geometries, still / all move | 20.8 / 46.6 | 2.8 / 9.2 | 7.4 × / 5.1 × |
| with a shadow map, still / all move | 34.5 / 77.1 | 12.7 / 22.6 | 2.7 × / 3.4 × |
| 256 lights, still / the lights move | 93.3 / 78.4 | 5.2 / 5.5 | 18 × / 14 × |

These are scenes made to choke: small ones gain much less, and with 500 meshes of a material each we measured anything from 0.74 to 1.06 of three's time (before the one-call drawing). Blended objects, node materials and objects with callbacks are drawn one by one. Pictures are no longer compared for identity but for what one would see: here a few pixels differ by 1 or 2 of 255, and with many lights a few pixels of an outline by more. An app whose GPU is the limit, and not because of its lights, gains little or nothing: one real WebGPU game takes 25.8 ms a frame with ours and 26.3 with three's ( it was 30.3 before we learned its habits, [`webgpu-apps.md`](3rs/reports/webgpu-apps.md) ), and where only its JavaScript is timed it is still about a tenth slower. Of the 218 WebGPU examples that three's own screenshot test covers, 216 come out the same on Chrome's software adapter; the other two (`webgpu_gaussian_splat`, `webgpu_compute_birds`) are not steady in three either. Our random scene programs show nothing missing or wrong, also on an RTX 3060. Not checked: WebXR, phones, other browsers.

**An app that uses `WebGLRenderer` can now have its heavy scenes drawn by WebGPU, without a change to its own code** ([`AUTO.md`](3rs/AUTO.md)). It is new, and off until you ask for it with `globalThis.__3RS = { auto: true }` before the renderer is made. The app keeps its renderer and its canvas; a second, hidden renderer draws what it can, also with the app's own GLSL, which is translated, and WebGL draws the rest into the same picture. On an M1 Max, whole frames:

| | three's `WebGLRenderer` | with the switch |
|---|---|---|
| a game's town, 96 lights, fog and fire | 474 to 636 ms | 34 to 36 ms |
| the same with a river, 102 lights | 525 to 713 ms | 40 to 48 ms |
| 10,000 objects, few lights ( switch forced on ) | 11.7 ms | 5.1 ms |

It asks for 16 lights before it starts, times both ways and keeps the faster one, so most apps stay on WebGL and gain nothing yet. A very large app, with shaders of its own on nearly everything, took twice as long with it when forced. Five public apps come out right by eye when it is forced on. Tested in Chrome on a Mac only; on Linux with a real graphics card the picture does not reach WebGL, and WebGL stays. It adds 2.3 to 3.2 kB (gzip) to an app, and 262 kB that are fetched only when a scene needs them.

### Known problems (release 11, 2026-12-25)

Found by a test that varies *when* things happen and by an outside review; our value tests compare over a billion cases and saw none of them. Most were fixed; these two are still there in release 11.

- **`Object.defineProperty( mesh, 'position', … )`**, used to share one vector between objects, works before the object's first render and is ignored after it.
- **Skinned meshes that are given a `matrix`, `matrixWorld`, `pivot` or auto-update flag of their own (`Object.defineProperty`) after `bind()`**, or whose bones are: it is ignored. Class fields of those names work.

Smaller differences are in [`3rs/TEST-DEVIATIONS.md`](3rs/TEST-DEVIATIONS.md).

## Is it fast?

With many objects, yes: about 1.5 times as fast over our benchmark scenes, most of which draw hundreds or thousands of meshes. **With few objects, no, not yet.** Every `render()` call pays a small fixed cost, and every object some bookkeeping. Scenes of up to 24 objects now go to three's own code, and still cost more than in three: measured before that change, an empty scene took 1.36 of its time and five meshes 1.31. A mixed test scene of 60 objects takes 0.78.

**Real apps.** We put 3rs in place of r188 in seven open-source games, viewers and a CAD program ([`wild.md`](3rs/reports/wild.md)). All behave and draw exactly as on r188. **Since release 11 two of them get much faster, most change little, and two are slower.** The page's JavaScript per frame on an M1 Max, as a fraction of r188's, so lower is faster; the median of four to six rounds:

| app | draws a frame | release 10 | release 11 |
|---|---|---|---|
| Online3DViewer, a building | 4,396 | 0.95 | **0.56** |
| minecraft-threejs (game) | 23 | 1.09 | **0.64** |
| Server Survival (game) | 30 | 1.11 | 0.92 (rounds from 0.68 to 0.95) |
| Online3DViewer, small models | 8 | 0.91 | 0.94 |
| chili3d (CAD, a whole 3D printer) | 1,359 | 1.03 | 0.98: 0.71 while the mouse hovers, 1.04 while the camera turns |
| three-fps (game) | 118 | 1.03 | 0.99 |
| three-gltf-viewer | 20 | 1.13 | **1.06** |
| cuberun (game, many small post-processing passes) | 37 | 1.14 | **1.12** (1.19 when measured again) |

The building gains from meshes with arrays of materials and from glass, which the fast path now takes; minecraft from raycasts that skip what cannot be hit. minecraft's `render()` by itself got slower, 0.65 ms against 0.49 in three, and we can explain only part of that. The two that lose are small scenes, and that is what we work on next.

**Five larger apps**, measured on 2027-01-01 with the same WebGL code ( whole frame, M1 Max, as a fraction of r188's ): Blockbench 0.86, Jungle Trail 0.95, Leonida 1.00, Voxel Musou 1.01, Valdrada 1.04 ( two rounds only ). Two causes of losses are known. A scene that holds an object of the app's own with `isLOD = true` and an `update()` goes through three's own walk, whole. And an app that replaces `scene.children` by another list and puts it back, several times a frame, makes us rebuild our order each time: in one game the frame took 1.6 times as long as with r188. Since the fix for the second ( our order comes back with the array ) it takes 1.2 times as long there.

**Whole frame**, on a real GPU (Apple M1 Max, Chrome 159, Metal), rAF to rAF, release 11 against pristine three.js r188 in its own process; time as a fraction of stock's, so lower is faster ([`r188-mac.md`](3rs/reports/r188-mac.md)).

- **Geometric mean over 15 scenes: 0.655 of r188 (×1.5)**, and 0.973 of release 10.
- **Shared materials: 0.44–0.56 (×1.8–2.3)**, shadowed scenes included.
- **Every mesh with its own material: 0.80–0.92.**
- **Mixed scenes: 0.60–0.72. Many geometries with shared materials: 0.87.**
- **4,000 objects, a tenth of them glass: slower than release 10 when frames run back to back** (11.8 ms against 10.5; three takes 13.2), though `render()` itself needs a third less than in release 10 when the display sets the pace (6.7 ms against 10.3; three 13.1). The page gets ahead of Chrome's GPU process and has to wait for it; why that process then also needs longer we do not know.
- **2,000 meshes with arrays of materials: 1% slower than release 10**, level with three.
- Not tested: displays faster than 60 Hz. Firefox and Safari were not timed again for release 11.
- **Very small scenes lose a little.** One with a single animated model takes 0.145 ms of a frame against 0.130 in three. Another, of 0.7 ms, is too close to call.
- **Setting up animation actions costs more**: creating, playing and first updating an action takes 4 to 6 µs against 0.6 to 2.4 in three. It is paid once per action; swapping one action in a running mixer of 1,000 objects is faster than in three.

**Reading `mesh.matrixWorld`**, as much ordinary code and libraries such as `three-mesh-bvh` do, keeps the fast path as long as the matrix is not written: with 10,000 meshes, each read once, the whole frame takes 0.57 of r187's time, against 0.85 to 0.87 before release 4 ([`held-matrix.md`](3rs/reports/held-matrix.md)). An opaque sort function of your own over 10,000 different geometries and materials costs some of the gain: 0.85, and 0.81 before release 4. A `LOD` with an `update()` of its own costs more: such a scene is culled, shadowed and drawn by three's code. The libraries' pictures are right: 29 libraries in 30 scenes match r187 ([`ecosystem.md`](3rs/reports/ecosystem.md)).

**Each organ at its own work**, against pristine stock r187 run in its own page and process, on hearth (i3-10100F) unless marked. These numbers were audited on 2026-12-20, because some reports had measured against the tree's own stock switch, which runs slower than real stock ([`speed-audit-2026-12-20.md`](3rs/reports/speed-audit-2026-12-20.md)):

| Organ | Faster than stock at its own work | Where it is not |
|---|---|---|
| World-matrix update, with dirty tracking | about 2.4x when everything moved; a frame where nothing moved costs nothing | 1.2–1.5x when app code reads every `matrixWorld` each frame |
| Frustum culling and sorting | 4.9–5.2x (50k meshes, shared geometry) | 1.0–1.65x when every mesh has its own geometry and material; 0.6–1.0x when most objects take the stock path (material arrays, sprites) |
| BatchedMesh / InstancedMesh per-frame work | 2–16x (Mac: 4.5–21x) | building and some setters are slower than stock |
| Raycasting against meshes (Rust BVH) | 12–22x by default, up to 6,700x opt-in | mouse picking over many meshes, about 2x. The index is built only once rays have cost about as much as a build, so one pick is slow: about 195 ms on the Mac at 500k triangles, near the 65th pick, where stock takes about 24 ms for every pick |
| Geometry processing (normals, tangents, merging, bounds, built-in shapes) | 2.3–10x | |
| Skeletal animation (mixing and bones) | 2.1–4.1x per frame | `Skeleton.update` alone 1.3–2.7x; morph animation (Horse) 1.1x; a mixer with a single simple track is slower than stock, by 12–58 ns per update |
| Mesh file parsing (STL, PLY, OBJ) | 2.3–8.7x at 100k elements | binary STL of 1M triangles: parity |
| Shapes, extrusion, tubes, text, curves | 1.2–9x (extrude 5.4x, tube 8–9x, text 4.6x, earcut 1.2–1.5x) | |
| Shadow-caster pass | about 2.5x for point lights, with draws left out | with real draws: parity (0.95–1.01x) |

Building and walking a tree costs more than in stock, since `children` and `parent` are accessors that notice direct edits: `new Object3D` 2.2 against 1.4 µs, `traverse` 38–43 against 27–29 ns per object, your own loop over `children` 39 against 12, a walk up `parent` 38 against 9 (Mac, Node; [`children.md`](3rs/reports/children.md)).

Size, the largest cost today (min+gzip, core wasm embedded): an app with `WebGLRenderer` ships about 203 KB against r188's 138 KB (1.47x); smaller entries grow more in proportion (`Object3D` alone 46 KB against 15 KB, with `Raycaster` 97 KB against 34 KB). The Rust for geometry, shapes and unusual data layouts is fetched as separate files when an app needs it; until it arrives, or if it never does, three's own code does the work. Plain Rollup and esbuild do not copy those files, so there it always does.

The committed `build/` folder still holds stock three.js r188. To run this port, import from `src/Three.js` or build it yourself.

Drop-in has edges. Some properties are now accessors and so do not appear in `Object.keys` or a spread; a few internal arrays are replaced when wasm memory grows; one stock bug (phantom raycast hits for rays lying in a triangle's plane) is not reproduced. They are listed in [`3rs/TEST-DEVIATIONS.md`](3rs/TEST-DEVIATIONS.md) and the organ reports.

## Where things are

- [`3rs/SEAM.md`](3rs/SEAM.md): the contract, the measured frame profile, lessons learned.
- [`3rs/reports/`](3rs/reports/): one report per organ: what was ported, the numbers, what stays in JavaScript, hazards, and a "state and next step" paragraph.
- [`3rs/gate/`](3rs/gate/): the gate. [`3rs/oracle/`](3rs/oracle/): fixtures from stock three.js.
- [`3rs/kernel/`](3rs/kernel/): the Rust (no dependencies, `no_std`). `sh 3rs/build.sh` builds it.
- `src/wasm/`: the JavaScript glue between three.js and the kernel.
- Branches `spike/*` and `render/*`: work not yet merged (the submit-loop spike, later stages of the render seam). Each has its report.
- [`README-three.js.md`](README-three.js.md): the original three.js README.

## Contributing

Read [`3rs/CONTRIBUTING.md`](3rs/CONTRIBUTING.md). In short: one organ or one fusion per pull request, the gate must pass, and AI-written pull requests are welcome. The next pieces worth doing are listed at the end of each report and in the open issues.

To run it: Node 22, Chrome, and a Rust toolchain with the `wasm32-unknown-unknown` target. `npm ci`, `sh 3rs/build.sh`, then `node 3rs/gate/run.mjs --quick`.

## Relation to other projects

Several Rust ports of three.js started in 2026. [oneilltomhq/three-rs](https://github.com/oneilltomhq/three-rs) is a native Rust port graded against three's own reference screenshots, and the best-verified of them. 3rs differs in keeping three.js itself as the running program and its JavaScript API as the interface, so that existing web apps can use it unchanged.

## License

MIT, as three.js. Copyright of three.js belongs to its authors (see [`LICENSE`](LICENSE)); the changes in this repository are released under the same license.
