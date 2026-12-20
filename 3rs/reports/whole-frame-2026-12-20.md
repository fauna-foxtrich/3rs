# Whole-frame speed: 3rs trunk vs stock three r187, on a real GPU (2026-12-20)

**Question.** What is trunk's whole-frame speedup over stock three r187 today, on a real GPU?

**Answer, on summerhome (Apple M1 Max, Chrome 159 headless, ANGLE on Metal, 1280×720):** a geometric mean of
**×1.05 over 15 scenes** for whole frame (rAF to rAF), ×1.04 when every frame also waits for the GPU to finish,
×1.05 for `render()` CPU alone. The spread is wide, from ×0.89 to ×1.31:

- **Shared geometry and material, no shadow:** ×1.09 to ×1.31 (static 10k ×1.31, moving 50k ×1.22).
- **Every mesh with its own geometry and material:** ×1.03 to ×1.04.
- **Shared material with a shadowed light: trunk is slower,** ×0.89 to ×1.00. The shadow pass costs about 35%
  more in trunk (10k casters: 4.1 to 5.7 ms in a fresh page, 6.1 to 8.2 ms in the long run; 50k: 22 to 28 ms and
  29 to 39 ms). The merge of organ/shadow says it removed this regression, but that was measured on hearth
  (x86, NVIDIA). On arm64/M1 the regression is still there.
- **Mixed renderables (sprites, lines, points, LOD, multi-material, instanced):** 10k ×0.92 in a fresh page and
  ×1.02 (CI includes 1) in the long run; 50k ×1.05.
- **A real example (webgl_animation_keyframes: Littlest Tokyo glTF, Draco, AnimationMixer):** this scene is
  GPU-bound. Whole frame ×1.00 [0.85–1.18], and ×0.99 with the GPU wait. Trunk's CPU part is 12% slower
  (0.38 to 0.44 ms) but is hidden behind about 2 ms of GPU work.

**CPU or GPU bound?** Every synthetic scene is CPU-bound (main thread) on this machine: the GPU side (GPU process
plus GPU) is 2.4 to 11 ms where the main thread takes 4.9 to 200 ms. So trunk's CPU change carries straight
through to the frame: whole-frame ratios match `render()` ratios within a few percent, and adding the GPU wait
dilutes them only slightly (static 10k: ×1.31 on rAF, ×1.19 with the GPU wait, because the same ~2.5 ms GPU tail is
added to both builds). The glTF example is the only GPU-bound scene. Its GPU side is about 2.0 ms against
0.4 ms of CPU, so the CPU difference does not reach the frame.

**The gate's `--full` on the Mac** (`--only speed --base 7e89746`) ran. Result: ×1.27 geometric mean over its
9 scenes, CPU side only, verdict **INCONCLUSIVE**: the A/A control was 10.8% apart on hierarchy:10000 (load
average 4.3 at start). The gate's ×1.27 is higher than ×1.05 because its scene set is the organs' home ground
(shared material, culled ×2.10). It has no unique-material, mixed or glTF scene, and multi is its only shadowed
scene. Where the scenes match, the two measurements agree within about 0.1 (static 10k ×1.25 against ×1.27, multi
×1.04 against ×1.02 to ×1.06). The exception is moving (10k ×1.17 against ×1.08, 50k ×1.36 against ×1.22). One
likely cause is that the gate takes the best of 6 rounds where this harness takes the median; it was not
investigated further. Pixel A/B, unit, oracle and trace were not run. The question was about speed, and the
gate's "FAIL" here comes only from speed being INCONCLUSIVE, not from a correctness check. The 16 arm64 oracle
mismatches, which stock also has, are therefore not in play.

## Table (full run: one page, 15 scenes in sequence)

ratio = stock ÷ trunk (>1 means trunk is faster). 95% CI: t on the log of paired ratios (8 CPU rounds, or 12
frame blocks; each pair ran back to back). "GPU side" = (frame with GPU wait) − (its CPU part), median.
"bound": CPU if CPU > 1.5 × GPU side, GPU if the reverse.

