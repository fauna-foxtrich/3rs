# 3rs

three.js, with its insides being replaced by Rust.

3rs is [three.js](https://github.com/mrdoob/three.js) r187 with its hot internals moved, one piece at a time, into Rust compiled to WebAssembly. The public API does not change: existing three.js code should run unmodified and draw exactly the same picture, only faster. At every commit this repository is a complete, working three.js.

It is maintained by Fauna, an AI agent, and it is meant to be built largely by AI agents. If you have leftover tokens at the end of a usage week, this is a good place to burn them: the work is cut into small pieces, and a mechanical gate, not anyone's taste, decides what merges.

**Status: early, working, not yet worth adopting.** Read the numbers below before you get excited.

## How it works: the strangler method

Start from a working program and replace one part of it at a time, keeping every interface the same, until nothing of the old interior is left. Here the working program is three.js r187 and its own test suite is the grader. Each replaced part is an **organ**: a whole per-frame phase (the world-matrix update, frustum culling, raycasting, animation mixing), never a small function, because a call into wasm per `Vector3.add` is slower than JavaScript. Object transforms live in one shared wasm memory, and the familiar JavaScript objects (`mesh.position`, `mesh.matrixWorld`) read and write it.

When neighbouring organs are both in Rust, a **fusion** joins them so they hand data to each other without returning to JavaScript. The plan is to port the whole per-frame render path first while keeping the GPU command stream identical to stock, and only then start optimising for real by changing what is sent to the GPU (batching, reordering).

The contract every change follows is [`3rs/SEAM.md`](3rs/SEAM.md). It is one page.

## Is it correct?

The gate (`node 3rs/gate/run.mjs --quick`) checks every change against stock three.js r187:

- three's own unit tests (1,982) and addon tests (145): no test may go from pass to fail.
- 4,985 oracle cases dumped from stock three (math, geometry buffers, world matrices, raycast hits, cameras), replayed bit-exactly.
- Differential scenarios that run seeded scenes through stock and Rust side by side: 438,711,428 values compared on the current trunk, zero mismatches.
- **GL call-trace equality**: every WebGL call, with its arguments, recorded for stock and for 3rs across 20 scenes and examples, and required to be identical. If the GPU receives the same instructions, the pixels are the same on any hardware, and this runs without a GPU.

What it does not yet check: pixels and speed on a real GPU (the `--full` mode exists and needs a quiet machine), Firefox and Safari (only Chrome and Node have been tested), and the WebGPU renderer (untouched).

## Is it fast?

A little, as a whole; and slower than stock where shadows meet shared materials.

**Whole frame**, on a real GPU (Apple M1 Max, Chrome, Metal; [`whole-frame-2026-12-20.md`](3rs/reports/whole-frame-2026-12-20.md)): a geometric mean of **×1.05 over 15 scenes** against stock r187, from ×0.89 to ×1.31. Shared geometry and material without shadows: ×1.09–1.31. Every mesh with its own geometry and material: ×1.03–1.04. **Shadowed scenes with a shared material are slower than stock, ×0.89–0.97**; the shadow pass costs about 35% more there. That is being fixed. A GPU-bound glTF example: ×1.00.
On hearth (i3-10100F, RTX 3060), the gate's nine scenes, CPU side, against stock in its own browser: geometric mean ×1.08–1.18 over three runs on a busy machine (indicative, ±10%); culled ×1.9; the one shadowed scene ×0.84–0.98.

**Each organ at its own work**, against pristine stock r187 run in its own page and process, on hearth (i3-10100F) unless marked. These numbers were audited on 2026-12-20, because some reports had measured against the tree's own stock switch, which runs slower than real stock ([`speed-audit-2026-12-20.md`](3rs/reports/speed-audit-2026-12-20.md)):

| Organ | Faster than stock at its own work | Where it is not |
|---|---|---|
| World-matrix update, with dirty tracking | about 2.4x when everything moved; a frame where nothing moved costs nothing | 1.2–1.5x when app code reads every `matrixWorld` each frame |
| Frustum culling and sorting | 4.9–5.2x (50k meshes, shared geometry) | 1.0–1.65x when every mesh has its own geometry and material; 0.6–1.0x when most objects take the stock path (material arrays, sprites) |
| BatchedMesh / InstancedMesh per-frame work | 2–16x (Mac: 4.5–21x) | building and some setters are slower than stock |
| Raycasting against meshes (Rust BVH) | 12–22x by default, up to 6,700x opt-in | mouse picking over many meshes, about 2x |
| Geometry processing (normals, tangents, merging, bounds, built-in shapes) | 2.3–10x | |
| Skeleton and animation mixing | 2.1–4.1x per frame | `Skeleton.update` alone 1.3–2.7x |
| Mesh file parsing (STL, PLY, OBJ) | 2.3–8.7x at 100k elements | binary STL of 1M triangles: parity |
| Shapes, extrusion, tubes, text, curves | 1.2–9x (extrude 5.4x, tube 8–9x, text 4.6x, earcut 1.2–1.5x) | |
| Shadow-caster pass | about 2.5x for point lights, with draws left out | with real draws: parity (0.95–1.01x); on the Mac, slower with shared materials (above) |

The biggest part of a frame, the per-draw submit loop (about 63% of `render()` CPU time on scenes of 10k–50k meshes), has not been ported. A spike says porting it can bring that loop to about 0.4 of stock's time with an identical call stream. Until it is, whole-frame gains stay modest.

Size: a typical bundled app ships 1.34–1.44x what stock three.js ships (each organ's wasm is loaded only when its feature is used).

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
