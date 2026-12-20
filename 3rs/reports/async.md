# Async wasm loading (branch `seam-async`)

Built bundles now fetch raw `.wasm` files in the background instead of carrying them as base64 strings. Three's API stays synchronous and there is no top-level await. The slab memory is created synchronously at import. The kernel is fetched with `instantiateStreaming(fetch(new URL('./kernel.wasm', import.meta.url)), {env: {memory, ...}})`, and until it resolves every organ takes its stock JS path over the same slab state. When the kernel arrives it takes over at the next phase boundary with no migration step. Off-frame organs start their fetch on first use, and that first call runs stock. `src/` keeps the embedded synchronous form, so the gate, oracle, tests and Node grade exactly the same engine as before.

## Design

**Two forms per module.** `3rs/build.sh` now writes three files for each `src/` module:

| file | contents | used by |
|---|---|---|
| `<stem>.wasm.js` | base64, as before (`X_WASM_BASE64`, alias `X_WASM`) | `src/`: gate, oracle, unit tests, Node |
| `<stem>.wasm` | raw bytes | fetched at run time |
| `<stem>.wasm.url.js` | `export function X_WASM() { return new URL('./<stem>.wasm', import.meta.url); }` | built bundles |

The `parse` addon in `examples/jsm` keeps only the embedded form, because it runs at load time and keeps its own memory (SEAM rule). The wasm bytes are unchanged: the base64 lines are identical to those at trunk.

**The swap.** `3rs/build/wasm-async.mjs` is a small rollup/Vite plugin, wired into `utils/build/rollup.config.js`. It resolves each `*.wasm.js` import to its sibling `*.wasm.url.js` and emits the `.wasm` as an asset under a fixed name. As a result bundlers downstream see the standard `new URL('./x.wasm', import.meta.url)` pattern. Built `three.module.js` contains that pattern six times and no base64.

**The kernel's JS twin (`src/wasm/twin.js`).** The core kernel owns the slab's state machine (`seam_update`, `seam_reset`, version counters, world spheres). That machine has to advance identically before the kernel arrives, so the twin is a statement-for-statement port of the `seam_*` exports in lib.rs. It does its bitwise compares and stores through Uint32 views and wraps the counters through typed-array stores. Only the fetched form imports it (`kernel.wasm.url.js` re-exports it as `KERNEL_TWIN`; the embedded form exports `KERNEL_TWIN = null`), so sync bundles and the gate's bundle entries do not carry it.

**Slab API added (in the loading section only).**
- `slab.kernel` is `null` until the real kernel is installed.
- `slab.ready` and `slab.whenReady()` report and await the kernel.
- `slab.onKernel(fn)` runs `fn` when the kernel arrives, or at once if it is already there.
- `slab.organReady(name, src)` returns true if the organ's module is usable now. For an embedded source it returns true without compiling; otherwise it starts the compile and returns false.
- `slab.loadOrgan` caches the compiled Module and returns a fresh Instance per call, because shape's `recover()` relies on fresh instances.
- In Node, the fetched form loads synchronously: `process.getBuiltinModule('fs').readFileSync(url)` for `file:` URLs.
- If a fetch or compile fails, a warning is logged and the page keeps running on the stock path.

**Organ glue changes (small):**

| organ | change |
|---|---|
| cull | init moved into `slab.onKernel`; `cullProject` returns 0 until then |
| mv | `mvOff`/`mvRun` wait for `slab.kernel` |
| anim | skeleton, skinning and mixer checks add `organReady('anim')`; `slab.memory` is used for "slab exists" |
| geom | `begin()` declines through the existing `failed` path |
| shape | `door()` declines and counts `coverage.declined` |
| batched | `noKernel()` gate |
| raycast | `raycastMesh_` gate |

Three call sites renamed `X_WASM_BASE64` to `X_WASM` (Raycaster, InstancedMesh, BatchedMesh; two lines each).

**Test hook.** `__3RS.deferKernel = true` (fetched form only): every module compiles ahead (`slab._compiled()`) but is held back until `slab.arrive(names?)`, so a test can choose the exact frame at which each one arrives.

## Mid-life takeover is exact

**Late-arrival differential (`3rs/diff/async.scenario.mjs`, gate convention, so the gate runs it).** It covers 10 scenarios: matrix-tree, matrix-dirty, cull-lists, mv-draw, anim-mixer, anim-skeleton, raycast-rays, geom-ops, shape-ops and batched. Each runs under up to 5 arrival plans: never, everything at 1/4 of the run, everything at 2/3, core first and then organs, organs first and then core. Each plan runs in a fresh document on the real fetched form, swapped in through an import map, and is compared against stock JS with a 64-bit hash per recorded item. The test also checks that:
- the kernel really was absent before arrival;
- every module arrived;
- organs did wasm work after arrival and none before under "never".

