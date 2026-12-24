# Release 2 on the Mac, whole frame, against r187 and r188

2026-12-23, 19:25 to 20:15. Release 2 is integ/ports 9e3b1e2. Pristine r187 (7e89746) and r188 (upstream tag) beside it.
M1 Max, Chrome 159.0.8154.113, Metal, muted, one page per browser process, builds interleaved, 6 fresh pages a side, 15 scenes.

**Whole frame, geometric mean of 15 scenes: 0.664 of r187 [0.658-0.676] and 0.676 of r188 [0.668-0.687]**, so 1.51 and 1.48 times as fast.
**No scene is slower than r187 or r188.** One is undecided: gltf against r188, see below.

## Whole frame (rAF to rAF), median of page medians [min-max]; ratios [95% bootstrap]

| scene | r187 ms | r188 ms | release 2 ms | release 2 / r187 | release 2 / r188 | r188 / r187 |
|---|---:|---:|---:|---|---|---|
| static:10000 | 6.507 [6.425-6.560] | 6.500 [6.430-6.560] | 3.552 [3.505-3.660] | 0.546 [0.537-0.563] | 0.547 [0.539-0.561] | 0.999 [0.989-1.012] |
| static:50000 | 36.925 [36.735-37.550] | 37.049 [36.580-37.540] | 16.727 [15.610-17.395] | 0.453 [0.434-0.470] | 0.451 [0.431-0.468] | 1.003 [0.994-1.013] |
| moving:10000 | 7.442 [7.425-7.520] | 7.490 [7.440-7.585] | 3.528 [3.395-3.585] | 0.474 [0.463-0.480] | 0.471 [0.460-0.477] | 1.006 [1.000-1.014] |
| moving:50000 | 44.563 [44.110-46.248] | 44.403 [44.235-45.655] | 20.439 [20.030-20.745] | 0.459 [0.447-0.464] | 0.460 [0.452-0.466] | 0.996 [0.972-1.014] |
| unique:10000 | 29.816 [29.630-30.227] | 29.390 [29.260-30.090] | 25.028 [24.300-25.285] | 0.839 [0.823-0.849] | 0.852 [0.834-0.861] | 0.986 [0.977-1.000] |
| unique-moving:10000 | 30.290 [30.097-30.540] | 30.052 [29.785-30.150] | 24.927 [24.700-25.570] | 0.823 [0.815-0.844] | 0.829 [0.824-0.851] | 0.992 [0.984-0.997] |
| unique-moving:50000 | 167.442 [166.500-168.060] | 165.833 [165.235-167.655] | 149.498 [149.010-150.060] | 0.893 [0.889-0.898] | 0.901 [0.895-0.905] | 0.990 [0.987-0.999] |
| static:10000:shadow | 13.037 [12.985-13.110] | 13.120 [12.985-14.115] | 7.370 [7.270-7.515] | 0.565 [0.560-0.575] | 0.562 [0.523-0.574] | 1.006 [0.997-1.081] |
| moving:10000:shadow | 14.133 [14.030-14.210] | 14.170 [14.110-14.220] | 7.802 [7.635-8.020] | 0.552 [0.539-0.561] | 0.551 [0.538-0.560] | 1.003 [0.995-1.008] |
| moving:50000:shadow | 78.382 [77.222-82.295] | 78.065 [77.105-78.525] | 42.846 [42.455-43.730] | 0.547 [0.530-0.556] | 0.549 [0.543-0.558] | 0.996 [0.966-1.009] |
| unique-moving:10000:shadow | 48.905 [48.785-49.705] | 46.975 [46.730-47.703] | 43.905 [43.445-44.415] | 0.898 [0.884-0.904] | 0.935 [0.923-0.942] | 0.961 [0.946-0.972] |
| multi:10000 | 19.917 [19.567-19.990] | 20.160 [20.020-20.920] | 17.407 [17.035-17.805] | 0.874 [0.858-0.895] | 0.863 [0.834-0.881] | 1.012 [1.005-1.044] |
| mixed:10000 | 8.218 [8.110-8.750] | 8.168 [8.005-8.200] | 6.000 [5.975-6.160] | 0.730 [0.687-0.745] | 0.735 [0.731-0.749] | 0.994 [0.935-1.006] |
| mixed:50000 | 91.480 [91.310-92.415] | 87.165 [86.125-87.880] | 71.190 [69.820-71.895] | 0.778 [0.763-0.785] | 0.817 [0.798-0.828] | 0.953 [0.943-0.960] |
| gltf:1 | 0.795 [0.635-0.895] | 0.678 [0.555-0.840] | 0.675 [0.625-0.880] | 0.849 [0.774-1.114] | 0.996 [0.865-1.285] | 0.852 [0.741-1.037] |

Geometric means: release 2 / r187 0.664 [0.658-0.676]; release 2 / r188 0.676 [0.668-0.687]; r188 / r187 0.983 [0.972-0.997].

- **gltf:1** is a frame of 0.7 ms with a wide spread. Its frame ratio decides nothing; its CPU ratio (0.893, 0.875) is steady. Without it, 14 scenes:
  0.652 of r187, 0.657 of r188.
