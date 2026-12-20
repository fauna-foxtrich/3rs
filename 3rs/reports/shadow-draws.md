# shadow-draws: why trunk's shadowed frames were slower than stock r187 on the M1 Max, and the fix

Branch `fix/shadow-draws` off trunk 2f8eb2b, 2026-12-20. Measured on summerhome (M1 Max, Chrome 159 headless,
ANGLE Metal) against **pristine r187** (`~/3rs/three-r187`), with real draws. Lab notes:
`3rs/LAB_NOTES-shadow-draws.md`. Tools: `3rs/bench/shadow-draws/` (profiler and analysis scripts, the whole-frame
harness copy used for the before/after runs, and their JSON in `wf-results/`).

## Cause

Per draw, trunk's `renderBufferDirect` reads the world matrix twice through `worldOf( object )`: once for
`frontFaceCW` and once in `setProgram` for the `modelMatrix` uniform. These are two of the grandfathered in-body
`worldOf` lines in RENDER-SEAM §8. Stock reads one own property here. `worldOf` makes four symbol-keyed loads
(`kMatrixWorld`, `kForeign`, `kSlot`, `kWV`). It is called from about 40 sites with every class in the library
(lights, cameras, bones, groups, scenes), so V8's feedback for those loads is megamorphic. A CPU profile of
static 10k + shadow, one build per browser, 120 frames:

| ms per frame (main + shadow pass, 20,001 draws) | stock | trunk 2f8eb2b |
|---|---:|---:|
| `worldOf` self | – | 0.79 |
| the frontFaceCW line in renderBufferDirect | (not in the top lines) | 0.79 |
| the modelMatrix line in setProgram | (not in the top lines) | 0.77 |
| render() | 13.05 | 14.43 |
| shadow pass | 4.17 | 5.49 |

That comes to about 2.35 ms per frame, roughly 60 ns per call. The shadow organ itself was not the problem: it took
every walk (coverage 560 handled, 0 declined) and its kernel plus JS loop cost less than stock's walk
(`intersectsObject` + `multiplyMatrices` + `renderObject`). Nothing hands out the mirror. No `matrixWorld` getter
appears in either profile, and the shadow kernel already writes `modelViewMatrix`. The organ/shadow merge missed
this because it was measured with `renderBufferDirect` stubbed out (`NODRAW=1`), and both reads are inside the
draw. The main pass pays the same cost, but there the gains elsewhere hide it.

## Fix (commit ddb35ac)

`src/wasm/slab.js` gains `worldOfDraw`. Its body is the same as `worldOf`, but it is a separate function, so V8
keeps separate inline-cache feedback for it. The two per-draw sites in `WebGLRenderer.js` call it instead of
`worldOf`. Only drawn objects reach it, so its loads stay monomorphic in a fresh page. The reads, the version check
and the refill are the same as before, and nothing is handed out, so the draw stream is the same. The diff is
+28 lines in slab.js and 3 changed lines in WebGLRenderer.js (the import and the two grandfathered `worldOf` lines,
renamed). Neither line is a new in-body edit. The fix does not touch cull.js, WebGLRenderLists, Object3D accessors,
mv.js, shadow.js or the kernel.

Same profile after the fix: render() 12.35 ms (stock 13.05), shadow pass 4.54 ms (stock 4.17).

## Before / after on the Mac against pristine r187

