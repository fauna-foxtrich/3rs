# What limits a WebGPU frame on the Mac (2026-12-23)

**Answer.** It depends on the scene. With 10,000 draws, Chrome's GPU process needs 17 to 20 ms a frame on the M1 Max, whatever the page
does. Stock's static scene is already at that floor. The moving and unique scenes are held up by the page's own JavaScript. The GPU itself
is idle most of the time: 1.6 ms of render passes.

M1 Max, Chrome 159, Metal, 1280x720, no vsync, no frame limit, muted, under the lock, load 2 to 15. Stock r187 against integ/r4 c2b62ba. 6 fresh
pages a side in 3 jobs, 80 frames each; medians, [range over pages], ms.

| 10,000 meshes | | frame | JavaScript | r4/stock JS | frame when the page is made 8 ms slower | limited by |
|---|---|---|---|---|---|---|
| static | stock | 18.3 [17.2–20.4] | 13.3 [13.1–13.9] | | 21.9 (+3.6) | GPU process |
| | r4 | 19.4 [17.7–20.6] | 15.6 [14.7–15.7] | 1.15 [1.12–1.20] | 23.1 (+3.7) | GPU process, nearly the page |
| moving | stock | 40.7 [40.3–40.9] | 42.8 [42.3–43.0] | | 49.0 (+8.3) | page |
| | r4 | 43.8 [43.1–45.6] | 45.7 [45.0–46.0] | 1.07 [1.05–1.09] | 51.9 (+8.1) | page |
| unique | stock | 29.1 [29.0–29.4] | 29.6 [29.5–29.9] | | 36.0 (+6.9) | page |
| | r4 | 31.2 [31.1–31.5] | 31.8 [31.7–32.0] | 1.07 [1.06–1.08] | 38.2 (+7.0) | page |

*Frame* is the time between frames as the GPU queue finishes them, over the second half of a run. The rAF interval is no use here: Chrome lets
the page submit faster than the GPU process works, so a static bundle shows a 1.4 ms rAF interval and really delivers a frame every 20 ms.
Frame can come out 5% under JavaScript, because the queue is still catching up. The frame ratio r4/stock is 1.07 for moving [1.06–1.13] and
unique [1.06–1.09]; for static, 1.04 [0.93–1.14], it cannot be told from 1.

## The floor, and what the calls cost

I recorded one frame's WebGPU calls and replayed them without three (3 pages each, stock):

| | with three | same calls, replayed | replayed, 20,000 small writes made one |
|---|---|---|---|
| static | 16.9 | 17.4 | |
| moving | 40.3 | 29.3 | **19.8** |
| unique | 29.2 | 20.4 | |
| static + shadow (20,000 draws) | 38.0 | 33.2 | |

The same page with the stub device says how much of the JavaScript is three's and how much is calls into WebGPU (4 pages):

| | JavaScript, real device | three alone (stub) | WebGPU calls |
|---|---|---|---|
| static | 13.3 | 9.5 | 4 |
| moving | 42.8 | 26.3 | **16.5** |
| unique | 29.6 | 24.1 | 5.5 |

Three issues two `writeBuffer` calls per moved mesh (one range per matrix). They are most of those 16.5 ms, and another 9 ms in the GPU process.

## What this changes in `webgpu-map.md`

1. **Static scenes: cuts 2 and 4 will not raise the frame rate at 10,000 draws.** They free the page's thread (worth having, 9.5 ms), no more.
   Bundles do not help either: 20 ms, the same floor. Only fewer draws do: instancing, BatchedMesh, merging.
2. **Moving scenes: the uniform pool (cut 5) is worth more than any other cut**: up to 14 ms in the page and the floor from 29 to 20. It should come
   before cut 3. Upstream's PR #35492 does this; r188 does not have it.
3. **Unique: r188's observer** aims at the right place (the stub shows 14.5 of 24 ms in the refresh check); the best possible is 29 → 20.
4. At 10,000 draws nothing brings WebGPU under about 17 ms on this machine without fewer draws. *(90%; the replay has no three in it.)*

Not tested: other browsers, other GPUs, fewer meshes, a page in a window rather than headless. The GPU process uses 27 to 65 ms of CPU a
frame over several threads; which thread sets the floor I have not established.
