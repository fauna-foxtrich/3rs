# wasm uploads: why S5's matrix uploads looked slow on the Mac, and what was actually slow (2026-12-23)

**Question** (from `s5-decline.md`). A Mac profile of multi 10k showed `uniformMatrix4fv( loc, false, MEM_F32, off,
16 )`, the slice-form upload straight from wasm memory, costing about 2.7 times what three's small-array upload
costs per call (0.78 → 2.12 ms per frame), and multi 10k sat about 2% behind trunk on the Mac although S5 saves
about 4.7 ms of JS. Staging through small Float32Arrays had been a wash on the Mac and 8–9% worse on hearth.

**Answer, in three parts.**

1. **The upload form is not slow.** A microbenchmark (`3rs/bench/uploads/`) times the S5 FAST draw's three uploads
   plus a draw, 10k per frame, from every source and form that was a candidate. On the Mac every form costs the
   same, 175–180 ns per draw: the 4 GiB-maximum wasm memory, a wasm memory whose maximum is its size, a 2 MB wasm
   memory, a shared wasm memory, a 64 MB and a 2 MB plain ArrayBuffer, and three's own small Float32Arrays. The
   slice form, cached per-slot subarrays and a window view all cost the same; only staging costs more (217). It
   holds at lower V8 tiers too (no fast API calls, Maglev only, Sparkplug only): 184–230 ns, with no form
   consistently ahead. On hearth the slice form is among the fastest, and staging is the slowest form (1043–1097
   against 683 ns), which is the 8–9% s5-decline saw. A resizable buffer (`growth: 'resizable'`) is not an option
   at all: WebGL rejects it ("The provided ArrayBuffer value must not be resizable").
2. **On the Mac, multi 10k is bound by Chrome's GPU process, not by the page.** With a rAF-paced render, the GPU
   process's main thread is busy 17.1–17.9 ms out of each 17.3–18.0 ms frame, about 97%, with the organ on or off
   (CPU time per frame read from `ps`). The page's JS can finish early, but the frame cannot. The old profile's
   2.7x was time the GL calls spent waiting for space in the command buffer: the profile was a tight loop with
   no rAF, and the calls that write the most bytes (matrix uploads) took the waits. Evidence: when the uploads
   were staged, or a busy loop was added before them, uniformMatrix4fv's self time fell (3.0 → 1.9–2.1 ms) and
   the same time came back in `replay`. On the s5-decline drive, S5's render() was 1.7 ms faster than trunk's
   when the pipeline had been drained first (cpuInSync 14.31 vs 16.02), but 0.5 ms slower when the previous
   frame was still in flight. No change to the upload can move this frame on the Mac. On hearth the GPU process
   is not the limit.
3. **What S5 really cost: deoptimization churn in `replay`, and it is fixed.** On the Mac, S5 doubled the
   renderer's CPU, 40–41 ms per frame against 20.5 for three's loop. The extra time was all on thread-pool
   workers (`sample`: one code region, 2,567 samples against 7). `--trace-deopt` on hearth found two causes:
   - `replay` was a plan loop around a command loop. A 10k list is 5 plans (FAST_CAP 2048). V8 compiles the hot
     inner loop by OSR, and leaving it for the outer loop deoptimizes the whole function (Maglev "exit from OSR'd
     inner loop"): 498 deopts in a 450-render run.
   - three's `needsUpdate` (WebGLBindingStates) deopts about 25 times per render even in pristine r187 (wrong map
     at its for-in over `program.getAttributes()`; 11,064 deopts per run). When `bindingStates.setup`, and
     `needsUpdate` with it, was inlined into `replay` or the shadow walk's `cont`, each of those deopts threw
     away the whole loop's code: replay 210+133, cont 247 per run. The loop then ran unoptimized until a
     background recompile finished, many times per render.

   With `--no-turbo-inlining` (a ceiling test only) S5's renderer CPU fell to 17.1–17.6 ms per frame, and its
   main thread to 13.8–14.3 ms. The fix, which needs no flags:
   - `replay` is now **one loop**. The plan step runs at its top while `plan === true`, and `continue outer`
     became `plan = true; continue`. The order of work is unchanged.
   - three's `setup` is called through **`setupCall( fn, … )`** in submit.js and in shadow.js. Its call site
     is primed on first use with a no-op function literal (512 calls, because V8 allocates the feedback vector
     lazily and one call was lost), so it is megamorphic and TurboFan never inlines `setup` into the loop. A
     `needsUpdate` deopt now costs only `setup`'s own code.

   After the fix (hearth trace): replay 0 deopts, cont 35 (its own, not needsUpdate's), setup 431 (standalone,
   cheap). On the Mac: renderer CPU 20.8–20.9 ms per frame (the organ off: 20.3–20.4), main thread 14.1 ms (off:
   17.0–17.1), drained render() 14.3–14.4 against 16.1–16.4 ms (0.88).