- **r188 is itself faster than r187** on mixed:50000 (0.953) and unique-moving:10000:shadow (0.961), so our lead over r188 is smaller there.

## What changed since this morning's 0.704

That number is render() CPU, not whole frame, from another driver that loaded all builds in one page (render-s7.md, S7 8ca6c19). The same
measure now: **0.670 [0.665-0.673]** of r187, 0.674 [0.668-0.678] of r188. Mutate + render() CPU:

| scene | release 2 / r187 | release 2 / r188 | S7, this morning, / r187 |
|---|---|---|---:|
| static:10000 | 0.537 [0.528-0.552] | 0.537 [0.530-0.552] | 0.537 |
| static:50000 | 0.452 [0.430-0.464] | 0.450 [0.428-0.464] | 0.437 |
| moving:10000 | 0.466 [0.452-0.472] | 0.460 [0.447-0.468] | 0.469 |
| moving:50000 | 0.462 [0.449-0.466] | 0.465 [0.454-0.468] | 0.439 |
| unique:10000 | 0.827 [0.811-0.837] | 0.839 [0.820-0.850] | 0.999 |
| unique-moving:10000 | 0.822 [0.815-0.845] | 0.828 [0.822-0.851] | 1.009 |
| unique-moving:50000 | 0.893 [0.888-0.898] | 0.904 [0.895-0.908] | 0.996 |
| static:10000:shadow | 0.569 [0.564-0.586] | 0.564 [0.526-0.583] | 0.547 |
| moving:10000:shadow | 0.557 [0.544-0.571] | 0.557 [0.542-0.571] | 0.535 |
| moving:50000:shadow | 0.561 [0.550-0.570] | 0.563 [0.557-0.572] | 0.558 |
| unique-moving:10000:shadow | 0.898 [0.886-0.903] | 0.936 [0.924-0.942] | 0.980 |
| multi:10000 | 0.872 [0.856-0.893] | 0.863 [0.819-0.880] | 0.877 |
| mixed:10000 | 0.794 [0.743-0.810] | 0.807 [0.800-0.821] | 0.891 |
| mixed:50000 | 0.777 [0.761-0.785] | 0.816 [0.796-0.827] | 0.862 |
| gltf:1 | 0.893 [0.874-0.912] | 0.875 [0.842-0.908] | 0.994 |

- **Better:** scenes where every mesh has its own material, at parity this morning (1.00), now 0.82 to 0.90; mixed 0.86-0.89 to 0.78-0.79; gltf 0.99 to 0.89.
- **Worse, by about 3%: scenes with one shared material.** The table hinted at it, so S7 and release 2 were run against each other in this harness, 6 pages:

| scene | S7 8ca6c19, frame ms | release 2, frame ms | frame | CPU |
|---|---:|---:|---|---|
| static:10000:shadow | 7.255 | 7.395 | 1.019 [1.002-1.035] | 1.040 [1.017-1.063] |
| moving:10000:shadow | 7.700 | 7.775 | 1.010 [0.994-1.030] | 1.015 [1.003-1.043] |
| static:50000 | 15.942 | 16.637 | 1.044 [1.015-1.080] | 1.043 [1.014-1.074] |
| moving:50000 | 19.631 | 20.285 | 1.033 [0.987-1.064] | 1.032 [0.987-1.062] |
| geometric mean | | | 1.026 [1.011-1.040] | 1.032 [1.018-1.047] |

  Which commit between the two costs it is not known. These scenes are still at 0.45 to 0.57 of r187.

## Did our kernels run?

Yes, in every scene; `3rs/bench-fresh/ran.mjs` asserts it from the counters of the timed frames. The pages wrap nothing of three's, so no
`__3rsObserver` mark is needed. matrix and cull handled every scene. Shadow replayed all but one or two draws in the shared-material shadow scenes and
multi. submit replayed the shared-material scenes; it declined every draw of unique-moving:50000, in all pages (at 10,000 it takes all but 41 to 74), and about 60% in `mixed`.
Draw counts are the same for all three builds, except in the first mixed:50000 run, below.

## How far to trust it

- **mixed:50000 was run again.** Its camera moves with the frame number, and the time cap stopped the slower builds at another view: 62,501 draws
  against about 55,000 for ours, which flattered us. The harness now gives every build the same frames of that scene (61,947 draws each). The tables
  use the second run. It changed 0.774 to 0.778, and the mean by nothing visible.
- **Spotlight** was active before 8 of the 270 pages, mostly one round of multi and mixed (up to 168% CPU). Without the
  rounds it touched: 0.663 and 0.674.
- One machine, one browser, one evening. moving:50000, unique-moving:50000 and the like are capped by time, so they have fewer frames per page (13 at least).

## Rows

`3rs/reports/r188-data/`: `9e3b1e2e2.jsonl` (270 pages; "trunk" is release 2), `mixed50-9e3b1e2e2.jsonl` (replaces its mixed:50000 rows),
`since-s7-9e3b1e2e2.jsonl` (S7 against release 2). Command: `bash 3rs/bench-fresh/baseline.sh 9e3b1e2`.
