# r188 on the Mac, whole frame: ours against stock, against release 8, release 9, 10 and 11

The newest first; below it the r188 report of 2026-12-24, and release 10 at the end.

## Release 11 (integ/r11s 31d574a4) against stock r188 and release 10 (2c235675), Chrome

2026-12-25, 09:01 to 10:26 UTC (01:01 to 02:26 in the house). M1 Max, Chrome 159.0.8154.113, headless, muted. A browser process a page, builds in turns, their order rotated, frame = rAF to rAF, back to back.
934 pages kept, all quiet; busy ones were repeated. The rules were written before the run: `r188-data/31d574a4-plan.txt` (they refer to `1a0fe94a-plan.txt`).

| whole frame, geometric mean | release 11 / stock | release 11 / release 10 | release 10 / itself |
|---|---|---|---|
| 15 scenes | **0.655** [0.647-0.662] | **0.973** [0.964-0.984] | 0.994 [0.986-1.001] |
| 14 scenes, without gltf | 0.636 [0.633-0.640] | 0.973 [0.967-0.981] | 0.997 [0.991-1.004] |

- **Better than release 10:** the two mixed scenes, by 18 and 10 %. They make the whole difference in the mean; the other 13 scenes are the same.
- **Worse than release 10: glass:4000, by 12 %, when frames run back to back** (next heading), and groups:2000 by 1.1 % (0.08 ms).
- **Worse than stock: bloom:1**, 0.145 against 0.130 ms, as in release 10. Every other scene is better than stock or the same.

### glass:4000: 12 % slower back to back, 35 % less work when paced

The scene is 4,000 small objects, every tenth of them a transparent, double-sided window. Release 11 remembers the programs of such materials (`src/wasm/programs.js`) and so needs a third less time
in render(). Without a display limit that makes the frame longer, not shorter:

| glass:4000, ms | stock | release 10 | release 11 | 11 / 10 |
|---|---:|---:|---:|---|
| frame, back to back (the table below) | 13.21 | 10.52 | 11.83 | **1.124** [1.105-1.147] |
| render(), frames paced by the display | 13.05 | 10.31 | 6.73 | **0.653** [0.642-0.665] |

**The reason: the page gets ahead of Chrome's GPU process and then has to wait for it, and the GPU process itself takes longer once that happens.** Release 11 starts at 9.6 ms a frame, faster than release 10, and
in one step at about frame 63 goes to 11.7 and stays there. Release 10 stays at 10.5 throughout. What shows it (the first line is by the author of fix/glass-arrays, 3 pages a build; the others 3 to 6 pages; all of 1a0fe94a
or 8e699845, not repeated on 31d574a4, whose loss is the same):

- CPU a frame, release 10 / 1a0fe94a: the page's process 11.0 / 7.6 ms, the GPU process 10.6 / 12.9. In the profile the page stands still inside uniformMatrix4fv, uniformMatrix3fv, drawElements and bindVertexArray.
- With 36 frames instead of 340 the candidate is the faster one: 9.87 against 11.02 ms. A longer warm-up does not move the step, so it does not come from the bench's phases.
- With the programs' memory off (`__3RS.off = [ 'programs' ]`) there is no step and no gain: 10.4 to 10.7 ms.
- Not known: why the GPU process needs more for the same GL calls once the page is ahead.

What it means: with vsync on, as pages normally run, the page has about 3.6 ms a frame more for itself; all three builds held 60 frames a second here. A page that draws this scene as fast as it can, without a limit, gets
fewer frames than with release 10, and still more than with stock. Any scene whose frame is about as long as the GPU process's part can do the same.

### Table

ms a frame, median of the pages. better / worse: the 95 % interval lies wholly on one side of 1.

| scene | stock | release 10 | release 11 | 11 / stock | | 11 / 10 | | 10 / 10 | pages |
|---|---:|---:|---:|---|---|---|---|---|---:|
| static:10000 | 6.51 | 3.58 | 3.51 | 0.538 [0.521-0.573] | better | 0.980 [0.938-1.042] | same | 0.982 [0.941-1.023] | 6 |
| static:50000 | 37.38 | 16.94 | 16.49 | 0.441 [0.430-0.459] | better | 0.973 [0.951-1.029] | same | 0.981 [0.956-1.027] | 6 |
| moving:10000 | 7.44 | 3.65 | 3.57 | 0.479 [0.467-0.488] | better | 0.977 [0.952-1.028] | same | 0.975 [0.952-1.028] | 6 |
| moving:50000 | 44.42 | 20.39 | 20.17 | 0.454 [0.439-0.460] | better | 0.989 [0.959-1.036] | same | 0.973 [0.952-1.027] | 6 |
| unique:10000 | 29.14 | 24.25 | 24.45 | 0.839 [0.826-0.851] | better | 1.008 [0.978-1.029] | same | 1.004 [0.976-1.022] | 6 |
| unique-moving:10000 | 29.75 | 24.06 | 23.86 | 0.802 [0.797-0.822] | better | 0.992 [0.976-1.017] | same | 1.021 [0.995-1.045] | 6 |
| unique-moving:50000 | 164.00 | 149.77 | 151.19 | 0.922 [0.906-0.939] | better | 1.009 [0.994-1.028] | same | 1.005 [0.993-1.018] | 6 |
| static:10000:shadow | 13.15 | 7.15 | 7.15 | 0.544 [0.541-0.551] | better | 1.000 [0.995-1.010] | same | 0.999 [0.993-1.006] | 6 |
| moving:10000:shadow | 14.09 | 7.57 | 7.52 | 0.534 [0.528-0.547] | better | 0.993 [0.983-1.016] | same | 0.999 [0.987-1.006] | 6 |
| moving:50000:shadow | 77.50 | 42.57 | 43.07 | 0.556 [0.547-0.562] | better | 1.012 [0.990-1.030] | same | 0.998 [0.979-1.014] | 6 |
| unique-moving:10000:shadow | 47.19 | 43.44 | 43.48 | 0.921 [0.914-0.931] | better | 1.001 [0.983-1.011] | same | 1.010 [0.991-1.017] | 6 |
| multi:10000 | 20.01 | 17.53 | 17.33 | 0.866 [0.845-0.877] | better | 0.988 [0.965-1.006] | same | 0.999 [0.971-1.016] | 6 |
| mixed:10000 | 8.05 | 5.91 | 4.83 | 0.600 [0.590-0.603] | better | 0.816 [0.808-0.823] | better | 0.997 [0.980-1.002] | 6 |
| mixed:50000 | 86.08 | 69.03 | 62.07 | 0.721 [0.708-0.733] | better | 0.899 [0.888-0.914] | better | 1.013 [1.000-1.022] | 6 |
| gltf:1 | 0.67 | 0.68 | 0.66 | 0.985 [0.833-1.113] | same | 0.974 [0.872-1.098] | same | 0.956 [0.876-1.030] | 24 |

