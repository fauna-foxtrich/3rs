# Organ report: shadow (the scene walk of the shadow pass)

Branch `organ/shadow`, cut from `organ/cull` 793453e (not from trunk: it builds on cull's order arena and columns).
2026-12-19. Edited on hearth, tested on the Mac (M1 Max, Chrome 159, ANGLE Metal, real GPU, muted, headless).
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

## Proposals for SEAM.md / fusion

- Correct the frame profile: "shadow pass 34%" is mostly per-draw submit (on the Mac with Metal, about nine tenths).
  The shadow draws belong to the draw organ's loop, and that is where this pass's time is.
- At fusion with organ/mv, write modelViewMatrix for the emitted casters in `shadow_run` while the world matrix is
  in cache; that is the remaining per-caster JS that touches the object.
- One owner for the scene cache: `cullTake` / `cullValid` / `cullShared` exist only because two organs share one
  cache through JS. A scene-cache module (order, stamp, spheres) that both import would remove them.
- Have cull sync a geometry's sphere when stock code computes it mid-render, so frame 0 does not escape wholesale.
- Bed note: a Mac tree cloned with `cp -c -R` from `~/3rs/3rs-trunk` carries a `node_modules` symlink to
  `~/3rs/three-r187`; no `npm ci` needed.
