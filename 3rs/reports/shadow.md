# Organ report: shadow (the scene walk of the shadow pass)

Branch `organ/shadow`, cut from `organ/cull` 793453e (not from trunk: it builds on cull's order arena and columns).
2026-12-19. Edited on hearth, tested on the Mac (M1 Max, Chrome 159, ANGLE Metal, real GPU, muted, headless).
Finishing round 2026-12-19/20: trunk merged up to 6bfbbd6 (cull round two, mv, gate2), measured on hearth (RTX 3060);
see "Finishing round" below, which supersedes the speed, files and hazard sections where they differ.
Lab notes and rerun commands: `3rs/LAB_NOTES-shadow.md`. Bench: `3rs/bench/shadow/`.

## What it is

`WebGLShadowMap.render` no longer calls the recursive `renderObject( scene, ... )` for a (light, viewport) the kernel
can handle. One wasm call (`shadow_run`) walks the cull organ's cached pre-order and makes every test stock makes
before it draws: `visible` (subtree), layers against the shadow camera's (or the camera's) layers, `castShadow ||
( receiveShadow && VSM )`, `frustumCulled` and the shadow frustum (cull's sphere test, same guard band). It returns
the passing objects in stock's traversal order. JS then does, per caster and in stock's order: `modelViewMatrix`,
`objects.update` (first user of a geometry in the render only; it is a no-op for the rest), `getDepthMaterial`
(stock's own function, passed in), `renderBufferDirect`.

It runs only in a render whose visibility pass the cull organ took: cull hands its scene cache over once per render
(`cullTake`), so the order, the object / geometry / material arrays and the geometry spheres synced at that render's
stamp are reused, with no second walk or sync. Everything cull sends to stock goes stock here.

Switch: `globalThis.__3RS = { off: [ 'shadow' ] }` (or `off: true`, or cull off), read per walk.

## Finishing round (2026-12-19/20, hearth)

### What changed

- **Merges.** The in-progress merge of organ/cull 5c731fe was concluded (97a6575); trunk merged three times as it
  moved: 8a7f8c0 (056c939), f2254a6 with cull round two and organ/mv (1470b46), 6bfbbd6 with gate2 (e0e0106).
  Generated `src/wasm/*.wasm.js` were taken from either side and rebuilt with `3rs/build.sh`.
- **Cull round two adopted, no edit to cull's files.** shadow.rs tests the seam's per-slot world sphere
  (`world_sphere_of` + `sphere_inside`, as cull does) instead of transforming the geometry sphere itself; the glue
  reads `cullShared.geometryAt` / `materialAt`. The order is the seam's `orderOf` order (through cull's cache), the
  sphere the seam's sphere column.
- **modelViewMatrix in the kernel.** For every fast caster `shadow_run` also writes
  `shadowCamera.matrixWorldInverse x world` (Matrix4.multiplyMatrices, operation for operation, sums left to right;
  wasm has no FMA) into an output block; JS copies the 16 numbers into `object.modelViewMatrix.elements`. This
  removes `worldOf` + the multiply from the per-caster JS (they were 13% + about half of 23% of the profile at 10k,
  all casters passing, and the reason that case was below stock: 0.84x before, 1.36x after, no draws). This is
  organ/mv's shadow half for the casters this organ draws; S4 (RENDER-SEAM.md) would replace the 16-number copy with
  its accessor publish, nothing else.
- **Fallback is now organ/mv's shadow path.** A walk this organ declines goes to `renderCasters` (trunk's mv path),
  not to the bare `renderObject`; a walk handed back midway (hooks) still finishes with stock `renderObject`.
- **User code inside a draw** (old hazard 4): the walk now watches organ/mv's `mvEpoch`, which three's own sites bump
  before calling user code (upload callbacks, onBeforeCompile, customProgramCacheKey, texture callbacks). If it moves
  while a caster is updated or drawn, the rest of the walk is stock's, resumed live right after that caster
  (`resumeAfter`: its children, then the later siblings of it and of each ancestor), and the rest of the render too.