Result: **42 plans, 692,890,481 values, 0 mismatches** (129 s standalone).

**Mutation check.** Making the twin's compose wrong by 1e-15 relative in one entry produced 2,370 mismatched records, so the test does catch drift.

**Twin vs kernel fuzz (`node 3rs/test/async/twin.mjs`).** Both run on identical memory over a 600-node tree, with random flags, TRS, matrices, versions and spheres. Every byte of XF, META, the spheres and the cull regions is compared. Result: 20,000 calls, 0 mismatches.

**NaN caveat.** Wasm does not define the bit pattern of a NaN result. With NaN inputs, values stay `Object.is`-equal, but NaN sign bits, and the `wv` bumps that the bitwise compare derives from them, can differ between twin and kernel. Stock JS has no such counter. `--nan` runs that case as report-only.

**Node end-to-end (scratch).** Hashing all matrices (3,000 objects), then all slab bytes (9,000 objects), gave the same result for sync, stock and arrival at frames never/0/2/3/4/6/7/9.

## Sizes

Per module, raw `.wasm` vs the base64 `.wasm.js` it replaces:

| module | raw B | raw gzip | raw br | base64 B | base64 gzip | base64 br |
|---|---:|---:|---:|---:|---:|---:|
| kernel | 14,681 | 7,203 | 6,221 | 19,737 | 9,645 | 8,849 |
| anim | 13,316 | 5,433 | 4,694 | 17,911 | 7,968 | 7,182 |
| batched | 13,283 | 6,233 | 5,229 | 17,879 | 8,241 | 7,301 |
| geom | 24,349 | 9,495 | 8,057 | 32,623 | 13,788 | 12,200 |
| raycast | 18,246 | 8,212 | 7,058 | 24,495 | 11,181 | 10,168 |
| shape | 48,693 | 19,409 | 16,168 | 65,083 | 26,729 | 23,244 |
| **total** | **132,568** | **55,985** | **47,427** | **177,728** | **77,552** | **68,944** |

Over the wire, raw is 28% smaller with gzip and 31% smaller with brotli.

**Built `three.core.js` + `three.module.js`, plus the fetched `.wasm` files**, at the final code (twin included):

| form | raw | gzip -9 | brotli |
|---|---:|---:|---:|
| sync (plugin off, base64) | 2,648,373 | 602,330 | 458,380 |
| async (plugin on, JS + all 6 `.wasm`) | 2,614,840 | 578,308 | 442,161 |
| change | −33,533 | **−24,022 (−4.0%)** | **−16,219 (−3.5%)** |

That async row counts all six modules. A page that never raycasts, runs geometry ops, or uses shape, anim or batched never fetches those files. Its JS alone is 82.7 KB smaller with gzip (65.8 KB with brotli), and at start it fetches just kernel.wasm (7.2 KB gzip).

**Gate bundle entries (`src/`, sync form, min+gzip vs trunk):** +618 to +798 B per entry, within the 2 KB budget. The set of wasm modules each entry keeps is unchanged. The growth is the loading code (fetch path, organ gates, `onKernel`). Before the twin moved to its own module the growth was +2.3 to 2.7 KB, over budget, which is why it moved.

## Time to first Rust frame (hearth, headless Chrome 156, SwiftShader)

Test page: 3,000 meshes, built bundles, gzip served, cache disabled, median of 9 runs.