Beside the mean:

| scene | stock | release 10 | release 11 | 11 / stock | | 11 / 10 | | 10 / 10 | pages |
|---|---:|---:|---:|---|---|---|---|---|---:|
| glass:4000 | 13.21 | 10.52 | 11.83 | 0.895 [0.893-0.903] | better | 1.124 [1.105-1.147] | **worse** | 1.001 [0.973-1.027] | 6 |
| groups:2000 | 6.00 | 5.83 | 5.92 | 0.987 [0.982-1.001] | same | 1.016 [1.005-1.025] | **worse, rerun: +1.1 %, z 3.2** | 1.000 [0.990-1.007] | 6 |
| groups:4000 | 12.95 | 12.88 | 12.84 | 0.992 [0.977-1.001] | same | 0.997 [0.987-1.009] | same | 1.000 [0.992-1.009] | 6 |
| groups-shared:4000:shadow | 8.58 | 7.71 | 7.70 | 0.897 [0.881-0.909] | better | 0.998 [0.986-1.017] | same | 0.993 [0.984-1.027] | 6 |
| bloom:1 | 0.13 | 0.14 | 0.14 | 1.115 [1.094-1.115] | **worse** | 1.000 [1.000-1.036] | same | 1.000 [0.966-1.018] | 24 |

- gltf:1 is noise as a frame (0.7 ms). Its CPU time is not: 0.27 ms, 0.36 in release 10, 0.39 in stock; 0.749 [0.732-0.764] and 0.703 [0.690-0.717].
- bloom:1 has 24 nodes or fewer and now goes to three (TINY 24). That took its CPU time from 0.100 to 0.085 ms, stock has 0.070; the frame did not move.
- groups:2000 was called worse by less than 5 %, so it was run again, 24 new pairs: frame +1.1 % (z 3.2), render() -1.0 % (z -2.3). So the loss is outside render(). Not looked into.

### render() with frames paced by the display

vsync on, mutate + render() in ms, 4 pages a build. Added after the glass result was known; not in the verdicts or the means. Pages wait between frames here, so times are not comparable with the table above.

| scene | stock | release 10 | release 11 | 11 / stock | 11 / 10 |
|---|---:|---:|---:|---|---|
| glass:4000 | 13.05 | 10.31 | 6.73 | 0.516 [0.510-0.524] | 0.653 [0.642-0.665] |
| groups:4000 | 9.91 | 7.55 | 7.20 | 0.727 [0.713-0.751] | 0.954 [0.937-0.986] |
| unique:10000 | 28.99 | 23.99 | 24.38 | 0.841 [0.818-0.853] | 1.016 [0.976-1.037] |
| static:10000 | 7.20 | 3.97 | 4.02 | 0.558 [0.547-0.564] | 1.012 [0.999-1.021] |
| moving:10000 | 7.92 | 4.88 | 4.94 | 0.624 [0.619-0.627] | 1.013 [1.002-1.034] |
| mixed:10000 | 12.16 | 9.66 | 8.29 | 0.682 [0.677-0.687] | 0.858 [0.853-0.863] |

groups:4000 is a second scene of the kind: back to back it gains nothing on stock (0.992), paced 27 %. moving:10000 is 0.06 ms above release 10 here, 4 pages a side, not run again.

### The change to slab.js (depth counter and try / finally around updateTree)

31d574a4 against 1a0fe94a, which has not got it, 12 pairs a scene, frame: static:10000 1.003 [0.978-1.029], static:50000 1.031 [0.988-1.065], moving:10000 0.994 [0.966-1.014], moving:50000 0.997 [0.974-1.013].
**No difference found.** static:50000 leaned slower (+2.1 %, z 1.9), so it got new pairs of its own: +0.6 % (standard error 1.0, z 0.5), 23 of 24 pairs, the Mac was busy at every try of the other. A cost under about 2 % would not show.
1a0fe94a's own table (`1a0fe94a.jsonl`, 6 pages) agrees with the one above: 0.636 of stock over the 14 scenes, glass 1.116 of release 10, mixed 0.810 and 0.888.

Not done at the time of writing: Safari and Firefox. Commands: `run.mjs` as before, with the new options `--paced` and `--series` and a tree `name@off-programs=DIR`; `release.mjs` makes the table; `ran.mjs`: our kernels ran in every page.
Rows in `r188-data/`: `31d574a4{,-small,-again,-since,-since-again,-paced}.jsonl`, `glass-*.jsonl` (every frame of the glass runs; r11 = 1a0fe94a, r12 = 8e699845; in rounds 3 to 5 of `glass-len-*` Spotlight was busy, with the same result).

## Our r188 against stock r188 and release 8

2026-12-24, 11:34 to 13:33 UTC. M1 Max, Chrome 159.0.8154.113, Metal, muted, WebGL. One page per browser process, builds interleaved.
Stock r188 is ec2c9f81 (`src` and `examples/jsm` compared with the upstream tag: identical), ours is r188/oracle 9cb02e27, release 8 is 1204cdfd, release 7 is 1463a45,
release 9 is integ/r9 78506123. The long runs were done when release 9 arrived, so they are of 9cb02e27, and release 9 was compared with that.
The rules were written before the runs: `r188-data/9cb02e27a-plan.txt`.

## The two numbers

| whole frame, geometric mean | our r188 / stock r188 | our r188 / release 8 |
|---|---|---|
| 15 scenes | **0.663** [0.654-0.671] | 0.993 [0.984-1.003] |
| 14 scenes, without gltf | 0.646 [0.644-0.650] | 0.993 [0.987-1.000] |

1. **Our r188 needs 66 % of stock r188's frame time** (stock takes 1.5 times as long). The scenes go from 0.44 (static:50000) to 0.92 (unique-moving:10000:shadow). gltf:1, 0.7 ms a frame, is undecided.
2. **No frame got slower than release 8.** In none of the 22 scenes of set 1 nor the 7 mixer scenes is the interval of the frame ratio wholly above 1.
   Two parts of a frame did get dearer, by 0.03 and 0.05 ms, both with r188's own changes (below).