- **Cull's resume** (cull report, "For organ/shadow"): a render after which `mvEpoch` moved since the previous
  shadow pass began is stock's here (user code ran in the main pass and may have changed what cull synced, e.g. a
  geometry's sphere). A cull resume alone is not a reason: what shadow reads after it (visible / layers / cast bits)
  is written live by the accessors, LOD.update's flips included, and the order is checked by its stamp. A first
  version declined on every cull resume; that declined every scene with an LOD (cull resumes on LOD.update each
  frame) and the gate's `shadow-casters` scenario rightly failed it ("kernel was not exercised").
- **Bundle rules.** The column, the parameter block and the output block are made on first use (the column with
  the first slab-backed object), so the module does nothing on import; `shadowRegister` moved into Object3D's
  `_bindOrgans` and takes the stock accessors from `_organStock`.
- **Coverage.** `coverage = { handled, declined }`, unit = one (light, viewport) walk.
- **Bench.** `speed.mjs`: `GPU_ICD=` (Linux GPU through ANGLE/Vulkan), `FIRST=1` (frame 0 of a new scene),
  `VARIANTS=` and `TRUNK=<tree>` (a second checkout as a variant), `seam` variant (slab + matrix only);
  `profile.mjs` (CPU profile of the pass), `probe-ic.mjs` (fast-properties / deopt probe); `diff.mjs ONLY=<n>`.

### Speed on hearth (i3-10100F, RTX 3060, ANGLE Vulkan, Chrome 156; load 2 to 14 from other agents)

