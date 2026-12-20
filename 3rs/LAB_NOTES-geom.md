# 3rs organ `geom`: lab notes (2026-12-19)

Branch `organ/geom`, worktree `/home/giblfiz/hearth/3rs-wt/geom`. Report: `3rs/reports/geom.md`; raw results: `3rs/reports/geom-data/`.

Rerun (hearth edits, Mac measures; `mc`/`mall` below are just rsync + ssh):
- kernel: `PATH=$HOME/.cargo/bin:$PATH sh 3rs/build.sh`
- quick gates in Node (any machine): `node 3rs/geom-test/run-node.mjs [sizes]` (differential), `node 3rs/geom-test/replay.mjs [all]` (oracle fixtures);
  `GEOM_ARENA_MB=512` in front of either runs it in arena mode.
- Mac: `rsync -az --delete --exclude target --exclude node_modules --exclude .git --exclude .puppeteer_profile /home/giblfiz/hearth/3rs-wt/geom/ mac:3rs/wt-geom/`,
  then there `source ~/3rs/tools/env.sh; cd ~/3rs/wt-geom`:
  - `PORT=8322 npm run test-unit`, `PORT=8322 npm run test-unit-addons`
  - `PORT=8322 sh 3rs/geom-test/all.sh ~/3rs/logs/geom/<name> [jobs]` (Chrome, headless, one browser at a time; jobs listed at the top of the script)
  - `node 3rs/geom-test/tables.mjs ~/3rs/logs/geom/<name>` prints the report's tables.

Log:
- 16:20 kernel + glue for stages 1-3 written in one pass; Node differential 1240/1240 first run. Mutation check: a kernel with `x / l`, a reassociated
  applyMatrix4 and a re-read in the normals loop is caught on the transforms and tangents, not on normalize (a 1-ulp f64 change almost never survives
  the f32 store) and not on the re-read (a repeated index means a zero cross product). Both are true of three, not gaps in the test.
- 16:35 unit suite equals trunk (1978 / 4 / 1 todo). Chrome harness; `.mjs` is served as octet-stream by utils/server.js, browser files are `.js`.
- 16:42 first speed table looked like 10-25x. Wrong reading: with every operation warmed in one page, stock's accessor loops run ~7x slower than in
  a fresh page (type feedback on getX / fromBufferAttribute is shared by all of them). Pristine r187 in Node agreed with the fresh-page number.
  Primary table is now one fresh page per operation (stock's best case); the shared-page numbers are reported next to it.
- 16:50 bounds fold moved to integer order keys (Math.min / max order incl. -0 < +0, NaN beyond the infinities): 2.7x faster than the f32 compare loop.
- 16:55 thresholds set from the fresh-page crossover run. Generators for Plane / Box / Sphere; sphere trig stays in JS as 1-D tables.
- 17:05 output arrays that alias an input (normal view over position bytes) go to stock; differential case added, check verified by removing it.
- 17:15 arena mergeGeometries at 5M threw `offset is out of bounds`: `p >> 2` is negative above 2^31. All shifts unsigned, u32 returns `>>> 0`,
  size rounding without bitwise ops; Node run with a 3 GB arena prefilled to 2.1 GB passes 1318 / 0.
- 17:28 final gates on the Mac at f8e2ef2: unit 1978 / 4 / 1 (= trunk), addons 144 / 1 (= trunk), same in arena mode and with alwaysWasm on the
  addons page (temporary edits on the Mac copy only, restored); Chrome differential 1318 / 0, arena 1318 / 0, 1M + 5M 352 / 0.
- Stock bbox at 5M is 108-111 ms when 10k and 1M ran first in the page, 24.5-27.4 alone; the 4-9x shared-page slowdown of the first run did not
  reproduce in the final run. Report written from `3rs/reports/geom-data/`.
- 17:50 adoption round: merged trunk (seam + gate). One instance, one memory: scratch from slab.malloc (256 kB bump block + own blocks),
  views re-read at each entry and after each allocation. `crate::host::js_cos` did not link until the extern block in lib.rs got
  `#[link(wasm_import_module = "env")]`. Sphere trig now in the kernel through the host imports. Hook moved to BufferAttribute.prototype.
  Arena mode: `geomArena: true` with `growth: 'fixed' | 'resizable'` only. Test entry points: `GEOM_ARENA_MB`, `GEOM_PREFILL_MB` still work
  in run-node.mjs; page.html `mode=arena`; unit suites with a config via `node 3rs/diff/unit.mjs --cfg=...`.
- 17:55 seam above 2^31: `slab.malloc( 700 MB )` x3, then 6000 objects + updateMatrixWorld throws at slab.js:974 (`>> 2` on an address).
- 18:16 Mac gates green (unit 1982 / 0, addons 145 / 0, differential 1318 / 0 both modes, 352 / 0 big). Oracle on the Mac shows 16 trig
  mismatches with geom off too (x86 fixtures, arm64 Node). Arena mode at 5M falls back to stock for kernel-born arrays: finalizers lag,
  the fixed reservation fills. Gate --quick on hearth: PASS.
