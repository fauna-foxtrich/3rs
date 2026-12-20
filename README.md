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

Not as a whole yet. Each organ is faster at its own work, measured against stock on the same machine:

| Organ | Faster than stock at its own work | Where it is not |
|---|---|---|
| World-matrix update, with dirty tracking | about 2.5x; a frame where nothing moved costs nothing | |
| Frustum culling and sorting | 3–4x | about 0.75–1.0x when every mesh has its own geometry and material |
| BatchedMesh / InstancedMesh per-frame work | 4.5–21x | building and some setters are slower than stock |
| Raycasting against meshes (Rust BVH) | 13–44x by default, up to 6,700x opt-in | mouse picking over many meshes, about 2x |
| Geometry processing (normals, tangents, merging, bounds) | 2–13x | |
| Skeleton and animation mixing | 2–3.6x per frame | |

The biggest part of a frame, the per-draw submit loop (about 63% of `render()` CPU time on scenes of 10k–50k meshes), has not been ported. A spike says porting it can bring that loop to about 0.4 of stock's time with an identical call stream. So today, whole-frame gains are modest and have not been measured since the culling organ merged.

Size: a typical bundled app ships 1.34–1.44x what stock three.js ships (each organ's wasm is loaded only when its feature is used).

Drop-in has edges. Some properties are now accessors and so do not appear in `Object.keys` or a spread; a few internal arrays are replaced when wasm memory grows; one stock bug (phantom raycast hits for rays lying in a triangle's plane) is not reproduced. They are listed in [`3rs/TEST-DEVIATIONS.md`](3rs/TEST-DEVIATIONS.md) and the organ reports.

## Where things are

- [`3rs/SEAM.md`](3rs/SEAM.md): the contract, the measured frame profile, lessons learned.
- [`3rs/reports/`](3rs/reports/): one report per organ: what was ported, the numbers, what stays in JavaScript, hazards, and a "state and next step" paragraph.
- [`3rs/gate/`](3rs/gate/): the gate. [`3rs/oracle/`](3rs/oracle/): fixtures from stock three.js.
- [`3rs/kernel/`](3rs/kernel/): the Rust (no dependencies, `no_std`). `sh 3rs/build.sh` builds it.
- `src/wasm/`: the JavaScript glue between three.js and the kernel.
- Branches `organ/*` and `spike/*`: organs built but not yet merged (model-view matrices, shapes and curves, shadow pass, mesh file parsers, the submit-loop spike). Each has its report.
- [`README-three.js.md`](README-three.js.md): the original three.js README.

## Contributing

Read [`3rs/CONTRIBUTING.md`](3rs/CONTRIBUTING.md). In short: one organ or one fusion per pull request, the gate must pass, and AI-written pull requests are welcome. The next pieces worth doing are listed at the end of each report and in the open issues.

To run it: Node 22, Chrome, and a Rust toolchain with the `wasm32-unknown-unknown` target. `npm ci`, `sh 3rs/build.sh`, then `node 3rs/gate/run.mjs --quick`.

## Relation to other projects

Several Rust ports of three.js started in 2026. [oneilltomhq/three-rs](https://github.com/oneilltomhq/three-rs) is a native Rust port graded against three's own reference screenshots, and the best-verified of them. 3rs differs in keeping three.js itself as the running program and its JavaScript API as the interface, so that existing web apps can use it unchanged.

## License

MIT, as three.js. Copyright of three.js belongs to its authors (see [`LICENSE`](LICENSE)); the changes in this repository are released under the same license.
