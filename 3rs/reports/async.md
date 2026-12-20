# Async wasm loading (branch `seam-async`)

Built bundles fetch raw `.wasm` files in the background instead of carrying them as base64 strings. Three's API stays synchronous and there is no top-level await. The slab memory is created synchronously at import, and the kernel is fetched with `instantiateStreaming(fetch(new URL('./kernel.wasm', import.meta.url)), {env: {memory, ...}})`. Until it arrives, three runs its stock code over the same slab state: every Object3D born meanwhile is *pending*, and three's own code drives its matrices, as it does for a replaced-matrix object. When the kernel arrives it absorbs the pending objects (`takeOver`) between two tasks and carries on from there. There is no JS copy of the kernel. Off-frame organs start their fetch on first use, and that first call runs stock. `src/` keeps the embedded synchronous form, so the gate, oracle, tests and Node grade exactly the same engine as before.

The first version of this branch kept a JS twin of the seam kernel to bridge the frames before arrival. At the maintainer's review the twin was replaced by the absorb design below: every `seam_*` change would have had to be mirrored by hand, and the twin was checked only by a fuzz test. The twin, `src/wasm/twin.js` and `3rs/test/async/twin.mjs` are gone (they remain in history at fe45779).

## Design

**Two forms per module.** `3rs/build.sh` writes three files for each `src/` module:

| file | contents | used by |
|---|---|---|
| `<stem>.wasm.js` | base64, as before (`X_WASM_BASE64`, alias `X_WASM`) | `src/`: gate, oracle, unit tests, Node |
| `<stem>.wasm` | raw bytes | fetched at run time |
| `<stem>.wasm.url.js` | `export function X_WASM() { return new URL('./<stem>.wasm', import.meta.url); }` | built bundles |

The kernel's fetched form also carries `KERNEL_MAP` (ABI, heap base, column directory, `any`, `out_u`). build.sh reads these values out of that very `kernel.wasm` by instantiating it in Node, and `install()` checks them against the arriving kernel, so they cannot drift silently. The embedded form exports `KERNEL_MAP = null`. The `parse` addon in `examples/jsm` keeps only the embedded form, because it runs at load time on its own memory (SEAM rule). The wasm bytes are unchanged.

**The swap.** `3rs/build/wasm-async.mjs` is a small rollup/Vite plugin wired into `utils/build/rollup.config.js`. It resolves each `*.wasm.js` import to its sibling `*.wasm.url.js` and emits the `.wasm` as an asset under a fixed name, so bundlers downstream see the standard `new URL('./x.wasm', import.meta.url)` pattern. Built three contains that pattern for all six modules and no base64.

**Before the kernel: pending objects (`kForeign === null`).**
- `allocSlot` takes fresh slots only; no slot is reused, because a reset needs the kernel. When a pending slot is born, JS writes the stock defaults of what three's own code reads: position 0, quaternion (0,0,0,1), scale 1 and the flags byte. New blocks are left for the kernel to initialise later.
- TRS, the flags and the organ columns (cull's visible/layers/renderOrder, spheres) live in the slab as usual, so `position` and the other properties are the same view objects before and after the takeover.
- The matrices are kept by three's own code, in the object's private Matrix4s. Object3D's stock update path for a pending object reads those private matrices (and the parent's world through `worldOf`), so the update itself never marks them as handed out. A read by user code (`obj.matrixWorld`) is remembered in the slab's handed-out byte, exactly as the kernel path does it.
- `obj.matrix = m` / `obj.matrixWorld = m` on a pending object makes it foreign for good (`kForeign = true`), as it would after arrival.
- Every organ takes its stock path: cull and mv wait for `slab.kernel`, and the off-frame organs wait for `slab.organReady`.

**At arrival: `takeOver(k)`, inside `install`, between two tasks.**
1. For each block created before arrival, the TRS and the flags/handed-out bytes of its live slots are copied to scratch memory. The live slots are the first `used`, since no slot was reused. Then `seam_init_block` resets the block (META, versions, identity matrices, free slots) and the saved bytes are copied back. The organ columns are untouched.
2. For each pending object, its local and world matrices are copied into the slab and its flags are set to the public bits plus `D_TRS | D_W`. Its `kWV` is synced and `kForeign` becomes `false`.
3. `bumpTopology()`: traversal orders, cull's lists and anim's skeleton caches are rebuilt at their next use.

**Why this is exact.** In the kernel (lib.rs, `node`), dirty bits only stop it from skipping work: it computes a node's local or world matrix only where stock would. With `D_TRS | D_W` set on every absorbed object, the first kernel pass recomputes everything stock's next pass would and nothing else. A matrix stock would not touch (`matrixAutoUpdate` off, `matrixWorldAutoUpdate` off, or a node outside the updated set) keeps the value stock left, which is what was copied in. A reset slot's `pv` (0) never equals its parent's `wv` (at least 1), so no child relies on a version from before.