Variants in one page, alternating per round: **stock** `off: true`; **seam** slab + matrix organ only (every other
organ off; the slab cannot be on without the matrix organ, so the maintainer's rows 2 and 3 are one row here);
**trunk** the trunk checkout 6bfbbd6^ (f2254a6) with everything on; **shadow** this branch. All numbers are medians
of per-round medians; `results-hearth-2026-12-20.txt` has every row. Shadow pass = CPU ms of `shadowMap.render`.

Without draws (`NODRAW=1`, renderBufferDirect stubbed: the walk, the tests, matrices, objects.update,
getDepthMaterial), 7 rounds x 40 frames:

| casters | lights | shadow pass ms: stock | seam | trunk | shadow | shadow / stock | render() ms: stock | seam | trunk | shadow |
|---|---|---|---|---|---|---|---|---|---|---|
| 10,000 | 1 directional | 2.53 | 4.88 | 4.97 | 1.86 | 1.36x | 13.97 | 20.63 | 12.83 | 8.46 |
| 10,000 | 4 spot | 12.69 | 20.18 | 18.61 | 9.68 | 1.31x | 25.49 | 35.52 | 27.39 | 18.38 |
| 10,000 | 1 point | 13.77 | 17.57 | 17.92 | 3.70 | 3.72x | 26.47 | 31.68 | 25.97 | 11.89 |
| 50,000 | 1 directional | 15.42 | 21.48 | 23.06 | 12.03 | 1.28x | 78.74 | 94.68 | 65.77 | 54.16 |
| 50,000 | 4 spot | 65.38 | 89.91 | 92.18 | 51.61 | 1.27x | 129.14 | 166.06 | 136.20 | 97.33 |
| 50,000 | 1 point | 73.09 | 86.63 | 89.57 | 17.96 | 4.07x | 138.06 | 157.34 | 130.76 | 60.69 |

With real draws (5 rounds x 24 frames at 10k, 3 x 8 at 50k):

| casters | lights | shadow pass ms: stock | seam | trunk | shadow | render() ms: stock | seam | trunk | shadow | shadow / stock |
|---|---|---|---|---|---|---|---|---|---|---|
| 10,000 | 1 directional | 33.06 | 37.13 | 36.65 | 37.58 | 95.56 | 106.22 | 103.13 | 103.91 | 0.92x |
| 10,000 | 1 directional, rerun 9 rounds | 35.47 | | | 35.52 | 108.81 | | | 105.47 | 1.03x |
| 10,000 | 4 spot | 119.42 | 130.35 | 124.19 | 125.91 | 183.13 | 195.23 | 184.64 | 188.73 | 0.97x |
| 10,000 | 1 point | 55.81 | 56.83 | 53.44 | 48.09 | 126.18 | 128.10 | 116.11 | 109.91 | 1.15x |
| 50,000 | 1 directional | 167.48 | 189.79 | 172.06 | 172.61 | 499.46 | 543.35 | 526.46 | 526.98 | 0.95x |
| 50,000 | 1 point | 301.19 | 265.25 | 342.14 | 275.12 | 681.49 | 593.68 | 706.78 | 686.86 | 0.99x |

Frame 0 of a new scene (`FIRST=1`, 5 new scenes per variant, real draws, includes shader compiles): shadow pass
stock / shadow 0.93x to 1.09x, render() 0.91x to 1.04x over the six cases, with this branch's shadow-off column on
the same side of stock as the shadow column in every case (e.g. 10k point: stock 67.97, shadow off 74.55, shadow
72.25). Single frames on a shared box; I read it as noise around parity plus the seam's cost (below).

What the tables say:

- **Without draws the organ beats stock in every case** (1.27x to 4.07x on the pass, 1.33x to 2.28x on render()),
  and it removes trunk's shadow-pass loss entirely: trunk is 0.51x to 0.82x of stock on the pass, this branch
  1.27x to 4.07x.
- **With real draws the box cannot resolve 10%.** Per-round values of one variant spread 32 to 57 ms (10k
  directional, rerun row: stock 32.5 to 56.8, shadow 32.4 to 51.0). The first 10k directional run says 0.92x on
  render(); the 9-round rerun says 1.03x. Point lights, where the walk matters, are ahead (1.15x at 10k). No real-draw
  case is outside that noise in either direction except the point rows.
- **Where trunk's loss is (the maintainer's experiment).** Row "seam" already loses against stock in the shadow
  pass without draws (4.88 vs 2.53 ms at 10k directional): the loss is present with only the slab + matrix organ
  on, so it is not phase-boundary waste between organs. CPU profile of the stock `renderObject` on slab-backed
  objects (`profile.mjs seam 10000 dir`): `worldOf` is the largest self time (21% of the frame), then
  `Frustum.intersectsObject` (13.5%), `renderObject` (6.8%), the `visible` / `layers` getters (3.3%). Stock's walk
  calls `worldOf` twice per caster (sphere test, modelViewMatrix), each a handful of symbol-keyed loads, a version
  compare and, when the object moved, a 16-number copy out of the slab, where stock reads one own property. The IC
  probe (`probe-ic.mjs`, `--allow-natives-syntax --trace-deopt`): a slab-backed Mesh stays in fast-properties mode
  (43 own keys, 20 of them symbols, against 37) and nothing deopts in `worldOf`; so it is the work in `worldOf`
  (megamorphic keyed loads across every class the pass visits, plus the mirror copy), not a dictionary-mode or
  deopt pathology. Not done: `--trace-ic` log analysis. This organ removes those calls from the walk (the kernel
  reads the slab and writes modelViewMatrix); the draw path (`renderBufferDirect`) still reads `matrixWorld`
  through the seam, which is why "seam" and "shadow" stay near each other with real draws.
- **Declining cannot help any measured case.** The path this organ declines to is the shadow-off column (trunk's
  mv path over the same slab objects), which is slower than the organ in every no-draw row; the only path faster
  than the organ is whole-library stock (`off: true`), which a running page cannot switch to per pass.

### Files against trunk 6bfbbd6

`src/wasm/shadow.js` (new, 464 lines), `3rs/kernel/src/shadow.rs` (new, 127), `3rs/kernel/src/lib.rs` (+2, `mod
shadow` under `feature = "core"`), `src/core/Object3D.js` (+12: import, the two accessors, two names in
`_organStock`, `shadowRegister` in `_bindOrgans`), `src/renderers/webgl/WebGLShadowMap.js` (+14: `shadowBegin`,
`shadowWalk` with mv's `renderCasters` as the fallback, the context object), `src/renderers/WebGLRenderer.js` (+1
argument: the frame number to `cullProject`), generated `kernel.wasm.js` / `anim.wasm.js`, `3rs/BUNDLE-CHANGES.md`,
`3rs/bench/shadow/*`. No change to cull's files against trunk.

### Bundle (`node 3rs/shake-report.mjs`, unminified; and the gate's min+gzip)

