# Real apps on 3rs

Release 11 first; below it the first study, of release 10 (2026-12-24).

## Release 11 (31d574a4) against stock r188 and release 10

2026-12-25, 02:30 to 06:10 in the house. M1 Max, Chrome, on the GPU, headless, muted; the apps served and played on the Mac itself. Every app plays its recorded session on the three builds in turn, the order rotated.
Eight rounds were planned; an interruption ended it in the seventh, so there are five whole rounds (chili3d six, Server Survival four). Ratios are the median over the rounds, [least - most].

All seven apps make the same WebGL calls and pictures on release 11 as on stock, without an error (cuberun and Server Survival on the second try: stock varies against itself there).

**Page JavaScript per frame that draws, ms:**

| app | draws | stock | release 10 | release 11 | 10 / stock | **11 / stock** | 11 / 10 |
|---|---:|---:|---:|---:|---|---|---|
| Online3DViewer, building | 4,396 | 9.47 | 9.02 | 5.26 | 0.95 [0.95-0.96] | **0.56** [0.55-0.56] | 0.59 |
| minecraft-threejs | 23 | 3.84 | 4.16 | 2.46 | 1.09 [1.08-1.12] | **0.64** [0.63-0.67] | 0.59 |
| Server Survival | 30 | 1.05 | 1.16 | 0.95 | 1.11 [0.92-1.14] | **0.92** [0.68-0.95] | 0.81 |
| Online3DViewer, small models | 8 | 1.67 | 1.54 | 1.57 | 0.91 [0.89-0.96] | **0.94** [0.90-0.95] | 1.00 |
| chili3d, whole session | 1,359 | 6.40 | 6.60 | 6.23 | 1.03 [1.01-1.08] | **0.98** [0.96-1.01] | 0.94 |
| - hovering | 1,555 | 11.92 | 8.94 | 8.54 | 0.75 [0.72-0.77] | **0.71** [0.69-0.74] | 0.95 |
| - turning | 1,555 | 5.46 | 6.16 | 5.67 | 1.12 [1.09-1.19] | **1.04** [1.00-1.10] | 0.92 |
| three-fps | 118 | 3.42 | 3.53 | 3.39 | 1.03 [1.02-1.06] | **0.99** [0.96-1.02] | 0.96 |
| three-gltf-viewer | 20 | 1.73 | 1.99 | 1.90 | 1.13 [1.07-1.17] | **1.06** [1.03-1.13] | 0.96 |
| cuberun | 37 | 2.12 | 2.36 | 2.33 | 1.14 [1.08-1.26] | **1.12** [1.07-1.28] | 0.98 |

Geometric mean over the eight sessions: release 10 1.04, **release 11 0.88**. Two apps make nearly all of it.

- **Clearly faster than stock:** the building and minecraft, and hovering in chili3d. Server Survival and the small models are faster in every round, by little, and Server Survival scatters.
- **Level:** three-fps, and chili3d over its whole session.
- **Slower than stock in every round:** cuberun and three-gltf-viewer. Turning in chili3d is slower or level. No app is slower than release 10.
- **What did it:** the building, material arrays taken by the submit organ and the remembered programs of glass; minecraft, raycasts that skip instances and objects that cannot be hit.

**Inside `render()` alone it is less good,** 11 / stock: building 0.55, Server Survival 0.84, three-fps 0.92, chili3d 0.97, three-gltf-viewer 1.06, cuberun 1.11, small models 1.13, **minecraft 1.33** (0.65 against 0.49 ms; 1.40 of release 10).
minecraft's we looked into. Dummy work put just before `render()` makes it shorter; that accounts for about 0.12 ms and fits a processor in a lower gear when drawing starts, now that the raycast before it is short. About 0.17 ms stay unexplained: the browser's own calls take longer, though they are the same calls.

**Until the GPU is done,** 11 / stock: building 0.72, minecraft 0.88, Server Survival 0.93, chili3d 0.97 (hovering 0.82), small models 0.98, three-fps 1.00, cuberun 1.02, three-gltf-viewer 1.02.