**Release 9 costs what our r188 costs:** 0.998 [0.990-1.006] over 8 scenes (static, moving, unique, mixed, two with shadow, LOD, skinned), 12 pages a side; own sorts with shadow 1.005
[0.997-1.011], `:own` 1.000 [0.992-1.016]; no suspect. mixers:5000:onekey looked 1.5 % slower in one round (interval from 1.000), 24 more pairs say +0.8 % (standard error 0.8, z 1.1): not confirmed.

## Mixers, and release 8's three fixes

Every build has all objects in the same place after equally many frames (sum over all world matrices, smoke run). 12 pages a side.

| frame | what it is | release 8 / release 7 | our r188 / release 8 | our r188 / stock r188 |
|---|---|---|---|---|
| mixers:5000 | 5,000 boxes, a mixer each, 3 tracks | 1.004 | 1.005 [0.993-1.040] | 0.573 |
| mixers:5000:onekey | one track smooth with one key: three's JS evaluates it | **0.775** | 1.027 [0.980-1.078] | 0.683 |
| mixers:5000:uncache | 10 mixers a frame drop their root and start again | 0.991 | 0.992 [0.964-1.005] | 0.591 |
| mixers:500:proxy | updated through a reactive store | 1.003 | 0.998 [0.986-1.012] | 0.400 |
| skin:50 | 50 soldiers, 3 actions each, shadow | 1.008 | 0.989 [0.968-1.012] | 0.764 |
| bloom:1 | glTF, one mixer, 0.14 ms a frame | 1.018 | 1.000 [0.983-1.036] | **1.115** [1.074-1.115] |
| gltf:1 | Littlest Tokyo, one mixer | undecided | undecided | undecided |

- The fixes cost nothing that shows, and the one about tracks three evaluates itself is a gain: with such a track release 7 left 20,000 of 30,000 tracks a frame to JS, release 8 leaves 5,000.
- `mixers:500:proxy` times updating through a proxy. It does not read an action's interpolants, which is what went wrong before release 8, so that broken case itself was not timed.

## What is slower

- **gltf:1, CPU time: +8 to 10 % on release 8, 0.335 to 0.369 ms**, in three sets of 24 pages (1.08, 1.10, 1.10; z above 4 each time). The frame does not show it. In a profile over 4,000 frames stock r188 is
  up on stock r187 by as much as ours on release 8 (0.14 ms both), and in the same place: inside `uniformMatrix4fv`, the driver. So it comes with r188. In the short timed pages stock rose by only 0.010 ms; that difference is not explained.
  Which line of r188 does it was not looked for. Ours is still 4 % under stock r188 in CPU time.
- **mixers:5000, the updates alone: +3 % on release 8, 0.05 ms for 5,000 mixers** (24 new pairs, z 3.0). Stock r188 is up on stock r187 by 4 % there. The frame is unchanged (-0.1 %).
- **Against stock, not new:** bloom:1 takes 0.145 ms a frame and 0.130 in stock, the same in release 7 and 8: a scene of a few objects pays our fixed cost and gains nothing. And in `onekey` the mixers'
  updates alone take 21 % more than in stock (2.42 and 2.00 ms); the whole frame takes a third less.

LOD scene (new: 10,000 LODs of three levels, the camera moving), 8 pages: ours 0.602 of stock r188 [0.595-0.606], release 8 0.596, release 9 0.603.

## Conditions

Pages with Spotlight at 20 % CPU or more, or a load of 8 or more, were repeated: 145 of the 834 of the two sets at first. One is left (static:10000, stock r188, one of 6): it was busy again at every repeat.
Our kernels ran in every page (`ran.mjs`). `:read`, `:readall`, `:sort`, `:own`, `lod` and the mixer scenes are outside the mean of 15.
Commands: `BASES=r188 PREV=1204cdfd bash 3rs/bench-fresh/baseline.sh r188/oracle`, and `SET=mixers PAGES=12 BASES=r188 PREV="1204cdfd 1463a45" ...`.
Rows in `r188-data/`: `9cb02e27a.jsonl` (set 1), `9cb02e27a-mixers.jsonl`, `9cb02e27a-again.jsonl` (24 new pairs, with stock r187 and release 9), `9cb02e27a-lod.jsonl`, `785061236-rel9.jsonl`, `785061236-onekey.jsonl`.

## Tables

"trunk" is our r188, "prev" release 8, "prev2" release 7. The mean printed under the mixer table mixes things and means little.

frame (ms, median of page medians [min-max]); ratio to r188 [95% bootstrap]