| entry | trunk 6bfbbd6 | this branch | gate min+gzip delta |
|---|---|---|---|
| Object3D only | 302,013 | 307,727 | +1,261 B |
| Scene+Mesh+BoxGeometry+camera | 646,253 | 650,540 | +1,396 B |
| +Raycaster | 686,468 | 690,719 | +1,364 B |
| +AnimationMixer | 467,076 | 472,184 | +1,268 B |
| WebGLRenderer app | | | +3,218 B, declared in `3rs/BUNDLE-CHANGES.md` |

The non-renderer entries carry the two accessors and their setters (castShadow / receiveShadow live in the column
because Object3D's constructor writes them) and the larger core kernel; shadowWalk and its helpers shake out of
them. No wasm module was added to any entry.

## Unit suite (Mac, `PORT=8331 npm run test-unit`)

| | tests | pass | fail | todo |
|---|---|---|---|---|
| organ/cull | 1983 | 1978 | 4 | 1 |
| organ/shadow | 1983 | 1978 | 4 | 1 |

Same four failures. No file under `test/` changed. As for cull, the unit page has no WebGL context, so this says
the two new accessors did not break the object model and nothing about the organ. `test-unit-addons`, e2e: not run.

## Differential against stock: GL call trace

`BASE=~/3rs/three-r187 PORT=8332 node 3rs/bench/shadow/diff.mjs`. One page, three module graphs: pristine three r187
(base), this tree with `__3RS.off = true` (stock), this tree (organ). The gate's recorder (copied from branch `gate`,
`3rs/gate/pages/gl-recorder.js`) wraps every method of the WebGL2 context and records name and arguments, typed
arrays by hash, GL objects by order of first appearance. The ordered streams of all frames must be equal, and so
must the log written by the scenes' `onBeforeShadow` / `onAfterShadow` hooks.

| run | scenarios | GL calls per variant | draws per variant | differences (stock vs base, organ vs base) |
|---|---|---|---|---|
| full | 62 | 5,829,692 | 1,150,725 | 0, 0 |
| quick (the first 32) | 32 | 1,337,304 | 238,551 | 0, 0 |

No tolerance anywhere: call streams are compared by hash, call by call.

Scenes (`scenes.js`, seeded): 1 to 4 lights from directional / spot / point in the mixes d, s, p, ds, dsp, dspd,
ssss, pp, ddd; PCF, Basic and VSM; 30 to 20,000 objects (5 scenes at 5,000, 5 at 20,000, 4 frames each; the rest
300 to 2,000 objects, 6 to 8 frames). Content: meshes over 5 shared geometries and 10 materials (DoubleSide,
BackSide, shadowSide, wireframe, map + alphaTest and alphaToCoverage, which take stock's per-material depth variant,
an invisible material, transparent, clipShadows with local clipping), castShadow on 70%, receiveShadow on 50%,
nested Groups (15% invisible), invisible objects, layers 1 / 2 / all / none with every second light's shadow camera on
layers 0+2 and the camera toggling layer 1, frustumCulled=false, casters outside every shadow frustum (the scene is
wider than the shadow cameras, point light far is short), Line, Points, multi-material meshes with groups (a null
slot and an invisible material), InstancedMesh, SkinnedMesh with a moving bone, Sprite, LOD, plain Object3D,
customDepthMaterial + customDistanceMaterial. Per frame: transforms, visible, castShadow, receiveShadow, layers,
frustumCulled, reparenting, removal and re-adding, material and geometry swaps, new objects, moving lights, a light's
castShadow off and on again, camera moves. Variants: `light.shadow.autoUpdate = false` with needsUpdate every third
frame; `shadowMap.autoUpdate = false` with needsUpdate every second; shadow type flipped PCF/VSM mid-run; shadow
cameras refitted and retargeted every frame the way the cascaded-shadow addons do (3 directional lights);
hooks on 0.1% to 50% of meshes that log their arguments and flip `visible` / `castShadow` or move an object the
walk has not reached yet; a class with a field named `castShadow`.

How much of it the kernel decided (full run): 1,425 walks, 1,223 kernel calls, 202 walks sent to stock (46 in the
class-field scene, the rest after a hook earlier in the same render), 743,618 entries emitted, of which 340,433
went through three's per-object code. Most of those are frame 0 of each scene, when no geometry has a bounding
sphere yet and stock computes them lazily (counted by reason on one scene: 496 of 568; the rest were skinned,
instanced, sprites, lights). 60 walks were handed to stock midway at a hooked caster.

