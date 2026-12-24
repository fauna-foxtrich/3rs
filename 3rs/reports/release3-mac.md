# Release 3 on the Mac, whole frame, against r187

2026-12-23, 20:49 to 21:24. Release 3 is trunk bd666a7, beside pristine r187 (7e89746). M1 Max, Chrome 159.0.8154.113, Metal, muted, one page
per browser process, builds interleaved, 6 fresh pages a side. r188 was not measured again (release2-mac.md: r187 and r188 are within 2%).

**Whole frame, geometric mean of the 15 scenes: 0.662 of r187 [0.648-0.686], 1.51 times as fast. Release 2 was 0.664 [0.658-0.676]: no change.**

- 14 scenes are faster than r187. gltf (0.7 ms a frame, pages from 0.57 to 1.67 ms) is undecided on the frame, 1.024 [0.742-1.722]; its CPU is
  0.892 [0.859-0.924]. It makes the interval of the mean wide. Without it: release 3 0.642 [0.639-0.646], release 2 0.652 [0.646-0.655].
- **An app that reads every mesh's `matrixWorld` once saves 14% of r187's frame instead of 45 to 55%** (F1 in ecosystem.md). These are the numbers before
  fix/held-matrix; submit takes 0 of 10,000 draws there, in every page:

| scene, outside the mean | r187 ms | release 3 ms | release 3 / r187 | the same scene unread |
|---|---:|---:|---|---|
| static:10000:read | 6.577 | 5.662 | 0.861 [0.852-0.879] | 0.556 |
| moving:10000:read | 7.505 | 6.457 | 0.860 [0.855-0.864] | 0.454 |

## Tables

frame (ms, median of page medians [min-max]); ratio to r187 [95% bootstrap]

| scene | r187 | trunk | trunk/r187 | pages |
|---|---:|---:|---|---|
| static:10000 | 6.520 [6.440-6.560] | 3.625 [3.560-3.715] | 0.556 [0.547-0.567] | 6/6 |
| static:50000 | 37.220 [36.860-38.160] | 16.513 [15.510-17.455] | 0.444 [0.422-0.461] | 6/6 |
| moving:10000 | 7.507 [7.465-7.675] | 3.410 [3.395-3.715] | 0.454 [0.449-0.484] | 6/6 |
| moving:50000 | 44.690 [44.455-44.822] | 20.127 [19.760-20.580] | 0.450 [0.443-0.457] | 6/6 |
| unique:10000 | 29.662 [29.525-29.850] | 23.855 [23.685-24.542] | 0.804 [0.799-0.824] | 6/6 |
| unique-moving:10000 | 30.250 [30.080-30.420] | 24.175 [23.815-24.330] | 0.799 [0.788-0.805] | 6/6 |
| unique-moving:50000 | 166.895 [166.120-167.090] | 151.165 [150.750-155.305] | 0.906 [0.903-0.919] | 6/6 |
| static:10000:shadow | 13.118 [13.005-13.175] | 7.325 [7.280-7.355] | 0.558 [0.556-0.564] | 6/6 |
| moving:10000:shadow | 14.163 [14.095-14.260] | 7.765 [7.685-7.940] | 0.548 [0.541-0.555] | 6/6 |
| moving:50000:shadow | 77.679 [77.345-84.515] | 42.713 [42.575-42.905] | 0.550 [0.524-0.553] | 6/6 |
| unique-moving:10000:shadow | 49.544 [49.300-50.175] | 43.996 [43.702-45.245] | 0.888 [0.881-0.903] | 6/6 |
| multi:10000 | 20.000 [19.725-20.295] | 17.400 [17.035-17.685] | 0.870 [0.851-0.891] | 6/6 |
| mixed:10000 | 8.802 [8.070-8.935] | 5.983 [5.970-6.065] | 0.680 [0.674-0.716] | 6/6 |
| mixed:50000 | 92.268 [91.755-94.155] | 71.660 [70.965-71.930] | 0.777 [0.766-0.780] | 6/6 |
| gltf:1 | 0.743 [0.575-0.905] | 0.760 [0.600-1.665] | 1.024 [0.742-1.722] | 6/6 |
| static:10000:read | 6.577 [6.495-6.605] | 5.662 [5.605-5.810] | 0.861 [0.852-0.879] | 6/6 |
| moving:10000:read | 7.505 [7.490-7.565] | 6.457 [6.420-6.500] | 0.860 [0.855-0.864] | 6/6 |

geometric mean trunk/r187, 15 scenes: 0.6622 [0.6482-0.6859]

cpu (ms, median of page medians [min-max]); ratio to r187 [95% bootstrap]