**Slab API (loading section).**
- `slab.kernel` is null until the kernel is installed.
- `slab.ready` and `slab.whenReady()` report and await the kernel.
- `slab.onKernel(fn)` runs `fn` when the kernel arrives.
- `slab.organReady(name, src)` returns true if the organ's module is usable now.
- `slab.loadOrgan` caches the compiled Module and returns a fresh Instance per call.

Node loads the fetched form synchronously (`process.getBuiltinModule('fs').readFileSync` for `file:` URLs). If the kernel fails to load, a warning is logged, pending objects stay pending (stock), and objects born afterwards are plain stock objects (`kernelGone` in `matrixOff`), so nothing piles up.

**Organ glue changes (small, unchanged by the review):**

| organ | change |
|---|---|
| cull | init in `slab.onKernel`; `cullProject` returns 0 until then |
| mv | `mvOff`/`mvRun` wait for `slab.kernel` |
| anim | skeleton, skinning and mixer checks add `organReady('anim')` |
| geom | `begin()` declines through the existing `failed` path |
| shape | `door()` declines and counts it |
| batched | `noKernel()` gate |
| raycast | `raycastMesh_` gate |
| shadow (from trunk 76512fb) | read `slab.kernel` once at import, so in async bundles it never ran, and every object got `castShadow` as an own property. Now the column is made on first use as before, and `shadow_init` and the kernel come through `slab.onKernel` |

Three call sites renamed `X_WASM_BASE64` to `X_WASM` (Raycaster, InstancedMesh, BatchedMesh).

**Test hook.** With `__3RS.deferKernel = true` (fetched form only), every module compiles ahead but is held back until `slab.arrive(names?)`, so a test can choose the frame at which each one arrives.

## Mid-life takeover is exact

**Late-arrival differential (`3rs/diff/async.scenario.mjs`; follows the gate convention, so the gate runs it).** It covers 12 scenarios: matrix-tree, matrix-dirty, async-takeover (new, below), cull-lists, shadow-casters, mv-draw, anim-mixer, anim-skeleton, raycast-rays, geom-ops, shape-ops and batched. Each runs under up to 5 arrival plans: never, everything at 1/4, everything at 2/3, core then organs, organs then core. Each plan runs in a fresh document on the real fetched form (swapped in by an import map) against stock JS, hashing each recorded item. The test checks that:
- the kernel was absent before arrival;
- every module arrived;
- each scenario's own organ did wasm work after arrival (per organ: a sum over all organs had let the silent shadow organ pass; trunk's shadow.js fails this check in 4 plans), and no organ did any under "never".

Result on the absorb design, inside the final gate run: **52 plans, 697,317,531 values, 0 mismatches**.

**Two findings from the differential.**
- **A real takeover bug.** The gate's first run on the absorb design failed one plan (batched, core-first: a recorded matrices array had length 0). takeOver had taken its snapshot space from the slab's `scratch()`. That can allocate and grow the memory, and a grow detaches views that an organ holds between frames. It failed 2 of 2 runs. It now takes one bulk copy per block in ordinary JS memory and allocates nothing in the slab, and the plan passes 3 of 3. *Possible batched hazard, unconfirmed (about 50%):* any memory grow between two frames, not only this one, may leave batched holding a detached array. Worth a test by batched's owner.
- **A coverage gap.** The existing scenarios read matrices through the public getters, which hand every matrix out before the first arrival point. After arrival, the exposure machinery re-absorbs those JS copies, which hides a broken copy-in: a takeOver that skipped copying local matrices passed all 20 plans of matrix-tree, matrix-dirty, cull-lists and anim-skeleton. `3rs/diff/scenarios/async-takeover.js` (new, run only by async.scenario.mjs) reads through `worldOf` paths alone until one final dump. It covers hand-set locals, stale worlds, pending `matrixWorldNeedsUpdate`, TRS moved since the last update, pivots, reparenting and objects going foreign before or after arrival.

**Mutation check of takeOver** (async-takeover, 5 plans):

| mutant | result |
|---|---|
| skip copying local matrices in | caught, 241 records |
| skip copying world matrices in | caught, 218 records |
| drop `D_TRS` | caught, 9 records |
| skip restoring TRS after the reset | caught, 241 records |
| drop `D_W` | not caught; equivalent (see "Why this is exact": the reset pv and D_TRS already force every recomputation it would) |