Not covered: BatchedMesh (same per-object route as InstancedMesh, not in the scenes); ArrayCamera / XR (cull does
not run, so this organ does not); the CSM addon itself (its per-frame camera refit is reproduced, the addon is not
loaded); the `off: [ 'shadow' ]` setting was run in the speed bench but not trace-compared; pixels (not compared:
the call streams are identical).

## Speed

`PORT=8332 node 3rs/bench/shadow/speed.mjs <rounds> <n>`. One page, three module graphs of this tree, each with its
own renderer and scene, alternating A-B-C round by round: **stock** = `off: true`, **cull** = `off: [ 'shadow' ]`,
**shadow** = both organs. CPU ms of `shadowMap.render` (wrapped from outside) and of `renderer.render`;
`gl.finish()` between frames, outside the timed span. Two warm rounds, then the median of the frames of a round and
the median of the rounds (10k: 5 rounds of 24 frames; 50k: 3 rounds of 8). Casters on a grid, 4 shared geometries,
8 Lambert materials, all castShadow, a tenth rotating every frame, 1024² maps. **The Mac was shared (load average
10 to 27 from other agents' Chrome runs); read differences under 5% as noise.**

Real draws (Metal):

| casters | lights | draws / frame | shadow pass ms: stock | cull | shadow | stock / shadow | render() ms: stock | cull | shadow | stock / shadow |
|---|---|---|---|---|---|---|---|---|---|---|
| 10,000 | 1 directional | 20,001 | 15.38 | 16.53 | 15.35 | 1.00× | 50.75 | 49.72 | 46.84 | 1.08× |
| 10,000 | 4 spot | 49,636 | 73.30 | 71.57 | 69.59 | 1.05× | 113.37 | 108.31 | 106.42 | 1.07× |
| 10,000 | 1 point | 20,332 | 33.59 | 33.37 | 27.95 | 1.20× | 73.17 | 70.01 | 64.38 | 1.14× |
| 50,000 | 1 directional | 100,001 | 76.64 | 77.81 | 80.59 | 0.95× | 257.80 | 243.35 | 244.23 | 1.06× |
| 50,000 | 4 spot | 248,143 | 379.65 | 388.63 | 365.98 | 1.04× | 597.40 | 592.54 | 577.10 | 1.04× |
| 50,000 | 1 point | 100,733 | 174.31 | 170.40 | 138.90 | 1.25× | 389.30 | 365.59 | 332.73 | 1.17× |

The same with `renderBufferDirect` stubbed (`NODRAW=1`, 5 rounds of 40 frames): the pass without its draws, which is
the walk, the tests, modelViewMatrix, objects.update and getDepthMaterial.

| casters | lights | shadow pass ms: stock | cull | shadow | stock / shadow | render() ms: stock | cull | shadow |
|---|---|---|---|---|---|---|---|---|
| 10,000 | 1 directional | 1.69 | 1.70 | 1.32 | 1.28× | 6.84 | 3.99 | 3.31 |
| 10,000 | 4 spot | 9.11 | 8.29 | 4.31 | 2.12× | 14.92 | 11.03 | 6.94 |
| 10,000 | 1 point | 8.56 | 8.08 | 3.06 | 2.79× | 14.91 | 10.69 | 5.91 |
| 50,000 | 1 directional | 10.55 | 11.01 | 10.40 | 1.01× | 55.87 | 38.56 | 36.91 |
| 50,000 | 4 spot | 43.77 | 43.74 | 40.70 | 1.08× | 90.64 | 71.13 | 67.25 |
| 50,000 | 1 point | 41.47 | 45.35 | 15.96 | 2.60× | 85.21 | 70.44 | 41.31 |

What the tables say:

- **The shadow pass is its draws.** With real GL a shadow draw costs 1.5 to 1.9 µs of CPU (setProgram, uniforms, the
  GL call); everything else in the pass is 0.17 to 0.23 µs per caster (no-draw table), and the walk and tests are
  only part of that. The "34% of render()" in SEAM.md is the whole pass, and roughly nine tenths of it is the
  per-draw submit, which is the draw organ's. This organ cannot move that number by more than the walk's share:
  0 to 5% of the pass when every caster passes, 20 to 25% for a point light, where five of six walks per caster end
  in a cull.
- **Where objects are culled the walk is 2.6 to 2.8× faster** (point rows, no-draw table), at both sizes.
- **At 50k with every caster passing it is parity** (1.01×, 1.08× without draws; 0.95× and 1.04× with, inside the
  noise). Stock is about 220 ns per passing caster at 10k and at 50k; the organ is 110 ns at 10k and 205 ns at 50k.
  My reading, not verified by a profile: at 50k the JS loop is bound by cache misses on each object's
  modelViewMatrix and matrixWorld, which both paths touch once per caster; stock's sphere test pulls the same lines
  in, so removing the test removes little. If that is right, the gain returns when modelViewMatrix is written in the
  kernel in the same pass (organ/mv at fusion).
- The render() column also carries cull's gain; the cull column separates it.

Not measured: deep hierarchies, mostly-invisible scenes, VSM, more than one point light, hearth.

## Crossings

1 per (light, viewport) that is rendered: 1 for a directional or spot light, 6 for a point light, independent of
object count (measured per frame: 1, 4, 6 in the three speed scenes). `shadow_init` once at module load. A walk that
goes stock makes 0. Counted in `shadowStats.crossings`.

## Columns added (`src/wasm/shadow.js`, `organAlloc`)

| column | type | per | written by | read by |
|---|---|---|---|---|
| SF | u8 | object slot | Object3D accessors `castShadow` (bit 1), `receiveShadow` (bit 2) | kernel |
| params | 216 bytes | one | glue, per walk (6 planes, order pointer, count, layer mask, VSM flag, stamp; out: n) | kernel |

1 byte × maxNodes; fits in the organ region cull sized (no change to slab.js). Read from cull: CF, KIND, LAY, GEOM,
GS, GST, the order arena, the world column. Written in cull's columns: GSEEN (first-use mark per geometry, same
meaning and same stamp as cull writes) and VIS (cull's output scratch, free once `cullProject` has returned), which
holds this organ's output list.

## Files touched (against organ/cull)

| file | lines | what |
|---|---|---|
| `src/core/Object3D.js` | +10 | import; accessors `castShadow`, `receiveShadow`; `shadowRegister( Object3D.prototype )` |
| `src/renderers/webgl/WebGLShadowMap.js` | +11 −1 | import; `shadowBegin()` first in `render`; `shadowWalk(...)` with stock `renderObject` as the fallback; a context object |
| `src/wasm/cull.js` (shared) | +26 | `c.stamp = stamp; c.scene = scene; _last = c;` before `cull_run`; exports `cullShared` (offsets of the arena and VIS, the stock-frustum-test mark), `cullTake()`, `cullValid( c, scene )`. All marked SCAFFOLD |
| `3rs/kernel/src/cull.rs` (shared) | 27 lines changed, visibility only | `pub(super)` on `CF_VISIBLE`, `CF_FRUSTUM`, `K_FAST`, `K_ESC`, `Cols` and its 19 fields, `C`, `js_max3`, `sphere_verdict`. No logic changed |
| `3rs/kernel/src/lib.rs` | +1 | `mod shadow;` |
| `src/wasm/slab.js` | 0 | |
| new: `src/wasm/shadow.js` 336, `3rs/kernel/src/shadow.rs` 116, `3rs/bench/shadow/*` | | |

## What stays on the JS path, and why

Always JS, per caster, in stock's order: `modelViewMatrix.multiplyMatrices`, `objects.update` for the first user of a
geometry, `getDepthMaterial` (customDepthMaterial / customDistanceMaterial, the per-material variant cache and the
property copies are stock's function, untouched), `renderBufferDirect`. Multi-material groups are looped in the glue
exactly as stock loops them. `WebGLShadowMap.render` itself (autoUpdate / needsUpdate, map allocation, type change,
viewports, point-light camera setup, the VSM blur passes) is untouched.

Whole walk, stock `renderObject`:
- any render cull did not take (cull off, ArrayCamera / XR, a scene with reassigned `layers`, shadowed `visible` and
  so on), and `renderer.compile()`'s shadow call;
- a scene with an object whose `castShadow` / `receiveShadow` is shadowed (class field, defineProperty, subclass
  accessor); checked once per order build;
- a frustum that is not a plain `Frustum` (subclass, own `intersectsObject` / `intersectsSphere`);
- every later walk of a render in which user code ran inside an earlier walk (below).

Per object, three's own per-object code (a copy of the renderObject body without the descent), after the kernel has
done visible + layers + the cast test: everything cull marks stock-per-object (SkinnedMesh, InstancedMesh,
BatchedMesh, object-level boundingSphere, reassigned matrixWorld, own `geometry` / `material`), a geometry with no
bounding sphere at the start of the render (frame 0), a sphere within 1e-14 of a frustum plane. Lights and sprites
with castShadow are emitted and dropped by the same `isMesh || isLine || isPoints` test stock makes.

User code inside the walk: the first emitted caster that has its own `onBeforeShadow` / `onAfterShadow`, or its own
`intersectsFrustum`, ends the kernel's part of that walk. The glue reads the path to that object from the order arena
before anything runs, then stock's recursive `renderObject` finishes the traversal from there (the object, its
subtree, then the remaining siblings at each level up), so whatever the hook changes is seen exactly as stock sees
it. The remaining walks of that render are stock. A scene with hooked casters in view therefore runs at stock speed
from the first one on: correct, not fast.

## Hazards

(Finishing round: 2 is narrowed by `cullValid`'s frame / `objects` check; 4 is handled for the sites organ/mv
instruments, see "Finishing round". New: 10, 11.)

1. **Two more prototype accessors**: `castShadow`, `receiveShadow` on Object3D. Values round-trip exactly, but
   `Object.keys`, `for in`, spread and `hasOwnProperty` no longer see them (same class as cull's six).
2. **This organ depends on cull having run in the same render**, through a one-shot handover (`cullTake`). If a
   render throws between `cullProject` and `shadowMap.render`, the stale handover is taken by the next shadow pass;
   `cullValid` then rejects it unless the same scene is rendered with nothing changed since, in which case geometry
   spheres edited in between would be missed. Narrow, but it is a wrong answer, not a fallback.
3. **Late changes with no signal**, inherited from cull's hazard 4 (a `boundingSphere` added to a plain Mesh, an
   `intersectsFrustum` assigned to an instance, a shadowing property defined after the order was built, with no
   add/remove since) give wrong shadows too.
4. **User code this organ does not watch for**: an attribute's `onUploadCallback` (inside `objects.update`) and a
   custom depth material's `onBeforeCompile` (inside `renderBufferDirect`) run mid-walk; if one of them changed
   `visible`, `castShadow`, layers or a transform of an object the walk had not reached, stock would see it and the
   kernel's list would not. Hooks on the object are handled; these are not.
5. **An object that is both `isGroup` and `isMesh`** is a Group to cull's kind column and is never a caster here.
6. **Stock throws** on a material array with a `null` slot when the shadow map type changes (its type-change
   traverse sets `needsUpdate` on every slot). Not this organ's; the scenes avoid it.
7. **The pass is memory-bound at 50k** (speed section): parity when nothing is culled.
8. Frame 0 of a scene sends every caster through per-object stock code (no spheres yet), once per walk; with a
   point light that is six times. One frame only.
9. Benchmarks on the shared Mac: 250k draws a frame with `gl.finish` takes seconds per frame when other agents use
   the GPU; a 50k / 4-spot run of 5 rounds was killed after 20 minutes and rerun with 3. And `rsync --delete` from
   hearth removes result files written on the Mac: copy them back first.

10. **User code in the main pass that mvEpoch does not see**: an object's own `intersectsFrustum` (called by cull's
    stock per-object path) or `LOD.update` overridden by a subclass could change a geometry's bounding sphere or a
    handed-out matrix after cull synced them; the shadow kernel would use the synced values. Same class as cull's
    hazard on late changes.