The uploads keep the slice form on both machines: nothing measured beats it anywhere, so per-platform selection
has nothing to select.

## Speed

### hearth (whole frame, rAF, `3rs/bench/uploads/prof.mjs` with no profiler, fresh browser per run, order alternated)

RTX 3060, ANGLE Vulkan, Chrome 156. trunk 152fbdf against this branch (7828736); load 1–6 (the box was shared).
Median of the per-run medians, n = runs per build.

| scene | n | trunk frame ms | upl frame ms | upl / trunk (median of pairs, range) |
|---|---:|---:|---:|---:|
| multi 10k | 7 | 28.9 | 23.0 | **0.814** (0.732–1.183) |
| static 10k | 7 | 4.7 | 4.7 | 1.000 (0.961–1.021) |
| moving 10k | 4 | 6.2 | 6.2 | 1.000 (0.984–1.115) |
| static 10k +shadow | 4 | 9.3 | 9.3 | 1.005 (0.989–1.022) |
| mixed 10k | 7 | 21.4 | 21.3 | 0.977 (0.936–1.229) |
| unique 10k | 4 | 45.9 | 46.0 | 1.007 (0.970–1.018) |

(The two high pair ratios, multi 1.183 and mixed 1.229, are single runs during load spikes.)

### Mac (whole frame, `3rs-bench-wholeframe`, method of s5-decline.md)

summerhome, M1 Max, Chrome 159, ANGLE Metal. trunk 152fbdf against 7828736. Fresh browser per build per scene per
page, build order rotated, 60 warm-up, 8×40 CPU ticks, 12×20 frames. **Only 2 of the planned 6 pages ran** (the Mac
lock queue, then the 11:20 rule change); Spotlight 0.6–16.8 at page starts and ends. Ratios are geometric means
of the paired page ratios, page range in brackets. With 2 pages and ±1.5% batch noise none of these is a claim
except the drained-CPU column on multi. Raw data and driver: `3rs/reports/wasm-uploads-mac/`.

| scene | pages | trunk render / frame ms | upl render / frame ms | upl/trunk render | upl/trunk frame | upl/trunk CPU after drain (cpuInSync) | t (frame) |
|---|---:|---:|---:|---:|---:|---:|---:|
| multi 10k | 2 | 17.52 / 17.68 | 17.97 / 18.06 | 1.025 [1.005–1.046] | 1.021 [1.001–1.043] | 0.937 | 1.0 |
| static 10k | 2 | 3.70 / 3.80 | 3.51 / 3.62 | 0.949 [0.934–0.964] | 0.951 [0.935–0.967] | 1.013 | -2.9 |
| moving 10k | 2 | 3.38 / 3.49 | 3.48 / 3.60 | 1.030 [1.012–1.048] | 1.032 [1.019–1.045] | 1.009 | 2.4 |
| static 10k +shadow | 2 | 7.43 / 7.52 | 7.47 / 7.56 | 1.007 [0.987–1.026] | 1.005 [0.989–1.021] | 1.007 | 0.3 |
| mixed 10k | 2 | 11.65 / 10.81 | 10.88 / 10.66 | 0.936 [0.878–0.998] | 0.987 [0.978–0.996] | 1.016 | -1.5 |
| unique 10k | 2 | 29.55 / 29.68 | 29.47 / 29.59 | 0.997 [0.992–1.002] | 0.997 [0.994–1.000] | 0.998 | -0.9 |