What it does not show: one machine, one browser, no display of 120 Hz, no phone. **The harness sets `globalThis.__3RS = {}` in every page; a real page does not, and there release 11 spends about 3 us more in every `render()`** (found after publishing; measured on an i3-10100F). On this Mac it does not show: six more rounds each without it, release 11 against stock, gave cuberun 1.19 [1.14-1.26] (1.19 [1.17-1.21] with it, on the same evening), three-gltf-viewer 1.03 and the small models 0.93. cuberun was 1.12 in the table above, measured the day before; the evening's higher figure is not explained. Left out: round 1 of Server Survival, where the release 10 run drew one random number more and the game took another course (1,426 frames differ); and frames whose draws are not the same in every run (15 of 2,365 in three-gltf-viewer, 1 of 828 in the building).
Milliseconds do not compare with the first study's: those apps came over the network. All sums: [`wild-data/31d574a4-sum.txt`](wild-data/31d574a4-sum.txt); again: `node 3rs/test/wild/timing.mjs --go`, `--sum`.

# The first study: release 10 (2026-12-24)

Tree: `integ/r10` db87d3f6, read only. Branch `test/wild`. Harness: `3rs/test/wild/`. Stock is pristine r188.

**Result.** Seven public apps, one of them twice (with small models and with a whole building), run on 3rs and draw what they draw on stock r188:
the same WebGL calls, console, state and pictures in every session. No wrong picture, no exception. Nothing in an app had to change for us, but for one import line with esbuild.

**They do not get faster.** Page JavaScript per frame on an M1 Max, 3rs against stock: 1.19, 1.11, 1.05, 1.05, 1.04, 1.00, 0.98, 0.97. The best is a gain of 2 to 3 %
that lies within the scatter of the runs; four apps are slower in every run than stock is in any, and chili3d is when its scene is turned. None drops frames for it: played by hand, all keep 60 a second
on this machine, and the time until the GPU is done differs by 4 % at most. Six of the eight sessions draw 8 to 118 calls a frame, where our fixed cost per `render()` shows
and our kernels have little to win. The two large ones (1,357 and 4,397 draws) do not gain either, for reasons of their own ("Where the time goes").

## The apps

| app | what it is | repository, commit | licence | stars; live | its three | built with |
|---|---|---|---|---|---|---|
| Server Survival | tower defence game | pshenok/server-survival 26f4f62a | MIT | 6,556; pshenok.github.io/server-survival | r128, script from cdnjs | nothing |
| minecraft-threejs | block game, instanced terrain | vyse12138/minecraft-threejs ead87efb | MIT | 582 | r137 | Vite 2 |
| three-fps | shooter: skinned enemies, ammo.js, decals | mohsenheydari/three-fps 625a18c2 | MIT | 232; venolabs.com/three-fps-demo | r127 | webpack 5 |
| cuberun | endless runner, react-three-fiber 6, bloom | akarlsten/cuberun b3581ac0 | MIT | 347; cuberun.adamkarlsten.com | r129 | CRA 4 (webpack 4) as shipped, CRA 5 (webpack 5) for r188 and 3rs |
| three-gltf-viewer | glTF viewer | donmccurdy/three-gltf-viewer e10c5991 | MIT | 2,501; gltf-viewer.donmccurdy.com | r176 | Vite 6 |
| Online3DViewer | viewer for many formats | kovacsv/Online3DViewer d025663d | MIT | 3,816; 3dviewer.net | r176 | esbuild |
| chili3d | CAD in the browser | xiangechen/chili3d 8719c3c6 | AGPL-3.0 | 5,111; chili3d.com | r187 | Rspack 2 |

Large models: for Online3DViewer the Schependomlaan building (IFC, 49 MB, buildingSMART community samples, CC BY 4.0); for chili3d the assembly of the
Voron Legacy printer (STEP, 69 MB, VoronDesign/Voron-Legacy f89a32d7, GPL-3.0).

## Works, differences, speed

Each app was built three times: as shipped, with stock r188, with 3rs. "Same" is stock r188 against 3rs, exactly, and stock ran twice to show that the session repeats.

| app | works on 3rs | compared | difference | draws, objects a frame |
|---|---|---|---|---|
| Server Survival | yes | 8,186 frames, 774,551 GL calls | none; up to 29 pixels of the HTML toolbar by 2 of 255, stock against stock too | 30, 45 |
| minecraft-threejs | yes | 4,239 frames, 292,462 calls | none | 23, 17 |
| three-fps | yes | 4,163 frames, 1,845,822 calls | none | 118, 232 |
| cuberun | yes | 5,021 frames, 1,498,351 calls | none | 37, 52 |
| three-gltf-viewer | yes | 2,398 frames, 311,213 calls | none | 20, 66 |
| Online3DViewer, small models | yes | 2,987 frames, 21,017 calls, 25 pictures | none | 8, 11 |
| Online3DViewer, building | yes | 1,111 frames, 9,022,501 calls, 6 pictures | none (one of the two stock runs had its model one frame later) | 4,397, 3,509 |
| chili3d, printer | yes | 895 frames, 2,092,171 calls, 8 pictures | none; console compared without its order, which varies on stock too | 1,357, 2,495 |