11. **The `mvEpoch` decline is per process**, not per renderer: user code in one renderer's draw makes the next shadow
    pass of any renderer stock's. Costs speed for one pass, never correctness.

## Proposals for SEAM.md / fusion

- (finishing round) Trunk's shadow-pass loss against stock is the seam's `worldOf` in stock's `renderObject` and
  draw path, measured with only slab + matrix on (table above). Any pass that stays on three's JS over slab objects
  pays it; the organ route (kernel reads the slab) is the fix for the walk, and the draw path needs the same for
  `modelMatrix` / `matrixWorld` reads (submit organ, RENDER-SEAM S5/S7).
- (finishing round) Cull could expose a per-render "user code ran in my pass" bit (it already watches a write
  counter, crossings and ANY) and the geometry spheres it re-synced, so shadow need not use mvEpoch as a proxy;
  RENDER-SEAM S3's frame context is the natural home.
- (finishing round) `src/wasm/anim.wasm.js` on trunk is not what `3rs/build.sh` produces from trunk's sources here
  (the rebuild differs); the gate could check generated files are reproducible.

- Correct the frame profile: "shadow pass 34%" is mostly per-draw submit (on the Mac with Metal, about nine tenths).
  The shadow draws belong to the draw organ's loop, and that is where this pass's time is.