The whole-frame harness (`3rs-bench-wholeframe`, unchanged) ran on the same machine in one session, 09:33 to
10:30 UTC. "before" = trunk 2f8eb2b, "after" = ddb35ac. Ratio = stock ÷ trunk (>1: trunk faster), median of 12
paired blocks, 95% CIs in `wf-results/`. Mac load was 2 to 6, and briefly 21 during the "before" run (Spotlight
indexing the copied trees, plus another user's scraper).

**Full run** (one page, 15 scenes in sequence; whole frame rAF→rAF, with render CPU and frame + GPU wait in brackets):

| scene | before | after |
|---|---|---|
| static 10k | 1.30 (1.27, 1.18) | 1.31 (1.27, 1.18) |
| static 50k | 1.21 (1.19, 1.16) | 1.21 (1.21, 1.15) |
| moving 10k | 1.10 (1.13, 1.06) | 1.10 (1.10, 1.05) |
| moving 50k | 1.20 (1.19, 1.17) | 1.21 (1.21, 1.18) |
| unique 10k | 1.04 (1.04, 1.02) | 1.05 (1.05, 1.03) |
| unique-moving 10k | 1.06 (1.06, 1.04) | 1.05 (1.05, 1.03) |
| unique-moving 50k | 1.03 (1.08, 1.05) | 1.06 (1.08, 1.08) |
| **static 10k +shadow** | **0.91** (0.91, 0.91) | **1.01** (1.01, 0.99) |
| **moving 10k +shadow** | **0.97** (0.98, 0.96) | **1.07** (1.08, 1.05) |
| **moving 50k +shadow** | **1.01** (1.04, 1.00) | **1.09** (1.12, 1.08) |
| unique-moving 10k +shadow | 1.04 (1.05, 1.04) | 1.01 (1.04, 1.03) |
| multi 10k (shadowed sun) | 1.07 (1.08, 1.05) | 1.11 (1.13, 1.09) |
| mixed 10k | 1.02 (0.98, 1.03) | 1.05 (1.00, 1.04) |
| mixed 50k | 1.10 (1.09, 1.08) | 1.09 (1.08, 1.08) |
| glTF Littlest Tokyo (GPU-bound) | 0.91 (0.95, 0.98) | 1.01 (0.85, 0.97) |
| **geometric mean** | **×1.059** (1.065, 1.048) | **×1.092** (1.081, 1.069) |

**Fresh pages** (one browser per scene and build; whole frame, with the shadow pass in ms, stock / trunk):

| scene | before | after |
|---|---|---|
| static 10k +shadow | 0.88 (4.14 / 5.55) | **1.05** (4.34 / 4.78) |
| moving 10k +shadow | 0.92 (4.12 / 5.74) | **1.07** (4.13 / 4.80) |
| moving 50k +shadow | 0.99 (21.59 / 28.14) | **1.15** (21.42 / 23.70) |
| multi 10k | 1.04 (5.60 / 6.82) | **1.12** (5.53 / 6.14) |
| mixed 10k | 1.00 | 1.01 |

The shadow pass in the full run, stock / trunk ms, before → after: static 10k 6.16 / 8.33 → 6.12 / 7.32, moving
10k 6.16 / 8.14 → 6.21 / 7.20, moving 50k 29.77 / 37.30 → 29.39 / 33.18.

Reading:

- **The shadowed rows are no longer slower than stock.** Every shadowed shared-material row is now at or above
  stock in both regimes: ×1.01 to ×1.15, where before they were ×0.88 to ×1.01.
- **No non-shadow row regressed.** They moved by 0.01 or less, apart from unique-moving 50k and mixed 10k
  (each up 0.03). The one ratio that fell is the glTF scene's render CPU, ×0.95 → ×0.85, which is 0.43 against
  0.53 ms. That is inside the noise the earlier report gave for this scene (its own figure was ×0.86), and its
  whole frame went ×0.91 → ×1.01. unique-moving 10k +shadow went 1.04 → 1.01 on whole frame, but its render CPU
  ratio held (1.05 → 1.04).
- **The shadow pass on its own is still slower than stock**, by 0.4 to 0.7 ms at 10k casters in a fresh page and
  about 1.0 to 1.2 ms in the long run. The fix removed about half the gap in the long run and about two-thirds
  in a fresh page. The frame still comes out ahead, because the main pass gains more than this.

## What is left in the shadow pass (not fixed, with evidence)

From the profile of moving 10k + shadow in a fresh page, ms per frame, trunk − stock, only the time under
`shadowMap.render`:

- `setProgram` self +0.18, `useProgram` +0.11, `countLightProbeGrids` +0.06. These are spread over the
  `needsProgramChange` chain, with no single hot line. My reading is cache misses on larger objects or a different
  tiering, not an extra code path. `--trace-opt --trace-deopt` showed the same kinds and counts of deopts for stock
  and trunk.
- `worldOfDraw` +0.13. Passing the matrix from `renderBufferDirect` into `setProgram` would save about half of
  that, but stock re-reads `matrixWorld` after `getProgram`, which can run user code (`onBeforeCompile`). Doing it
  exactly needs an epoch check, so I left it.
- Page history makes it worse for both builds. In the long-run regime, reproduced with `PRE=` four prior scenes,
  stock's shadow pass goes 4.2 → 6.4 ms and trunk's 4.5 → 7.8. The extra is mostly self time on the `setProgram`
  call line in `renderBufferDirect`, 2.07 against 1.15 ms. With the four symbol loads per `worldOfDraw`, it is
  plausible that once enough classes have been drawn in the page they go megamorphic again (mixed scenes draw
  Sprites, Lines, Points and InstancedMesh through it). If so, the structural fix keeps the mirror and the version
  on the slot handle (`o[kSlot]`), so that a read is one keyed load followed by monomorphic loads. That changes
  slab.js's object layout, which belongs to the seam's owners (S4's accessors), so I did not do it here.

## Gate (on ddb35ac, the final code commit; this report and the lab notes were added after it)

`GATE_PORT=8540 node 3rs/gate/run.mjs --quick --base 7e89746`:

```
[gate    6s] oracle: PASS  4985 cases × 3 configurations, all bit-exact  (2.8 s)
[gate   19s] size: PASS  kernel.wasm 17,927 B (new); three.core.js + three.module.js +379,879 B  (15.4 s)
[gate   25s] bundle: PASS  5 entries against 2f8eb2bd7: all within 2 KB min+gzip and no new wasm module; largest change +0 B (Object3D only)  (21.7 s)
[gate   27s] unit: PASS  +0 −0  (25.6 s)
[gate  405s] diff: PASS  12 scenarios, 1223038869 cases, 0 mismatches, max abs diff 0  (377.5 s)
[gate  516s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)  (111.4 s)
[gate  528s] coverage: PASS  9 organs counted: ... shadow 100% (100%) ...
[gate  548s] churn: PASS  952,000 objects in 56 bursts ...
PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
```

`node 3rs/shake-report.mjs`: tree-shaking works. Object3D-only keeps KERNEL; Scene+Mesh keeps KERNEL GEOM;
+Raycaster adds RAYCAST; +AnimationMixer adds ANIM.

## Reproduce

On the Mac: `~/3rs/wt-shadow-draws` (a copy of this worktree). Profiles:
`node 3rs/bench/shadow-draws/prof.mjs <stock> <trunk> out/x static:10000:shadow [frames]`, which also takes
`TREES=`, `PRE=` (page history) and `JSFLAGS=`. Then `under.cjs <profile> 'ShadowMap.render'` and
`lines.cjs <profile> <fn> [ancestor]`. Before/after: `3rs/bench/shadow-draws/wf/go.sh` on the Mac. Analyse with
the harness's `analyze.cjs` on a copy whose path does not contain "shadow". It takes the shadow flag from the file
name, so under `shadow-draws/` it labels every row "+shadow".

## State

- **Merge-ready: yes.** ddb35ac is the fix. The commit after it adds this report and the lab notes.
- **Gate:** `--quick --base 7e89746` PASS on ddb35ac (trace: 25/25 call streams identical).
- **Speed (M1 Max, against pristine r187):** shadowed shared-material scenes went from ×0.88–1.01 to ×1.01–1.15
  whole frame. Geomean over 15 scenes in the long run went ×1.059 → ×1.092. No non-shadow row regressed beyond noise.
- **Left:** the shadow pass alone is still 10 to 20% above stock's (0.4 to 1.2 ms at 10k). The likely remaining
  lever is a one-load `worldOf` (mirror and version on the slot handle), which belongs to the seam/S4 owners.
  Not measured: hearth (x86) after the fix, and a headed or vsynced browser.