| scene | r188 | prev | trunk | prev/r188 | trunk/r188 | pages |
|---|---:|---:|---:|---|---|---|
| unique:10000 | 29.422 [29.220-30.207] | 24.086 [23.725-24.438] | 24.004 [23.733-24.670] | 0.819 [0.804-0.832] | 0.816 [0.801-0.832] | 6/6/6 |
| unique-moving:10000 | 29.978 [29.705-30.280] | 24.305 [23.755-24.520] | 24.299 [23.760-24.685] | 0.811 [0.795-0.822] | 0.811 [0.794-0.823] | 6/6/6 |
| unique-moving:50000 | 165.157 [163.848-165.985] | 151.683 [150.650-152.710] | 149.213 [148.465-153.245] | 0.918 [0.911-0.924] | 0.903 [0.899-0.919] | 6/6/6 |
| static:10000:shadow | 13.200 [13.035-13.995] | 7.293 [7.200-7.525] | 7.217 [7.185-7.280] | 0.552 [0.534-0.566] | 0.547 [0.529-0.553] | 6/6/6 |
| moving:10000:shadow | 14.197 [14.090-14.300] | 7.685 [7.615-7.870] | 7.637 [7.600-7.680] | 0.541 [0.535-0.551] | 0.538 [0.534-0.542] | 6/6/6 |
| moving:50000:shadow | 78.015 [77.457-78.900] | 42.176 [41.735-42.870] | 42.575 [41.670-42.915] | 0.541 [0.535-0.547] | 0.546 [0.535-0.552] | 6/6/6 |
| unique-moving:10000:shadow | 47.430 [46.422-47.965] | 43.906 [43.648-44.210] | 43.791 [43.585-44.065] | 0.926 [0.919-0.939] | 0.923 [0.916-0.937] | 6/6/6 |
| multi:10000 | 19.887 [19.705-19.938] | 17.345 [17.170-17.435] | 17.150 [17.015-17.675] | 0.872 [0.863-0.880] | 0.862 [0.858-0.877] | 6/6/6 |
| mixed:10000 | 8.170 [8.075-8.395] | 5.900 [5.850-5.965] | 5.938 [5.875-5.960] | 0.722 [0.710-0.730] | 0.727 [0.712-0.732] | 6/6/6 |
| mixed:50000 | 87.990 [86.455-88.580] | 71.320 [70.720-71.495] | 70.910 [70.435-71.400] | 0.811 [0.803-0.823] | 0.806 [0.797-0.821] | 6/6/6 |
| gltf:1 | 0.728 [0.540-2.170] | 0.688 [0.625-1.255] | 0.680 [0.575-2.120] | 0.945 [0.795-1.090] | 0.935 [0.784-1.093] | 24/24/24 |
| static:10000:read | 6.548 [6.475-6.635] | 3.668 [3.655-3.695] | 3.663 [3.615-3.755] | 0.560 [0.556-0.565] | 0.559 [0.553-0.572] | 6/6/6 |
| moving:10000:read | 7.507 [7.440-7.630] | 4.310 [4.195-4.370] | 4.360 [4.205-4.390] | 0.574 [0.564-0.583] | 0.581 [0.566-0.587] | 6/6/6 |
| moving:10000:readall | 7.673 [7.620-7.745] | 4.632 [4.470-4.720] | 4.698 [4.640-4.730] | 0.604 [0.589-0.615] | 0.612 [0.606-0.616] | 6/6/6 |
| static:10000:sort | 6.502 [6.450-6.545] | 3.580 [3.525-3.720] | 3.555 [3.415-3.650] | 0.551 [0.542-0.567] | 0.547 [0.526-0.557] | 6/6/6 |
| unique:10000:sort | 30.211 [30.050-30.630] | 25.900 [25.765-26.157] | 25.925 [25.835-26.715] | 0.857 [0.848-0.865] | 0.858 [0.849-0.879] | 6/6/6 |
| unique:10000:shadow+sort | 48.402 [48.117-48.515] | 45.173 [44.873-45.440] | 44.861 [44.495-45.182] | 0.933 [0.927-0.941] | 0.927 [0.921-0.935] | 6/6/6 |
| static:10000:own | 8.760 [8.720-9.165] | 8.493 [8.355-8.545] | 8.408 [8.350-8.555] | 0.969 [0.947-0.975] | 0.960 [0.936-0.970] | 6/6/6 |
| static:10000 | 6.495 [6.425-6.545] | 3.535 [3.385-3.685] | 3.517 [3.415-3.650] | 0.544 [0.531-0.558] | 0.542 [0.533-0.555] | 6/6/6 |
| static:50000 | 37.247 [36.675-37.795] | 16.733 [16.135-16.920] | 16.397 [15.895-17.225] | 0.449 [0.440-0.457] | 0.440 [0.432-0.458] | 6/6/6 |
| moving:10000 | 7.585 [7.445-7.730] | 3.542 [3.500-3.715] | 3.548 [3.405-3.735] | 0.467 [0.461-0.492] | 0.468 [0.448-0.484] | 6/6/6 |
| moving:50000 | 44.612 [44.195-44.985] | 20.463 [19.550-20.740] | 19.881 [19.480-21.060] | 0.459 [0.444-0.465] | 0.446 [0.439-0.466] | 6/6/6 |

geometric mean prev/r188, 15 scenes: 0.6671 [0.6590-0.6746]

geometric mean prev/r188, 14 scenes, without gltf: 0.6507 [0.6480-0.6543]

geometric mean trunk/r188, 15 scenes: 0.6625 [0.6544-0.6706]

geometric mean trunk/r188, 14 scenes, without gltf: 0.6464 [0.6435-0.6504]

cpu (ms, median of page medians [min-max]); ratio to r188 [95% bootstrap]

| scene | r188 | prev | trunk | prev/r188 | trunk/r188 | pages |
|---|---:|---:|---:|---|---|---|
| unique:10000 | 29.167 [29.060-29.455] | 23.870 [23.665-24.215] | 23.750 [23.523-24.407] | 0.818 [0.808-0.829] | 0.814 [0.805-0.828] | 6/6/6 |
| unique-moving:10000 | 29.855 [29.570-30.145] | 24.085 [23.610-24.385] | 24.130 [23.500-24.495] | 0.807 [0.793-0.818] | 0.808 [0.791-0.821] | 6/6/6 |
| unique-moving:50000 | 165.093 [163.185-165.788] | 151.556 [150.475-152.728] | 149.140 [148.423-153.300] | 0.918 [0.911-0.927] | 0.903 [0.899-0.920] | 6/6/6 |
| static:10000:shadow | 13.080 [12.915-13.905] | 7.210 [7.093-7.435] | 7.148 [7.075-7.275] | 0.551 [0.532-0.565] | 0.546 [0.527-0.555] | 6/6/6 |
| moving:10000:shadow | 14.069 [14.017-14.165] | 7.573 [7.527-7.770] | 7.525 [7.517-7.630] | 0.538 [0.533-0.547] | 0.535 [0.532-0.540] | 6/6/6 |
| moving:50000:shadow | 77.937 [77.225-78.855] | 42.220 [41.665-42.790] | 42.551 [41.655-42.782] | 0.542 [0.535-0.548] | 0.546 [0.535-0.552] | 6/6/6 |
| unique-moving:10000:shadow | 47.295 [46.325-47.695] | 43.805 [43.505-44.360] | 43.676 [43.390-44.000] | 0.926 [0.920-0.942] | 0.923 [0.918-0.938] | 6/6/6 |
| multi:10000 | 19.751 [19.553-19.815] | 17.176 [17.025-17.305] | 17.006 [16.850-17.518] | 0.870 [0.861-0.879] | 0.861 [0.856-0.876] | 6/6/6 |
| mixed:10000 | 13.846 [13.652-13.963] | 11.053 [10.990-11.105] | 11.025 [10.928-11.103] | 0.798 [0.793-0.805] | 0.796 [0.789-0.803] | 6/6/6 |
| mixed:50000 | 87.669 [86.078-88.445] | 71.173 [70.745-71.275] | 70.499 [69.967-71.060] | 0.812 [0.802-0.824] | 0.804 [0.794-0.819] | 6/6/6 |
| gltf:1 | 0.391 [0.368-0.412] | 0.341 [0.320-0.360] | 0.370 [0.347-0.397] | 0.872 [0.854-0.891] | 0.946 [0.930-0.964] | 24/24/24 |
| static:10000:read | 6.453 [6.380-6.570] | 3.531 [3.515-3.560] | 3.533 [3.482-3.613] | 0.547 [0.540-0.552] | 0.547 [0.537-0.558] | 6/6/6 |
| moving:10000:read | 7.382 [7.310-7.530] | 4.190 [4.080-4.293] | 4.244 [4.075-4.260] | 0.568 [0.557-0.576] | 0.575 [0.559-0.580] | 6/6/6 |
| moving:10000:readall | 7.546 [7.498-7.600] | 4.700 [4.470-5.020] | 4.994 [4.525-5.012] | 0.623 [0.592-0.666] | 0.662 [0.604-0.665] | 6/6/6 |
| static:10000:sort | 6.403 [6.353-6.418] | 3.472 [3.415-3.610] | 3.445 [3.315-3.545] | 0.542 [0.534-0.559] | 0.538 [0.519-0.549] | 6/6/6 |
| unique:10000:sort | 30.077 [29.880-30.475] | 25.853 [25.705-26.105] | 25.879 [25.800-26.627] | 0.860 [0.850-0.868] | 0.860 [0.852-0.879] | 6/6/6 |
| unique:10000:shadow+sort | 48.238 [47.985-48.350] | 45.069 [44.765-45.338] | 44.820 [44.395-45.040] | 0.934 [0.930-0.942] | 0.929 [0.922-0.936] | 6/6/6 |
| static:10000:own | 8.675 [8.620-9.080] | 8.363 [8.205-8.400] | 8.287 [8.190-8.418] | 0.964 [0.941-0.969] | 0.955 [0.930-0.964] | 6/6/6 |
| static:10000 | 6.392 [6.340-6.415] | 3.430 [3.285-3.563] | 3.414 [3.340-3.553] | 0.537 [0.524-0.549] | 0.534 [0.527-0.547] | 6/6/6 |
| static:50000 | 37.200 [36.585-37.380] | 16.583 [15.980-16.752] | 16.254 [15.718-17.108] | 0.446 [0.436-0.453] | 0.437 [0.428-0.456] | 6/6/6 |
| moving:10000 | 7.498 [7.335-7.645] | 3.439 [3.400-3.623] | 3.434 [3.270-3.632] | 0.459 [0.448-0.485] | 0.458 [0.435-0.476] | 6/6/6 |
| moving:50000 | 44.518 [44.202-44.885] | 20.401 [19.438-20.640] | 19.805 [19.312-20.815] | 0.458 [0.444-0.464] | 0.445 [0.437-0.463] | 6/6/6 |