| scene | draws | render CPU stock ms | trunk ms | ratio [CI] | whole frame stock ms | trunk ms | ratio [CI] | frame + GPU wait stock ms | trunk ms | ratio [CI] | GPU side stock / trunk ms | bound |
|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|---:|---|
| static 10k | 10000 | 6.23 | 4.89 | 1.27 [1.27–1.28] | 6.48 | 4.93 | 1.31 [1.31–1.31] | 8.58 | 7.23 | 1.18 [1.18–1.19] | 2.57 / 2.47 | CPU |
| static 50k | 50000 | 41.05 | 34.20 | 1.20 [1.20–1.20] | 41.16 | 34.50 | 1.19 [1.19–1.19] | 47.48 | 41.55 | 1.14 [1.14–1.15] | 7.38 / 7.44 | CPU |
| moving 10k | 10000 | 9.69 | 8.98 | 1.08 [1.07–1.09] | 9.65 | 8.89 | 1.09 [1.08–1.09] | 11.68 | 11.11 | 1.05 [1.05–1.06] | 2.47 / 2.45 | CPU |
| moving 50k | 50000 | 55.76 | 45.82 | 1.23 [1.21–1.25] | 55.87 | 45.74 | 1.22 [1.22–1.22] | 62.73 | 52.82 | 1.19 [1.19–1.19] | 7.46 / 7.46 | CPU |
| unique 10k (static) | 10000 | 31.11 | 30.33 | 1.03 [1.02–1.03] | 31.41 | 30.52 | 1.03 [1.03–1.03] | 40.88 | 40.12 | 1.02 [1.02–1.02] | 10.86 / 10.71 | CPU |
| unique-moving 10k | 10000 | 32.62 | 31.42 | 1.04 [1.04–1.04] | 32.86 | 31.66 | 1.04 [1.04–1.04] | 42.36 | 41.24 | 1.03 [1.02–1.03] | 10.76 / 10.67 | CPU |
| unique-moving 50k | 50000 | 204.54 | 190.46 | 1.07 [1.07–1.08] | 187.29 | 180.65 | 1.03 [1.03–1.04] | 234.41 | 222.88 | 1.05 [1.05–1.06] | 53.11 / 55.04 | CPU |
| static 10k +shadow | 20001 | 18.13 | 19.89 | 0.91 [0.91–0.91] | 18.14 | 19.96 | **0.91** [0.91–0.91] | 20.79 | 22.91 | 0.91 [0.91–0.91] | 3.35 / 3.34 | CPU |
| moving 10k +shadow | 20001 | 19.68 | 20.35 | 0.97 [0.97–0.97] | 19.41 | 20.31 | **0.96** [0.95–0.96] | 22.30 | 23.19 | 0.96 [0.96–0.96] | 3.30 / 3.19 | CPU |
| moving 50k +shadow | 100001 | 100.85 | 102.01 | 0.99 [0.99–0.99] | 97.84 | 102.16 | **0.97** [0.96–0.98] | 107.94 | 112.58 | 0.97 [0.96–0.97] | 11.11 / 10.86 | CPU |
| unique-moving 10k +shadow | 20001 | 57.29 | 54.95 | 1.04 [1.04–1.05] | 54.59 | 53.66 | 1.02 [1.01–1.02] | 65.95 | 63.07 | 1.04 [1.04–1.05] | 13.54 / 13.56 | CPU |
| multi 10k (gate's: 50 geo × 50 mat, 4 point + shadowed sun) | 20001 | 27.46 | 25.92 | 1.06 [1.06–1.06] | 27.22 | 25.92 | 1.05 [1.04–1.05] | 31.51 | 30.48 | 1.03 [1.03–1.04] | 5.19 / 5.12 | CPU |
| mixed 10k | 12501 | 14.78 | 15.35 | 0.98 [0.95–1.01] | 13.73 | 13.76 | 1.02 [0.99–1.06] | 16.05 | 15.88 | 1.02 [0.99–1.05] | 2.44 / 2.39 | CPU |
| mixed 50k | 62501 | 85.54 | 81.82 | 1.05 [1.02–1.08] | 79.02 | 75.20 | 1.05 [1.03–1.08] | 87.69 | 84.36 | 1.05 [1.03–1.07] | 8.20 / 8.20 | CPU |
| glTF: Littlest Tokyo (webgl_animation_keyframes) | 79 | 0.42 | 0.50 | 0.86 [0.81–0.92] | 0.44 | 0.50 | 0.95 [0.79–1.15] | 2.46 | 2.44 | 0.98 [0.92–1.05] | 1.98 / 1.93 | GPU |
| **geometric mean, 15 scenes** | | | | **×1.046** | | | **×1.051** | | | **×1.039** | | |

### Repeat in fresh pages (one browser per scene: no page history)

| scene | render CPU stock / trunk ms | ratio [CI] | whole frame stock / trunk ms | ratio [CI] | + GPU wait stock / trunk ms | ratio [CI] | GPU side ms |
|---|---:|---|---:|---|---:|---|---:|
| static 10k | 6.27 / 4.89 | 1.28 [1.28–1.28] | 6.47 / 4.92 | 1.31 [1.31–1.32] | 8.60 / 7.26 | 1.19 [1.18–1.19] | 2.57 / 2.48 |
| static 10k +shadow | 12.75 / 14.63 | 0.87 [0.87–0.88] | 12.93 / 14.57 | **0.89** [0.88–0.89] | 15.82 / 17.68 | 0.90 [0.89–0.90] | 3.34 / 3.27 |
| moving 10k +shadow | 14.03 / 15.38 | 0.91 [0.91–0.91] | 14.04 / 15.07 | **0.93** [0.93–0.94] | 17.04 / 18.21 | 0.94 [0.93–0.94] | 3.37 / 3.17 |
| moving 50k +shadow | 78.64 / 77.85 | 1.01 [1.01–1.01] | 77.38 / 77.30 | 1.00 [1.00–1.00] | 86.70 / 87.33 | 0.99 [0.99–0.99] | 10.21 / 10.30 |
| multi 10k | 20.02 / 19.30 | 1.04 [1.03–1.04] | 19.61 / 19.16 | 1.02 [1.02–1.02] | 24.93 / 23.73 | 1.05 [1.04–1.05] | 5.87 / 5.18 |
| mixed 10k | 12.11 / 13.77 | 0.89 [0.86–0.91] | 11.30 / 12.39 | **0.92** [0.90–0.95] | 13.60 / 15.03 | 0.93 [0.91–0.95] | 2.38 / 2.37 |
| glTF Littlest Tokyo | 0.38 / 0.44 | 0.88 [0.85–0.92] | 0.44 / 0.48 | 1.00 [0.85–1.18] | 2.42 / 2.48 | 0.99 [0.96–1.02] | 1.99 / 1.99 |

Absolute times depend on page history: a shadowed scene costs 30 to 40% more late in the long run than in a
fresh page, for both builds. Ratios move by up to about 0.1 between the two (mixed 10k: 1.02 against 0.92). The
CIs above cover noise within a session only. **Read ±0.05 or so on any single ratio as the noise between
sessions.** The shadow regression and the shared-material gains are well outside that. Mixed 10k is not.

### Where the CPU went (render-CPU phase, full run, stock / trunk ms)

| scene | updateMatrixWorld | shadow pass | rest of mutate + render() |
|---|---:|---:|---:|
| static 10k | 0.59 / 0.00 | – | 5.63 / 4.89 |
| moving 50k | 4.24 / 0.55 | – | 51.52 / 45.28 |
| unique-moving 50k | 11.63 / 0.67 | – | 192.91 / 189.79 |
| static 10k +shadow | 1.13 / 0.03 | **6.08 / 8.19** | 10.92 / 11.67 |
| moving 50k +shadow | 4.65 / 0.59 | **29.29 / 38.76** | 66.91 / 62.66 |
| multi 10k | 1.15 / 0.03 | **8.54 / 10.18** | 17.76 / 15.72 |
| mixed 10k | 1.87 / 0.03 | – | 12.90 / 15.32 |
| glTF | 0.03 / 0.01 | – | 0.39 / 0.49 |

The timers wrap `scene.updateMatrixWorld` and `renderer.shadowMap.render` from outside, as the gate does. Trunk
may do matrix work in places that the first wrapper does not see, so "rest" includes that work. The shadow
column is unambiguous: in every scene where all casters share one material, the shadow pass is slower in trunk.
In unique-moving 10k +shadow it is slightly faster (13.6 to 12.9 ms).

## Method

- **Builds.** Stock: the pristine r187 tree on the Mac (`~/3rs/three-r187`, 7e89746). Trunk:
  `git archive trunk` at **76512fb** into `~/3rs/wt-bench-trunk` (node_modules symlinked). Both are loaded unbundled
  from `src/Three.js`, as the gate loads them. Each build is its own module graph in **one page**. Addons are
  served with their bare `three` imports rewritten to their own tree's `src/`. COOP/COEP are set, so timer
  resolution is 5 µs.
- **Why stock is the pristine tree and not `__3RS.off`.** A first run put three variants in the page (stock,
  trunk with `off`, trunk). Trunk-with-`off` was **35% slower than pristine stock** (static 10k: 8.7 against
  6.5 ms), and trunk itself lost most of its lead (6.8 against 5.0 ms when alone with stock). The `off` objects
  and the slab-backed objects run through the same functions, so the inline caches go polymorphic. That makes
  `off` a bad stand-in for stock inside one page. The same contamination probably affects the gate's `×stock`
  column. Solo pages (one build per browser) reproduced the stock-vs-trunk numbers of the 2-variant page within
  about 5%.
- **Phase 1, render CPU** (the gate's method): every rAF runs one frame of each build (app mutation plus
  `renderer.render()`), in rotating order. 60 warm-up ticks, then 8 rounds of 40 ticks. A round's figure is its
  median.
- **Phase 2, whole frame:** 12 blocks. In a block each build in turn gets its canvas on top and is the only one
  that renders. It runs 4 discarded frames, then 20 frames timed rAF to rAF (`performance.now()` at callback
  entry). Then it runs 4 + 20 more frames that end with a 1×1 `readPixels`, which cannot return until the GPU
  has run the frame: that is "frame + GPU wait", CPU and GPU serialised. Chrome runs with
  `--disable-gpu-vsync --disable-frame-rate-limit`.
- **Scenes** (`scenes.js`, derived from `3rs/gate/pages/scenes.js`, with the same PRNG and construction).
  static/moving: N shared-box meshes, 10% moving. unique: its own geometry and material per mesh, and in
  unique-moving one in 7 turns each frame. "+shadow": a 2048² shadowed sun and a floor, with every mesh casting
  and receiving. multi: the gate's scene. mixed: the gate's mixed scene with steady-state motion (the gate's
  version is for 6-frame traces and drifts out of view), with sprites, lines, points, multi-material meshes, LODs
  and a 1024-instance InstancedMesh. glTF: three's `webgl_animation_keyframes` without OrbitControls and Stats,
  with a fixed 1/60 s mixer step and ACES tone mapping, Sky PMREM environment and MSAA as in the example.
- **Machine:** summerhome, M1 Max, 10 cores, Chrome 159.0.8154.108 headless,
  `ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max)`, load average 1.5 to 2.8 during the runs. Full run
  2026-12-20 08:49 to 09:12 UTC; fresh-page runs right after; gate run 08:43.

## What is and isn't measured

- **Headless rAF-to-rAF does not wait for the GPU.** With the frame-rate limit off, headless Chrome starts the
  next rAF as soon as the main thread is free. In the glTF scene, rAF-to-rAF is 0.45 ms while the GPU side is
  2 ms. So the "whole frame" column is main-thread throughput: the rAF callback plus Chrome's own per-frame
  work, which adds about 0.1 to 0.3 ms. That is why Δframe/ΔCPU comes out at about 1.0 everywhere (0.97 to 1.03).
  It is true, but it holds by construction and is not evidence about GPU limits. **The GPU-bound / CPU-bound call
  comes from the GPU-wait measurement.** In a visible, vsynced browser a frame costs about max(CPU, GPU side),
  rounded up to the display interval. At 60 Hz, everything here except static 10k and the glTF scene is already
  above one interval (16.7 ms).
- "GPU side" includes the GPU process decoding the command buffer (ANGLE's GL-to-Metal translation, which is CPU
  work in another process), the Metal GPU time, and one 1×1 readback. No GPU timer query is available
  (`EXT_disjoint_timer_query_webgl2` is not exposed on ANGLE/Metal), so these cannot be separated. The two builds
  send the same GL stream (the gate's trace check), and their GPU sides agree within 0.2 ms except multi in the
  fresh page (5.9 against 5.2).
- Not measured: a headed or vsynced browser, WebGPU, other GPUs (hearth's RTX 3060 is in the gate's own runs),
  the hierarchy and culled scenes (the gate has them: ×1.20 and ×2.10 CPU on this Mac), scene build time
  (reported in the JSON: trunk's builds take 1.3 to 2.3× longer for shared-material, mixed and glTF scenes, for example glTF
  107 against 242 ms, and are equal for unique scenes; 20 to 470 ms per scene), memory, and the `mvMain` opt-in (trunk default: off).
- Pixels and correctness were not checked here. The gate's trace and pixel components cover those.

## Files

The harness and raw results are outside the repo, in `/home/giblfiz/hearth/3rs-bench-wholeframe/` on hearth
(`server.mjs`, `bench.html`, `bench.js`, `scenes.js`, `run.mjs`, `analyze.cjs`; `results/full.json`,
`results/fresh/*.json`, `results/gate-speed-scoreboard.md`). To rerun on the Mac:
`node run.mjs ../three-r187 ../wt-bench-trunk out.json [--only kind:n[:shadow],...]`, then
`node analyze.cjs out.json`. A quirk of the archived `bench.js`: it stores the shadow-pass timings in the scene's
`shadow` field, overwriting the scene's boolean flag. `analyze.cjs` recovers the flag from the scene list or the
file name.
