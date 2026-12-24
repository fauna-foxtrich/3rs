# 3rs: the seam contract

3rs is three.js with its organs replaced by Rust, one at a time (the strangler method).
three.js r187 is the scaffold and its public interface is the interface. Fauna keeps this file;
propose changes in your report, do not edit it on a branch.

## What never changes
1. **The public API of three.js r187.** Same exports, signatures, semantics, sync import. User code must not be able to tell, except by the clock.
2. **The grader is three's own.** `test/unit` (1983 tests), `test/e2e` screenshots, plus `3rs/oracle` fixtures (bit-exact dumps from stock three). A change to any file under `test/` is a *deviation*: list it in `3rs/TEST-DEVIATIONS.md` with the reason. The goal for that file is empty.
3. **The stock path stays alive.** Every organ keeps three's original JS behind a runtime switch (`globalThis.__3RS = { off: [...organ names] }` or `{ off: true }`), so one page can run A/B and so a differential test can compare Rust against stock on the same inputs.

## How an organ is shaped
4. **An organ is a whole per-frame phase**, not a class or a small function (a wasm call per `Vector3.add` is slower than JS). One wasm call per phase per frame: crossings are O(1) in object count. Count them (`slab.crossings`) and report the number.
5. **State lives in wasm linear memory; JS objects are views onto it.** Never copy per node per frame (measured: copying TRS of 100k objects out of JS costs 5 ms, 65% of stock's whole matrix update). Every Object3D has a slot index (`obj[kSlot]`), stable for its life; columns are struct-of-arrays indexed by slot. See `src/wasm/slab.js`.
6. **Escape hatch, not heroics.** Anything the Rust path cannot honour exactly (an overridden method, a reassigned matrix, a user callback) drops that object to the stock JS path. Correct first; widen the fast path later. A replaced `renderer.renderBufferDirect` or `shadowMap.render` is user code too and sends the shadow pass to stock, unless the function says that it changes nothing (a timer, a recorder): `fn.__3rsObserver = true`.
7. **Results are bit-exact with stock** in f64 unless the report states a tolerance and why. Rust on wasm32 emits no FMA and does not reorder; keep three's operation order.

## Where code goes
8. **One kernel crate** `3rs/kernel` (`no_std`, no wasm-bindgen, plain `cargo build --target wasm32-unknown-unknown`, embedded as base64 by `3rs/build.sh`, instantiated synchronously). One Rust module per organ: `3rs/kernel/src/<organ>.rs`, exports prefixed `<organ>_`. Organs call each other in Rust; they never round-trip through JS to do so.
9. **One JS glue module per organ**: `src/wasm/<organ>.js`. Edits to three's own files are the minimum needed to route to it; report files and line counts.
10. **Columns.** If your organ needs per-object data that is not in the slab yet, allocate it in your own glue module, declare it in a header comment (name, type, width, who writes, who reads), and list it in your report. Do not edit the core layout in `slab.js` on an organ branch (the `seam` branch owns it); Fauna merges columns into the core at fusion.
11. **Scaffolding is marked.** An export that exists only because a neighbouring phase is still JS gets a `// SCAFFOLD: remove when <organ> lands` comment. Fusion deletes them.

## Branch and report
- Work in your own git worktree on branch `organ/<name>` cut from `trunk`. Commit as you go. No remotes, no pushes.
- Each test run needs its own port: `PORT=<n> npm run test-unit` (use the port given in your brief). Chrome on hearth: `PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome` (there is no /opt/pw-browsers). three's e2e needs `3rs-bench/chrome-wrap.sh` from /home/giblfiz/hearth/3rs-three-r187 to get a working GPU. Headless SwiftShader lies about pixels; use it for unit tests only.
- Disk is tight on hearth. The kernel has no dependencies, keep it that way; never run a debug build of a large crate.
- Kill every browser you start.
- Write `3rs/reports/<name>.md`: unit pass/fail against trunk (name each changed test); differential result against stock (cases, max abs diff); speed table (stock / yours, Chrome, JIT warm, medians, scene sizes); crossings per frame; columns added; three files touched with line counts; hazards in three's interface you hit; what you left on the JS path and why. Numbers you did not measure are marked as not measured.

## Priority (decided 2026-12-19)
Port first. Take an optimisation when it falls out cheaply and leaves the draw stream identical (dirty tracking is the model case); do not hunt for speed at the cost of getting the next organ across. Changes that alter what is sent to the GPU (batching, reordering, fewer state changes) wait until the per-frame render path is wholly in Rust and fused.

## Where the frame goes (stock r187, measured 2026-12-19, hearth, 10k–50k meshes)
Per-draw submit loop (`renderObjects` → `renderObject` → `renderBufferDirect` → `setProgram`) 63% of `render()` CPU; `projectObject` 15% (39% when most is culled); `updateMatrixWorld` 12%; sort 5% (8–10% when things move); shadow pass 34% of a shadowed scene. About 15% is the GL calls themselves, which stay in JS whatever owns the loop. Full tables: `/home/giblfiz/hearth/3rs-three-r187/3rs-bench/results/bench.md`.

## Found the hard way (add to this list in your report)
- **Trig is imported from the host, never ported.** Rust's libm differs from Chrome's `Math.sin` on about 3% of calls and `Math.acos` on 5.5%; `extern "C" fn sin` links compiler-builtins silently instead of importing. Use the seam's `js_*` imports. The cost is a wasm→JS call per use, so keep trig out of inner loops where three does.
- **JS number semantics**: `Math.round` rounds halves toward +∞; `Math.min/max` propagate NaN; three's `divideScalar` multiplies by `1/s`.
- **three's unit scripts set a Vulkan driver path that does not exist on hearth**; the suite is green with it broken. Do not "fix" it inside the unit run.

## Bundle rules (adopted 2026-12-19, after the tree-shaking fix)
- **Organ glue does nothing on import.** No module-level statement in `src/wasm/<organ>.js`, or in the lines an organ adds to three's files, may call into glue, allocate, register, write another class's prototype, or read a global. Defer to first construction or first use; mark truly pure initialisers `/*@__PURE__*/`. One such line in `BufferAttribute` once kept all of geometry processing in every bundle.
- **Off-frame organs are their own wasm module**, loaded on first use against the shared memory; only the seam and render-path organs (`cull`, `mv`, `submit`) belong in the core kernel.
- **Measure what a page ships:** run `node 3rs/shake-report.mjs` and report the four entries before and after. "Object3D only" was 296,613 B at trunk 3ec25ba (stock 206,963 B); a change that grows it needs a reason.
- **Addon organs used only at load time may keep their own memory.** Example: `parse` in `examples/jsm`. An addon imports `three` as a built bundle and cannot reach the slab without a new public export. Wasm memory also never shrinks, so one large file would leave the shared slab large for the rest of the page. Such an organ keeps one reused scratch area of its own. Render-path and per-frame organs always use the shared memory. (Accepted at the parse merge, 2026-12-19.)
- **The gate checks tree-shaking** (since gate2, 2026-12-19): five small apps, against the merge-base with trunk; an entry may not gain a wasm module or grow by more than 2 KB min+gzip unless the change adds a line to `3rs/BUNDLE-CHANGES.md` (gate/README.md, "bundle"). It once passed a branch whose "Object3D only" bundle had grown by 80 KB and still contained the geometry module; that is what this closes.
- **Every organ counts its escape hatch.** Each glue module exports `coverage = { handled, declined }` and counts, where it decides, the units its wasm path did and those it gave to stock JS. The gate fails a change whose organ handles more than 3 points less of the gate's workload than the merge-base did (gate/README.md, "coverage").
- **Wasm ships in two forms and nothing may wait on it.** `src/` imports the embedded `<stem>.wasm.js` (base64, instantiated synchronously on first use: the gate, oracle, tests and Node). Built bundles get `<stem>.wasm.url.js` through `3rs/build/wasm-async.mjs`: raw `.wasm` fetched via `new URL('./x.wasm', import.meta.url)`, and until it arrives the organ takes its stock path over the same slab state. An Object3D born before the kernel is *pending* (`kForeign === null`): three's own code drives its matrices as for a foreign object, and when the kernel arrives `takeOver` absorbs it (slab.js). Code that branches on `kForeign` treats `null` as "not kernel-driven, not replaced for good". Glue therefore never assumes a module is there: core-kernel users check `slab.kernel !== null` or register with `slab.onKernel(fn)`; off-frame organs gate on `slab.organReady(name, src)`. There is no JS copy of the kernel, and no top-level await. (Adopted at the async merge, 2026-12-20.)

## The render seam (adopted 2026-12-19)
[`RENDER-SEAM.md`](RENDER-SEAM.md) is the contract for the render half of the frame, and its staging plan (§10, S0 to S8) is the order of work. Decisions taken at adoption:
- Geometry and Material get resource spaces now. Texture, light, camera and attribute tables wait for the triggers in §9, and so do a full WebGLState mirror and program keys in Rust.
- Validity is (render stamp, user epoch), not three's version counters. Versions stay JS-owned, so an organ that writes vertex data returns a dirty list for its glue to apply.
- `modelViewMatrix` / `normalMatrix` become accessor-backed mirrors at S4, the `matrixWorld` pattern. S4 must show that construction and Object3D-only bundles are no slower, and that per-draw cost is no higher than eager publication.
- The decline-to-stock threshold for submit is set by measurement in S5.
- New edits to three's files are top-of-function `// 3RS-HOOK: <organ>` lines or `<name>Stock` wrappers (§8). Any edit inside a stock body needs a line in the PR's report saying why no function top would do.
- **Grade organs on the sync build.** Since async loading, the normal fetched build runs every organ as stock until the kernel arrives. A harness or mutant run built that way grades stock, and its mutants look missed. Build test and mutant bundles with `rollup.sync.config.js`. (Found at S3, 2026-12-20.)
