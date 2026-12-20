# cov-submit: the grader learns to see the submit organ (maintainer work)

Branch `cov-submit`, off `render/s5-submit` (288307d code + 011d89e report). Three proposals from
`3rs/reports/render-s5.md` ("Proposals" 2 and 3, and the trace mutant claim). Lab notes: `3rs/LAB_NOTES-cov-submit.md`.

## 1. Coverage workload: a shared-material step (`3rs/gate/pages/coverage.js`, `lib/coverage.mjs`, README)

The workload's render step gives each of its 200 meshes its own `MeshStandardMaterial`, so submit (unit: one draw item
of a main-pass list) declined everything: 2 / 453, 0.4 %. New step `render-shared`, a scene of its own: 400 meshes,
two geometries, four shared materials (Lambert, Standard, Basic, one transparent Lambert); 4 static frames, 6 frames
with 10 % of the meshes moving, then a shadow-casting directional light (cast + receive on all) for 4 frames.

**Other organs unchanged, exactly:** the step runs after every organ's counter is read; only `submit` is read again
afterwards. Cull, shadow and matrix also see those frames, uncounted. `VERSION` 1 -> 2 (cache key), README updated
(workload description, submit's unit).

| organ | before (h / d) | after (h / d) |
|---|---|---|
| anim, batched, cull, geom, matrix, parse, raycast, shadow, shape | as before | identical (2,531/2,910; 52/0; 5/0; 69/16; 46,672/5,106; 3/5; 130/217; 5/0; 12/4) |
| submit | 2 / 453 (0.4 %) | 5,150 / 905 (**85.1 %**; the first render of a table is stock-built, so ~86 % is the ceiling) |

Mutants, `--only coverage --organ-base 288307d` (a reference that has submit; the workload is the gate's, so the
reference is measured with the new step too):
- A, `submitList` always declines: **FAIL**, "submit: handled share fell from 85.1% to 0.0%".
- B, transparent lists declined: **FAIL**, 85.1 % -> 63.8 % (one list kind is enough to trip the 3-point tolerance).
- unmutated: PASS, 85 % (85 %).

Note: with the default organ reference (merge-base with trunk = dcc5e35, no submit yet) the gate reports submit as
"no reference count" (reported, not judged) until S5 is on trunk; from then on it is judged.

## 2. `3rs/test/mv` recorder slice (organ/mv's test page)

`page.html`'s `uniformMatrix4fv` / `uniformMatrix3fv` wrappers hashed `v` whole and forwarded only `( loc, t, v )`.
Now they hash the slice a `( data, srcOffset, srcLength )` call selects and forward every argument (as the gate's
recorder and S5's `3rs/diff/scenarios/mv-draw.js`). `node 3rs/test/mv/run.mjs` on the S5 sync build: **14/14
IDENTICAL** (was flat:1000 DIFFERENT).

Selftest (`mutate.mjs`), found while checking it:
- Under the old page, two mutants were "caught" spuriously: userread:1000 and usercode:2000 are DIFFERENT
  *unmutated* under the old page (the whole-memory hash). With the fix they were MISSED, because S5's submit now
  takes those scenes' main-pass lists and organ/mv's own run code is reached only for lists submit declines.
  `run.mjs --on-off submit` (new, off-list for the organ-on page) gives those mutants their reach back; unmutated
  with it: userread, usercode, flat all IDENTICAL.
- The S4 mutant "uniform upload ignores a published column" no longer applied (S5 item 8 changed `mvSync( o, nm )`);
  re-pointed at the new test, run with submit off.
- New mutant: a submit FAST draw uploads the model-view from the wrong slice (`pay + 1`): caught on flat:1000.
- Result: **18/19 caught**; the miss is the one recorded since S3 (upload callbacks, shadowuser:2000).

## 3. Trace scenes and submit's FAST path (no change needed)

Measured submit's FAST share per trace scene (same scenes, 320x180, 6 frames; frame 1 is always stock-built, so 0.83
means every draw after it): static, moving, hierarchy 0.83; churn 0.82; culled 0.81; lensflare 0.81; reflector 0.89;
hooks 0.74; multi 0.69; transparent 0.49; mixed 0.01; unique 0. Mutants, `--only trace`:
- normal-matrix upload dropped in FAST draws: **17/25 confirmed** (static, moving, hierarchy, multi, culled, churn,
  mixed, hooks differ; transparent, lensflare, reflector use materials without a `normalMatrix` uniform).
- model-view uploaded from the wrong slice: **13/25**, 11 of 12 scenes differ (all but unique, which declines).

Eleven scenes exercise FAST, nine of them for most draws: well above ~5, so no trace scene was added.

## State

- **Merge-ready: yes** (with or after render/s5-submit; it rides on S5's code, which is unchanged here).
- Commit dcfe355 (code + tests), this report on top. `GATE_PORT=8600 node 3rs/gate/run.mjs --quick --base 7e89746`
  on dcfe355: **PASS**.

      deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md
      oracle: PASS  4985 cases × 3 configurations, all bit-exact
      size: PASS  kernel.wasm 24,381 B (new); three.core.js + three.module.js +441,430 B
      bundle: PASS  5 entries against dcc5e3518: all within 2 KB min+gzip and no new wasm module; largest +6,504 B
      unit: PASS  +0 −0
      diff: PASS  12 scenarios, 1223038869 cases, 0 mismatches, max abs diff 0
      trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)
      coverage: PASS  10 organs counted: anim 47% (47%), batched 100% (100%), cull 100% (100%), geom 81% (81%),
                matrix 90% (90%), parse 38% (38%), raycast 37% (37%), shadow 100% (100%), shape 75% (75%), submit 85%;
                no reference count for submit
      churn: PASS  952,000 objects in 56 bursts; slab memory 37.8 MB after warm-up, 37.8 MB forced
- Speed: not applicable (grader and test files only; no organ code changed).
- Left: the mv mutant "upload callbacks" miss (since S3, not this round). The gate's coverage judges submit only
  once trunk has it (organ reference).
