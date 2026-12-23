# LAB NOTES: wasm-uploads (fix/wasm-uploads, worktree 3rs-wt/upl, ports 8740-8749)

- 2026-12-23 08:10 Worktree off trunk b90e371 (includes S5 and S7). Question: why is `uniformMatrix4fv( loc, false,
  MEM_F32, off, 16 )` ~2.7x per call on the Mac (s5-decline.md), and what fix wins on both machines.
- 08:20 Microbench 3rs/bench/uploads (page.html, micro.js, run.mjs): 10k draws/frame, each mv+nm+mm uploads then a
  1-point draw, CPU of the loop, drained by readPixels between frames. Sources: wasm memory (max 4 GiB, as the
  slab; max = current; 2 MB), shared wasm memory, 64 MB ArrayBuffer, 2 MB ArrayBuffer, own small Float32Arrays.
  Forms: slice (data, off, len), cached per-slot subarray (3-arg), window view at small offsets, staging copy.
  Resizable buffer (growth 'resizable'): WebGL refuses it ("must not be resizable"), so not a candidate.
- 08:25 hearth (RTX 3060, ANGLE Vulkan, Chrome 156), ns per draw (3 uploads + draw), 2 rounds, noisy +-30%:
  drawOnly 88, small3 734, small5 998, wasmBig slice5 683 / sub3 752, abBig slice5 505, stage 1043-1097.
  Staging is the slowest form on hearth (matches s5-decline's +8-9%).
- 08:35 Mac (M1 Max, ANGLE Metal, Chrome 159), under the lock, 3 rounds: every form 175-180 ns per draw (small3
  194 first run / 169 second), drawOnly 24, staging 217 (default tiers). Shared, huge, max=current, tiny: all equal.
  V8 tiers: --no-turbo-fast-api-calls 184-225, --max-opt=2 184-229, --max-opt=1 215-230 (stage 694).
  => In isolation the slice upload from wasm memory is NOT slower on the Mac. The 2.7x is not the call form.
- 08:40 Reread the s5-decline Mac drive (final-b0f4501), multi 10k medians, ms: render CPU in the rAF bench
  trunk(pre-S5) 17.42 / s5 17.91; CPU after a drained pipeline (cpuInSync) 16.02 / 14.31; frame 17.56 / 17.99;
  sync 21.43 / 21.71. S5 is 1.7 ms faster when the pipeline is empty and 0.5 ms slower when the previous frame
  is still in flight: the GL calls are absorbing backpressure from the GPU process. The s5-decline profile was a
  tight render loop with no rAF and no drain (prof-mac.mjs), so the GL calls with the most command-buffer bytes
  (uniformMatrix4fv immediate data) took the waits. Hypothesis to test: on the Mac, multi 10k is bound by the GPU
  process (~17.5 ms/frame), not by the renderer's JS.
- 09:05 Real scene, Mac, multi 10k (trunk tree + an EXPERIMENT switch __3RS.uploads in submit.js: slice | stage
  (copy into 3 small Float32Arrays) | sub (cached per-payload-slot subarrays) | spin:N (slice + a busy loop of N
  turns before the uploads)). CDP profile, one render per rAF, 300 frames, two reps, ms/frame:
  | mode | render | frame | uniformMatrix4fv self | replay self |
  | off (three's loop) | 18.6 / 18.3 | 18.8 / 18.4 | 1.04 / 1.14 | - |
  | slice | 18.3 / 18.2 | 18.4 / 18.4 | 2.97 / 3.12 | 0.90 / 0.96 |
  | stage | 18.2 / 18.6 | 18.4 / 18.7 | 1.86 / 1.92 | 2.61 / 2.70 |
  | sub | 18.0 / 18.2 | 18.2 / 18.4 | 3.05 / 3.31 | 0.96 / 0.96 |
  | spin:60 | 20.2 / 20.0 | 20.3 / 20.2 | 2.00 / 2.01 | 3.43 / 3.41 |
  | spin:200 | 24.9 / 24.7 | 25.0 / 24.8 | 2.06 / 2.07 | 7.17 / 7.23 |
  multi 1000, drained, 1500 frames: uniformMatrix4fv 0.157 (on) vs 0.116 (off) ms/frame.
  Read: every mode not slowed on purpose lands on the same frame (18.2-18.8); the subarray form is the slice form's
  cost exactly; time taken out of the upload by staging reappears in replay. Frame looks set by something other
  than the renderer's JS. Load 24-27 during this batch.
- 09:10 COORDINATOR: Spotlight was indexing ~/3rs (150-190% CPU) for Mac timings since ~08:10: everything above on
  the Mac is provisional. Check `ps -Ao %cpu,command | awk '/mdworker|\/mds|mds_stores/{m+=$1} END{print m}'` < ~20
  before each batch, record it, re-run rows a decision rests on.
- 09:20 Process CPU per frame (ps), Mac multi 10k, rAF, no profiler, Spotlight 10-20: GPU process main thread
  17.1-17.9 ms per 17.3-18.0 ms frame (97% busy) in every mode, off or on: **the GPU process is the bottleneck**.
  Renderer process: off 20.5 ms/frame (main 17, one thread 4.5), S5 slice/stage 40-41 (main 16-17, + threads 17,
  12, 4-7). S5 doubles the renderer's background CPU.
- 09:25 hearth, --trace-deopt over a whole run (warm-up + 300 frames, multi 10k): three's own `needsUpdate`
  deopts ~25 per render in both modes (wrong map, Maglev); S5 adds `replay` "exit from OSR'd inner loop" 498 +
  wrong map 165, `setup` wrong map 421, shadow `cont` wrong map 234. 5 plans per list (FAST_CAP 2048), each
  plan's inner loop exit throws away the OSR code.
- 09:35 Mac --no-use-osr: S5 renderer 30 ms/frame (from 40), background thread 13 (from 17); main render() slower
  (16.6 vs 15.0 drained). Off unchanged. [COORDINATOR: an unlocked Node microbench overlapped my batch at
  08:48:35-08:49:37 PST; this batch and the previous are suspect, rerun before deciding.]
- 09:50 macOS `sample` of our renderer (4 s, multi 10k): S5's extra CPU is on ThreadPoolForegroundWorkers, one code
  region (ChromeMain+9311708, stripped) 2567 samples vs 7 with the organ off: background work that only S5 makes;
  with the deopt trace, read as concurrent recompilation.
- 10:00 Flattened replay (one loop; plan step at the top under `plan === true`): hearth trace, OSR deopts 498 -> 0.
  Left: `wrong map` at bytecode offset 33 in TURBOFAN code of replay 210, setup 427, shadow cont 247 -- offset 33
  is three's needsUpdate (WebGLBindingStates) inlined into them. Pristine three r187 deopt-loops in needsUpdate
  too (11,064 deopts per run, ~25 per render, Maglev): three's own, but once inlined into replay / cont each such
  deopt throws away the whole replay code.
- 10:10 `--no-turbo-inlining` (Mac, multi 10k, rAF): S5 renderer CPU 40 -> 17.1-17.6 ms/frame, main thread 15.9 ->
  13.8-14.3; three's loop gets slower (20.1-20.3 render). Ceiling found: the S5 extra CPU is inlining-driven deopt
  churn. Fix without flags: `setupCall( fn, ... )` helper in submit.js and shadow.js, its inner call site made
  megamorphic by priming with a no-op (512 calls: one call was lost, V8 allocates the feedback vector lazily).
  hearth trace after: replay deopts 0 (from 216+133), cont 35 (from 247), setup itself 431 (cheap, standalone).
- 10:20 Mac after the fix, multi 10k rAF, Spotlight 2.8-14.8, two reps: renderer CPU 20.8-20.9 ms/frame (off
  20.3-20.4), main thread 14.1 (off 17.0-17.1); drained render() 14.3-14.4 vs 16.1-16.4 (0.88). rAF frame
  17.7-18.3 vs off 17.3-17.7: still GPU-process bound (GPU main thread 17.5-18.1 ms per frame, ~97%).
- 10:25 Removed the upload-form experiment (slice stays: no form is faster on the Mac, staging and subarrays are
  slower on hearth). Committed debd902, merged trunk 152fbdf (6c4eef7), 7828736 (helper placement). build.sh: no
  wasm change.
- 10:30 Thor quick gate started (bifgqkqh2). Mac whole-frame drive started: trunk 152fbdf vs upl 7828736, scenes
  multi, static, moving, static+shadow, mixed, unique (10k), 6 pages, fresh browser per build per scene, page under
  the lock, Spotlight logged per page (~/3rs/upl-wf/out/drive.log).
- 10:35-11:05 hearth A/B (prof.mjs, rAF, no profiler, fresh browser per run, order alternated, load 1-6), frame ms
  median, upl/trunk: multi 28.9 -> 23.0 (0.814, n 7), static 4.7/4.7 (1.000), moving 6.2/6.2 (1.000),
  static+shadow 9.3/9.3 (1.005), mixed 21.4/21.3 (0.977), unique 45.9/46.0 (1.007).
- 11:00-12:30 Mac drive: pages 1 (17:55 UTC) and 2 (19:21 UTC) ran; the lock queue held page 2 for 80 min. At the
  coordinator's 11:20 rules (one queued job, 5 min per lock), pages 3-6 were cancelled (waiting flock killed, never a
  holder). 2-page result: multi frame 1.021, cpuInSync 0.937; static 0.951, moving 1.032, static+shadow 1.005,
  mixed 0.987, unique 0.997. Raw: 3rs/reports/wasm-uploads-mac/.
- 12:35 Merged trunk 929feaa (growth-hazards; conflict in submit.js replay: took trunk's and re-applied flatten +
  setupCall by script). Submit differential and mutants run on 7828736 (pre-merge): ALL IDENTICAL default and
  --nodecline, MUTANTS OK. Final gate on Thor below in the report.
