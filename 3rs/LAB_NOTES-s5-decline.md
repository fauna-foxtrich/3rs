# LAB NOTES: s5-decline (cov-submit, worktree 3rs-wt/covsub, ports 8560-8569)

- 2026-12-20 10:31 Merged trunk 00834af (fix/robust, clean) and f526cb3 (Mac whole-frame report). build.sh OK
  (anim.wasm rebuilt differently from the merged copy; committed as built).
- 10:33 Hearth A/B (3rs/bench/submit, same page trunk vs s5, --mid, 3 pages): unique 10k s5/trunk 1.010 render,
  1.020 frame (load 4-6, noisy).
- 10:38 Cause found by reading submit.js: `sub.want` started [true,true,true]; three never calls renderObjects for
  an empty list, so want[1], want[2] never cleared and `t.facts` stayed true while the opaque list declined.
  Cull therefore ran materialFlags + geometryFacts for every distinct material and geometry every render
  (10k + 10k in unique 10k, about 1 ms). Second, smaller: setProgram looked up map.normalMatrix twice per draw
  (S5 added one for mvSync's nm argument).
- 10:40 Fix: want starts false, set only by a planned list, cleared by a list not taken; probe = one plan, wait
  doubles per low probe (60 -> 480). setProgram: one lookup feeds mvSync and the upload.
- 10:41-10:48 Hearth A/B after fix (4 pages): unique 10k 1.004 render / 1.000 frame; unique-moving 10k 0.965 / 0.961.
- 10:45 Commit 67ff617. Gate started (port 8560). Mac bench started 18:46 UTC (~/3rs/wfdec-bench, drive.sh,
  9 scenes x 3 builds x 6 fresh pages, port 8563).
- 11:00 Gate --quick FAIL on 67ff617: diff `growth` errored (Array buffer allocation failed). trunk's new
  growth-stress.js recorded the whole wasm memory per FAST upload (no slice handling) and dropped the offset when
  forwarding. Fixed as mv-draw.js was (a0ca30e); scenario BIT-EXACT. Gate --quick PASS on a0ca30e (diff 13/13,
  trace 25/25, submit coverage 85%). Submit differential 14/14 IDENTICAL default and --nodecline.
- 11:25 Hearth CPU profiles (unique 10k, 300 frames, CDP sampler): median render trunk 50.88, pre-fix 53.47,
  fixed 50.92 ms. cull.js + WebGLGeometries/Objects self time: trunk 2.76, pre 3.88, fixed 2.45 ms/frame.
- Mac pages 1-2 (drive.sh): unique 10k still 1.03-1.04 vs trunk. Paused the drive for direct checks:
  Mac profiles (unique 10k, 2 x 400 frames): trunk 29.72/29.71, pre 30.53/30.34, fixed 29.90/30.02 ms.
  Mac fresh-page series unique 10k (6 pages each): batch uq trunk 29.26 / fixed 29.78 / pre 30.37;
  batch uq2 trunk 29.08 / fixed 29.05 (1.004) / E1 submit hard-off 28.83 / E3 no kMClass cache 29.18.
  Read: the fix takes the decline path to trunk within the page-to-page noise (about +-1.5% between batches).
- multi 10k (planned, not a decline case) on the Mac: three 6-page batches s5/trunk 1.016, 1.020, 0.993; E1
  (declined) 1.002. Profile: s5 saves ~4.7 ms of JS but uniformMatrix4fv from wasm memory (slice overload) costs
  2.7x per call (0.78 -> 2.12 ms/frame). Tried staging uploads through small Float32Arrays: Mac 0.999 (no gain),
  hearth +8-9% worse (static, multi). Reverted. multi stays level with trunk, as in the S5 report.
- 12:22 Mac drive restarted for pages 3-6.
- 13:30 Full Mac drive on 67ff617 (pages 1-6, 9 scenes): unique 10k s5/trunk 1.034, unique-moving 10k 1.033
  render: the decline still cost about 2-3% on the Mac. Kept as out-67ff617 (scratch copy only).
- 13:40-15:00 Fresh-page series, unique 10k, Mac (8 pages, build order rotated per page):
  * same-page bench (3rs/bench/submit) not usable as a control: its `s5off` variant left DrawItems.facts at
    its initial true (cull synced facts every render), and the variants share JIT feedback.
  * trunk / s5 (facts initially false) / organ never called: 1.000 / 1.018 / 1.000 -> the cost is in the
    submit path, not in cull / mv / kernel changes.
  * init only (malloc + mv column, no plans) 1.023, no mv column 1.041, no probes ever 1.016-1.019 (batch
    noise +-1.5%): not init, not probes.
  * no kMClass symbol on materials (class worked out per sync): 1.003-1.004 vs s5 1.022. Cause found: the
    first two planned renders' resync set a symbol property on all 10k materials; three's own draw path stayed
    about 2% slower on the Mac for the rest of the page.
- 15:00 aa01eaa: bound check before planning (1 - material changes / n < DECLINE_SHARE -> not planned, no init,
  no resync), DrawItems.facts initially false, no kMClass. Gate PASS but submit coverage 85% -> 64%: found a
  latent bug, resync marked the whole table's facts valid after reading one list's rows (earlier masked by cull
  syncing facts every render). b0f4501: per-list validity (fAt/fEp/fSh), a list drawn by three's loop marks the
  table stale (its object / material hooks are not counted by the epoch). Coverage back to 85% (5,148 / 452,
  identical to a0ca30e). Gate --quick PASS on b0f4501. Mac unique 10k (aa01eaa, 8 pages): s5 1.005, off 0.998.
- 15:18 Mac final drive on b0f4501 started (out/). p1 static:10000 overlapped the last uq6 run by a few
  seconds: re-run at the end.
- 17:15 Final drive done (b0f4501, 23:18-01:13 UTC). Unique four level with trunk (0.987-1.015, p>=0.13); wins kept. Report 3rs/reports/s5-decline.md. Mac cleaned (trees, processes; muted).

## 2026-12-20, follow-up (fix/s5-followup)
- Gate scenario `3rs/diff/submit.scenario.mjs` → `scenarios/submit-lists.js` (scene: `3rs/test/render/submit/lists.js`):
  hooked opaque list (object hook in a planned list / material hook / declined list) changes the transparent
  geometry's draw range, then the planned transparent list. First version passed both mutants: the hook's draw
  range was the same every frame (`(6f+1) % 6`), and the material-hooked item sorted last, so nothing was replanned.
- Mutants (`3rs/test/render/submit/mutants.mjs`): resync marking the whole table read makes the transparent list go
  STOCK and decline (output still exact), so the scenario also asserts it stays planned (≥ N−1 FAST per render from
  render 2); no stale marking on decline gives a wrong draw count (18 vs 12). Both killed.
- Gate --quick --base 7e89746 on cd5d2cd: PASS, diff 14 scenarios 0 mismatches.