Time in ms per frame that draws, **stock / 3rs**, mean of all runs. (a) inside `renderer.render()`: WebGL itself, and three. (b) the rest of three: mixers, raycasts, matrices the app
asks for, other renderers, loaders, the Stats panel. (c) the app and its other libraries. JavaScript and `render()` are measured with `performance.now()`; the split below that is by the shares in one CPU profile of each build.

| app | runs of each | page JavaScript | | apart? | (a) render() | of it WebGL | (a) three | (b) rest of three | (c) app + libraries | until the GPU is done |
|---|---|---|---|---|---|---|---|---|---|---|
| Server Survival | 2 | 0.726 / 0.761 | **1.05** | yes | 0.413 / 0.448 | 0.068 / 0.062 | 0.345 / 0.386 | 0.021 / 0.038 | 0.291 / 0.275 | 2.59 / 2.63 |
| minecraft-threejs | 2 | 3.499 / 3.895 | **1.11** | yes | 0.355 / 0.319 | 0.060 / 0.070 | 0.295 / 0.249 | 2.858 / 3.304 | 0.286 / 0.273 | 6.73 / 7.02 |
| three-fps | 2 | 3.267 / 3.277 | **1.00** | no | 1.780 / 1.751 | 0.358 / 0.372 | 1.421 / 1.379 | 0.638 / 0.633 | 0.850 / 0.893 | 6.36 / 6.41 |
| cuberun | 3 | 1.639 / 1.944 | **1.19** | yes | 1.231 / 1.483 | 0.327 / 0.343 | 0.904 / 1.141 | 0.168 / 0.222 | 0.239 / 0.239 | 5.12 / 5.24 |
| three-gltf-viewer | 3 | 2.530 / 2.629 | **1.04** | yes | 1.157 / 1.271 | 0.529 / 0.505 | 0.628 / 0.767 | 1.094 / 1.090 | 0.278 / 0.268 | 5.74 / 5.81 |
| Online3DViewer, small | 3 | 2.039 / 1.976 | **0.97** | no | 0.870 / 1.020 | 0.225 / 0.192 | 0.646 / 0.829 | 0.400 / 0.222 | 0.769 / 0.734 | 4.42 / 4.36 |
| Online3DViewer, building | 3 | 10.848 / 10.613 | **0.98** | no | 10.609 / 10.366 | 0.965 / 1.120 | 9.644 / 9.246 | 0.033 / 0.052 | 0.207 / 0.195 | 12.06 / 11.71 |
| chili3d, printer | 3 | 6.591 / 6.951 | **1.05** | no | 4.541 / 4.955 | 0.518 / 0.528 | 4.023 / 4.426 | 1.626 / 1.537 | 0.425 / 0.459 | 16.20 / 15.94 |

"Apart": every run of one build lies on the same side of every run of the other. Two or three runs are few: read a difference of 3 % as none.

chili3d by what is being done (stock / 3rs; `--sum --frames A-B`, chosen by hand inside each part of the session, frames that draw only): turning, 125-415, 1,555 draws,
5.42 / 6.47 (**1.19**; medians 5.35 / 6.20); moving the pointer, which picks in every frame, 425-520, 12.23 / 9.32 (**0.76**); nearer, 545-740, 1,383 draws, 5.46 / 6.56 (1.20);
smaller window, 765-890, 615 draws, 5.38 / 6.22 (1.15, runs overlap). The mean of 1.05 hides both directions.