geometric mean prev/r188, 15 scenes: 0.6656 [0.6630-0.6694]

geometric mean prev/r188, 14 scenes, without gltf: 0.6529 [0.6501-0.6566]

geometric mean trunk/r188, 15 scenes: 0.6644 [0.6614-0.6687]

geometric mean trunk/r188, 14 scenes, without gltf: 0.6479 [0.6447-0.6523]

frame (ms, median of page medians [min-max]); ratio to prev [95% bootstrap]

| scene | prev | r188 | trunk | r188/prev | trunk/prev | pages |
|---|---:|---:|---:|---|---|---|
| unique:10000 | 24.086 [23.725-24.438] | 29.422 [29.220-30.207] | 24.004 [23.733-24.670] | 1.222 [1.201-1.246] | 0.997 [0.979-1.017] | 6/6/6 |
| unique-moving:10000 | 24.305 [23.755-24.520] | 29.978 [29.705-30.280] | 24.299 [23.760-24.685] | 1.233 [1.218-1.259] | 1.000 [0.977-1.023] | 6/6/6 |
| unique-moving:50000 | 151.683 [150.650-152.710] | 165.157 [163.848-165.985] | 149.213 [148.465-153.245] | 1.089 [1.082-1.098] | 0.984 [0.979-1.000] | 6/6/6 |
| static:10000:shadow | 7.293 [7.200-7.525] | 13.200 [13.035-13.995] | 7.217 [7.185-7.280] | 1.810 [1.768-1.872] | 0.990 [0.968-0.999] | 6/6/6 |
| moving:10000:shadow | 7.685 [7.615-7.870] | 14.197 [14.090-14.300] | 7.637 [7.600-7.680] | 1.847 [1.816-1.867] | 0.994 [0.978-1.003] | 6/6/6 |
| moving:50000:shadow | 42.176 [41.735-42.870] | 78.015 [77.457-78.900] | 42.575 [41.670-42.915] | 1.850 [1.827-1.870] | 1.009 [0.990-1.020] | 6/6/6 |
| unique-moving:10000:shadow | 43.906 [43.648-44.210] | 47.430 [46.422-47.965] | 43.791 [43.585-44.065] | 1.080 [1.065-1.088] | 0.997 [0.992-1.004] | 6/6/6 |
| multi:10000 | 17.345 [17.170-17.435] | 19.887 [19.705-19.938] | 17.150 [17.015-17.675] | 1.147 [1.136-1.158] | 0.989 [0.981-1.007] | 6/6/6 |
| mixed:10000 | 5.900 [5.850-5.965] | 8.170 [8.075-8.395] | 5.938 [5.875-5.960] | 1.385 [1.370-1.408] | 1.006 [0.992-1.014] | 6/6/6 |
| mixed:50000 | 71.320 [70.720-71.495] | 87.990 [86.455-88.580] | 70.910 [70.435-71.400] | 1.234 [1.215-1.246] | 0.994 [0.987-1.005] | 6/6/6 |
| gltf:1 | 0.688 [0.625-1.255] | 0.728 [0.540-2.170] | 0.680 [0.575-2.120] | 1.058 [0.927-1.254] | 0.989 [0.884-1.136] | 24/24/24 |
| static:10000:read | 3.668 [3.655-3.695] | 6.548 [6.475-6.635] | 3.663 [3.615-3.755] | 1.785 [1.771-1.799] | 0.999 [0.984-1.020] | 6/6/6 |
| moving:10000:read | 4.310 [4.195-4.370] | 7.507 [7.440-7.630] | 4.360 [4.205-4.390] | 1.742 [1.716-1.772] | 1.012 [0.986-1.030] | 6/6/6 |
| moving:10000:readall | 4.632 [4.470-4.720] | 7.673 [7.620-7.745] | 4.698 [4.640-4.730] | 1.656 [1.626-1.697] | 1.014 [0.994-1.039] | 6/6/6 |
| static:10000:sort | 3.580 [3.525-3.720] | 6.502 [6.450-6.545] | 3.555 [3.415-3.650] | 1.816 [1.762-1.844] | 0.993 [0.943-1.014] | 6/6/6 |
| unique:10000:sort | 25.900 [25.765-26.157] | 30.211 [30.050-30.630] | 25.925 [25.835-26.715] | 1.166 [1.156-1.180] | 1.001 [0.992-1.023] | 6/6/6 |
| unique:10000:shadow+sort | 45.173 [44.873-45.440] | 48.402 [48.117-48.515] | 44.861 [44.495-45.182] | 1.072 [1.063-1.078] | 0.993 [0.985-1.003] | 6/6/6 |
| static:10000:own | 8.493 [8.355-8.545] | 8.760 [8.720-9.165] | 8.408 [8.350-8.555] | 1.031 [1.026-1.056] | 0.990 [0.982-1.003] | 6/6/6 |
| static:10000 | 3.535 [3.385-3.685] | 6.495 [6.425-6.545] | 3.517 [3.415-3.650] | 1.837 [1.792-1.882] | 0.995 [0.969-1.024] | 6/6/6 |
| static:50000 | 16.733 [16.135-16.920] | 37.247 [36.675-37.795] | 16.397 [15.895-17.225] | 2.226 [2.188-2.274] | 0.980 [0.962-1.021] | 6/6/6 |
| moving:10000 | 3.542 [3.500-3.715] | 7.585 [7.445-7.730] | 3.548 [3.405-3.735] | 2.141 [2.036-2.169] | 1.001 [0.938-1.032] | 6/6/6 |
| moving:50000 | 20.463 [19.550-20.740] | 44.612 [44.195-44.985] | 19.881 [19.480-21.060] | 2.180 [2.150-2.245] | 0.972 [0.958-1.027] | 6/6/6 |