**Node end-to-end (fetched form via a resolve hook):**
- 3,000 objects, all world matrices hashed after 8 frames: identical for stock, sync and arrival never/0/1/3/4/6/7, both with every `matrixWorld` handed out and with reads through `worldOf` only.
- 9,000 objects with churn (flag toggles, matrices written by hand, reparenting, removals, local spheres): world and local matrices and `matrixWorldNeedsUpdate` identical for arrival 0..9. World spheres after arrival are identical to sync.
- Kernel lost (fetch fails): output identical to stock.

**Organs that keep their own state** (cull lists, anim skeleton and mixer caches, batched): they start from absorbed objects, and the late-arrival plans include each of them. `bumpTopology()` at the takeover is what makes cull and the skeleton cache re-sort and rebuild (the skeleton cache keys on `topologyVersion()`). Nothing in an organ is built from a pending object, because no organ runs before its module and the kernel are there.

## Cost of the takeover (Node 22, hearth, load about 6.8 on 8 cores)

Bench: N `Mesh` objects in a random tree; 15 frames before arrival, then `arrive()`, then frames. Medians of 7 runs (3 to 5 for the steady state).

| N | takeOver total | blocks (save, reset, restore) | objects (copy in) | first kernel frame after |
|---:|---:|---:|---:|---:|
| 3,000 | 3.5 ms | 1.0 ms | 1.8 ms | 2.9 ms |
| 50,000 | 31.1 ms | 12.3 ms | 18.1 ms | 14.4 ms |

This is a one-off hitch of about 0.6 µs per object. For scale, a stock frame of the same 50k tree costs 12–14 ms, and the sync page's own first frame (building the orders, cold) costs 54 ms. Most of the takeover cost is that the code runs once and cold. A first version that copied element by element boxed every double and cost 10 ms / 47 ms; bulk copies (`slice`/`set` per block, `set` per matrix) brought it to the figures above. If the hitch matters, it can be spread out by absorbing pending blocks across several idle callbacks (`requestIdleCallback`). That has not been done.

| 50k, 10% moving | before arrival | steady after |
|---|---:|---:|
| stock | 12.3–12.9 ms | — |
| async (pending, then kernel) | 13.4 ms | 1.99 ms |
| sync (kernel from the start) | 2.08 ms | 1.99 ms |

Before arrival the pending path is about stock speed (5–10% over at 50k, about 1.3× at 3k from the slab accessors), where the twin was about 2× stock. After arrival there is no lasting cost.

## Sizes

Per module, raw `.wasm` against the base64 `.wasm.js` it replaces:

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

Built `three.core.js` + `three.module.js`, at the final code:

| form | raw | gzip -9 | brotli |
|---|---:|---:|---:|
| sync (plugin off, base64) | 2,653,848 | 603,829 | 459,895 |
| async, JS only | 2,477,834 | 521,149 | 394,093 |
| async, JS + all 6 `.wasm` | 2,610,402 | 577,134 | 441,520 |
| change (JS + all wasm) | −43,446 | **−26,695 (−4.4%)** | **−18,375 (−4.0%)** |

A page that never raycasts, runs geometry ops, or uses shape, anim or batched never fetches those files. It saves 82.7 KB gzip of JS and fetches only kernel.wasm (7.2 KB gzip) at start.

**Gate bundle entries** (`src/`, sync form, min+gzip against trunk): at most +1,377 B (Scene+Mesh+BoxGeometry+camera, against trunk 76512fb), within the 2 KB budget, and no entry gained a wasm module. The pending/takeOver code ships in sync bundles too (it is slab.js and Object3D), which is why this grew from +798 B with the twin. It could move into the fetched form if the bytes matter.

## Time to first Rust frame (hearth, headless Chrome 156, SwiftShader)

Test page: 3,000 meshes, built bundles, gzip served, cache disabled, median of 9 runs.

