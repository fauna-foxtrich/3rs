# WebGPURenderer on 3rs, no slower than r187 (2026-12-24)

Step 0 of `webgpu-map.md`, on `fix/webgpu-loss` from integ/r4 (c2b62ba). **The loss is gone in all six scenes measured, and the kernels
stay in the bundle.**

M1 Max, Chrome 159, 6 fresh pages a side, medians [range over pages]; ratio to stock r187. Data: `webgpu-data/loss/`
(`table.mjs`, `pairs.mjs`).

| JavaScript of render(), stub device | stock, ms | r4 | this branch |
|---|---|---|---|
| 10k static | 9.55 | 1.19 [1.18–1.21] | **0.86** [0.84–0.89] |
| 10k moving | 26.3 | 1.13 [1.12–1.14] | **0.93** [0.93–0.94] |
| 10k unique materials | 24.2 | 1.09 [1.07–1.11] | **0.60** [0.59–0.61] |
| 10k, a tenth moving, shadow | 30.2 | 1.16 [1.15–1.21] | **0.91** [0.89–0.92] |
| 3k mixed objects, a third moving | 8.70 | 1.14 [1.12–1.15] | **0.95** [0.95–0.96] |
| 10k in a dynamic bundle, a tenth moving | 5.00 | 1.05 [0.99–1.06] | **0.83** [0.81–0.84] |

| real device, no vsync | | stock, ms | r4 | this branch |
|---|---|---|---|---|
| static | frame | 17.5 [17.0–20.2] | 20.4 [17.2–20.9] | 18.1 [15.5–19.3] |
| | JavaScript | 13.2 [13.0–15.4] | 15.6 [15.4–16.3] | 11.2 [10.7–11.4] |
| moving | frame | 40.5 [40.0–41.4] | 44.4 [42.7–47.1] | 38.2 [37.3–38.7] |
| | JavaScript | 42.6 [42.3–42.9] | 45.8 [44.8–48.2] | 39.7 [38.8–41.0] |
| unique | frame | 29.1 [29.0–29.4] | 31.2 [31.1–32.3] | 21.2 [19.6–21.5] |
| | JavaScript | 29.6 [29.5–29.9] | 31.8 [31.7–32.3] | 20.4 [20.3–20.7] |

The static frame waits for the GPU process (`webgpu-mac.md`), so its frame time shows no difference beyond the noise.

## What was slow, and what is done

1. **Reading a matrix handed it out.** three reads `object.matrixWorld`; a public read means user code may now write it, so each matrix was
   copied and compared every frame. `worldRead()` (`slab.js`) reads the same public name without that. Own accessors, Proxies and the user's own
   matrices answer as before.
2. **A uniform holds the live matrix in stock.** A callback later in the same draw may move the object it shows (`objectWorldMatrix( other )`),
   so that uniform looks again when it is written (`liveWorld`).
3. **The walk over the scene still costs more than stock's**: 3.2 ms against 1.5 for 10,000. Going round every accessor only brings it to
   2.4: most of it is memory, an object's state lies in more places. It is not fixed; the points below pay for it.
4. Savings that hold for stock too and change nothing: no matrix compare or determinant when the slab's version number is the same; the
   dynamic cache key, the group data and the pipeline data looked up once; the render object that came next last frame is tried before
   four weak map lookups; one loop for a matrix uniform; **material values in two arrays in place of an object with some 40 keys**. The last
   one alone takes `unique` from 1.00 to 0.67. It would be worth offering upstream.

Flag reads (`visible`, `layers`, `frustumCulled`) stay as they are: going round the accessor would miss an own property put on late, which r4 honours.

## The kernels in the bundle: not done

The cull, submit, shadow, render and mv kernels compile out cleanly: kernel.wasm 27,315 → 7,032 B, about 10.1 KB less min+gzip of the 41 KB
that a WebGPU app carries over stock (254.7 against 213.4 KB; this branch adds about 1 KB). But slab.js is in `three.core.js`, shared with WebGLRenderer, and
cannot know who will use it. Splitting means one more `.wasm` file for every WebGL user to serve, one more request, a time when one
kernel is there and the other not, and `wasmAsync( { embed: [ 'kernel' ] } )` no longer embedding all of it. Users would see that, so I left it.
In the built files the kernel is fetched in the background, not part of the script. If wanted, it belongs in a release that adds files anyway.

## Checks

- `3rs/test/webgpu-reads/run.mjs`: 59 cases of what user code does to an object before and in the middle of a frame, on r187 and here in Node,
  every device call and everything the user's code sees compared. Held, written, replaced and shared matrices, NaN, own accessors early and late, Proxies,
  callbacks and node updates that move this or another object, disposals. With `--webgl2` the same on the fallback backend. All the same.
- `--random`: random programs of the same kind, none different: 10,000 on WebGPU and 5,000 on WebGL2 for the first commit, 3,200 and 200
  after the second.
- `mutants.mjs`: 23 of 23 killed.
- `bench-webgpu/compare.mjs`: the command stream is identical to stock on the 6 scenes and 4 new ones (held matrices, held and shadow, callbacks that
  move another object, all three).
- Quick gate against c2b62ba: PASS. First-touch: 1,500 mixed programs and 1,500 with Proxies, 0 different.

One difference is accepted, in `TEST-DEVIATIONS.md`: a Proxy trap or accessor that itself stores the matrix it saw during a render.

Not covered: pixels (the stream is the same, so none expected), WebXR, compute, `compileAsync`, other browsers and GPUs, the speed when user code holds all
matrices.
