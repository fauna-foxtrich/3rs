# WebGPU: what applications do to the renderer, and what it costs (2027-01-01)

Our parts are measured on scenes that leave three alone. Applications do not: they put a function in the place of `renderer.renderObject`, accessors over `visible`, or
another `updateMatrixWorld`, and dispatch kernels from callbacks. Then a part can do little, and its checks are all that is left of it. The aim: such a scene is no slower than in
stock. The scenes are in `3rs/bench-webgpu/apps.js`, what was done about each habit in `3rs/WEBGPU-SEAM.md`, "What applications do to the renderer".

## Results

M1 Max, headless Chrome, 1280x720, frames back to back, ms per frame / of it JavaScript: the medians of three rounds in turns. `before` is 8c5b57cb. All meshes move.

| scene | stock | before | after |
|---|---|---|---|
| 2000, `groups+wrap` | 7.37 / 7.00 | 5.93 / 5.57 | 4.66 / 4.26 |
| 2000, `groups+lists+reads` | 7.32 / 7.02 | 6.63 / 6.35 | 4.99 / 4.69 |
| 2000, `groups+wrap+swap+lists+own+reads` | 7.39 / 7.04 | **7.90** / 7.70 | 6.69 / 6.39 |
| the same `+stream`: no draw record is ever good | 7.33 / 7.11 | **8.01** / 7.76 | 7.06 / 6.78 |
| 200, `groups+filters+kernels` | 2.70 / 0.88 | **2.94** / 0.82 | 2.45 / 0.77 |
| 2000, `groups+filters` | 8.04 / 7.82 | 4.37 / 4.10 | 4.38 / 4.08 |

Bold: slower than stock.

    node 3rs/bench-webgpu/run.mjs out.jsonl --trees stock=DIR,before=DIR,after=. --scenes same:2000:moved=1:app=groups+wrap --device real --pace 0 --frames 150 --warm 330

`--warm 330`: a scene is given back to three after 240 renders.

## What is left

- With no GPU behind it ( `--device stub`, instructions, 2000 meshes ) the `+stream` scene still costs about a quarter more than stock. On a real device the saved `writeBuffer()` calls pay for that. A scene
  that moves few objects has few to save, and may still be slower in JavaScript alone.
- The rest is spread thin: `position`, `quaternion` and `scale` stay views of our memory when an object is given back, because mixers write there; and three's own functions meet one more kind of object.
- The first 240 renders of a scene cost what they did before.

## Kernels that waited

`groups+filters+kernels` was not slow for its JavaScript. three writes each uniform block into a buffer of its own; the pool had put the blocks of several kernels and passes into one page. A write
to a page waits until the passes that read it are done, and what is written in the same go waits along, so kernels that ran beside the passes in stock ran after them. Now
a page belongs to one render target, and kernels' blocks keep their own buffers, also those compiled ahead with `compileComputeAsync()`. Case `computeAhead` in `test/webgpu-reads/pool.mjs`.