geometric mean r188/prev, 15 scenes: 1.4991 [1.4834-1.5170]

geometric mean r188/prev, 14 scenes, without gltf: 1.5368 [1.5282-1.5433]

geometric mean trunk/prev, 15 scenes: 0.9931 [0.9843-1.0032]

geometric mean trunk/prev, 14 scenes, without gltf: 0.9934 [0.9873-0.9997]

Mixers

frame (ms, median of page medians [min-max]); ratio to prev [95% bootstrap]

| scene | prev | prev2 | trunk | r188 | prev2/prev | trunk/prev | r188/prev | pages |
|---|---:|---:|---:|---:|---|---|---|---|
| mixers:5000 | 4.040 [3.910-4.125] | 4.025 [3.845-4.185] | 4.060 [3.940-4.265] | 7.090 [6.770-7.570] | 0.996 [0.987-1.032] | 1.005 [0.993-1.040] | 1.755 [1.702-1.820] | 12/12/12/12 |
| mixers:5000:onekey | 4.783 [4.410-5.100] | 6.175 [6.030-6.340] | 4.912 [4.540-5.150] | 7.195 [6.640-7.530] | 1.291 [1.239-1.350] | 1.027 [0.980-1.078] | 1.504 [1.437-1.574] | 12/12/12/12 |
| mixers:5000:uncache | 4.385 [4.040-4.655] | 4.423 [4.335-4.625] | 4.350 [4.110-4.575] | 7.363 [6.760-7.620] | 1.009 [0.982-1.029] | 0.992 [0.964-1.005] | 1.679 [1.625-1.709] | 12/12/12/12 |
| bloom:1 | 0.145 [0.140-0.150] | 0.143 [0.140-0.150] | 0.145 [0.140-0.150] | 0.130 [0.125-0.135] | 0.983 [0.966-1.036] | 1.000 [0.983-1.036] | 0.897 [0.897-0.947] | 12/12/12/12 |
| gltf:1 | 0.775 [0.635-2.145] | 0.788 [0.620-2.120] | 0.723 [0.600-1.885] | 0.668 [0.540-0.880] | 1.016 [0.858-1.548] | 0.932 [0.851-1.123] | 0.861 [0.784-0.996] | 24/24/24/24 |
| mixers:500:proxy | 2.152 [2.120-2.200] | 2.145 [2.120-2.225] | 2.147 [2.115-2.200] | 5.370 [5.275-5.475] | 0.997 [0.987-1.008] | 0.998 [0.986-1.012] | 2.495 [2.472-2.520] | 12/12/12/12 |
| skin:50 | 2.120 [2.000-2.245] | 2.102 [1.925-2.255] | 2.098 [2.035-2.220] | 2.745 [2.720-2.775] | 0.992 [0.972-1.026] | 0.989 [0.968-1.012] | 1.295 [1.272-1.315] | 12/12/12/12 |

cpu (ms, median of page medians [min-max]); ratio to prev [95% bootstrap]

| scene | prev | prev2 | trunk | r188 | prev2/prev | trunk/prev | r188/prev | pages |
|---|---:|---:|---:|---:|---|---|---|---|
| mixers:5000 | 3.956 [3.825-4.045] | 3.971 [3.717-4.105] | 4.041 [3.875-4.680] | 6.986 [6.710-7.412] | 1.004 [0.987-1.022] | 1.021 [1.010-1.044] | 1.766 [1.712-1.818] | 12/12/12/12 |
| mixers:5000:onekey | 4.604 [4.317-5.055] | 6.085 [5.890-6.320] | 4.735 [4.447-4.988] | 7.115 [6.488-7.230] | 1.322 [1.258-1.366] | 1.029 [0.980-1.073] | 1.545 [1.460-1.594] | 12/12/12/12 |
| mixers:5000:uncache | 4.216 [3.965-4.615] | 4.235 [4.135-4.493] | 4.140 [4.048-4.395] | 7.264 [6.632-7.398] | 1.004 [0.981-1.018] | 0.982 [0.958-0.998] | 1.723 [1.652-1.745] | 12/12/12/12 |
| bloom:1 | 0.100 [0.100-0.105] | 0.100 [0.100-0.105] | 0.100 [0.095-0.102] | 0.070 [0.070-0.075] | 1.000 [0.964-1.000] | 1.000 [0.952-1.000] | 0.700 [0.675-0.700] | 12/12/12/12 |
| gltf:1 | 0.345 [0.330-0.458] | 0.344 [0.322-0.388] | 0.379 [0.355-0.445] | 0.393 [0.373-0.443] | 0.996 [0.971-1.018] | 1.098 [1.068-1.133] | 1.138 [1.114-1.162] | 24/24/24/24 |
| mixers:500:proxy | 2.108 [2.080-2.140] | 2.089 [2.080-2.170] | 2.101 [2.085-2.132] | 5.315 [5.240-5.400] | 0.991 [0.985-1.008] | 0.997 [0.991-1.011] | 2.522 [2.494-2.556] | 12/12/12/12 |
| skin:50 | 1.802 [1.727-1.882] | 1.805 [1.710-1.873] | 1.781 [1.743-1.865] | 2.670 [2.617-2.685] | 1.001 [0.960-1.027] | 0.988 [0.964-1.022] | 1.481 [1.449-1.504] | 12/12/12/12 |

