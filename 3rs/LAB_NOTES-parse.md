# LAB NOTES: parse (finishing round)

- 2026-12-19 21:00 start finishing round from 620ee8d. Merged trunk 8a7f8c0 (conflict only in 3rs/build.sh: took trunk's, added parse).
- 21:05 parse.rs + parse_pow5.rs moved into 3rs/kernel as feature `parse` (window 4, 0x170000..0x1b0000); 3rs/kernel-addons removed.
  Fusion notes applied: per-function `#[target_feature(enable="simd128")]` dropped (crate-wide), local sqrt -> crate::exact::sqrt.
  Output examples/jsm/wasm/parse.wasm.js (build.sh `module` got an optional output dir). Module imports only `memory`.
  Memory decision: own memory, not the shared one (addons resolve `three` to the build, so they cannot reach slab without a new export; and wasm memory never shrinks). Recorded for the report.
- 21:15 binary STL chunked through a small reused scratch (kernel fn unchanged). Cold 1M plain binary, POLICY=0: unchunked 80 ms vs stock 42; chunk 2^14 49; 2^10..2^13 tie with or beat stock (noise: stock 40..85 ms on a shared box). Chose 2^11.
- 21:25 cold ladder, hearth Chrome, POLICY=0 (kernel forced), median of 5 fresh processes each side:
```
stl binary 1000 tris: stock 1.7 ms, kernel 1.4 ms, x1.21
stl binary 3000 tris: stock 1.9 ms, kernel 1.5 ms, x1.27
stl binary 10000 tris: stock 2.7 ms, kernel 2.4 ms, x1.12
stl binary 30000 tris: stock 4.8 ms, kernel 3.6 ms, x1.33
stl binary 100000 tris: stock 6.9 ms, kernel 6.8 ms, x1.01
stl binary 1000000 tris: stock 42.9 ms, kernel 41.0 ms, x1.05
stl binaryColor 1000 tris: stock 2.2 ms, kernel 1.6 ms, x1.38
stl binaryColor 3000 tris: stock 2.7 ms, kernel 2.0 ms, x1.35
stl binaryColor 10000 tris: stock 8.2 ms, kernel 2.1 ms, x3.90
stl binaryColor 30000 tris: stock 14.4 ms, kernel 3.5 ms, x4.11
stl binaryColor 100000 tris: stock 42.0 ms, kernel 7.7 ms, x5.45
stl binaryColor 1000000 tris: stock 315.3 ms, kernel 70.8 ms, x4.45
stl ascii 1000 tris: stock 4.6 ms, kernel 4.0 ms, x1.15
stl ascii 3000 tris: stock 7.7 ms, kernel 7.3 ms, x1.05
stl ascii 10000 tris: stock 27.7 ms, kernel 15.0 ms, x1.85
stl ascii 30000 tris: stock 69.4 ms, kernel 36.3 ms, x1.91
stl ascii 100000 tris: stock 211.2 ms, kernel 122.3 ms, x1.73
stl ascii 1000000 tris: stock 2490.8 ms, kernel 1180.5 ms, x2.11
ply binary 1000 tris: stock 9.1 ms, kernel 10.2 ms, x0.89
ply binary 3000 tris: stock 14.1 ms, kernel 11.5 ms, x1.23
ply binary 10000 tris: stock 17.4 ms, kernel 13.5 ms, x1.29
ply binary 30000 tris: stock 36.6 ms, kernel 18.1 ms, x2.02
ply binary 100000 tris: stock 55.3 ms, kernel 39.2 ms, x1.41
ply binary 1000000 tris: stock 338.0 ms, kernel 274.7 ms, x1.23
ply binaryColor 1000 tris: stock 9.8 ms, kernel 12.6 ms, x0.78
ply binaryColor 3000 tris: stock 12.5 ms, kernel 10.1 ms, x1.24
ply binaryColor 10000 tris: stock 18.9 ms, kernel 11.6 ms, x1.63
ply binaryColor 30000 tris: stock 39.1 ms, kernel 24.8 ms, x1.58
ply binaryColor 100000 tris: stock 83.4 ms, kernel 39.1 ms, x2.13
ply binaryColor 1000000 tris: stock 565.4 ms, kernel 322.6 ms, x1.75
ply ascii 1000 tris: stock 14.0 ms, kernel 10.4 ms, x1.35
ply ascii 3000 tris: stock 26.0 ms, kernel 15.4 ms, x1.69
ply ascii 10000 tris: stock 47.9 ms, kernel 20.4 ms, x2.35
ply ascii 30000 tris: stock 107.2 ms, kernel 40.4 ms, x2.65
ply ascii 100000 tris: stock 284.9 ms, kernel 99.5 ms, x2.86
ply ascii 1000000 tris: stock 2305.3 ms, kernel 602.4 ms, x3.83
obj positionsOnly 1000 tris: stock 8.2 ms, kernel 5.6 ms, x1.46
obj positionsOnly 3000 tris: stock 16.5 ms, kernel 9.9 ms, x1.67
obj positionsOnly 10000 tris: stock 54.5 ms, kernel 18.5 ms, x2.95
obj positionsOnly 30000 tris: stock 109.6 ms, kernel 43.1 ms, x2.54
obj positionsOnly 100000 tris: stock 225.5 ms, kernel 115.2 ms, x1.96
obj positionsOnly 1000000 tris: stock 2534.6 ms, kernel 991.0 ms, x2.56
obj full 1000 tris: stock 9.3 ms, kernel 6.6 ms, x1.41
obj full 3000 tris: stock 21.8 ms, kernel 9.5 ms, x2.29
obj full 10000 tris: stock 59.0 ms, kernel 21.2 ms, x2.78
obj full 30000 tris: stock 130.1 ms, kernel 57.5 ms, x2.26
obj full 100000 tris: stock 349.3 ms, kernel 157.0 ms, x2.22
obj full 1000000 tris: stock 4260.1 ms, kernel 2005.9 ms, x2.12
```
- 21:38 warm, small sizes (bench, warm-up 20k tris both paths): kernel wins at every size from 100 tris (x1.5..x7.8). So 'once warm, always kernel' holds.
- 21:40 policy: thresholds kept at the Mac values (above hearth crossovers). Plain binary STL: kernel once warm (scratch-size condition dropped: chunked scratch is small).
- 21:42 cold ladder with the policy on (median of 5 fresh processes). Rows under a threshold run stock on both sides; their spread (x0.54..x1.34) is fresh-process noise:
```
stl binary 1000 tris: stock 2.0 ms, kernel 2.1 ms, x0.95
stl binary 10000 tris: stock 2.6 ms, kernel 2.6 ms, x1.00
stl binary 100000 tris: stock 8.1 ms, kernel 7.4 ms, x1.09
stl binary 1000000 tris: stock 45.2 ms, kernel 45.1 ms, x1.00
stl binaryColor 1000 tris: stock 2.5 ms, kernel 2.4 ms, x1.04
stl binaryColor 10000 tris: stock 8.7 ms, kernel 11.0 ms, x0.79
stl binaryColor 100000 tris: stock 37.5 ms, kernel 9.8 ms, x3.83
stl binaryColor 1000000 tris: stock 401.3 ms, kernel 70.8 ms, x5.67
stl ascii 1000 tris: stock 3.9 ms, kernel 6.2 ms, x0.63
stl ascii 10000 tris: stock 27.1 ms, kernel 20.0 ms, x1.35
stl ascii 100000 tris: stock 279.4 ms, kernel 136.9 ms, x2.04
stl ascii 1000000 tris: stock 2721.0 ms, kernel 1715.0 ms, x1.59
ply binary 1000 tris: stock 10.4 ms, kernel 8.4 ms, x1.24
ply binary 10000 tris: stock 20.6 ms, kernel 23.5 ms, x0.88
ply binary 100000 tris: stock 60.2 ms, kernel 40.7 ms, x1.48
ply binary 1000000 tris: stock 303.1 ms, kernel 163.8 ms, x1.85
ply binaryColor 1000 tris: stock 6.4 ms, kernel 11.8 ms, x0.54
ply binaryColor 10000 tris: stock 16.9 ms, kernel 21.2 ms, x0.80
ply binaryColor 100000 tris: stock 75.2 ms, kernel 69.9 ms, x1.08
ply binaryColor 1000000 tris: stock 468.9 ms, kernel 238.1 ms, x1.97
ply ascii 1000 tris: stock 8.7 ms, kernel 8.4 ms, x1.04
ply ascii 10000 tris: stock 31.8 ms, kernel 28.3 ms, x1.12
ply ascii 100000 tris: stock 242.7 ms, kernel 64.0 ms, x3.79
ply ascii 1000000 tris: stock 2109.6 ms, kernel 603.9 ms, x3.49
obj positionsOnly 1000 tris: stock 6.4 ms, kernel 8.0 ms, x0.80
obj positionsOnly 10000 tris: stock 33.1 ms, kernel 24.7 ms, x1.34
obj positionsOnly 100000 tris: stock 195.7 ms, kernel 75.7 ms, x2.59
obj positionsOnly 1000000 tris: stock 2136.9 ms, kernel 817.2 ms, x2.61
obj full 1000 tris: stock 6.9 ms, kernel 5.8 ms, x1.19
obj full 10000 tris: stock 34.9 ms, kernel 37.5 ms, x0.93
obj full 100000 tris: stock 341.1 ms, kernel 139.9 ms, x2.44
obj full 1000000 tris: stock 3489.7 ms, kernel 1535.6 ms, x2.27
```
- 21:50 cold OBJ 1k rows that read x0.8 (policy declines both sides) re-ran at 15 reps: x1.01, and x0.99 with the glue short-circuited: noise (load average 12, other agents). The bed's RSS probe found no renderer on Linux (renderers are zygote children): fixed to walk descendants.
- 21:51 peak renderer RSS above baseline, 1M triangles, kernel forced (MB, stock / kernel):
```
stl binary 1000000 tris peak RSS while parsing: stock +69 MB over 200 MB; kernel +70 MB over 200 MB
stl binaryColor 1000000 tris peak RSS while parsing: stock +105 MB over 203 MB; kernel +104 MB over 202 MB
stl ascii 1000000 tris peak RSS while parsing: stock +576 MB over 446 MB; kernel +355 MB over 446 MB
ply binary 1000000 tris peak RSS while parsing: stock +163 MB over 181 MB; kernel +78 MB over 180 MB
ply binaryColor 1000000 tris peak RSS while parsing: stock +219 MB over 183 MB; kernel +82 MB over 181 MB
ply ascii 1000000 tris peak RSS while parsing: stock +451 MB over 305 MB; kernel +112 MB over 309 MB
obj positionsOnly 1000000 tris peak RSS while parsing: stock +536 MB over 315 MB; kernel +246 MB over 312 MB
obj full 1000000 tris peak RSS while parsing: stock +595 MB over 342 MB; kernel +308 MB over 344 MB
```
  Binary STL now equals stock (was +186 vs +69 unchunked, Mac); every other format below stock.
- 21:56 warm bench 100k/1M recorded (scratchpad warm.log, copied into the report). Gate start.
- 22:02 mod parse moved to the end of lib.rs (core and anim wasm byte-identical to trunk again; the 2-line shift had moved panic line numbers). diff 300 seeds PLY/OBJ all PASS; shake-report = trunk. Report rewritten.
- 22:05 gate --quick on 88db64b: PASS (unit +0 −0, oracle, diff 0 mismatches, trace 20/20). State written.
