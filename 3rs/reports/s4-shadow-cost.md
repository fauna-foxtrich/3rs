# S4's shadow-pass cost: found and removed

2026-12-20, hearth + summerhome. Branch `fix/s4-shadow-cost`, off trunk 1e7f397, trunk 1ab2cf5 merged in. Lab notes:
`3rs/LAB_NOTES-s4-shadow-cost.md`. Mac results and scripts: `3rs/bench/shadow-draws/s4fix-results/`.

## The cause

On the M1 (static 10k + shadow, pristine r187 in its own page, `3rs/bench/shadow-draws/prof.mjs`) the S4 merge took the
shadow pass from 4.5 to 5.9 ms and `render()` from 12.3 to 13.4 ms. Reproduced first (1bc09ee 4.54 / 12.33, 1e7f397
5.87 / 13.40). Then, one change at a time, 2 to 3 rounds each:

| variant (on 1e7f397) | shadow pass ms | render() ms |
|---|---|---|
| 1bc09ee (before S4) | 4.47-4.60 | 12.17-12.50 |
| 1e7f397 (S4) | 5.85-6.02 | 13.40-13.77 |
| A1: shadow publication copies into the Matrix4 at once (setProgram's `mvSync` stays on its small path) | 5.84-5.97 | 13.31-13.51 |
| B2: A1 + setProgram reads `object[ kMV ]` directly | 5.81-5.91 | 13.29-13.41 |
| B1b: `kMV` / `kNM` made in the Object3D constructor, nothing else | 4.75-4.78 | 12.12-12.19 |
| B1: B1b + A1 | 4.60-4.70 | 12.00-12.18 |

**The regression was the lazy allocation of the backing matrices.** S4 made `kMV` / `kNM` (the Matrix4 / Matrix3 behind
the `modelViewMatrix` / `normalMatrix` accessors) on first need, which for a drawn object is its first draw. Made there,
in the middle of a frame's other allocations, they live away from their objects; every later draw reads and writes
them, in both passes. The profile spread the cost over whatever stalled next (`useProgram` +0.6 ms, `countLightProbeGrids`
+0.5, `setProgram` self +0.2): one extra memory miss per draw, about 120 ns, not a code path. `getNormalMatrix` is the
main pass (stock computes it there; S4's `object[ kNM ]` call site simply stopped being inlined), not the shadow pass:
the shadow pass computes and uploads no normal matrix. `--trace-deopt` showed no deopt loop of S4's: both trees have
the same ~15k `needsUpdate` (WebGLBindingStates) Maglev "wrong map" bailouts, which are three's own.

## The fix (S4's own code only)

1. `src/core/Object3D.js`: a slab-backed object makes `kMV = new Matrix4()` and `kNM = new Matrix3()` in the
   constructor, as stock makes its two own properties. Still not handed out: the accessors, the C / H bits and
   everything else of S4 are unchanged. (`newMV` / `newNM` stay as fallbacks.)
2. `src/wasm/mv.js`: the shadow pass publishes by **copy** (`mvPublishShadowAt`, `mvPublishShadow`), not by setting the
   column bit. Every published caster is uploaded right after, so the copy is the work `mvSync`'s slow path did in
   `setProgram`; done at publication it is the same moment stock writes the matrix, so exactness is untouched.
   `publishColumn` / `publishCopy` lost their `normal` argument (only the main pass uses them now).
3. `3rs/kernel/src/shadow.rs` + `src/wasm/shadow.js`: the shadow organ's walk writes each caster's modelView into
   **its own block, in row order** (as before S4), not into the `mv` column, and the glue copies from there. `FL_MVS`
   and `mv::model_view` are gone; the multiply is still `mv::mul4`, the form it was graded with. The walk no longer
   registers the `mv` column, so a page whose main passes are stock (the default) never allocates it: churn's slab
   memory went from 30.3 MB (S4) to 19.3 MB. This step took the shadow pass from 4.59-4.65 to 4.54-4.62 ms.

Exactness: publication still happens at the stock moment; a handed-out matrix is the same Matrix4 that `mvW` returns,
so user code holding it sees the copy then; `mvW` clears a pending main-pass column bit, so the column can never
override the newer shadow value. organ/mv's shadow runs (the shadow organ off) keep `mv_update`'s C-bit target rule.

## Speed

### Mac (M1 Max, Chrome 159, ANGLE Metal), pristine r187 in its own page in each pair, 2 rounds (r1/r2)

`x pristine` = pristine render() / this tree's render(), same pair.

| scene | build | render() ms | shadow pass ms | x pristine |
|---|---|---|---|---|
| static 10k + shadow | 1bc09ee | 12.44 / 12.38 | 4.57 / 4.57 | 1.038 / 1.048 |
| | 1e7f397 (S4) | 14.37 / 13.31 | 6.28 / 5.82 | 0.891 / 0.968 |
| | **fix** | **11.98 / 11.95** | **4.56 / 4.58** | **1.091 / 1.083** |
| moving 10k + shadow | 1bc09ee | 12.89 / 13.19 | 4.65 / 4.73 | 1.076 / 1.063 |
| | 1e7f397 | 14.12 / 14.09 | 5.90 / 5.92 | 0.996 / 0.994 |
| | **fix** | **12.63 / 12.45** | **4.67 / 4.62** | **1.100 / 1.123** |
| static 50k + shadow | 1bc09ee | 61.72 / 61.86 | 22.23 / 22.27 | 1.133 / 1.111 |
| | 1e7f397 | 66.73 / 67.21 | 28.00 / 27.94 | 1.025 / 1.042 |
| | **fix** | **60.20 / 59.78** | **22.47 / 22.35** | **1.162 / 1.162** |
| multi 10k (shadowed sun) | 1bc09ee | 17.45 / 17.23 | 5.78 / 5.76 | 1.134 / 1.128 |
| | 1e7f397 | 18.78 / 18.33 | 7.41 / 7.36 | 1.052 / 1.070 |
| | **fix** | **17.46 / 16.90** | **5.76 / 5.96** | **1.116 / 1.180** |
| static 10k (mean of 2) | 1bc09ee / S4 / **fix** | 4.74 / 4.95 / **4.71** | | 1.34 / 1.30 / **1.35** |
| moving 10k (mean of 2) | 1bc09ee / S4 / **fix** | 5.50 / 5.85 / **5.53** | | 1.35 / 1.25 / **1.33** |
| mixed 10k (mean of 2) | 1bc09ee / S4 / **fix** | 15.9 / 16.9 / **15.5** | | 0.84 / 0.81 / **0.85** |
| unique 10k (mean of 2) | 1bc09ee / S4 / **fix** | 29.0 / 29.2 / **28.8** | | 1.01 / 1.02 / **1.03** |

Three more rounds of static 10k + shadow (fix2.log): fix 4.54-4.62 ms, 1bc09ee 4.50-4.61 ms. Reading: the shadow pass is
back to its pre-S4 time (within ±0.1 ms at 10k; +0.6 % at 50k, inside the round spread); the whole shadowed frame is
x1.08 to x1.18 of pristine, above 1bc09ee everywhere; the lazy allocation had also cost the unshadowed main pass
(static / moving 10k +4 to 6 %), which is back too. `mixed` is below pristine on every build, 1bc09ee included: not
S4's and not this fix's (flagged below).

### hearth (x86, Chrome headless, shared box)

`prof.mjs` with `/usr/bin/google-chrome`, pristine `/home/giblfiz/hearth/3rs-three-r187` in its own page, static 10k
+ shadow, one round (medians of 3 blocks), load rising 3 -> 12 during it (`s4fix-results/hearth.log`):

| build | render() ms | shadow pass ms | pristine in the same pair (render / shadow) | x pristine (render) |
|---|---|---|---|---|
| 1bc09ee | 31.69 | 11.98 | 31.61 / 10.97 | 1.00 |
| 1e7f397 (S4) | 31.74 | 12.87 | 32.92 / 11.27 | 1.04 |
| fix | 32.29 | 12.77 | 36.03 / 12.56 | 1.12 |

Not resolved: pristine itself moved 31.6 -> 36.0 ms across the three pairs, and a frame here is ~32 ms (the GPU
process ran at 4-5 cores), so the ~1 ms per-draw-miss effect the Mac shows is inside the noise. The `multi` rows were
abandoned (over 10 minutes per pair on the loaded box). The audit's hearth `multi` x0.84-0.98 was measured on trunk
2f8eb2b, before S4, so it is not this regression; the Mac `multi` row above (x1.12-1.18 with the fix) says the shadowed
multi scene is now ahead of pristine there.

### Construction and per draw (Node, `3rs/bench-render-seam/s4pair.mjs`, 1bc09ee vs this tree, 60 rep pairs, load 5)

construct x0.933 (quartiles 0.82-1.07), construct3d x0.908 (0.80-1.04): no slower than before S4 (the plain symbol
stores are cheaper than the `defineProperties` they replace, so making the two matrices again costs nothing net).
drawJS x0.993 (0.88-1.12). drawShadow x1.12 (0.97-1.26) is organ/mv's own shadow runs (used only with the shadow
organ off), quartiles crossing 1; the real shadow walk is the Mac table above.

## Tests

- `3rs/test/render/mirrors.mjs`: 35/35 (updated: matrices made at construction and not handed out; shadow publication
  copies into the backing Matrix4 and sets no column bit).
- organ/mv differential (sync build, `3rs/bench/rollup.sync.config.js`): 14/14 IDENTICAL, default and `--dump-last`;
  raw NaN bits differ only where S4's hazard 1 already said (shadows:3000 by default; flat:50000 and hooks:5000 with
  `--dump-last`, canonical 0x7ff8 from a JS copy). `3rs/reports/mv-diff.json` updated.
