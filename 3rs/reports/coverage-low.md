# Coverage: why raycast, parse and anim declined so much of the gate's workload

Branch `fix/coverage-low`, cut from `trunk` b90e371 (which contains 8a7f8c0), 2026-12-23. Lab notes:
`3rs/LAB_NOTES-coverage-low.md`. Hearth: Chrome 156 headless. Mac bed (summerhome, M1 Max): Chrome 159
headless. Every Mac timing ran under `flock /home/giblfiz/hearth/.3rs-mac.lock`.

## How the declines were found

Each of the three glue modules now exports `declineReasons` beside `coverage`: reason -> units, increments on
the decline path only, nothing reads it. `node 3rs/tools/cov-node.mjs [tree]` runs the gate's own coverage page
(`3rs/gate/pages/coverage.js`, unchanged) in Node and prints both. The render steps need a DOM and error out
there; these three organs get exactly the gate's numbers (checked against the gate's coverage line).

| organ | trunk share | what was declined (gate workload) | verdict |
|---|---|---|---|
| raycast | 37.5% (130 / 347) | 170 "small": every one a 12-triangle `BoxGeometry` (the Mesh, and the 500-instance `InstancedMesh`); 47 morph targets | the organ declined a common real case (cubes are what three's picking examples raycast) |
| anim | 46.5% (2526 / 5436) | per frame 76 bindings applied by stock because one JS binding on an object (`scale[x]`, `visible`) sent **every** binding of the mixer to stock; 20 track evaluations in JS (`scale[x]` number, `visible` bool) | the organ declined common real cases: the same rule evaluated every glTF morph animation in JS |
| parse | 37.5% (3 / 8) | `cold-small` 5 (files of ~10 kB, first of their kind), `cold-plain-binary` 1 | the gate's declines are right (the kernel loses there, measured); but the first-parse thresholds were stale and declined most of three's own example files |

## raycast: boxes

The organ refused meshes under 16 triangles. Measured whole pick path (`intersectObject`, organ forced on
vs off, 5000 rays, `runShapes` in `3rs/bench/raycast/bench.js`, `bench-run.mjs shapes`), us per ray, stock / organ:

| shape (triangles) | hearth | Mac | Mac, 2000 meshes per `intersectObjects` |
|---|---|---|---|
| plane (2) | 0.98 / 1.36 | 0.37 / 0.54 | 133 / 134 |
| circle, 8 segments (8) | 1.9 / 1.6 | 0.64 / 0.52 | 134 / 132 |
| **box (12)** | 3.2-3.6 / 2.8-3.0 | **1.14 / 0.92** | 136-137 / 134-136 |
| icosahedron detail 0 (20) | 5.1-5.3 / 3.4 | 1.88 / 1.16 | 160-163 / 147-149 |
| circle, 32 segments (32) | 4.5-5.0 / 1.9-2.0 | 1.52 / 0.64 | 146 / 134 |

(two runs each; hearth's 2000-mesh rows were level within noise for every shape, the 8-gon twice slower there.)
Threshold now **12** (`__3RS.raycastMinTriangles`): boxes go to the kernel, planes and 8-gons stay on stock.
Morph-target meshes stay on stock by design (vertices move per mesh per frame; a BVH per influence change would
cost more than stock's loop). Differential (`bench-run.mjs diff`, default config, now threshold 12):
229,414 rays, 1,474,540 hits, 0 bad rays, max abs diff 0, the known 4 stock-noise rays (as in raycast.md).
Gate share 37.5% -> **86.5%**; what is left is the 47 morph raycasts.

## anim: evaluation decoupled from application, conflicts per binding

Three changes in `src/wasm/anim.js`, no kernel change:
1. **The kernel evaluates and accumulates every track whose PropertyMixer buffer is in wasm memory and mixes by
   lerp or slerp**, whoever applies the binding afterwards (`evaluable()`). Before, a track was evaluated in wasm
   only if its binding was also kernel-applied (full position / quaternion / scale), so number tracks
   (`.morphTargetInfluences`, components, material colour / opacity) ran in JS. Stamps that detect one buffer fed
   by kernel and JS tracks moved from the kernel binding to the PropertyMixer (`kStJS`, `kStK`); `jsShared` now
   means "a JS track into a buffer the kernel may also accumulate into".
2. **Conflict rule per binding** (`commutes()`). A stock-applied binding on an object the kernel also writes used to
   send the whole mixer to stock order. Now only bindings that can touch what the kernel writes do: a stock
   PropertyBinding setter writing a plain writable data property, the seam's `visible`, `morphTargetInfluences`,
   or one component of a position / scale the kernel does not write commutes; anything else (rotation, matrix,
   quaternion components, user accessors, patched setters, AnimationObjectGroup) still conflicts.
3. **`.position[c]` / `.scale[c]` are kernel-applied** (stride-1 binding onto the component's column), when the
   component accessor is the seam's own.

Differential (`3rs/test/anim/run.mjs`, hearth Chrome):

| test | cases | mismatches | note |
|---|---|---|---|
| mixer-diff, 4 suites | 60 seeds x 200 frames each, 28.8 M values | 0 | suite 3 (element, Euler, bool, material, morph tracks beside TRS): kernel tracks 77,428 -> 95,249, JS 25,520 -> 7,699, conflicts 1,764 -> 1,458 |
| mixer-diff mutant: `commutes()` always true | suite 3, 30 seeds | **16 (caught)** | |
| mixer-diff mutant: component written one column over | suite 3, 30 seeds | **16 (caught)** | |
| gltf-diff Soldier, Xbot, Michelle, Horse, RobotExpressive (now the default list) | 300 frames, 26.1 M values incl. `morphTargetInfluences` | 0 | Horse jsTracks 130 -> 0, RobotExpressive 2583 -> 0 |
| gltf-diff Flamingo, Parrot, Stork | 300 frames | 0 | jsTracks 129 / 125 / 126 -> 0 |
| skin-diff, skel-diff | as in anim.md | 0 | |

Speed, `mixer.update` ms per frame, JIT warm, median of 5 blocks of 60 frames (`3rs/test/anim/cov-bench.js`;
trunk = the same page with `?three=trunk`), trunk / this branch:

| scene | hearth (2 runs) | Mac (2 runs, identical) |
|---|---|---|
| 3000 Horse.glb, one morph track each | 2.9-3.2 / 2.6-2.8 | 0.6 / 0.5 |
| 1 Horse (2000 updates per sample) | 0.40-0.45 / 0.35 us | 0.1 / 0.1 us (timer floor) |
| 300 RobotExpressive, walk + face clip blended | 1.4-1.5 / 1.3-1.4 | 0.4 / 0.4 |
| 1 RobotExpressive | 3.4 / 3.4 us | 1 / 1 us (floor) |
| 300 x the gate's object clip (TRS, scale[x], visible) | 10.8-11.1 / 4.4-4.6 | 2.9 / 1.1 |
| 1 x the gate's object clip | 25-26 / 10-11 us | 7.0 / 2.8 us |

No row slower. Gate share 46.5% -> **92.3%**. Left: the `visible` tracks (bool: select mixing has no wasm buffer),
8 evaluations and 6 applications per frame (240 + 180 units).

## parse: first-parse thresholds re-measured on the Mac with real files

The gate's declines are correct: its small files (~10 kB) parse faster in stock than in a kernel that still has to
be compiled, and plain binary STL only ties stock cold. But the thresholds were round one's Mac crossovers (before
binary STL was chunked), so of the 12 files three's loader examples parse, only 2 took the kernel. Cold first
parse in a fresh process, median of 5 (`parse-bed.mjs cold-files`, new; `cold` now prints bytes), Mac, ms:

| file | bytes | stock | kernel forced | |
|---|---|---|---|---|
| stl/ascii/slotted_disk | 81 k | 1.0 | 1.5 | stays stock |
| stl/ascii/pr2_head_pan | 206 k | 1.8 | 1.8 | stays stock |
| stl/binary/pr2_head_pan (plain) | 50 k | 0.7 | 0.9 | stays stock |
| stl/binary/colored | 108 k | 1.4 | 1.0 | **now kernel** |
| ply/ascii/dolphins | 45 k | 3.2 | 3.1 | stays stock (tie) |
| ply/binary/dolphins_le | 32 k | 2.6 | 2.7 | stays stock |
| ply/binary/Lucy100k | 1.9 M | 14.6 | 11.7 | **now kernel** |
| obj/tree | 125 k | 3.9 | 3.0 | **now kernel** |
| obj/male02 | 465 k | 11.5 | 6.6 | **now kernel** |
| obj/ninjaHead_Low | 653 k | 13.2 | 7.4 | **now kernel** |
| obj/WaltHead | 1.07 M | 20.0 | 11.3 | kernel before and now |
| obj/Cerberus | 2.6 M | 43.4 | 24.8 | kernel before and now |

Synthetic, Mac, kernel forced, ratio stock / kernel: OBJ positions 56 kB 1.38, 113 kB 1.48; OBJ v/vt/vn 79 kB 1.11,
160 kB 1.52; colour STL 50 kB 1.10, 100 kB 1.27; binary PLY 1.5 MB 1.34, 2.0 MB 1.28. Hearth's ratios are larger in
every row (e.g. Lucy100k 1.74, tree.obj 2.1). New thresholds: colour STL **96 kB** (was 2 MB), binary PLY
**1400 kB** (was 8 MB), OBJ **96 kB** (was 1 MB); ASCII STL 2 MB, ASCII PLY 1 MB and plain binary STL unchanged.
Kernel output is bit-exact whichever path a file takes (gate `diff` parse scenario, and parse.md). Gate share
unchanged at 37.5% (its files are under every threshold, correctly); on the example-shaped workload below,
11% -> 56%.

## Representative scenarios (proposal for the gate)

`3rs/tools/cov-real.js` is a second workload with the gate page's interface, shaped like three's examples:
interactive_cubes (2000 cubes, `intersectObject` from the camera), voxelpainter (a 2-triangle ground plane plus
boxes), instancing_raycast (InstancedMesh of a detail-3 icosahedron); a GLTFLoader-style morph clip plus a
20-bone TRS rig with a cross-fade; the files the STL / PLY / OBJ examples load. `node 3rs/tools/cov-node.mjs --real`:

| organ | trunk | this branch | left |
|---|---|---|---|
| raycast | 34.2% | 67.5% | the 2-triangle plane (stock is faster) |
| anim | 98.7% | 99.3% | |
| parse | 11.1% | 55.6% | small STL / PLY files (stock is faster cold) |

**Proposal (maintainer's call, `3rs/gate/` not edited):** add to `pages/coverage.js` a morph-target track on
`.morphTargetInfluences` (the most common glTF animation the gate did not have), a 2-triangle plane among the
raycast targets, and one real example file per loader (e.g. `obj/male02.obj`, `stl/binary/colored.stl`); bump
its VERSION.

## Bundle, crossings, columns, three files

No three.js file touched; no column added; no kernel change (`build.sh` rebuilds identical wasm). Crossings: anim
unchanged (one `anim_mix` per mixer update; more tracks per call); raycast one query per box ray where stock ran
before. `node 3rs/shake-report.mjs`, trunk -> branch: Object3D only 347,732 -> 347,732 B; Scene+Mesh+BoxGeometry+camera
699,394 -> 699,612; +Raycaster 739,721 -> 740,094; +AnimationMixer 514,079 -> 519,544 (gate bundle check: +608 B
min+gzip, within 2 KB, no new wasm module).

## Found the hard way

- **Coverage counted per mixer hid a per-object rule.** One `visible` track on an animated object put every
  binding of that mixer on stock; the counter showed it only because the gate happened to include one.
- **Evaluation and application are separable** for a PropertyMixer: evaluate + accumulate touch only its buffer,
  so who applies is a second decision. Keeping them tied had sent every glTF morph clip to JS.
- The Mac's cold numbers are far tighter than hearth's (forced spread under 0.2 ms vs. hearth's +-30%), so cold
  thresholds are cheaper to set there than to guess from hearth.

## State

- Merge-ready: **yes**. Branch contains trunk b90e371 (and 8a7f8c0); working tree clean; build.sh rebuilds identical wasm.
- Gate: `GATE_PORT=8720 node 3rs/gate/run.mjs --quick --base 7e89746` **PASS** on 3b0116a (code commit; the commit after
  it adds only these report lines):

      unit: PASS  +0 −0
      diff: PASS  14 scenarios, 1226135821 cases, 0 mismatches, max abs diff 0
      trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)
      bundle: PASS  5 entries against b90e37141: all within 2 KB min+gzip and no new wasm module; largest change +608 B (+AnimationMixer)
      coverage: PASS  anim 92% (47%), parse 38% (38%), raycast 86% (37%), others unchanged
      churn: PASS; oracle, size, deviations: PASS
      PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
- Speed: anim mixer per frame no slower anywhere (Mac gate-clip scene 2.6x, Horse x3000 1.2x, robot level); raycast
  box picks 1.24x per ray on the Mac, 2000-box scene level; parse newly admitted files 1.25x-1.78x faster cold on the Mac.
- Left: morph-target raycasts (by design), `visible` / bool tracks (select mixing), plain binary STL and small
  ASCII files cold (stock is faster), the gate-workload proposal above.
