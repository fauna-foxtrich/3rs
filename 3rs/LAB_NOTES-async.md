# LAB NOTES: async raw .wasm loading (branch seam-async)

- 2026-12-19 23:23:59 start. Read brief, SEAM.md, slab.js, lib.rs seam core, organ glue K() sites. Plan: JS twin of the core seam_* functions keeps the slab state machine identical while the kernel is in flight; organs gate on kernel/module presence; build.sh emits raw .wasm + .wasm.url.js; rollup plugin swaps for build/.
- 2026-12-19 23:37:08 twin vs kernel fuzz (3rs/test/async/twin.mjs): 20000 seam calls, 0 byte mismatches without NaN inputs. With injected NaN: values Object.is-equal, NaN sign bits differ (wasm NaN bits nondeterministic) and the bitwise differs() then bumps wv differently -> report-only mode. Also Node end-to-end t1/t2: hash of all matrices and of all slab bytes identical for arrival never/0/2/3/4/6/7/9.
