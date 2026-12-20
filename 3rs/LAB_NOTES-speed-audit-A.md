# Speed audit A: organ headlines vs pristine r187 (hearth)

Worktree gate-speed (trunk 2f8eb2b). Ports 8551-8553 only. Chrome /opt/google/chrome/chrome.

- 2026-12-20 01:33 start. uptime:  01:33:29 up 2 days,  6:18,  1 user,  load average: 10.58, 7.92, 6.37
- 2026-12-20 01:33 raycast: bench.js gets opt-in ?three=<prefix> (dynamic import, organ stubbed); bench-run.mjs gets THREE_TREE env. Symlink 3rs/bench/_r187 -> pristine tree (untracked).
- 2026-12-20 01:35 raycast loop running (rc-loop.sh: 3 rounds x pristine/3rs/trusted, own Chrome each). anim bench.js: ?three=r187 no longer loads 3rs src/wasm (stubs); symlink 3rs/test/anim/_r187. parse-bed: ?three= / PARSE_TREE opt-in.
- 2026-12-20 01:42 raycast round 1 in: pristine/3rs 15.6x/25.7x/13.7x (1k/100k/1M), pristine/off 0.83/0.97/0.99; pick 2.4x/2.1x. load ~15. rest.sh queued (anim, parse, batched) after raycast DONE. uptime:  01:42:04 up 2 days,  6:27,  1 user,  load average: 14.68, 14.55, 10.80
- 2026-12-20 01:50 raycast DONE (3 rounds, load 14-21). Default pristine/3rs median: 1k 13.1x [12.1-15.6], 100k 22.1x [21.5-25.7], 1M 12.2x [12.2-13.7]. Trusted 1M 6,663x [6,255-7,997]; 100k 1,002x. Picking 2.04x [1.43-2.38] shared, 1.79x [1.69-2.11] unique. pristine/off same-run 0.71-1.05 (off ~10% slower than pristine, not 35%). 100k gap vs report (44x) is the organ's own 411 us/ray vs 117.5 reported (memory-bound compare under load), off/3rs also 24x.
- 2026-12-20 01:50 anim started (rest.sh). uptime:  01:50:44 up 2 days,  6:35,  1 user,  load average: 14.38, 16.11, 13.39
- 2026-12-20 01:54 anim round 1-2 running. uptime:  01:54:56 up 2 days,  6:40,  1 user,  load average: 11.42, 13.24, 12.85
- 2026-12-20 02:06 anim DONE (3 rounds; r187 page / kernel-only page / off+kernel page, own Chrome each; load 6-15). r187/kernel per-frame total: 2.68 / 2.06 / 2.67 / 2.92 / 4.05 / 2.16 (1x1,1x3,100x1,100x3,1000x1,1000x3). Mixer 2.1-4.8. Skeleton 1.3-2.7 (report 2.3-4.5; same-run off/kernel also 1.2-2.3, so not an off artefact). r187 vs off same run: within noise both ways.
- 2026-12-20 02:06 parse started. uptime:  02:06:38 up 2 days,  6:51,  1 user,  load average: 7.77, 8.15, 10.36
- 2026-12-20 02:11 parse round 2 in; ratios pristine/kernel 2.2-8x at 100k, close to report. uptime:  02:11:44 up 2 days,  6:56,  1 user,  load average: 8.38, 8.10, 9.68
- 2026-12-20 02:13 parse 100k DONE: pristine/kernel STL bin 2.28 [2.02-2.53], STL col 6.55, STL ascii 3.98, PLY bin 8.69, PLY col 7.93, PLY ascii 6.35, OBJ pos 5.39, OBJ full 5.22 (n=3). off/kernel same-run within ~15%. Queued parse 1M warm (parse1m.sh) after batched. uptime:  02:13:57 up 2 days,  6:59,  1 user,  load average: 7.16, 7.79, 9.37
- 2026-12-20 02:22 batched DONE (3 rounds x {pristine,off,wasm page; pristine,wasm page}). pristine/wasm 2.0-15.8x (3-impl page), 2.1-11.4x (no-off page); sort-off rows 2.0-3.0x vs Mac 4.4-5.5x; off/pristine ~1.0. parse 1M running; cold 100k (REPS=5) queued. uptime:  02:22:46 up 2 days,  7:07,  1 user,  load average: 4.74, 6.26, 8.08
- 2026-12-20 02:30 parse 1M round 2. uptime:  02:30:54 up 2 days,  7:15,  1 user,  load average: 7.93, 7.92, 8.11
- 2026-12-20 02:45 parse 1M DONE: pristine/kernel STL bin 0.92 [0.91-1.29] (off/kern 1.17), STL col 4.68, STL ascii 4.19, PLY bin 4.63, PLY col 5.15, PLY ascii 5.75, OBJ pos 3.70, OBJ full 4.12 (n=3, load 5-11). cold running. uptime:  02:45:18 up 2 days,  7:30,  1 user,  load average: 6.95, 7.87, 8.08
- 2026-12-20 02:53 parse cold 100k DONE (3 rounds x median-of-5 processes, load 6-11): pristine/kernel STL col 4.35, STL ascii 1.88, PLY ascii 3.83, OBJ pos 2.54, OBJ full 2.20; policy-stock rows 0.96-1.24. Stands.
- 2026-12-20 02:53 all done; no bench processes left. Results table: scratchpad audit/A.md. Untracked: 3rs/bench/_r187 symlink (anim _r187 is ignored).
