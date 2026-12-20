# render/s5-submit on the Mac: whole frame, 15 scenes, three builds (2026-12-20)

**Question.** Before S5 (the render-path submit stage) merges, what do the Mac's whole-frame rows say, shadowed
scenes included: s5 against trunk and against pristine r187 in its fast mode?

**Answer (summerhome, M1 Max, Chrome 159 headless, ANGLE Metal, 6 fresh pages per build per scene, all 15 scenes).**
Time ratios, so **< 1 means s5 is faster**:

| geomean, 15 scenes | render() CPU | whole frame (rAF→rAF) |
|---|---:|---:|
| s5 / pristine (fast mode) | **0.739** (×1.35 faster) | **0.738** (×1.36) |
| s5 / trunk | **0.837** (×1.19) | **0.834** (×1.20) |
| same, without the 4 unique-material scenes and glTF (10 scenes) | 0.630 / 0.759 | 0.630 / 0.758 |

S5 is a large win wherever material is shared: 0.44–0.65 of pristine, 0.64–0.76 of trunk. That holds for every
shadowed shared-material scene too. In this session trunk dcc5e35 itself is already 0.84 to 0.91 of pristine on
those scenes, so the whole-frame report's ×0.89 to ×0.97 shadow regression (trunk 76512fb) does not reproduce. Mixed: 0.87–0.92 of trunk. Mixed
10k against pristine's fast mode is 0.97 (render) and 0.95 (frame). **S5 is slower on the unique-material scenes.**

## Flagged

Every scene where s5's median is slower than trunk's or than pristine-fast's. "Paired" means the s5 page against
the trunk or pristine page with the same page index. Those ran within about 1 minute of each other, so drift over
the session cancels out.

| scene | s5 / trunk (paired p) | s5 / pristine-fast (paired p) | verdict |
|---|---|---|---|
| **unique-moving 10k** | render 1.051 (p<0.001), frame 1.036 (p=0.001); all 6 page ratios 1.02–1.09 | render **1.059**, frame **1.043** (p<0.001); every s5 page slower than every pristine page | **real regression against both**, about +1.5 ms |
| **unique 10k** (static) | render 1.043 (p=0.001), frame 1.039 (p=0.001); page ratios 1.02–1.06 | render **1.039** (p=0.004), frame **1.035** (p=0.006) | **real regression against both**, about +1.2 ms |
| unique-moving 50k | render 1.017 (p<0.001; ranges disjoint), frame 1.005 (p=0.002) | render 1.003 (p=0.80), frame 0.992 | small but real against trunk; level with pristine |
| unique-moving 10k +shadow | render 1.010 (p=0.009), frame 1.005 (p=0.003) | 0.993 / 0.990 | small but real against trunk (+0.5 ms); faster than pristine |
| multi 10k | render 1.016 (p=0.14), frame 1.018 (p=0.08); page ratios 0.98–1.03 | 0.882 / 0.889 | within noise against trunk; well ahead of pristine |
| glTF Littlest Tokyo | 0.972 / 0.965 | render 1.000 (p=0.95), frame 0.989 | level (GPU-bound, 0.4 ms of CPU) |