| network | form | script eval | first frame | kernel ready | first Rust frame |
|---|---|---:|---:|---:|---:|
| local | sync (base64) | 77.1 ms | 162.9 ms | at eval | 163.0 ms (frame #0) |
| local | async (raw) | 94.6 ms | 176.9 ms | 194.6 ms | 221.0 ms (frame #2) |
| 20 Mbps / 40 ms | sync (base64) | 256.0 ms | 375.2 ms | at eval | 375.2 ms (frame #0) |
| 20 Mbps / 40 ms | async (raw) | 264.4 ms | 352.9 ms | 370.9 ms | 408.0 ms (frame #2) |

On a throttled network the async page draws its first frame 22 ms sooner, but the first frame that uses the kernel comes 33 ms later. Locally, async is slower on both counts (+14 ms first frame, +58 ms first Rust frame). The cause is that the instantiate promise settles only when the main thread is free, which on this page means after the scene has been built and the first frame rendered. One thing is unmeasured: a large page whose download is dominated by wasm. That is where the async form should win most.

**Speed before arrival** (Node, 20,000 Object3D, `updateMatrixWorld`, median of 60 frames):

| | static | 10% moving | all moving |
|---|---:|---:|---:|
| stock | 3.0–3.4 ms | 3.0–3.5 ms | 3.1–3.5 ms |
| twin (kernel not yet arrived) | 0.00 ms | 5.4–5.8 ms | 7.7–8.1 ms |
| kernel | 0.00 ms | 0.73 ms | 0.94–0.96 ms |

The twin runs only in the few frames before the kernel arrives (two in the bench above), and it is exact. It is still about 2× slower than stock JS on moving trees, because it maintains the version counters and dirty flags that the kernel expects. Steady state after arrival is the kernel, unchanged.

## Hazards and notes for the maintainer

- **Render seam (S1) and every later caller of the core kernel:** `slab.kernel` may be `null` for the first frames of a built page. New code in `src/wasm/render.js` and `slab.space()` must check it or register through `slab.onKernel`. The internal `ex` in slab.js is the twin until arrival, so slab-internal callers of `seam_*` are covered; kernel exports that are not `seam_*` (such as `cull_init`) are not in the twin.
- `deferKernel` works only with the fetched form; the embedded form always loads synchronously.
- The plugin emits all six `.wasm` assets even when tree-shaking drops a module's glue. The cost is unused files in `build/`, not bytes on a page.
- `build/` in the repo was not rebuilt here (the maintainer publishes builds).
- `parse` (examples/jsm) stays embedded, per the addon rule.
- `slab.js` has 326 pre-existing eslint errors; lint is not a gate item, and I added no new style.

## Proposals (maintainer-only paths)

- **Gate:** grade the fetched form as well. The gate grades `src/`, so the shipping form is exercised only by `async.scenario.mjs`. A small bundle-level check (build with the plugin, import in Node, hash a scene against stock) would catch a plugin or resolver regression.
- **Oracle:** none needed; the twin is checked against the kernel by the fuzz test and against stock by the differential.

## State

- **Merged-ready:** yes. trunk (6bfbbd6) is merged, the tree is clean and build.sh builds.
- **Gate:** PASS (quick, `--base 7e89746`), lines below. The code under test is e249dd4; the commits after it touch only this report and the lab notes. The final clean-tree run is recorded under "Final gate run".
- **Speed:** no steady-state change (the kernel is unchanged and the gate's perf check is in the lines above). Before arrival, the twin costs about 2× stock for a couple of frames. On the throttled network, first frame −22 ms and first Rust frame +33 ms; locally +14 ms and +58 ms.
- **Size:** built JS plus all wasm −24.0 KB gzip / −16.2 KB brotli. Per module the wasm is 28% (gzip) to 31% (brotli) smaller over the wire. Sync bundles grow +0.6 to 0.8 KB.
- **Left undone:**
  - The first Rust frame waits for the main thread to go idle (frame #2). Starting the fetch before the scene build, from a `<link rel=modulepreload>`/`preload`, is up to the page and is not documented yet.
  - No measurement on a large wasm-heavy page or a real mobile device.
  - The gate grades only the sync form (proposal above).

### Gate summary (run on e249dd4)

```
[gate    0s] quick gate on seam-async (+1 uncommitted) against 7e89746 (7e89746a6); Google Chrome 156.0.8078.79
[gate    0s] bundle and coverage against 6bfbbd62d (the organ reference)
[gate    1s] deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md  (0.3 s)
[gate    6s] oracle: PASS  4985 cases × 3 configurations, all bit-exact  (3.3 s)
[gate   19s] size: PASS  kernel.wasm 14,681 B (new); three.core.js + three.module.js +348,573 B  (16.9 s)
[gate   26s] bundle: PASS  5 entries against 6bfbbd62d: all within 2 KB min+gzip and no new wasm module; largest change +798 B (+Raycaster)  (23.2 s)
[gate   29s] unit: PASS  +0 −0  (28.7 s)
[gate  306s] diff: PASS  11 scenarios, 1217181067 cases, 0 mismatches, max abs diff 0  (277.0 s)
[gate  364s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)  (58.2 s)
[gate  369s] coverage: PASS  7 organs counted: anim 47% (47%), batched 100% (100%), geom 81% (81%), matrix 90% (90%), parse 38% (38%), raycast 37% (37%), shape 75% (75%)  (4.6 s)
[gate  379s] churn: PASS  952,000 objects in 56 bursts (8 with forced gc): slab memory 19.3 MB after warm-up, 19.3 MB forced, 225.9 MB high water; slots 28,162 → 450,360 (0.63 of never reclaiming), 39 live at the end; survivors, tags, fresh slots, views and canaries intact  (10.2 s)

PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
```

### Final gate run (clean tree, f14280d)

`GATE_PORT=8500 node 3rs/gate/run.mjs --quick --base 7e89746` printed **PASS**: deviations, oracle (4985 × 3 bit-exact), size, bundle (+798 B max), unit +0 −0, diff (11 scenarios, 1,217,181,067 cases, 0 mismatches), trace 25/25, coverage unchanged, churn. The only commit after f14280d adds this paragraph.