app (ms, median of page medians [min-max]); ratio to prev [95% bootstrap]

| scene | prev | prev2 | trunk | r188 | prev2/prev | trunk/prev | r188/prev | pages |
|---|---:|---:|---:|---:|---|---|---|---|
| mixers:5000 | 1.705 [1.570-1.785] | 1.733 [1.495-1.795] | 1.784 [1.695-2.018] | 1.928 [1.850-2.040] | 1.016 [0.976-1.053] | 1.046 [1.012-1.083] | 1.130 [1.097-1.196] | 12/12/12/12 |
| mixers:5000:onekey | 2.341 [2.055-2.698] | 3.778 [3.565-3.938] | 2.463 [2.250-2.662] | 2.009 [1.908-2.053] | 1.613 [1.491-1.719] | 1.052 [0.973-1.140] | 0.858 [0.792-0.915] | 12/12/12/12 |
| mixers:5000:uncache | 1.927 [1.710-2.045] | 1.929 [1.827-2.075] | 1.833 [1.743-1.975] | 1.964 [1.890-2.112] | 1.001 [0.977-1.042] | 0.951 [0.928-1.001] | 1.019 [0.997-1.060] | 12/12/12/12 |
| bloom:1 | 0.005 [0.000-0.005] | 0.005 [0.000-0.005] | 0.004 [0.000-0.005] | 0.005 [0.005-0.005] | 1.000 [0.750-1.000] | 0.750 [0.000-1.000] | 1.000 [1.000-1.000] | 12/12/12/12 |
| gltf:1 | 0.005 [0.005-0.010] | 0.005 [0.005-0.010] | 0.005 [0.005-0.010] | 0.015 [0.015-0.020] | 1.000 [1.000-1.000] | 1.000 [1.000-1.000] | 3.000 [3.000-4.000] | 24/24/24/24 |
| mixers:500:proxy | 1.871 [1.845-1.892] | 1.856 [1.842-1.935] | 1.870 [1.855-1.900] | 4.893 [4.815-4.980] | 0.992 [0.987-1.008] | 0.999 [0.992-1.012] | 2.615 [2.583-2.639] | 12/12/12/12 |
| skin:50 | 0.730 [0.723-0.735] | 0.730 [0.720-0.735] | 0.735 [0.727-0.740] | 1.615 [1.570-1.630] | 1.000 [0.993-1.000] | 1.007 [1.000-1.007] | 2.212 [2.185-2.224] | 12/12/12/12 |

24 new pairs, five builds

frame (ms, median of page medians [min-max]); ratio to r188 [95% bootstrap]

| scene | r188 | r187 | rel9 | rel8 | our188 | r187/r188 | rel9/r188 | rel8/r188 | our188/r188 | pages |
|---|---:|---:|---:|---:|---:|---|---|---|---|---|
| mixers:5000 | 7.165 [6.605-7.315] | 6.985 [6.425-7.245] | 4.035 [3.880-4.240] | 4.038 [3.880-4.175] | 4.030 [3.895-4.160] | 0.975 [0.942-0.994] | 0.563 [0.558-0.569] | 0.564 [0.560-0.571] | 0.562 [0.558-0.569] | 24/24/24/24/24 |
| mixers:5000:onekey | 7.113 [6.645-7.315] | 7.060 [6.330-7.310] | 4.795 [4.640-4.905] | 4.738 [4.345-4.985] | 4.748 [4.395-4.915] | 0.993 [0.972-1.008] | 0.674 [0.669-0.683] | 0.666 [0.656-0.676] | 0.667 [0.660-0.676] | 24/24/24/24/24 |
| gltf:1 | 0.667 [0.575-1.600] | 0.730 [0.620-1.970] | 0.688 [0.520-2.135] | 0.817 [0.635-2.255] | 0.730 [0.530-1.795] | 1.094 [0.967-1.224] | 1.030 [0.901-1.095] | 1.225 [1.052-1.352] | 1.094 [0.963-1.237] | 24/24/24/24/24 |

cpu (ms, median of page medians [min-max]); ratio to r188 [95% bootstrap]

| scene | r188 | r187 | rel9 | rel8 | our188 | r187/r188 | rel9/r188 | rel8/r188 | our188/r188 | pages |
|---|---:|---:|---:|---:|---:|---|---|---|---|---|
| mixers:5000 | 7.065 [6.495-7.192] | 6.886 [6.330-7.155] | 3.960 [3.830-4.087] | 3.936 [3.750-4.022] | 3.961 [3.770-4.058] | 0.975 [0.943-0.992] | 0.561 [0.556-0.566] | 0.557 [0.552-0.563] | 0.561 [0.554-0.568] | 24/24/24/24/24 |
| mixers:5000:onekey | 7.019 [6.525-7.260] | 6.977 [6.225-7.230] | 4.714 [4.590-4.825] | 4.665 [4.323-4.800] | 4.678 [4.285-5.060] | 0.994 [0.976-1.008] | 0.672 [0.665-0.679] | 0.665 [0.649-0.672] | 0.666 [0.655-0.676] | 24/24/24/24/24 |
| gltf:1 | 0.385 [0.365-0.412] | 0.375 [0.365-0.405] | 0.365 [0.348-0.390] | 0.335 [0.325-0.375] | 0.369 [0.350-0.383] | 0.974 [0.961-0.993] | 0.948 [0.932-0.970] | 0.870 [0.859-0.891] | 0.958 [0.935-0.977] | 24/24/24/24/24 |

app (ms, median of page medians [min-max]); ratio to r188 [95% bootstrap]

| scene | r188 | r187 | rel9 | rel8 | our188 | r187/r188 | rel9/r188 | rel8/r188 | our188/r188 | pages |
|---|---:|---:|---:|---:|---:|---|---|---|---|---|
| mixers:5000 | 1.954 [1.880-2.027] | 1.887 [1.727-1.960] | 1.744 [1.640-1.835] | 1.705 [1.570-1.785] | 1.756 [1.620-1.855] | 0.966 [0.949-0.983] | 0.893 [0.881-0.913] | 0.873 [0.860-0.884] | 0.899 [0.882-0.910] | 24/24/24/24/24 |
| mixers:5000:onekey | 1.998 [1.785-2.053] | 1.940 [1.755-2.033] | 2.473 [2.270-2.555] | 2.405 [2.095-2.575] | 2.421 [2.065-2.550] | 0.971 [0.952-0.985] | 1.238 [1.224-1.251] | 1.204 [1.172-1.227] | 1.212 [1.181-1.237] | 24/24/24/24/24 |
| gltf:1 | 0.015 [0.015-0.020] | 0.015 [0.015-0.020] | 0.005 [0.005-0.010] | 0.005 [0.005-0.010] | 0.005 [0.005-0.005] | 1.000 [1.000-1.000] | 0.333 [0.333-0.333] | 0.333 [0.333-0.333] | 0.333 [0.333-0.333] | 24/24/24/24/24 |

