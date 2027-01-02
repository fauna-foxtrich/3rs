# Lab notes: many lights (webgpu/lights, 2027-01-01)

M1 Max, headless Chrome, 1080p, a floor and 400 instanced boxes, `bench-lights/run.mjs`. Whole frame in ms (queue done to queue done), median of the rounds; each round a browser of its own, ways in turns. Thresholds off (`on: 1`).

| range 5, 3 rounds | 16 | 32 | 64 | 256 | 1024 |
|---|---|---|---|---|---|
| moving: stock | 5.63 | 15.92 | 43.11 | 179.9 | did not finish in a hold of 290 s |
| moving: ours, `lights` off | 5.59 | 15.92 | 43.02 | 179.2 | |
| moving: ours | 4.15 | 4.37 | 4.98 | 5.84 | 9.12 |
| still: stock / off / ours | 5.09 / 5.14 / 4.36 | 15.05 / 15.59 / 4.71 | 43.02 / 43.11 / 4.51 | 179.3 / 178.8 / 5.64 | - / - / 8.50 |
| pixels of 2,073,600 off by 1 | 1 | 1 | 4 | 3 | (RTX 3060: 1) |

| moving, 2 rounds, stock / ours | 16 | 32 | 64 | 256 |
|---|---|---|---|---|
| range 15 | 4.73 / 4.79 | 14.81 / 4.96 | 41.68 / 5.37 | 179.4 / 10.84 |
| range 200: every light everywhere | 4.64 / 6.38 | 14.86 / 8.55 | 41.79 / 11.54 | 178.4 / 19.55 |

- *Break-even* (an earlier draft of the grid, 1 to 3 rounds): 4 lights 4.06 / 4.88, 8 lights 4.51 / 4.41, 16 lights 5.27 / 4.42. Hence 16 and 10.
- *First frame*: 256 lights 680 ms (up to 5 s with a cold shader cache), ours 70 ms. RTX 3060, 1024 lights: 36 s and 0.4 s.
- First draft: one grid, 65,536 entries or 256 per light, overflow to "everywhere". 1024 lights of range 15: 542 everywhere, 10.8 ms of JavaScript. With wide cells: 10, and 1.6 ms.
- Found on the way: a storage buffer is not uploaded on a SHARED refresh (still objects, moving lights); three's plain materials have no `lights` field (the first "identical" pictures had never used the grid); bump and specular maps were sampled inside the loop, and WGSL refused one of the shaders; the position of an import changes the text of three's shaders.
- Size: +11.8 kB minified, +5.0 kB gzip on `Three.WebGPU.js` (1.1%; the first round alone 9.8 and 4.5). Static: a render is synchronous, and arriving late would build all materials twice.

## Second round: what reaches everywhere, JavaScript, limits

Whole frame / GPU time (timestamps, first pass to last) in ms, stock against ours as an application gets it (`--ways stock,auto`), M1 Max, lights moving, 2 to 3 rounds. At 16 without a range, and at 16 mixed, auto is three's way.

| | 16 | 24 | 32 | 64 | 256 |
|---|---|---|---|---|---|
| no range: stock | 5.20 / 1.5 | 8.92 / 4.8 | 17.2 / 13.6 | 44.0 / 41 | 184 / 183 |
| no range: ours | 5.38 / 1.3 | 5.52 / 1.7 | 6.70 / 2.1 | 7.31 / 3.4 | 15.7 / 12.1 |
| half without, half range 5: stock | 5.45 / 1.2 | 8.62 / 4.8 | 17.5 / 13.0 | 45.3 / 43 | 190 / 188 |
| half and half: ours | 5.65 / 1.2 | 5.54 / 1.3 | 5.63 / 1.4 | 5.86 / 2.1 | 10.3 / 6.2 |
| range 5: stock | 4.70 / 1.1 | 7.82 / 4.8 | | | |
| range 5: ours | 5.06 / 0.9 | 4.83 / 0.9 | | | |
| range 15: stock / ours, frame | 4.33 / 4.94 | 8.36 / 4.99 | | | |
| range 200: stock / ours, frame | 4.29 / 4.87 (three's way) | 8.15 / 5.36 | | | |

- *At 16, organ off against on, 7 rounds*: range 5: 4.42 (4.23-5.50) / 4.86 (3.85-5.28), range 15: 4.49 (3.55-4.83) / 4.45 (3.98-4.75). That is the break-even; at 20 it is 4.69 / 4.65 and 4.84 / 4.38.
- *Grid forced on with 16 lights without a range*: 4.68 / 5.44; with 20: 6.18 / 5.79; with 24: 11.3 / 6.3. Hence two thirds of a light each.
- *RTX 3060* (a busy machine; GPU time is the better number): no range, 32: 1.14 / 1.46, 256: 9.89 / 9.81, whole frame 4.16 / 4.57 and 13.3 / 13.8. That card has no step between 16 and 32 lights, so there ours costs 0.3 to 0.6 ms of GPU time at 24 to 64 lights without a range and gains only the first frame (2.6 s against 0.3 s at 256).
- *Why the loop over everywhere was 40% slower there at first* (256: 14.7 ms against 9.9): an index read from a list for each light (12.6 without), and tests of range and cone around the lighting (11.2 with a loop of its own, 9.8 without the tests). Around a test the compiler seems to leave what is the same for all lights inside the loop. No gain: a uniform buffer instead of storage, two lights a turn, leaving out the cell when no light has one.
- *JavaScript at 256 lights, 3.2 against 0.7 ms*: mostly the clock of the processor. While three's frame keeps the GPU busy for 180 ms its JavaScript runs at full speed. With 180 ms of sleep before each frame, both ways: stock 2.79, ours 2.99. With a sampling profiler running, which keeps the processor awake: 0.61 and 0.69. The work that is ours, at full speed: `assign` 0.14, gathering the lights 0.06, upload 0.03 more; three's light nodes, which cost about as much, fall away. With lights that reach everywhere no cells are written or uploaded any more.
- *54 crossings of the threshold* (21 objects, `crossings`): 41 render objects against three's 21, 5 pipelines against 3, one buffer of 170 kB; all the same from the fourth crossing to the last, and nothing made in between, where three makes its pipelines anew each time.
- *Limits*: shaders of `standard` and `lambert` have the same varyings, textures, samplers and groups as three's. Only the storage buffers of the fragment stage come nearer.
- *Gate* (`--quick --base trunk`, d6610bed): all parts passed but `diff`: two signed shifts in `lightgrid.js` (`children`; fixed after it), and `async` could not fetch a module on a machine with a load of 30. Both run alone on the fixed tree: 1,139 and 742,768,713 cases, 0 differ.