| scene | r187 | trunk | trunk/r187 | pages |
|---|---:|---:|---|---|
| static:10000 | 6.421 [6.365-6.445] | 3.511 [3.450-3.605] | 0.547 [0.539-0.559] | 6/6 |
| static:50000 | 37.150 [36.705-37.935] | 16.388 [15.345-17.330] | 0.441 [0.419-0.458] | 6/6 |
| moving:10000 | 7.385 [7.320-7.582] | 3.281 [3.255-3.615] | 0.444 [0.437-0.479] | 6/6 |
| moving:50000 | 44.436 [44.170-44.665] | 20.066 [19.680-20.340] | 0.452 [0.443-0.457] | 6/6 |
| unique:10000 | 29.495 [29.360-29.665] | 23.709 [23.550-24.345] | 0.804 [0.798-0.822] | 6/6 |
| unique-moving:10000 | 30.092 [29.917-30.275] | 24.036 [23.630-24.190] | 0.799 [0.787-0.804] | 6/6 |
| unique-moving:50000 | 166.423 [165.305-167.097] | 150.940 [150.810-154.770] | 0.907 [0.904-0.921] | 6/6 |
| static:10000:shadow | 12.987 [12.900-13.080] | 7.346 [7.185-7.535] | 0.566 [0.554-0.578] | 6/6 |
| moving:10000:shadow | 14.059 [13.950-14.170] | 7.898 [7.640-8.058] | 0.562 [0.544-0.569] | 6/6 |
| moving:50000:shadow | 77.585 [77.275-78.590] | 44.081 [42.822-44.340] | 0.568 [0.549-0.572] | 6/6 |
| unique-moving:10000:shadow | 49.235 [49.045-49.380] | 43.890 [43.680-45.643] | 0.891 [0.886-0.911] | 6/6 |
| multi:10000 | 19.844 [19.575-20.148] | 17.221 [16.865-17.530] | 0.868 [0.850-0.890] | 6/6 |
| mixed:10000 | 14.913 [13.740-15.098] | 11.092 [11.015-11.105] | 0.744 [0.734-0.784] | 6/6 |
| mixed:50000 | 92.151 [91.617-93.817] | 71.554 [70.600-71.847] | 0.776 [0.766-0.781] | 6/6 |
| gltf:1 | 0.381 [0.375-0.390] | 0.340 [0.325-0.353] | 0.892 [0.859-0.924] | 6/6 |
| static:10000:read | 6.466 [6.400-6.485] | 5.550 [5.505-5.685] | 0.858 [0.853-0.877] | 6/6 |
| moving:10000:read | 7.392 [7.370-7.435] | 6.337 [6.295-6.405] | 0.857 [0.853-0.863] | 6/6 |

geometric mean trunk/r187, 15 scenes: 0.6614 [0.6572-0.6661]

204 pages, Chrome/159.0.8154.113, faunas-mbp.lan, Spotlight at most 12.3% CPU, load at most 5.7

"trunk" is release 3. Our kernels ran in every page (`3rs/bench-fresh/ran.mjs`, from the counters of the timed frames).
Command: `BASES=r187 bash 3rs/bench-fresh/baseline.sh bd666a7`. Rows: `r188-data/bd666a7d1.jsonl`.

## The 3% in shared-material scenes since S7

release2-mac.md had these scenes 1.026 [1.011-1.040] slower on the frame than S7 (8ca6c19), CPU 1.032 [1.018-1.047]. It is two things. Percent
against the named build, standard error in brackets, pages with a busy Mac (Spotlight 20% or load 8 and over) dropped; "warm" is CPU in frames 60 to 120,
"late" CPU in frames 120 to 180, "frame" the frame time after frame 185.

**1. A slower warm-up in shadow scenes: found, and fixed on fix/shared-3pc.** It came with 54e5902, the merge of integ/set2 (S7c), in `src/wasm/shadow.js`.

| static:10000:shadow | pairs | warm | late | frame |
|---|---:|---:|---:|---:|
| set2 54e5902 / the merge before it, d6b29ae, first job | 4 | +4.2 | -0.1 | -0.2 |
| the same step repeated, new pages | 33 | +4.4 (0.5) | +1.2 (0.4) | +0.7 (0.4) |

`cont()` draws all shadow casters of a run in one loop, in one call per walk, so once a frame. V8 first gives such a function only an on-stack-replaced version of the
loop. That version has never seen the code after the loop and is thrown out there, in every frame (`--trace-deopt`: "insufficient type feedback", at
`shadowStats.fast += fast`), until the function's own optimized code arrives. A page either has that code early or runs about 5% slower for a while:

| shadow scenes, all quiet pages of jobs 2, 4, 5 and 6 | pages still slow at frame 60 | until frame |
|---|---:|---|
| before S7c (S7 to d6b29ae) | 1 of 109 | 110 |
| with S7c (54e5902, release 2, release 3) | 51 of 73 | 80 to 150 |
| with the fix | 0 of 31 | |

S7c added a hand-over to stock's walk inside the loop. That the longer function waits longer fits how V8 decides, but is inferred, not tested alone.
The fix calls `cont()` in pieces of 256 rows, eight lines; its own optimized code was there before frame 10 in all three traced pages.

| fix / release 3 code | pairs | warm | late | frame |
|---|---:|---:|---:|---:|
| static:10000:shadow | 22 | -3.6 (0.7) | +0.2 (0.5) | +0.5 (0.5) |
| moving:10000:shadow | 8 | -2.8 (0.7) | +0.4 (1.0) | +1.1 (0.7) |

So the fix is worth about 0.25 ms a frame in the first second or two, and nothing afterwards: **the 15-scene frame number will not move.**

**2. A steady 1 to 1.5% in the shadow scenes: real, cause not found.** Both scenes with the fix, against S7: warm +1.4 (0.4), late +1.5 (0.4), frame +1.1 (0.4),
31 pairs. It is there at the first point measured after S7, 6622479 (frame +2.4 (0.4), 8 pairs), so it came between the S7 merge and that afternoon's merges. The points after it read
+1.1 to +2.9 with errors of 0.4 to 1.0: too close together to place it. That needs some 60 pairs for each merge, about 40 minutes of Mac for a step.
static:10000 without shadows shows nothing certain against S7 (+1.4 (1.6)). static:50000 was too noisy to use (1.5% error at 8 pairs), and moving:50000
was not looked at again, so the 4.4% and 3.3% of release 2's table are neither confirmed nor explained.

Rows and the plan written before each job: `r188-data/shared3-*`. Job 1 was the test of integ/r3 ca76f11: it did not have the loss back.
