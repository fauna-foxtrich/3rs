# LAB NOTES: gate2 (bundle budget, escape-hatch coverage, burst churn)

Worktree /home/giblfiz/hearth/3rs-wt/gate2, branch gate2 off trunk 9823f08. Ports 8470-8479.

- 2026-12-19 22:48 start. Read brief, gate README/run.mjs/lib, SEAM.md, slab.js registries. Baseline quick gate on unchanged tree running.
- 22:50 ports: 8474 (card-roulette, 0.0.0.0), 8477, 8479 (other services) are taken inside my range. Added GATE_PORTS (ten explicit ports) to the gate; I run with GATE_PORTS=8470,8471,8472,8473,8475,8476,8478,8478,8478,8478.
- 23:05 coverage counters in slab(matrix)/raycast/geom/anim/batched/shape/parse; bundle (rollup+terser+gzip, 5 entries) 10 s; coverage workload 3 s.
- 23:20 churn: forced gc steady (slots 42,166 flat, 24 MB). Natural gc: high water follows V8 major-GC interval: 115-282 MB slab vs 24 MB forced, slots 0.31-0.79 of never-reclaiming; never shrinks. Not a leak (final forced gc: live slots back to survivors'). Natural phase made report-only; leak check is live-after-final-gc.
- 23:25 coordinator added S0 of RENDER-SEAM (recorder slices + trace scenes).
- 23:40 S0 done: recorder slices + selftest; scenes mixed/unique/lensflare/reflector/hooks all identical.
- 23:55 mutations: recorder, bundle x2, coverage x2, churn x3 all caught (report section 6).
- 00:08 full quick gate --base 7e89746: PASS 170 s. Report written.
