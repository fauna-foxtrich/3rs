# Pristine r187, pristine r188 and trunk on the 15 whole-frame scenes

**Not measured yet.** The maintainer runs it once, on the combined trunk, with one command on hearth:

    bash 3rs/bench-fresh/baseline.sh            # or: baseline.sh <commit or branch>; default trunk

**Expected duration: 35 minutes of Mac time** (270 pages: 15 scenes x 3 builds x 6 fresh pages; about 5.6 minutes a round),
taken in 8 to 10 locked batches of under five minutes, plus whatever the queue holds between them. It is one job in the
queue at a time. If it is interrupted, the same command goes on where it stopped. It ends by printing the tables (frame and
CPU, against r187 and against r188, 95% bootstrap intervals, geometric means) and writes `3rs/reports/r188-data/<commit>.jsonl`.

A smoke run (`SMOKE=1`, one very short page per cell, 2 minutes of Mac time) passed on 2026-12-23: all 45 cells load and
draw, r188 included.

## Method

- The three trees come from git each time: r187 is our import commit 7e89746, r188 the upstream tag `r188` (ef8cc64), trunk
  the commit named. Each build has its own page in its own browser process, order rotated every round.
- Scenes: `3rs/bench-survey/scenes.js`, the same code for all three; the glTF model is the same file in all three.
- Frame is rAF to rAF with vsync and the frame limit off; CPU is mutate + render() on the main thread.
- It sources `~/3rs/tools/env.sh`, so Chrome's profiles go where Spotlight does not look. Spotlight's and the machine's load
  are recorded with every page, and the last line printed gives their maxima.
- `gltf:1` is a frame of about half a millisecond limited by the GPU's clock state; its `frame` ratio may be wide. Look at
  its CPU ratio before drawing a conclusion from it.

## Proposed wording for the README's speed section (fill in from the tables)

> **Whole frame**, on a real GPU (Apple M1 Max, Chrome [version], Metal), rAF to rAF, each build in its own page, six fresh
> pages a side, 15 scenes; time as a fraction of three's, so lower is faster:
>
> - **Geometric mean: [x.xx, 95% interval a-b] of pristine r187 (×[1/x]), and [y.yy, c-d] of r188**, the current three.js release.
>   3rs is built on r187; r188 itself runs at [z.zz] of r187 on these scenes.
> - Shared materials: [range] (×[range]), shadowed scenes included.
> - Every mesh with its own material: [range].
> - Mixed scenes: [range]; several shared materials (multi 10k): [value]; a GPU-bound glTF example: [value].

r188 over r187 is not printed as such; it is the r188 column of the table against r187.
