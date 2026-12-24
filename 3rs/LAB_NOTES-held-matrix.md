# Lab notes: held matrices (F1) and own accessors (F2)

Release 4. Branch fix/held-matrix from ca76f11. Report: reports/held-matrix.md.

- **2026-12-22.** Read plan.rs:184 and cull.js:489/:938. The idea: cull's held compare already sets CF_STALE, so the plan can test CF_STALE instead of exposure. Kernel rebuilt (needs binaryen 133 on PATH from ~/.local/opt). kernel.wasm went from 27322 to 27315 bytes.
- **v1** (4e253ad/693f761). Thor run.mjs ALL IDENTICAL, unit PASS. It had a per-draw compare of every held FAST item.
- **Mac A/B: per-draw compare against none.** +1.3 ms per frame (read once) and +1.9 ms (held and moving). Too dear. Dropped it, and covered user code instead:
  - a shadow-walk recheck keyed on the userEpoch stamp plus shadowEpoch;
  - a rows recheck at each replan;
  - a recheck after a custom sort;
  - HEAD's own-matrix compare.
  Getters writing another object stay uncovered, documented.
- **Test fix.** The getter case first exercised the recheck rather than HEAD. I moved it to a hook-free unique material.
- **Final src 599fa06.** Thor run.mjs ALL IDENTICAL, 24 of 30 with FAST; gate --quick unit exit 0.
- **Mac timing** (lock held, Spotlight 8.1, 3 pages per build): read-once 0.62x, held-moving 0.79x, with shadow 0.80x; static and not-held unchanged.
- **Mutants, first full run.** 13 of 14 killed. 'visible not sent to stock' survived because grp kept frame 4 on stock anyway. Fixed by removing grp in frame 4. Also fixed a syntax-error mutant (it showed as a timeout) and `why()` hiding DIFFERENT lines.
- **Added held:2000 frame 13** (declined sun walk, hooks poke: the shadow-epoch recheck).
- **Rebuilt as two clean commits** with fixup and autosquash.
- **2026-12-23. Final mutants on b6908f4:** 14 of 14 killed, MUTANTS OK (log at reports/held-matrix-mutants.log).
- **Next, if anyone picks it up:**
  - a kernel mutant for the plan.rs CF_STALE test;
  - a six-page timing claim;
  - the ecosystem scenes with ECO_LIBS;
  - a cheap way to cover getters that write other objects, perhaps a per-object write counter in the Matrix4 proxy.