- At fusion with organ/mv, write modelViewMatrix for the emitted casters in `shadow_run` while the world matrix is
  in cache; that is the remaining per-caster JS that touches the object.
- One owner for the scene cache: `cullTake` / `cullValid` / `cullShared` exist only because two organs share one
  cache through JS. A scene-cache module (order, stamp, spheres) that both import would remove them.
- Have cull sync a geometry's sphere when stock code computes it mid-render, so frame 0 does not escape wholesale.
- Bed note: a Mac tree cloned with `cp -c -R` from `~/3rs/3rs-trunk` carries a `node_modules` symlink to
  `~/3rs/three-r187`; no `npm ci` needed.

## State

- **Merge-ready: yes.** Branch `organ/shadow`, contains trunk 6bfbbd6; working tree clean; final commit in the
  maintainer reply (the commit after e0e0106 that adds this section and BUNDLE-CHANGES.md).
- **Gate** (`GATE_PORT=8450 node 3rs/gate/run.mjs --quick --base 7e89746`): PASS on the final commit, see the lines
  pasted below. At e0e0106 every check passed but `bundle` (+3,218 B on the WebGLRenderer app), now declared.
- **Shadow trace differential** (`3rs/bench/shadow/diff.mjs quick` against pristine r187 on hearth): 32 scenarios,
  1,337,304 GL calls per variant, 0 differences (747 walks, 622 kernel calls), at d0b7a3c and again at d96938d. The full 62-scenario run was not repeated
  after the merges (the gate's `shadow-casters` scenario and trace pass).
- **Speed** (hearth, no draws, pass): 1.27x to 4.07x of stock; trunk 0.51x to 0.82x. With draws: within the box's
  noise, point lights 1.15x at 10k.
- **Left undone:** Mac/Metal timing (not rerun: hearth was enough to separate the cases and the Mac rules weigh
  against long runs); `--trace-ic` analysis; RENDER-SEAM S3 (frame context replacing cullLast / cullValid /
  cullShared) deliberately not started; the full shadow diff after the last merge.

Gate at d96938d (the commit after it only adds these lines):

    [gate    0s] deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md
    [gate    3s] oracle: PASS  4985 cases × 3 configurations, all bit-exact
    [gate    9s] size: PASS  kernel.wasm 16,524 B (new); three.core.js + three.module.js +525,476 B
    [gate   13s] bundle: PASS  5 entries against 6bfbbd62d: all within 2 KB min+gzip and no new wasm module; largest change +3,218 B (WebGLRenderer app); 1 declared in 3rs/BUNDLE-CHANGES.md
    [gate   17s] unit: PASS  +0 −0
    [gate  144s] diff: PASS  11 scenarios, 525721338 cases, 0 mismatches, max abs diff 0
    [gate  204s] trace: PASS  25/25 call streams identical to base (12 scenes × 6 frames, 13 examples, 83,159 GL calls)
    [gate  206s] coverage: PASS  8 organs counted: ... shadow 100% ...; no reference count for shadow
    [gate  215s] churn: PASS  952,000 objects in 56 bursts (8 with forced gc) ...
    PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