The pattern: every scene in which each mesh has its own material is slower in s5 than in trunk, by 0.5 to 5%.
The 10k scenes are the worst. There the per-object material and program switches dominate and S5's submit path
seems to add cost per draw instead of declining. Per the brief ("where your organ is slower than stock for a
case you know of, it declines to the stock JS path"), **unique 10k and unique-moving 10k fail rule 4 on the Mac:
they are 3.5 to 6% slower than pristine.** Worth checking whether S5's decline test (DECLINE_SHARE 0.15)
sees these scenes, where every draw changes material.

## Table: render() CPU, ms (median of 6 fresh pages)

| scene | pristine fast | pristine slow | trunk | s5 | s5 / pristine-fast | s5 / trunk [paired page range] |
|---|---:|---:|---:|---:|---:|---:|
| static 10k | 6.38 | – | 4.78 | 3.44 | 0.539 | 0.720 [0.677–0.751] |
| static 50k | 36.66 | – | 24.12 | 16.26 | 0.444 | 0.674 [0.652–0.699] |
| moving 10k | 7.38 | – | 5.52 | 3.50 | 0.475 | 0.636 [0.589–0.653] |
| moving 50k | 44.01 | – | 30.25 | 19.60 | 0.445 | 0.648 [0.634–0.657] |
| unique 10k | 29.33 | – | 29.22 | 30.47 | **1.039** | **1.043** [1.026–1.064] |
| unique-moving 10k | 29.84 | – | 30.05 | 31.60 | **1.059** | **1.051** [1.037–1.085] |
| unique-moving 50k | 166.34 | – | 163.99 | 166.81 | 1.003 | **1.017** [1.015–1.022] |
| static 10k +shadow | 12.98 | – | 11.86 | 8.43 | 0.650 | 0.711 [0.695–0.725] |
| moving 10k +shadow | 14.06 | – | 12.38 | 8.91 | 0.633 | 0.720 [0.711–0.730] |
| moving 50k +shadow | 77.37 | – | 64.93 | 49.28 | 0.637 | 0.759 [0.751–0.760] |
| unique-moving 10k +shadow | 48.60 | – | 47.79 | 48.28 | 0.993 | **1.010** [1.004–1.020] |
| multi 10k | 20.03 | – | 17.39 | 17.67 | 0.882 | 1.016 [0.979–1.032] |
| mixed 10k | 11.39 (2 of 6) | 12.50 (4 of 6) | 12.00 | 11.02 | 0.967 | 0.918 [0.892–0.942] |
| mixed 50k | 74.13 | – | 73.47 | 64.07 | 0.864 | 0.872 [0.867–0.881] |
| glTF Littlest Tokyo ¹ | 0.39 | – | 0.40 | 0.39 | 1.000 | 0.972 [0.935–1.026] |
| **geomean** | | | | | **0.739** | **0.837** |

## Table: whole frame, rAF to rAF, ms (median of 6 fresh pages)

| scene | pristine fast | pristine slow | trunk | s5 | s5 / pristine-fast | s5 / trunk [paired page range] |
|---|---:|---:|---:|---:|---:|---:|
| static 10k | 6.51 | – | 4.88 | 3.54 | 0.544 | 0.726 [0.683–0.754] |
| static 50k | 36.76 | – | 24.25 | 16.40 | 0.446 | 0.676 [0.654–0.702] |
| moving 10k | 7.50 | – | 5.65 | 3.61 | 0.482 | 0.640 [0.598–0.657] |
| moving 50k | 44.17 | – | 30.35 | 19.55 | 0.443 | 0.644 [0.636–0.698] |
| unique 10k | 29.46 | – | 29.33 | 30.48 | **1.035** | **1.039** [1.024–1.064] |
| unique-moving 10k | 29.98 | – | 30.19 | 31.28 | **1.043** | **1.036** [1.022–1.062] |
| unique-moving 50k | 166.40 | – | 164.19 | 165.08 | 0.992 | **1.005** [1.002–1.008] |
| static 10k +shadow | 13.07 | – | 11.95 | 8.55 | 0.654 | 0.715 [0.701–0.726] |
| moving 10k +shadow | 14.07 | – | 12.46 | 8.95 | 0.636 | 0.718 [0.710–0.726] |
| moving 50k +shadow | 77.51 | – | 65.06 | 49.00 | 0.632 | 0.753 [0.742–0.760] |
| unique-moving 10k +shadow | 48.78 | – | 48.01 | 48.27 | 0.990 | **1.005** [1.002–1.009] |
| multi 10k | 20.04 | – | 17.50 | 17.81 | 0.889 | 1.018 [0.984–1.031] |
| mixed 10k | 10.84 (2 of 6) | 11.97 (4 of 6) | 11.34 | 10.26 | 0.946 | 0.905 [0.896–0.921] |
| mixed 50k | 69.80 | – | 69.50 | 60.45 | 0.866 | 0.870 [0.859–0.879] |
| glTF Littlest Tokyo | 0.45 | – | 0.46 | 0.45 | 0.989 | 0.965 [0.934–1.040] |
| **geomean** | | | | | **0.738** | **0.834** |

¹ glTF render CPU is the CPU part of the whole-frame phase, not phase 1. With one build per page, phase 1's
rounds for this 0.4 ms, GPU-bound scene flip between about 0.37 and about 1.5 ms, in all three builds alike.
The likely cause is GPU back-pressure: rAF then outruns the 2 ms of GPU work. The frame-phase CPU is stable.

**Pristine bimodality.** Only mixed 10k shows it: pristine pages p3 and p5 at 11.30 and 11.48 ms (fast mode), and
p1, p2, p4 and p6 at 12.37 to 13.24 ms (slow mode). Those are the same levels as `mixed.md`'s lottery (fast 11.1 to 11.3,
slow 12.0 to 12.3; p4 here is inflated by a slow stretch that hit all three builds). Neither trunk nor s5 is
bimodal there. Against pristine's slow mode, s5's mixed 10k is 0.88 (render) and 0.86 (frame). No other scene
has a gap between modes larger than its spread within a mode, so for the other 14 scenes "fast" means all 6 pages.

## Method

- **Builds:** pristine `~/3rs/three-r187` (7e89746); trunk `git archive dcc5e35`; s5 `git archive 288307d` (the
  branch head 011d89e adds only bench output and the report, no `src/`). Each tree was loaded unbundled from
  `src/Three.js`, with node_modules symlinked to pristine's. The committed `src/wasm/*` was used as is.
- **One build per page:** `run.mjs <tree> <tree> out.json --only <scene> --variants stock`, which is the
  whole-frame harness unchanged (`3rs/reports/whole-frame-2026-12-20.md`), with a single variant and a new
  headless Chrome (via `~/3rs/tools/chrome-muted`) for every build × scene × page: 270 browsers. The parameters
  are full: 60 warm-up ticks, 8×40 CPU ticks, then 12 blocks of 20 timed frames. Per page, render CPU = median of the
  8 round medians, frame = median of the 12 block medians. The "frame + GPU wait" column was recorded but is
  not reported here.
- **Order:** page-major, scenes in the harness order, and within each (page, scene) the build order rotated.
  So the three builds of one page index ran back to back, which is what makes the paired ratios meaningful.
  6 pages for every scene, 50k scenes included. 15:21 to 18:25 UTC.
- **Noise:** the paired t-test is on the log ratios of the 6 pages. Load average at scene start was 1.6 to 3.5
  for most runs. Another user's load reached 7 to 24 for a few minutes on several occasions, e.g. at mixed
  10k p2 and multi p6. Those pages are kept. Medians and pairing absorb them, and no flag depends on one page.
  The whole-frame report's "±0.05 between sessions" applies to comparisons across sessions. Here all three
  builds ran in the same session, so the 1–2% flags are real for this machine and day but small.
- **Not measured:** GPU wait, hearth (x86), headed or vsynced browsers, pixels and correctness.
- **Raw data and scripts** (outside the repo): `/home/giblfiz/hearth/3rs-bench-wholeframe/results/s5-mac/`
  (`p<page>_<scene>_<build>.json`, `drive.sh`, `an.py` → `summary.json`, `an2.py` → these tables, `drive.log`
  with load per run). The Mac copies have been removed.