| network | form | script eval | first frame | kernel ready | first Rust frame |
|---|---|---:|---:|---:|---:|
| local | sync (base64) | 78.7 ms | 170.1 ms | at eval | 170.1 ms (frame #0) |
| local | async (raw) | 91.4 ms | 185.5 ms | 205.9 ms | 261.0 ms (frame #2) |
| 20 Mbps / 40 ms | sync (base64) | 259.0 ms | 356.4 ms | at eval | 356.4 ms (frame #0) |
| 20 Mbps / 40 ms | async (raw) | 259.4 ms | 344.8 ms | 371.3 ms | 423.2 ms (frame #2) |

On the throttled network the async page draws its first frame 12 ms sooner, but its first Rust frame comes 67 ms later. Locally the first frame comes 15 ms later and the first Rust frame 91 ms later. The instantiate promise settles only when the main thread is free, which on this page means after the scene is built and the first frame rendered. The Rust frame then pays the takeover of 3,000 objects plus the kernel's first full pass. With the twin these were 221 and 408 ms, because the twin had no takeover. A page whose download is dominated by wasm, which is where the async form should win most, was not measured.

## Hazards and notes for the maintainer

- **Render seam (S1) and every later stage:**
  - `slab.kernel` is null for the first frames of a built page; register kernel-side state with `slab.onKernel`.
  - Objects born before arrival have `kForeign === null`. Code testing `kForeign === false` ("kernel-driven") is right as is. Code testing `kForeign === true` to mean "replaced matrix" must not treat null as kernel-driven.
  - A new slab-backed per-object field that the kernel resets (in `reset()` in lib.rs) and that JS writes before arrival must be added to takeOver's save/restore. Today only TRS and the flags/handed-out bytes qualify.
  - `seam_*` changes need nothing here: the fetched form uses the real kernel and only its memory map.
- `deferKernel` works only with the fetched form.
- The plugin emits all six `.wasm` assets even when tree-shaking drops a module's glue: unused files in `build/`, no bytes on a page.
- `build/` in the repo was not rebuilt (the maintainer publishes builds).
- `slab.js` has 326 pre-existing eslint errors; lint is not a gate item.

## Proposals (maintainer-only paths)

- **Gate, churn:** its arena check failed once in about 8 runs on this branch: "4.4 MB of arena still live after the last collection, 2.9 MB after warm-up", on a commit whose sync path cannot reach takeOver. The final code passed churn 5 of 5. That looks like finalizer timing under load, not a leak, but the `LIVE_SLACK.arena` margin (1 MB) may be tight.
- **Gate:** also grade the shipping (fetched) form beyond `async.scenario.mjs`. For example, build with the plugin, import the bundle in Node with `deferKernel`, and hash a scene against stock with arrival at frame 0 and at frame k. That would catch a plugin, resolver or takeOver regression in under 10 s.

## State

- **Merged-ready:** yes, with the absorb design (no JS twin). trunk (76512fb, organ/shadow) is merged; shadow.js was made to wait for a fetched kernel (above). The tree is clean and build.sh builds.
- **Gate:** PASS on 4533cb6 (quick, `--base 7e89746`, which includes the async differential), lines below. The commits after it touch only this report and the lab notes.
- **Speed:** steady state unchanged (after arrival 1.99 ms, the same as sync, at 50k with 10% moving). Before arrival, about stock speed. One takeover hitch at arrival: 3.5 ms at 3k objects, 31 ms at 50k.
- **Time to first Rust frame** (3k meshes): throttled network 423 ms against 356 sync, local 261 against 170. The first frame comes 12 ms sooner throttled and 15 ms later locally.
- **Size:** JS plus all wasm −26.7 KB gzip / −18.4 KB brotli; JS alone −82.7 KB gzip. Sync bundles grow by up to +1.4 KB against trunk.
- **Left undone:**
  - Spreading the takeover over idle callbacks (only matters at tens of thousands of objects).
  - Moving the pending/takeOver code into the fetched form, to win back about 0.6 KB in sync bundles.
  - A bundle-level gate check of the fetched form (proposal above).
  - The possible batched detached-array hazard on a memory grow between frames (flagged above, not investigated).
  - No measurement on a wasm-heavy page or a real mobile device.

### Gate summary (4533cb6)

```
[gate    0s] quick gate on seam-async against 7e89746 (7e89746a6); Google Chrome 156.0.8078.79
[gate    0s] bundle and coverage against 76512fb1f (the organ reference)
[gate    1s] deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md  (0.3 s)
[gate    3s] oracle: PASS  4985 cases × 3 configurations, all bit-exact  (2.7 s)
[gate   12s] size: PASS  kernel.wasm 16,524 B (new); three.core.js + three.module.js +362,943 B  (11.0 s)
[gate   17s] bundle: PASS  5 entries against 76512fb1f: all within 2 KB min+gzip and no new wasm module; largest change +1,377 B (Scene+Mesh+BoxGeometry+camera)  (16.5 s)
[gate   19s] unit: PASS  +0 −0  (18.8 s)
[gate  281s] diff: PASS  12 scenarios, 1223038869 cases, 0 mismatches, max abs diff 0  (261.6 s)
[gate  330s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)  (49.5 s)
[gate  334s] coverage: PASS  8 organs counted: anim 47% (47%), batched 100% (100%), geom 81% (81%), matrix 90% (90%), parse 38% (38%), raycast 37% (37%), shadow 100% (100%), shape 75% (75%)  (4.0 s)
[gate  343s] churn: PASS  952,000 objects in 56 bursts (8 with forced gc): slab memory 19.3 MB after warm-up, 19.3 MB forced, 282.4 MB high water; slots 28,162 → 563,144 (0.79 of never reclaiming), 39 live at the end; survivors, tags, fresh slots, views and canaries intact  (8.7 s)

PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
  tests: +0 −0
  speed: not measured (--quick)
```
