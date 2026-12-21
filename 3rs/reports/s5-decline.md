# S5 decline: what declining cost, and making it cost what trunk pays (2026-12-20)

**Question.** On the Mac's whole-frame bench (`s5-mac-wholeframe.md`), S5 was slower than trunk and pristine on
the four unique-material scenes, which it declines to plan: unique-moving 10k 1.051 (render) / 1.036 (frame),
unique 10k 1.043 / 1.039, unique-moving 50k 1.017 / 1.005, unique-moving 10k +shadow 1.010 / 1.005. Where an
organ declines, declining must cost nothing. What did the decline path still do, and can it stop?

**Answer.** It did three things, found one at a time. All three are fixed on `cov-submit` (b0f4501). Mac, 6 fresh
pages per build, all four unique scenes are now level with trunk within noise (0.987 to 1.015, p 0.13 to 0.91). The
shared-material, shadowed and mixed wins are unchanged.

1. **Cull synced the organ's facts every render of a declined table** (about 1 ms at 10k). `DrawItems.facts` was
   `want[0] || want[1] || want[2]`, and `want` started `[true, true, true]`. three never calls `renderObjects` for
   an empty list, so the transmissive and transparent lists never cleared theirs. Cull therefore ran
   `materialFlags` and `geometryFacts` for every distinct material and geometry on every frame (10k + 10k in
   `unique`). Hearth profile, unique 10k: cull plus the geometry update took 2.76 ms per frame in trunk, 3.88 ms
   before the fix, 2.45 ms after. Median render() was 50.88 / 53.47 / 50.92 ms.
2. **A symbol property on every material** (`kMClass`, the cached material class). The first two planned renders
   of a `unique` list re-read their rows' facts (`resync`), and that put the symbol on all 10k materials. On the
   Mac, three's own draw path then stayed about 2% slower for the rest of the page. Eight fresh pages each, unique
   10k against trunk: 1.022 with the symbol, 1.003 without. The organ never called: 1.000 and 0.987. Not causes:
   the probes (never probing: 1.016 to 1.019), `init`'s malloc and the `mv` column (1.023 and 1.041, within the
   ±1.5% batch noise of the symbol's level).
3. **setProgram looked up `p_uniforms.map.normalMatrix` twice per draw.** S5 added the second lookup for
   `mvSync`'s `nm` argument. One lookup now serves both (`WebGLUniforms.setValue`'s body inlined for that
   uniform).

## What changed (src)

- `submit.js`, **decide before planning.** First a bound with no kernel call, only while the list is not already
  planning well (its first renders, a probe). Every draw whose material differs from the previous draw's starts a
  run, so `1 - runs / n` caps the FAST share. If the cap is under `DECLINE_SHARE`, the list is not planned: no
  `init`, no resync, nothing written to its resources or objects. It is checked again after `PROBE_EVERY` renders.
  That costs one pass over `list[ i ].material`, about 10k loads every 60 renders. Lists that pass the bound
  are judged by their real plan, as before. A probe after a low plan is one plan, and each probe that stays low
  doubles the wait (60 → 480).
- `want` starts false and only a planned list sets it. A list that is not taken clears it. `DrawItems.facts`
  starts false. So cull syncs the facts only for a render in which a list of the table is planned. With the
  organ off, cull syncs none, where it used to sync them every render.
- `render.js` `materialFlags` works out the class at every sync (a chain of `isX` reads) instead of caching it on
  the material.
