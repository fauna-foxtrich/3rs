# When Mesh.raycast builds its BVH

Branch `fix/pick-cost` from bd666a7. Release 3 built the BVH at the first ray, again after every edit, and gave up for a while after builds that were hardly used ("strikes").
Now rays are answered by testing every triangle (`pickrays.js`) and the triangles tested are added up; the BVH is built when the sum reaches the cost of a build.
An edit starts the sum again. After builds that did not pay the wait doubles, up to 8 times. `trustVersion` true or `'task'` builds at the first ray, as before.

## Constants

Measured by `3rs/bench/raycast/pick-cost.mjs constants`, in units of one triangle tested without the BVH.

| | hearth | Mac | taken |
|---|---|---|---|
| build, per triangle, 5k to 2M triangles | 24 to 61 | 22 to 69 | 64 |
| build, per triangle, about 500 triangles | 8 to 19 | 8 to 18 | 64 |
| three's own loop, per triangle | 2.3 to 9.3 | in the same range | 5 |

A ray counts 1,000 triangles besides its own. The Mac once reached 69 at 2M; 64 is near the top of both ranges, not a bound.

## Times

ms for one edit and all its picks (r187 / release 3 / now). The mesh is a plane; 100k is 100,352 triangles.

| picks per edit | Mac 100k | Mac 500k | hearth 100k | hearth 500k |
|---:|---|---|---|---|
| 1 | 4.87 / 1.93 / 0.67 | 24.1 / 10.1 / 3.45 | 11.3 / 5.8 / 2.3 | 57.6 / 51 / 10.2 |
| 5 | 23.6 / 37.4 / 3.35 | 118 / 203 / 17.3 | 53 / 116 / 14 | 340 / 734 / 56.5 |
| 10 | 48.2 / 37.9 / 6.8 | 244 / 205 / 34.5 | 105 / 131 / 21 | 681 / 620 / 108 |
| 20 | 96.2 / 38.6 / 13.4 | 483 / 210 / 68.4 | 178 / 126 / 42 | 1245 / 581 / 228 |
| 50 | 240.6 / 41.1 / 33.6 | 1199 / 223 / 171 | 509 / 148 / 119 | 2844 / 635 / 604 |
| worst pick | 5.5 / 37.9 / 2.7 | 28.5 / 217 / 4.8 | 25.5 / 453 / 13.8 | 330 / 1129 / 58.9 |

| never edited | Mac | hearth |
|---|---|---|
| first pick, 2M | 102.5 / 824.5 / 15.4 | 226 / 2046 / 45.7 |
| 1,000 picks, 500k, total | 23,786 / 640 to 653 / 832 to 842 | 50,813 / 2,455 to 3,487 / 2,696 to 3,394 (once 5,299) |
| the same, first pick | 26.6 / 194 to 196 / 3.6 | 59.8 / 330 to 460 / 7 to 24 |

hearth was shared with other work, so its figures are noisy. With 1,000 picks on a still mesh the new rule is about 30% slower in total than release 3 on the Mac: that is the price of waiting.

## Memory

2M triangles, 70 rays, MB (release 3 / now): wasm memory 320 / 256; in use after the build 285 / 84; in use after dispose 202 / 0.
wasm memory cannot shrink, so the 256 MB stay with the page, but all of it can be used by any other allocation of the slab.

## Limits

- One long pick remains, when the BVH is built: about the 65th on a large mesh, some 195 ms on the Mac and 324 to 579 ms on hearth at 500k.
- After builds that did not pay, a mesh that then stays still waits for up to 8 times a build's cost before it gets its BVH.
- Writes without `needsUpdate` are not noticed while waiting, so the sum runs on over them. Hits are right all the same (those rays read the live data).
