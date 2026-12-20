# Speed audit B (pristine r187 re-measure of organ headlines)

- 2026-12-20 01:33:12 start.  01:33:12 up 2 days,  6:18,  1 user,  load average: 6.05, 6.95, 6.03. worktree 2f8eb2b+gate edits. ports 8554-8556.
- 2026-12-20 01:33:47 shadow: edited speed.mjs (STOCK env, off variant, robust print) + page.html (OFF.off). Note: raycast bench files already modified by the other agent in this worktree, not mine.
- 2026-12-20 01:34:20 shadow driver started (scratchpad/audit/shadow.sh, log shadow/run.log)
- 2026-12-20 01:34:58 geom: page.html opt-in three=pristine (scoped importmap via 3rs/bench/_r187 symlink made by agent A), side=stock|organ; bench.js side param
- 2026-12-20 01:35:38 geom driver started concurrently with shadow (paired pages, so both sides see the same load)
- 2026-12-20 01:36:10 shape: page.html dynamic importmap (three=pristine), new 3rs/shape-test/pristine-stub.js, run.mjs passes arg.three, bench.js arg.side
- 2026-12-20 01:38:11 mv: headline is mv-on vs mv-off inside 3rs (not __3RS.off) + vs-trunk table whose stock column is already pristine build/. NODRAW stubs renderBufferDirect => mvPatched => mv path off, so only draw runs exercise mv. Added nomv variant (off:['mv']) to shadow bench for a pristine/nomv/rust draw run on multi-like shadow scenes.
- 2026-12-20 01:44:09 geom DONE (01:35-01:44, load 14-19): pristine/organ x2.28-10.10 per op; off/pristine 0.82-1.26 -> headline stands vs pristine, no off-path inflation (table scratchpad/audit/geom-table.txt)
- 2026-12-20 01:46:41 shadow: first driver killed after nd-mix-1 (11.5 min/run too slow); lean shadow2.sh started (5 rounds, adds nomv to draw runs). Box: Harry's gate --full speed + raycast agent running concurrently, load 15-19.
- 2026-12-20 01:54:28 shape reps1-3 DONE (01:44-01:53). pristine/organ-alone x1.28-8.99; pristine not faster than off (0.96-1.54). shape2.sh: reps 4-5 + offonly control (3rs page, stock side only) to see whether the single-side page explains pristine>off
- 2026-12-20 02:03:31 shape DONE n=5 (+offonly n=2). table scratchpad/audit/shape-table.txt
- 2026-12-20 02:03:36 shadow rep1 done (nd-mix-1, nd solos, d10 mix+solos). rep2 running.
- 2026-12-20 02:19:35 shadow rep2 in d10-mix
- 2026-12-20 02:21:39 waiting on shadow rep2/3 (load 5.82, 6.77, 8.37)
- 2026-12-20 02:31:45 shadow nd n=3 mixed done: pass pristine/rust x0.89-1.15 dir/spot, x2.5-2.6 point; render x1.10-1.87; off inflates 10k cases ~15-25%
- 2026-12-20 02:48:31 ALL DONE. shadow d10/d50 done (parity with draws). Results: scratchpad/audit/B.md. No processes of mine left: 0