**Turning, repeated** by the agent of `fix/small-scenes` with nine alternating pairs of the same builds and recipe: page JavaScript **1.16**, `render()` 1.075 (medians of the pairs' ratios).
Pairs: 1.22, 0.77, 1.22, 1.10, 1.23, 1.11, 1.16, 1.17, 1.04; in the second the stock run was disturbed (139 s against 107-114). Geometric mean with it 1.10. Whole session: 1.06.
A tenth stock run without a partner (6.02 ms) is left out of the pairs; put in place of its neighbour it does not move the median. Mean of all 19 runs: 1.12.
This rests on more pairs than the 1.19 above and is the figure to quote.

**What 3rs could gain at most, and what it gains.** The most is all of three's own time gone, (a) three and (b):

| app | three's own share of the page's JavaScript | gained |
|---|---|---|
| Server Survival | 50 % | - 5 % |
| minecraft-threejs | 90 %, nearly all of it one raycast | - 11 % |
| three-fps | 63 %, a good part of (b) the Stats panel | none |
| cuberun | 65 % | - 19 % |
| three-gltf-viewer | 68 %; without EXR decoding and the Stats panel about 30 % | - 4 % |
| Online3DViewer, small | 51 % | 3 %, within the scatter |
| Online3DViewer, building | 89 % | 2 %, within the scatter |
| chili3d, printer | 86 % | - 5 %; turning - 16 % (nine pairs), picking + 24 % |

## How large are real scenes

Draw calls per frame in normal use, of everything tried:

| app | draws a frame | who merges |
|---|---|---|
| Online3DViewer, small models | 8 | nobody |
| three-gltf-viewer | 20 | nobody: as the file has it |
| minecraft-threejs | 23 | the app: one InstancedMesh per kind of block |
| Server Survival | 30 | nobody |
| cuberun | 37 | the app: instanced cubes; the rest are the full-screen quads of its post-processing |
| three-fps | 118 | nobody |
| simcity-threejs-clone (dgreenheck, MIT, 281 stars, r155) | 257 with an empty map, about 790 full (590 without shadows) | nobody |
| Sketchbook (swift502, MIT, 1,759 stars, r113) | 379 at the start of its world | nobody |
| chili3d, a printer's tool head (STEP, 39.5 MB) | 911 | the app: each part one mesh for its faces and one object for its edges |
| chili3d, the whole printer | 1,555, all in view | the same |
| Online3DViewer, the building | 4,397 | the app: one mesh per building element, its materials in an array, so one draw per material |

So of nine apps two pass 1,000, both viewers of engineering models, and only with a large file. The games lie between 20 and 800. simcity and Sketchbook were only counted, not compared.
Named as candidates and not tried, so no count: minecraft-web-client, iTowns, 3DTilesRendererJS, TriggerRally. A STEP file of 185 MB (Voron Trident) had not opened in chili3d after 25 minutes, on stock.

## Where the time goes: what is slower with us

1. **Fixed cost of `render()`** (cuberun, the viewers, Server Survival). In a hot loop, microseconds, stock / 3rs: empty scene 1.1 / 1.4; one full-screen quad 2.2 / 2.7; 1 mesh 2.8 / 3.6;
   5 meshes 6.8 / 8.3; 20 meshes 20.7 / 16.7; 100 meshes 93.5 / 65.3; 400 meshes 379 / 252. The break-even is between 5 and 20 meshes. Once per display frame, as apps do it, the caches are cold and all of it costs far more:
   empty 60 / 90, quad 110 / 140, 5 meshes 160 / 205, 50 meshes 595 / 530; each quad after a scene of 50 meshes 35 / 60 when there is one, 25 / 36 with four, 19 / 27 with sixteen. cuberun makes many such calls a frame.
   In its profile: `replay` (submit) 193 ms, `fill` 94, `syncInputs` 85, `cullProject` 66 (cull) stand against `projectObject` 140 and 128 less in `renderBufferDirect`.
   A scratch build with four cuts in the organs' entry steps won about half of the loss in the hot loop for one quad (2.18 stock, 2.60 ours, 2.37 cut) and for the empty scene (1.05, 1.44, 1.25), nothing at 5 meshes, and nothing measurable once per display frame.
2. **Raycast on InstancedMesh** (minecraft): 2.86 / 3.30 ms, the whole loss of that app. r188 itself is slower here than r187 (0.93-0.98 against 1.75 ms for the same rays, its new `getVertexAttribute`); ours 1.7-1.9 in release 8, 2.8 in release 9.
   In work on `fix/raycast-r11`.
3. **chili3d turning** (1,555 draws, 1.16). In `render()`: `fill` (src/wasm/cull.js) 344 ms of the session, the top line; `syncInputs` 110; `same16` 80 and `sameKids` 61 (src/wasm/slab.js), the comparison of held matrices and of every held `children` array, element by element.
   The submit organ takes almost no part (27 kernel calls in the session). Presumably because half of the objects are `LineSegments2` with an `onBeforeRender` of their own; not tested with a cut build.
   In the rest of three: `CSS2DRenderer.renderObject` 53 / 242 ms, `traverseVisible` 44 / 95: they walk the whole tree in every frame and read `visible` and `children`, which are accessors with us. This meets any app with a label renderer over a large tree.
4. **The building** (4,397 draws, no gain). `kindsSync` (src/wasm/cullkinds.js) took 771 ms, about 0.9 ms a frame, on material arrays, and the submit organ declines them.
   Of three's own making, the same in both: 354 transparent double-sided windows are drawn in two passes with `needsUpdate` set each time, 708 program lookups, about 3.2 ms a frame, a third of the whole. `fix/glass-arrays` works on both.

Where we are faster: picking in chili3d (12.2 to 9.3 ms a frame) and Online3DViewer (the rest of three 0.40 to 0.22), `render()` in minecraft (0.90).

Profile figures are of one profile per build: they rank, they do not measure.

## Played by hand

With 3rs, in the Mac's Chrome on its GPU, through mouse and keys, looking at the pictures:

- **minecraft-threejs**: walked, dug, built, flew over newly made terrain. Normal.
- **three-fps**: shot, reloaded, fought the mutant. Normal.
- **cuberun**: played to the crash and again. Normal.
- **Server Survival**: built a chain of servers, traffic runs through it. Normal.
- **three-gltf-viewer**: several models, skinned, glass and with morph targets. Normal. The badge "2195 errors" on one is the app's own validator speaking of the file.
- **Online3DViewer**: small models and the building; turning (541 frames, 6 late), picking a roof tile, its context menu. Normal.
- **chili3d**: turned (534 frames, none late), part under the pointer lights green, zoomed. Undo with nothing deleted takes back the import and empties the document; the same play on stock does the same, picture for picture.

All held 60 frames a second, with 16 late frames at most in a play (minecraft, of 1,789). No sound was judged: everything ran muted.

## What three's own move to r188 asks of these apps

Applied to stock and 3rs alike (`port` in `apps.mjs`); none of it is about 3rs.

- Server Survival: r188 has no script that sets a global `THREE`; one is made from the module.
- minecraft: lights in physical units (r155); an InstancedMesh keeps the bounding sphere it was first culled by (r152), so who writes matrices must clear it; a fractional instance count, which r137 overlooked, gives NaN.
- three-fps: file endings in `examples/jsm` paths, exports gone (`SkeletonUtils`), `convertGammaToLinear` gone (needs three-pathfinding 1.3.0); webpack 5.30 cannot parse `static {}`, 5.97.1 can. The "STAR INDUSTRIES" signs show in r188 and did not in r127.
- cuberun: webpack 4 cannot read r188 and fiber 6 and drei 5 use what is gone, so React 18, react-scripts 5, fiber 8.17 and drei 9.121; `...BufferGeometry` names, an unused SSAOPass import, `attachArray`; its instanced cubes opt out of culling.
- chili3d: nothing.

## Our package in their bundlers

`three` was aliased to a package folder of our build, as a user would. Vite 2 and 6, webpack 5 (three-fps, and Create React App 5 for cuberun) and Rspack 2 took the .wasm files without configuration.
esbuild (Online3DViewer) and the bundled script for Server Survival need `import 'three/inline-wasm'`, one line.

## Method, and what it does not show

- `fetch.mjs` clones and builds in a container: one work folder, an ordinary user, no install scripts, a network whose only way out is a proxy with a list of hosts. `run.mjs` plays the session in a throwaway browser profile;
  every request comes to its server, which answers for the app and refuses the rest. Seeded `Math.random`, fixed clock, frames by hand; two to three minutes of play with restart, new level, resize and hidden tab where the app has them.
- `mac.mjs` plays the same session on the Mac's GPU and times it. Builds took turns (stock, 3rs, 3rs, stock, ...). One machine, one browser.
- For the five apps measured first, work inside mouse and key listeners is not in the figures; Online3DViewer draws inside its listener, so this was put right and both its sessions and chili3d were measured with it.
- An earlier message gave ratios from each frame's quickest run (server-survival 1.07, cuberun 1.16, gltf-viewer 1.12, chili3d 1.08). These here are means of all runs and replace them.
- Online3DViewer's 3dm, STEP, IGES, BREP and FreeCAD formats were not tried. No WebGPU, no phone, no weak machine; a slow processor would show the fixed cost more.

Again:

    WILD=DIR node 3rs/test/wild/fetch.mjs APP...        DIR/threes/stock and DIR/threes/3rs hold the two packages
    WILD=DIR node 3rs/test/wild/run.mjs APP...
    flock LOCK env WILD=DIR node 3rs/test/wild/mac.mjs APP [--order 3rs,stock] [--profile] [--sum]
    WILD=DIR node 3rs/test/wild/hand.mjs ...            by hand
    WILD=DIR node 3rs/test/wild/quads.mjs               the cost of a render()

None of the apps' code or assets is in this repository.