Read: on the Mac, multi 10k's frame is the GPU process's, as found above. The page's own CPU after a drained
pipeline (cpuInSync) is 0.937 of trunk, but the rAF frame is 1.021 (2 pages; the same +2% as in s5-decline, so this
change neither made nor fixed it). The other rows are level within 2-page noise (static 0.951, moving 1.032; this
change does not touch their code paths: a shared material means one geometry, so no B_GEO `setupCall`, and one
plan in 10k unless the list is longer than FAST_CAP). **Missing:** pages 3–6 for every row. These rows would decide:
multi (6 pages, to settle the +2%), then moving and static (3 each, to look).

## Microbenchmark detail (`3rs/bench/uploads`, ns per draw: mv + nm + mm upload + 1-point draw, 10k per frame)

| form | Mac M1 Max (Chrome 159, ANGLE Metal) | hearth (Chrome 156, ANGLE Vulkan; noisy ±30%) |
|---|---:|---:|
| draw only | 24 | 88 |
| own small Float32Arrays, 3-arg (three's form) | 169–194 | 734 |
| own small arrays, slice form | 173–175 | 998 |
| wasm memory (4 GiB max) slice form (S5) | 175–177 | 683 |
| wasm memory, cached per-slot subarrays | 175–180 | 752 |
| wasm memory max = size / 2 MB / shared, slice | 177 | 723 / 692 / 486 |
| 64 MB ArrayBuffer, slice | 177 | 505 |
| staging copy into small arrays | 179–217 | 1043–1097 |

## Gate (7828736, Thor, `3rs-thor-run upl`)

```
[gate    1s] deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md  (0.3 s)
[gate    7s] oracle: PASS  4985 cases × 3 configurations, 45 within tolerance but not bit-exact  (3.7 s)
[gate   23s] size: PASS  kernel.wasm 25,081 B (new); three.core.js + three.module.js +468,182 B  (19.7 s)
[gate   29s] bundle: PASS  5 entries against 152fbdfc1: all within 2 KB min+gzip and no new wasm module; largest change +128 B (WebGLRenderer app)  (26.3 s)
[gate   31s] unit: PASS  +0 −0  (30.8 s)
[gate  425s] diff: PASS  14 scenarios, 1226135821 cases, 0 mismatches, max abs diff 0  (393.6 s)
[gate  530s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)  (104.8 s)
[gate  540s] coverage: PASS  10 organs counted: ... shadow 100% (100%), shape 75% (75%), submit 85% (85%)  (10.2 s)
[gate  549s] churn: PASS  952,000 objects in 56 bursts (8 with forced gc) ...
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
```

Thor's oracle line, "45 within tolerance", is that host's clean-tree baseline. Submit differential
(`3rs/test/render/submit/run.mjs`, run on hearth because its puppeteer launch fails on Thor): ALL IDENTICAL, default
(14 of 17 scenes with FAST draws) and `--nodecline` (15 of 17). Submit mutants: both killed, MUTANTS OK.
`node 3rs/shake-report.mjs`: Object3D only 347,732 B (KERNEL), Scene+Mesh 699,612 B, +Raycaster 740,094 B,
+AnimationMixer 519,544 B. Tree-shaking is unchanged, and the bundle gate is +128 B.

## Files

- `src/wasm/submit.js`: `replay` flattened into one loop (+setupCall helper, primed in `init`). The draw stream is
  unchanged (trace 25/25).
- `src/wasm/shadow.js` (owned by s7b): only the `setupCall` helper, its first-use prime at the top of `cont`, and
  one call site. Minimal, as the ownership table asks.
- `3rs/bench/uploads/`: `page.html` + `micro.js` + `run.mjs` (upload microbenchmark), `prof.mjs` (one scene, CDP
  profile or none, process and per-thread CPU through `ps`, macOS `sample`, `--js-flags`, drain or rAF).
- No three files touched. No columns, no kernel change.

## Found the hard way (proposed for SEAM.md)

- **A profile of a GL call inside a tight loop measures command-buffer backpressure, not the call.** Pace by rAF,
  or drain, before attributing time to a GL entry point. On the Mac the GPU process is the limit for 10k-draw
  frames (97% busy), so saving page JS there shows only in power and in drained CPU time.
- **Do not let three's setup be inlined into a long organ loop.** `needsUpdate` deopt-loops in stock r187 (about 25
  per render on multi), and an inlined deopt discards the whole caller. Call three's per-draw helpers through a
  megamorphic site (`setupCall`) and keep long replay loops single-level, because leaving an OSR'd inner loop
  deopts.
