# 3rs seam branch lab notes (2026-12-19)

Rerun everything (port 8301, Chrome at /usr/bin/google-chrome):
- kernel: `sh 3rs/build.sh`
- unit suite under a pinned config: `node 3rs/diff/unit.mjs --cfg='{}'` / `'{"alwaysWasm":true}'` / `'{"off":true}'`
  (`npm run test-unit` also works; it runs the default config)
- differential: `node 3rs/diff/run.mjs matrix-tree.js [more scenarios]`, `--selftest` proves the comparer bites
- speed: `node 3rs/bench-matrix/run.mjs speed 3 [name:root[:cfg] ...] && node 3rs/bench-matrix/summarize.mjs`

Log
- 16:25 trunk state: unit 1978 pass / 4 fail / 1 todo (the 4 are the seam's; ImageLoader passes in this tree, so 0 stock failures here).
- 17:10 task 1: kill switch is per object at construction (`matrixOff()`), flags/matrix accessors moved from the
  prototype to own enumerable accessors on slab objects, so an off-mode Object3D is a literal stock object.
  UnitTests.html restored to stock (config now injected by 3rs/diff/unit.mjs). off: 1982 pass, 0 fail.