- **Latent bug found on the way** (the gate's coverage caught it: submit 85% → 64% after the change above).
  `resync` reads one list's rows but marked the whole table's facts valid, so a later list in the same render
  trusted rows nobody had read. That was masked while cull synced the facts every render. Validity is now per
  list (`fAt`, `fEp`, `fSh` beside cull's table-wide `factsAt`). Also: a list drawn by three's loop (declined, or
  not taken) may run object and material hooks that the epoch does not count, so it marks the table's facts stale
  for the lists after it (`factsStale`, O(1)). Coverage back to 85% (5,148 / 452, the same as before the change).
- `WebGLRenderer.js` setProgram: the `normalMatrix` lookup (item 3).
- `3rs/diff/scenarios/growth-stress.js` (from trunk's fix/robust): it recorded the whole wasm memory for each
  `( data, srcOffset, srcLength )` upload, failing with "Array buffer allocation failed", and dropped the offset
  when forwarding. Same fix as `mv-draw.js` in 288307d. Now BIT-EXACT.

## Mac whole frame, final (b0f4501)

summerhome, M1 Max, Chrome 159 headless, ANGLE Metal. One fresh browser per build per scene per page, 6 pages,
page-major, build order rotated. The harness is `3rs-bench-wholeframe` unchanged (60 warm-up, 8×40 CPU ticks,
12×20 frames), the method of `s5-mac-wholeframe.md`. Pristine is `~/3rs/three-r187` (7e89746), trunk is 00834af,
s5 is b0f4501. Ratios are paired by page index (geometric mean of the 6 page ratios), page range in brackets, p
from a one-sample t-test on the log ratios. **< 1 means s5 is faster.** 23:18 to 01:13 UTC (stretches of
outside load 9 to 21 at some p4 and p6 starts; pairing absorbs them).

| scene | trunk render / frame ms | s5 render / frame ms | s5 / trunk render | s5 / trunk frame | s5 / pristine render / frame | before (s5-mac-wholeframe, s5/trunk render / frame) |
|---|---:|---:|---:|---:|---:|---:|
| unique 10k | 29.07 / 29.38 | 29.44 / 29.54 | 1.015 [0.990–1.043] (p=0.13) | 1.012 (p=0.17) | 0.998 / 0.997 | 1.043 / 1.039 |
| unique-moving 10k | 30.17 / 30.43 | 30.19 / 30.21 | 0.993 [0.964–1.020] (p=0.47) | 0.987 (p=0.20) | 0.994 / 0.996 | 1.051 / 1.036 |
| unique-moving 50k | 164.76 / 164.59 | 163.72 / 163.69 | 0.994 [0.973–1.018] (p=0.35) | 0.999 (p=0.89) | 0.986 / 0.986 | 1.017 / 1.005 |
| unique-moving 10k +shadow | 47.37 / 47.47 | 47.32 / 47.45 | 1.001 [0.988–1.021] (p=0.85) | 1.001 (p=0.91) | 0.977 / 0.976 | 1.010 / 1.005 |
| static 10k | 4.76 / 4.86 | 3.44 / 3.55 | **0.726** [0.687–0.792] | 0.732 | 0.538 / 0.544 | 0.720 / 0.726 |
| moving 10k | 5.56 / 5.66 | 3.42 / 3.53 | **0.613** [0.583–0.647] | 0.621 | 0.459 / 0.466 | 0.636 / 0.640 |
| static 10k +shadow | 11.88 / 11.98 | 8.44 / 8.56 | **0.713** [0.698–0.735] | 0.714 | 0.650 / 0.651 | 0.711 / 0.715 |
| mixed 10k | 12.00 / 11.41 | 10.75 / 10.06 | **0.896** [0.882–0.918] | 0.876 | 0.908 / 0.886 | 0.918 / 0.905 |
| multi 10k | 17.42 / 17.56 | 17.91 / 17.99 | 1.023 [0.997–1.057] (p=0.04) | 1.021 (p=0.04) | 0.896 / 0.899 | 1.016 / 1.018 |

The unique 10k row is backed by three more 8-page series of trunk against the fixed tree (fresh pages, order
rotated). On aa01eaa, which behaves the same as b0f4501 on these scenes, s5/trunk was 1.002 and 1.005, and the
organ never called was 0.994 and 0.998. Between-batch noise for one build pair is about ±1.5% on this Mac.

**multi 10k is not a decline case** (FAST share about 0.99; it is planned) and is unchanged by this work.
Four 6-page batches gave s5/trunk 1.016, 1.020, 0.993, 1.023. The same tree with the organ never called gave
1.002. A Mac profile shows S5 saving about 4.7 ms of JS per frame there. But `uniformMatrix4fv( loc, false,
wasmF32, offset, 16 )` costs about 2.7 times what three's `uniformMatrix4fv( loc, false, smallArray )` costs per
call (0.78 → 2.12 ms per frame for the same calls). In a tight render loop under the profiler, s5 is ahead (17.2–17.7
against 18.2–18.3 ms). In the rAF-paced bench it is about 2% behind. I tried staging the uploads through three
small Float32Arrays: Mac 0.999 (no gain), hearth 8–9% worse on static and multi. Reverted. Open (below).

## Gate (b0f4501)

```
[gate    3s] oracle: PASS  4985 cases × 3 configurations, all bit-exact  (2.6 s)
[gate    9s] size: PASS  kernel.wasm 24,381 B (new); three.core.js + three.module.js +449,566 B  (8.7 s)
[gate   13s] bundle: PASS  5 entries against 00834af46: all within 2 KB min+gzip and no new wasm module; largest change +6,694 B (WebGLRenderer app); 5 declared in 3rs/BUNDLE-CHANGES.md  (12.7 s)
[gate   16s] unit: PASS  +0 −0  (15.3 s)
[gate  263s] diff: PASS  13 scenarios, 1226078161 cases, 0 mismatches, max abs diff 0  (247.1 s)
[gate  312s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)  (49.5 s)
[gate  314s] coverage: PASS  10 organs counted: ... shadow 100% (100%), shape 75% (75%), submit 85%; no reference count for submit
[gate  323s] churn: PASS  952,000 objects in 56 bursts (8 with forced gc) ...
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
```

Submit differential (`3rs/test/render/submit/run.mjs`): 14/14 IDENTICAL, default (11 scenes with FAST draws)
and `--nodecline` (12). `node 3rs/shake-report.mjs`: tree-shaking unchanged.

## Method notes

- Hearth was used for finding (CDP sampling profiles at 100 µs, `prof.mjs`). Each answer was checked on the Mac,
  because the Mac's effects are not hearth's: hearth showed parity after fix 1 alone, while the Mac still showed
  2–3% until the symbol went.
- `3rs/bench/submit`'s same-page `s5off` variant is not a clean control. It left `DrawItems.facts` at its initial
  value (true before this work), so cull synced the facts every render, and it shares JIT feedback with `s5`.
- Raw data and scripts (outside the repo): `/home/giblfiz/hearth/3rs-bench-wholeframe/results/s5-decline-mac/`.
  It holds `final-b0f4501/` and its table, `drive-67ff617/` (fix 1 only; unique 10k still 1.034 there),
  `series/` (the fresh-page A/B batches), `profiles-mac/`, `profiles-hearth/`, and the drivers. The Mac copies
  are removed.

## State

- **Merge-ready: yes.** Branch `cov-submit`, src final at b0f4501, gate `--quick` PASS on b0f4501 (later commits
  are notes and this report only). Contains trunk 00834af and f526cb3.
- **Speed:** the four unique scenes are level with trunk (0.987–1.015, none significant) and at or under pristine.
  The shared, shadowed and mixed wins are kept (static 0.726, moving 0.613, static+shadow 0.713, mixed 0.896 of
  trunk).
- **Open, not this task's:** multi 10k on the Mac is planned and about 2% behind trunk (still 0.90 of pristine).
  The cause is the slice-form matrix uploads from wasm memory, which cost per call in Chrome/Metal. Candidates:
  stage only where the platform shows it (a measured, per-renderer choice), or make the decline rule also weigh
  geometry-switching FAST draws, which save the least. The hole fixed above (hooks in a list drawn by three's loop,
  then a planned list after it in the same render) has no dedicated differential scene yet. A transparent list
  after a hooked opaque list would be the test.