- `--trace-deopt` with `dumpio` plus per-process `ps` CPU is a cheap first check for any organ that saves JS on
  paper and not on the clock.

## State

- **Merge-ready: yes**, as a correctness-neutral fix that saves JS. Branch `fix/wasm-uploads`; the final commit is in the
  reply. trunk 929feaa (growth-hazards) is merged; the conflict in submit.js was resolved by applying the same two
  edits to trunk's file. Gate `--quick` on Thor: PASS on 8491ed9, after the merge (diff 15 scenarios 0 mismatches, trace 25/25, submit
  coverage 85%, bundle +115 B against 929feaa; the summary block above is the pre-merge run on 7828736). Submit
  differential on 8491ed9: ALL IDENTICAL.
- **Finding:** the slice upload from wasm memory is not slow on either machine. The cost was deopt churn of
  `replay` (an OSR exit, and three's own needsUpdate deopt loop inlined into it), now removed. On the Mac,
  multi 10k is GPU-process bound (97%), so no change to the page moves its frame.
- **Speed:** hearth multi 10k **0.814** of trunk (frame 28.9 → 23.0 ms); hearth's other five rows level
  (0.977–1.007). Mac: renderer CPU 40 → 21 ms per frame on multi, and drained render() 0.88–0.94 of trunk, but the
  rAF frame is 1.021 (2 pages). Other Mac rows are level within noise (2 pages).
- **Left:** Mac pages 3–6. Then whether the remaining ~2% on Mac multi is GPU-process overhead from the page
  running ahead (more command-buffer waits). That cannot be fixed from the upload path. Pacing the submission
  would change the GL stream's timing, not its content, and would need a measurement of its own. Proposal for
  SEAM.md "Found the hard way": the two notes above.
- Mac: my trees (`~/3rs/upl-tree`, `upl-trunk`, `upl-wf`, `upl-micro`) removed after copying the results back;
  no processes left; muted.

## Added at merge: six clean Mac pages (maintainer, 2026-12-23)

The two-page rows above were too few, and ran while Spotlight indexed each test browser's profile during the timing. Rerun with
that fixed (Spotlight 0-10% before each page), branch 05b88ed against trunk 929feaa, six fresh pages per side, build order rotated:

| scene | frame, branch / trunk: geomean [min-max over pages] | CPU after drain |
|---|---:|---:|
| multi 10k | 0.991 [0.980-1.007] | 0.936 |
| static 10k | 0.996 [0.918-1.080] | 0.995 |
| moving 10k | 0.990 [0.963-1.020] | 0.985 |

The 1.032 on moving was noise. No loss on any of the three; at most a 1% gain in frame time on multi. Not rerun: static+shadow, mixed, unique.
