# Where the download size goes, and what a release step can win back

2026-12-23, trunk 378ab0e against stock r187 (7e89746). Study only: no source changed. All sizes are bytes, min+gzip unless said, built with the gate's own entries, rollup and
terser. Every "won" figure is a throwaway build, not an estimate, except where marked. Scripts: `3rs/bench/size/` (they need a work directory and a stock tree; read `rel.mjs` first).

## Answer

**The WebGLRenderer app can go from 208,839 to about 179,100 (stock 135,206): 73.6 KB of growth becomes about 44 KB, with no measured frame cost.** Half of the saving is one decision
(the `geom` organ loads on demand) and one encoding change. Removing three's fallback code is not the lever: all of it together is 5.5 KB, and most of it runs in normal scenes.

| entry | stock | now | realistic target | growth now -> then |
|---|---|---|---|---|
| WebGLRenderer app | 135,206 | 208,839 | 179,088 | 73,633 -> 43,882 |
| Object3D only | 14,701 | 47,130 | 39,309 (about 30,000 with the kernel split, estimated) | 32,429 -> 24,608 (about 15,000) |
| +Raycaster | 34,276 | 102,171 | 73,192 | 67,895 -> 38,916 |
| +AnimationMixer | 24,007 | 71,407 | 60,199 | 47,400 -> 36,192 |