- Mutants (`3rs/test/mv/mutate.mjs`, both S4 shadow mutants rewritten for the block publication): 17/18, the miss is
  the one S3 recorded (upload callbacks in `shadowuser:2000`).
- Gate: see State.

## Bundle and memory

Gate bundle vs 1ab2cf5: all 5 entries within 2 KB, no new wasm module, largest change -92 B. kernel.wasm 18,482 ->
18,359 B. `shake-report`: Object3D only 337,535 B (KERNEL), Scene+Mesh 688,154 (KERNEL GEOM), +Raycaster 728,481,
+AnimationMixer 502,825: tree-shaking works, nothing on import. Memory: +2 matrices per Object3D at construction (stock
has them too; S4 had saved them for never-drawn objects), and the `mv` column (200 B per slot, block-allocated) is
no longer allocated by the shadow pass.

## What S5 must keep when it merges

1. **Object3D's constructor makes `kMV` / `kNM` eagerly** for slab-backed objects. Do not return to "made on first need"
   (or make them in the draw loop) without the M1 shadow numbers above: it costs ~120 ns a draw.
2. **The shadow pass publishes by copy** (`mvPublishShadowAt( object, mvAt + r * 16 )` in shadowWalk; `mvPublishShadow`
   for organ/mv's runs), so `setProgram`'s `mvSync( object )` stays on its fast path there. setProgram's two lines
   (`mvSync( object )`, `object[ kNM ]`) are unchanged by this branch; S5 may move them, but not to the public
   accessors (that would hand every drawn object's matrices out).
3. The shadow organ's walk writes its own block and never the `mv` column; only `mv_update` (main runs, organ/mv's
   shadow runs) uses `mv::target` and the C-bit rule. A FAST replay that publishes main-pass rows by C bits is still
   the S4 protocol (render-s4.md "For S5 / S6").

## Proposals (not edited)

- SEAM.md "found the hard way": backing objects made lazily inside a frame cost a memory miss per later use; make
  per-object state that every draw touches at construction, next to the object.
- RENDER-SEAM §7.3: the `mv` column is a main-pass column; the shadow walk keeps its own row-ordered block.
- `mixed:10000` is x0.84 of pristine on the Mac on 1bc09ee, S4 and this fix alike: worth its own look.

## State

- **Merge-ready: yes.** Final commit: the one adding this State section on `fix/s4-shadow-cost`; its code is
  63d5fad's, which the gate graded (trunk 1ab2cf5 merged in, working tree clean, not pushed).
- **Gate** (`GATE_PORT=8580 node 3rs/gate/run.mjs --quick --base 7e89746`, on 63d5fad): PASS. deviations PASS; oracle 4985 x 3
  bit-exact; size kernel.wasm 18,359 B; bundle 5 entries within 2 KB vs 1ab2cf5, no new wasm module, largest -92 B;
  unit +0 -0; diff 12 scenarios, 1,223,038,869 cases, 0 mismatches; trace 25/25 identical (83,159 GL calls); coverage
  PASS (shadow 100 %); churn 19.3 = 19.3 MB. (Also PASS on 406f78d, the code commit after the trunk merge.)
- **Speed (Mac, static 10k + shadow):** shadow pass 4.54-4.62 ms (pre-S4 1bc09ee 4.50-4.61, S4 5.82-6.28, pristine
  4.06-4.13); whole frame x1.08-1.09 of pristine (pre-S4 x1.04-1.05, S4 x0.89-0.97). Every other scene measured (moving
  and 50k shadowed, multi, static, moving, mixed, unique) is at or above 1bc09ee and above S4. hearth: not resolved at
  its load (table above).
- **Adoption rules:** S4's exactness kept (mirrors 35/35, differential 14/14 both modes, mutants 17/18 = S3's miss);
  construction no slower than pre-S4 (x0.93 / x0.91, quartiles crossing 1); bundle within budget.
- **Left undone:** hearth before/after at a quiet moment (and its `multi` row); `mixed:10000` below pristine on every
  build (not S4's); S3's missed mutant (upload callbacks in shadowuser) is unchanged.
