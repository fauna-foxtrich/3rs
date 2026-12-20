# Speed audit: every organ's headline against pristine three r187 (2026-12-20)

**Question.** The whole-frame report (`whole-frame-2026-12-20.md`, "Method") found that this tree with its stock
switch on (`__3RS.off = true`), run in the same page as the Rust path, is about 35% slower than pristine r187: the
two share every function, and the slab-backed objects make the inline caches polymorphic. Any "×stock" taken
against that switched-off path is inflated. Which of the merged organ reports measured that way, and what are
their headlines against pristine r187?

**Answer.** Six of the ten organ benches took their stock column from the switched-off path (raycast, geom,
anim, parse, shape, shadow); three (world matrix, cull, batched) already used pristine r187; mv compares mv on
and off inside 3rs. Re-measured on hearth against pristine r187 in its own page
and browser process, **the off-path baseline inflated only the shadow organ by much**. In the other benches the
switched-off path ran within about ±10% of pristine (0.71 to 1.26 across rows): their hot loops are not the
functions the whole-frame scenes made polymorphic. Four headlines do not hold on hearth for other reasons: the
organ itself is slower here than where it was measured (raycast at 100k triangles, Skeleton.update), or the
headline is a Mac number (batched, geom's Box). The shadow organ is **at parity with stock on real frames**;
its win exists only with draws stubbed out, and is smaller than claimed there.

## Table

ratio = pristine r187 ÷ 3rs (>1: 3rs faster). Re-measured: median [range] over n paired rounds, hearth
(i3-10100F, RTX 3060, Chrome 156), 2026-12-20 01:33 to 02:58, load average 5 to 21 (other agents' jobs on the box).

| organ | claimed (report) | how the claim was measured | re-measured vs pristine | verdict |
|---|---|---|---|---|
| world matrix (seam) | ~2.4× at 100% moved, 0 ms when nothing moved, 1.2-1.5× when user code reads every `matrixWorld` (seam.md:36-52) | pristine r187 in its own module graph, same page (`bench-matrix`), hearth | not re-measured: the reference was already pristine | **stands** (method sound) |
| cull | 4.9-5.2× shared at 50k; unique 0.98-1.65×; escape-heavy scenes 0.58-1.0× (cull.md:470-510, round two). README's "3-4×" was the superseded adoption table | pristine r187 in its own page (`bench/cull/speed-ab.mjs`), SwiftShader, draws stubbed | not re-measured: already pristine | **stands**; README row updated to round two |
| batched | 4.5-21× (batched.md:93-112) | pristine in its own module graph, same page, **Mac** M1 Max | hearth, n=3: 2.0-15.8× (page with pristine, off and wasm), 2.1-11.4× (pristine and wasm only); sort-off rows 2.0-3.0× (Mac 4.4-5.5×); 100k sort-on 100%: 11.4-13.7× (Mac 19.8×) | **Mac only**: about 2× lower on hearth. Not an off artefact (off ≈ pristine there). First hearth measurement of this organ |
| raycast | 13× / 44× / 13× at 1k / 100k / 1M triangles; trusted up to 6,702×; picking 2-3× (raycast.md:337-352) | `G.off` flipped per batch, same page, same objects | 13.1× [12.1-15.6] / **22.1× [21.5-25.7]** / 12.2× [12.2-13.7]; trusted 1M 6,663× [6,255-7,997]; picking 2.04× [1.43-2.38] shared, 1.79× distinct; n=3, load 14-21 | 1k, 1M, trusted **stand**; **100k not reproduced** (organ 411 µs/ray here against 117.5 reported; off was only ~10% slower than pristine); picking ~2× |
| geom | 2-13×, Box 15.2× at 10k (geom.md:28-50) | off and organ in one page, **Mac** | own pages, n=3: 2.3-10.1× (bounds 2.3-5.0, normals 5.0-5.6, tangents 5.1/9.0, mergeVertices 5.3/7.2, mergeGeometries 2.3/3.0, Box 10.1/9.2, Sphere 6.5/7.0) | **stands** (pristine ≈ off, 0.82-1.26); Box 10× not 15× is hearth vs Mac |
| anim | 2-3.6× per frame (README); mixer ~4× / 2.1×; Skeleton.update 2.3-4.5× (anim.md:15-16, 89-104) | characters built with `__3RS.off` in the same page as kernel ones | per frame 2.1-4.1× (six rows); mixer 3.0-4.8× (1 clip), 2.1-3.0× (3 clips); **Skeleton.update 1.3-2.7×**; n=3, load 6-15 | per frame and mixer **stand**; Skeleton.update **overstated ~1.5×** (the off path shows the same today, so not the baseline) |
| parse | warm 2.4-8.0× at 100k, 1.1-6.2× at 1M; cold 1.4-5.7× (parse.md:114-141) | `off:['parse']`, same page, fresh process per row | warm 100k 2.3-8.7×; warm 1M 3.7-5.8×, **STL binary 1M 0.92×** [0.91-1.29]; cold 100k 1.9-4.4×, rows the policy hands to stock 0.96-1.24×; n=3 | **stands**, except STL binary 1M: parity, not 1.1× (there the off path is ~15% slower than pristine) |
| shape | hearth ×1.36-×8.30, Extrude ×5.28, Tube ×8.3 (shape.md:399-416) | off and organ alternated per sample, one page | own pages, n=5: Earcut 1.24× (1k) / 1.52× (10k), Extrude bevel 5.37×, Text 4.62×, Tube 8.4-9.2×, getPoints 8.0×, Frenet 4.1× | **stands** (pristine is if anything slower than off: conservative) |
| shadow | pass 1.27-4.07×, `render()` 1.33-2.28× with draws stubbed; 0.92-1.15× with draws (shadow.md:75-100) | stock = this tree with `off`, in its own module graph, same page | draws stubbed, n=3: pass dir/spot **0.89-0.95× at 10k**, 1.09-1.15× at 50k, point 2.5-2.6×; `render()` 1.10-1.87×. With real draws: pass 0.95-0.99×, `render()` 0.96-1.01× (10k, n=3), ~1.0-1.1× (50k, n=1) | **inflated**: off was 16-25% slower than pristine at 10k. Real frames: **parity**, no win |
| mv | shadow pass −3.2% on multi:10000 (mv.md:14-20) | mv on vs mv off inside 3rs (not `__3RS.off`) | with draws, 10k: mv on vs off 0.97-1.03× | not touched by the off-path issue; **below what the bench resolves** |

### The gate's own scenes on hearth (whole frame, CPU side)

The new gate speed stage (pristine r187, the base and trunk each in its own browser; `3rs/gate/README.md`,
"Speed") on hearth, trunk 2f8eb2b, CPU side of a frame. Every run shared the machine with other jobs and every
run's A/A control was outside the 5% margin, so the gate called each one INCONCLUSIVE: read these as indicative,
±10%. ×stock per run (paired medians), 2026-12-20 02:54 to 03:35:

| scene | run 2 (load 5) | run 3 (load 4-9) | run 4, pinned (load 8-10) |
|---|---:|---:|---:|
| static 1k | 1.16 | 1.12 | |
| static 10k | 1.10 | 1.01 | 1.16 |
| static 50k | 1.17 | 0.95 | |
| moving 1k | 1.22 | 1.03 | |
| moving 10k | 1.10 | 0.99 | 1.05 |
| moving 50k | 1.13 | 0.99 | |
| hierarchy 10k | 1.07 | 1.06 | 0.99 |
| **multi 10k** (shadowed sun, 50 materials) | **0.98** | **0.93** | **0.84** |
| culled 10k | 1.85 | 1.96 | 1.90 |
| geometric mean | ×1.18 | ×1.08 | (5 scenes) ×1.14 |

Two things hold across every run, including two earlier ones: culled is about ×1.9, and **multi, the one
shadowed scene, is slower than pristine stock on hearth too** (×0.84 to ×0.98, five runs). The shadow organ's
merge note says it removed trunk's shadow-pass regression; that was measured against the off path. Against
pristine, the regression the whole-frame report found on the Mac is on hearth as well. The old gate's `×stock`
column would not have shown it.

## Method

- **Pristine** is `/home/giblfiz/hearth/3rs-three-r187` (7e89746, no tracked changes), loaded unbundled from its
  `src/` like the 3rs tree. Every bench got an opt-in switch for it (commit `db98768`): raycast `?three=` /
  `THREE_TREE`, anim `three=r187` (now loads no 3rs module), parse-bed `?three=` / `PARSE_TREE`, batched `impls=`,
  shadow `STOCK=` (plus `off` and `nomv` variants), geom-test and shape-test `three=pristine&side=`. Defaults are
  unchanged. The benches reach pristine through an untracked symlink `3rs/bench/_r187 -> 3rs-three-r187`.
- **Separation.** raycast, anim, parse, geom, shape: pristine in its own page and its own Chrome process, the 3rs
  default path in another, alternated round by round. batched and shadow: pristine in its own module graph in the
  same page (their harnesses); shadow was also run with each in its own browser, and agreed within noise.
- **The off figure from the same run** was kept for each row, so the inflation can be read directly. The full
  tables, with the exact commands, per-round load and the off columns, are in the two lab notes
  (`3rs/LAB_NOTES-speed-audit-A.md`: raycast, anim, parse, batched; `-B.md`: shadow, geom, shape, mv).
- **Noise.** The box was shared with other agents' benchmarks throughout (load 5 to 21 on 8 threads). Every
  ratio is paired within a round, which cancels most of that, but read ±10% on any single row. No Mac re-runs: the
  Mac was busy. Mac-only claims (batched, geom's Box) are therefore compared across machines, and say so.

## Why the off path inflated so little here (a likely explanation, not tested)

The 35% penalty in the whole-frame report is in `render()`: `projectObject`, the render list, `renderObject`, the
uniform uploads. Those functions see slab-backed objects on the Rust path and plain objects on the off path in
the same page. Most organ benches time a kernel call against a stock JS loop that only the off path runs (the
triangle loop of a raycast, a parser, earcut, a normals pass): nothing polymorphic there. Shadow is the
exception because its stock work is `renderObject`-shaped, and that is where the inflation shows (16-25%).

## What changed because of this audit

- The gate's speed stage no longer measures `×stock` against the off path (see `3rs/gate/README.md`, "Speed"):
  pristine r187, the PR's base and the candidate each run in their own browser, with an A/A control.
- README.md's "Is it fast?" table carries the audited numbers and the whole-frame result.
- Follow-ups for the organs: shadow has no real-frame win on hearth and is slower than stock on shared-material
  shadowed scenes on the Mac (whole-frame report); raycast's 100k mid-size case and Skeleton.update need a look on
  hearth; batched and geom need hearth headlines in their own reports.

## State

Audit complete for the ten organs: eight re-measured against pristine r187 on hearth (the six off-path benches,
batched, mv), two not re-measured because their reference was already pristine (world matrix, cull). Gate change and bench switches committed on `gate-pristine-speed`.