**The gate measures the embedded form (wasm as base64). `build/three.module.js`, what npm users import, fetches the wasm.** In that form the same app is 188,121 in three files against
126,028 for stock (both with three's GLSL comments stripped): **+62,093 today**, +44,477 after items 1, 3, 4 and 6. With brotli: +51,672 and +37,127. The committed `build/` still holds stock files.

## The 73.6 KB of the WebGLRenderer app

Marginal gzip: what the bundle loses when only this part is taken out. The parts add up to 74.9 KB, because they share context.

| part | gzip | of which |
|---|---|---|
| core kernel, base64 | 20,513 | 14,105 as a file. By organ, as a file: cull 4,970, submit 2,956, the seam 2,497, shadow 1,391, mv 1,005 |
| geom kernel, base64 | 14,785 | 9,492 as a file. **A default `BoxGeometry` pulls it in**: it has 24 vertices and `MIN.generate` is 24 |
| `slab.js` | 10,010 | |
| `cull.js`, `cullkinds.js` | 8,236 | |
| `submit.js`, `bind.js` | 4,027 | |
| `geom.js` | 3,750 | |
| `shadow.js` | 3,261 | |
| `render.js` | 2,653 | |
| `mv.js` | 1,790 | |
| stubs of anim and raycast | 678 | |
| our edits in three's own files | about 5,200 | Object3D 1,184, WebGLShadowMap 733, the rest under 420 each |

## What base64 costs

| | gzip | brotli |
|---|---|---|
| kernel + geom embedded as base64, in the app | 35,231 | 28,390 |
| the same two as `.wasm` files | 23,597 | 19,887 |
| the same two embedded as **hex** | 28,048 | 20,903 |
| embedded as a Latin-1 string | 27,686 | 21,045 |
| deflated, then base64 (needs an inflater in JS, not counted) | 27,011 | 23,751 |

Base64 splits bytes across characters, so gzip no longer sees repeats. Hex keeps them. It is longer as text (+37 KB of minified source) and 7.2 KB smaller on the wire. Latin-1 wins
350 B more, but a tool that writes ASCII only turns it into escapes. Deflate+base64 loses its lead once the inflater is counted. Decoding the kernel from hex took 2.6 ms on its first call in Node, base64 3.3 ms.

## Optimisation level and wasm-opt

Raw file, gzip, for `opt-level` 3 (now), `s`, `z`, and `s` + `wasm-opt -O3` (binaryen 134):

| module | 3 | 3 + wasm-opt | s | z | s + wasm-opt |
|---|---|---|---|---|---|
| kernel | 14,105 | 13,370 | 12,236 | 12,489 | 11,460 |
| geom | 9,492 | 9,282 | 5,558 | 5,784 | 5,372 |
| raycast | 8,210 | 8,137 | 6,780 | 7,372 | 6,666 |
| anim | 5,431 | 5,198 | 4,851 | 4,932 | 4,646 |
| batched | 6,233 | 6,133 | 4,755 | 4,081 | 4,594 |
| shape | 19,406 | 18,693 | 16,501 | 15,764 | 15,819 |

`z` is not smaller than `s` for the two modules most apps carry. Speed:

- **Kernel at `s`: no.** Mac, `render()`, 6 pages: moving 10k **x1.15** [1.11-1.23], static 10k with shadow x1.03 [1.03-1.04], unique-moving 10k x1.01 [1.00-1.03]. For 2.1 KB.
- **Raycast at `s`: no.** 300 rays on a 65k-triangle sphere, Node: 20.5 -> 38.9 ms. For 1.5 KB.
- **geom at `s`: yes.** Bounding sphere of 33k vertices 0.12 -> 0.22 ms (stock 0.39), `applyMatrix4` 0.58 -> 0.69; generators level, normals slightly faster.
- anim and shape at `s`: level (mixer) and +4 % (shape). batched was not timed.
- `wasm-opt` on level 3: no cost seen. Mac, whole set of items 1 to 4 and 6: moving 10k x0.98 [0.90-1.06], static 10k with shadow x1.01 [0.99-1.03].

## Stock code that is still shipped

Removed organ by organ from the app (throwaway, does not work as a library):

| organ | won | what it is | does it run in normal use? 12 gate scenes, 23 three.js examples |
|---|---|---|---|
| geom | 1,142 | BoxGeometry, bounds, normals, `applyMatrix4` in JS | **yes**: every geometry under the size floors (64 vertices for bounds) |
| shadow | 931 | the stock walk, and the older batch path | the stock walk: scenes with escapes; `stockOne` draws casters the kernel leaves to three in 4 examples |
| cull | 534 | `projectObject`, `projectStock`, the stock sorts | **yes**: `projectObject` in 8 of 23 examples, `projectStock` in 19 and in all 12 scenes (the first frame of a tree) |
| submit | 520 | `renderObjectsStock` | **yes**: 20 of 23 examples. Lists under 4 items, declined lists, clipping, override materials |
| matrix | 413 | the JS update in Object3D | rarely: 1 example of 23. Needed for pivots, replaced matrices, and with the fetched form for every object born before the kernel arrives |
| raycast | 1,540 | the triangle loop of `Mesh.raycast` | only without a `Raycaster`-loaded kernel, for small or unsupported meshes; custom raycasters call it |
| **all** | **5,520** | | 3,992 on top of the release build |

So the only true fallbacks are the matrix path and "no wasm at all" (no SIMD, or a content security policy without `wasm-unsafe-eval`). They are worth 0.4 KB. Removing them turns a
slow page into a blank one. **Keep all of it.**

What can go is our own older code. `mvRun` (the main passes' batch, switched off by default because it measured slower) and the S4 shadow batch (`collectCasters`, `flushCasters`,
`mv_update` in the kernel) ran in none of the 35 pages: submit and the S7 shadow walk replaced them. The shadow batch can still be reached when the kernel walk declines; those passes would then use three's loop. Worth 2,654.

## The table

WebGLRenderer app, each on top of the ones before it, all measured (`stages.mjs`).

| # | change | won | risk | speed |
|---|---|---|---|---|
| 1 | `wasm-opt -O3` on all; geom, anim, batched, shape at `s`; kernel and raycast stay at 3 | 7,806 | low; binaryen becomes a build tool. Bit-exactness must be gated | none seen; geom bounds and applyMatrix4 slower, still ahead of stock |
| 2 | hex instead of base64 (embedded form only) | 4,939; alone 7,221 | very low | none |
| 3 | release glue: no counters, no `__3RS` switches, only one growth mode, short errors, no loading code that form cannot use | 3,465 | medium: it removes the kill switch and what the gate's coverage reads. Needs a build-time define, not text edits | none |
| 4 | mangle our 287 own property names, short export names | 974 | medium: a name that is also three's or the user's breaks silently | none |
| 5 | delete the superseded mv and shadow batches | 2,654 | low | not measured for passes that decline |
| 6 | geom on demand: a small stub, glue and wasm loaded by `import()` or by the app | 9,913 | low: stock runs until it arrives, results are bit-identical. Addons that use the organ need the same stub | the first large geometry is built by three: a 200 x 100 sphere 5.5 ms instead of 0.23 |
| | **sum** | **29,751** | | |
| 7 | split the core kernel: seam apart from cull, submit, shadow, mv | app 0; Object3D, Raycaster and mixer entries about 9,600 each | medium: two modules to keep in step | a second instantiate |
| - | all wasm fetched instead of embedded | the published form has it already; it replaces item 2 | bundlers without `new URL( ..., import.meta.url )`; stock runs for the first frames | first Rust frame 67 to 91 ms later (`async.md`) |
| - | kernel at `s` | 2,100 | | **15 % on moving: no** |
| - | remove stock fallbacks | 3,992 | **breaks normal scenes: no** | |

If only one thing is done: item 2 is a few lines. A one-line variant of item 6 for the published form is `MIN.generate` 25 instead of 24: a page with default boxes then has no reason to fetch `geom.wasm` (9.5 KB; read from the code, not run).

After all this the growth is still about 44 KB: kernel 14 KB in hex, `slab.js` 9, cull 8, submit 4, shadow 3, render 2.5, and the edits in three's files. Getting well below 40 needs less code, not better packing.
Candidates I did not measure: `cull.js` has its own copies of three's walk (`projectStock`, `projectRec`, `finishStock`) beside `projectObject`, and `shadow.js` has `stockOne` beside the shadow map's `renderObject`.

## Correctness of the throwaway builds

The release build, the one with geom on demand and the final set each gave the same GL call stream as stock r187 in all 12 gate scenes, 6 frames each. This is a smoke test: no unit tests, oracle or differential ran on them.

**A trap for the release step:** in my first release build a bad edit stopped the kernel from loading, and all 12 scenes still matched, because the fallback drew them. Whatever checks a
release build must also count kernel calls. The counts above were checked: the same exports are called the same number of times, apart from slot resets, which follow garbage collection, and the exports item 5 removes.

## State

- Branch `study/size`, from trunk 378ab0e: this report and the scripts. No source, kernel or gate file changed.
- Timings: Mac 6 fresh pages per build. **The first Mac job held the lock for 10 minutes; the limit is 5.** The second took under 3. The Node figures are the best of 5 processes on a loaded hearth: read ratios, not milliseconds.
- Open: which of 1 to 7 to build. My order: 2, 1, 6, 5, then 3 and 4 as one build-time define.