Release 9

frame (ms, median of page medians [min-max]); ratio to our188 [95% bootstrap]

| scene | our188 | rel9 | rel9/our188 | pages |
|---|---:|---:|---|---|
| static:10000 | 3.575 [3.505-3.720] | 3.520 [3.380-3.765] | 0.985 [0.950-1.015] | 12/12 |
| moving:10000 | 3.530 [3.405-3.800] | 3.545 [3.385-3.680] | 1.004 [0.959-1.040] | 12/12 |
| unique:10000 | 23.845 [23.700-24.610] | 23.920 [23.735-25.248] | 1.003 [0.992-1.029] | 12/12 |
| mixed:10000 | 5.950 [5.805-6.005] | 5.923 [5.850-6.020] | 0.995 [0.988-1.004] | 12/12 |
| moving:10000:shadow | 7.640 [7.495-7.705] | 7.668 [7.595-8.075] | 1.004 [0.995-1.023] | 12/12 |
| unique-moving:10000:shadow | 43.806 [43.453-44.865] | 43.716 [43.407-44.105] | 0.998 [0.994-1.004] | 12/12 |
| unique:10000:shadow+sort | 44.803 [44.390-45.630] | 45.031 [44.505-45.680] | 1.005 [0.997-1.011] | 12/12 |
| lod:10000 | 5.662 [5.545-5.780] | 5.680 [5.570-5.755] | 1.003 [0.993-1.012] | 12/12 |
| skin:50 | 2.135 [2.035-2.225] | 2.120 [2.065-2.215] | 0.993 [0.972-1.013] | 12/12 |
| static:10000:own | 8.402 [8.275-8.525] | 8.400 [8.195-8.635] | 1.000 [0.992-1.016] | 12/12 |

geometric mean rel9/our188, 8 scenes: 0.9981 [0.9902-1.0057]

cpu (ms, median of page medians [min-max]); ratio to our188 [95% bootstrap]

| scene | our188 | rel9 | rel9/our188 | pages |
|---|---:|---:|---|---|
| static:10000 | 3.465 [3.385-3.615] | 3.415 [3.273-3.650] | 0.986 [0.952-1.018] | 12/12 |
| moving:10000 | 3.403 [3.275-3.670] | 3.434 [3.272-3.580] | 1.009 [0.959-1.040] | 12/12 |
| unique:10000 | 23.631 [23.505-24.300] | 23.719 [23.355-25.035] | 1.004 [0.992-1.025] | 12/12 |
| mixed:10000 | 10.991 [10.915-11.135] | 10.984 [10.825-11.105] | 0.999 [0.992-1.004] | 12/12 |
| moving:10000:shadow | 7.542 [7.390-7.610] | 7.581 [7.530-7.958] | 1.005 [0.999-1.025] | 12/12 |
| unique-moving:10000:shadow | 43.715 [43.335-44.815] | 43.683 [43.410-44.002] | 0.999 [0.994-1.005] | 12/12 |
| unique:10000:shadow+sort | 44.785 [44.395-45.680] | 44.970 [44.480-45.613] | 1.004 [0.994-1.009] | 12/12 |
| lod:10000 | 8.612 [8.507-8.775] | 8.522 [8.422-8.670] | 0.990 [0.979-0.999] | 12/12 |
| skin:50 | 1.830 [1.740-1.863] | 1.830 [1.777-1.972] | 1.000 [0.985-1.026] | 12/12 |
| static:10000:own | 8.263 [8.135-8.428] | 8.285 [8.065-8.575] | 1.003 [0.992-1.022] | 12/12 |

geometric mean rel9/our188, 8 scenes: 0.9989 [0.9905-1.0062]

## Release 10 (integ/r10 c5f1f0b6) against release 9 (97e4f30), Chrome

2026-12-24, 24 quiet pages a side, muted; rules before the run in `r188-data/c5f1f0b69-plan.txt`, rows in `c5f1f0b69{,-gltf,-bind,-bind-again}.jsonl`. **No scene is slower.** Frame, release 10 / release 9:
mixers:5000 0.988 [0.972-0.998], mixers:5000:uncache 0.999 [0.985-1.015], skin:50 0.999 [0.967-1.018], bloom:1 1.000 [0.966-1.036], morph:2000 (new, 2,000 horses) 0.998 [0.986-1.020],
static:10000 0.993 [0.968-1.014], static:10000:shadow 0.993 [0.987-1.001]; mean of these 0.996 [0.988-1.005]. gltf:1 is noise as ever: 1.05 [0.93-1.17] over 48 pages a side, its CPU time 1.000 [0.997-1.021].

Binding 1,000 actions of three tracks (`bind.mjs`): create, play, first update and stop, ms, code hot:

| | stock r188 | release 9 | release 10 | 10 / 9 | 10 / 9, 24 new rounds | 10 / stock |
|---|---:|---:|---:|---|---|---|
| 1,000 mixers | 2.44 | 6.00 | 6.06 | 1.007 [1.000-1.014] | 1.012 [1.002-1.022] | 2.43 |
| one mixer, 1,000 roots | 2.01 | 5.22 | 5.21 | 1.000 [0.992-1.007] | 1.011 [1.003-1.019] | 2.49 |
| one mixer, 1,000 clips on one object | 0.64 | 3.90 | 3.93 | 1.008 [1.001-1.015] | 1.000 [0.995-1.007] | 6.11 |

- The new code costs at most 1 % here, 0.05 ms in 1,000 actions. The suspect by the rule (clips) was not confirmed; the other two lean the same way in the second round (z 2.0 and 2.1).
- Where it shows is making the apply table again in a big mixer: stopping or starting one action and updating, with 1,000 roots (3,000 bindings), 0.150 against 0.141 ms, +6 % (both rounds, z 4.3): the look
  for holes, 3 ns a binding. Stock takes 0.184.
- **Not new, but not written down before: setting actions up is dearer in ours than in stock**, 3 to 4 microseconds an action. Most of it is the first update, which builds the tables (1.6 to 3.4 ms against 0.2), and in the
  first two shapes stop (0.97 against 0.10). Afterwards one action swapped and an update take 0.71 to 0.88 of stock's time.
