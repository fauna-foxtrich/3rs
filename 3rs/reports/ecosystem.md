# Other people's libraries on 3rs (2026-12-23)

Tree: `test/ecosystem`, which was integ/fixes 2959e79 plus c42ea63 for the comparison of the first 26 scenes; since then integ/r3 a25902d is merged, and the four
new scenes (r3f-rapier, r3f-spring, theatre, aframe), drei-gizmos, stdlib-controls and instanced-mesh2 were run on that. Stock: pristine r187. Harness: `3rs/test/ecosystem/`.

**Result.** 29 library packages in 30 scenes. One real difference, serious, found by troika-three-text and fixed the same evening (c42ea63).
On the fixed tree all 30 scenes, and a 31st without a library, are the same as stock in everything compared, in three 3rs configurations.
One speed loss, open: a mesh whose `matrixWorld` was read once by anyone's code leaves the submit fast path for good ("Fast paths", F1).
Probes written by hand found one more kind of difference, in six properties; no library here does it.

## Method

Each scene is bundled with `three` resolved to r187 or to this tree and run in headless Chrome (software GL, no network beyond the local
server) with a seeded `Math.random`, a fixed clock and hand-cranked timers and animation frames. Compared, exactly: every WebGL call with
its arguments and uploaded data, console output and errors, world matrices, rotations and scales at the end, raycast hits (a grid of rays every 7th
frame and at the end), `renderer.info` after each frame, the last picture, GL objects left after disposal, and which scene objects, geometries
and materials outlive the page's references.

Five runs per scene: `stock` twice (must agree), `default` (3rs as shipped), `forced` (no size thresholds), and `fetched` (the wasm is fetched
as in a built bundle and arrives before frame 7, so the scene starts on stock code and is taken over).

    sh 3rs/test/ecosystem/install.sh DIR
    ECO_LIBS=DIR node 3rs/test/ecosystem/run.mjs [scene ...]        about 10 minutes for all
    ECO_LIBS=DIR node 3rs/test/ecosystem/mutants.mjs

## Libraries

| library | version | scene | result |
|---|---|---|---|
| troika-three-text | 0.54.0 | troika | **threw in every frame (E1)**; same since c42ea63 |
| @react-three/drei | 10.7.9 | drei-bvh-text, -instances, -lod-clone-trail, -gizmos, -environment (about 35 components) | same; `<Text castShadow>` throws without c42ea63 (mutant 1) |
| @react-three/fiber | 9.8.2 (react 19.3.1) | r3f | same |
| @react-three/postprocessing | 3.2.2 | r3f-postprocessing | same |
| @tresjs/core | 5.13.0 (vue 3.5.48) | tres, with meshes inside `ref()` and `reactive()` | same |
| @threlte/core | 8.7.0 (svelte 5.63.0) | threlte, with objects in `$state` | same |
| three-mesh-bvh | 0.10.1 | bvh (raycast patched after the first picks, then restored) | same |
| three-bvh-csg | 0.0.19 | csg | same |
| postprocessing | 6.39.6 | postprocessing | same |
| n8ao | 2.1.2 | n8ao | same |
| camera-controls, gsap | 3.1.2, 3.15.1 | camera-controls | same |
| three-stdlib | 2.36.1 | stdlib-controls, stdlib-loaders | same (its Lensflare throws on r187 itself, so it is left out) |
| @pixiv/three-vrm | 3.7.0 | vrm (r187's Xbot.glb dressed as a VRM 1.0 file) | same |
| three.quarks | 0.18.0 | quarks | same |
| 3d-force-graph | 1.81.7 | force-graph | same |
| globe.gl | 2.46.2 | globe | same |
| 3d-tiles-renderer | 0.5.5 | tiles | same |
| @three.ez/instanced-mesh | 0.3.16 | instanced-mesh2 | same |
| cannon-es, cannon-es-debugger | 0.20.0, 1.0.0 | cannon | same |
| @dimforge/rapier3d-compat | 0.21.0 | rapier | same |
| @react-three/rapier | 2.2.0 | r3f-rapier | same |
| @react-spring/three | 10.1.2 | r3f-spring | same |
| @theatre/core | 0.7.2 | theatre (core with a saved state; no studio, no @theatre/r3f) | same |
| aframe | 1.8.0 | aframe, bundled from its `src/` with `three` resolved to r187 or this tree instead of its own r184 fork | same |
| meshline, three-custom-shader-material, three-spritetext | 3.3.1, 6.4.0, 1.10.0 | meshline-csm-sprite | same |

## Differences, by likelihood

**E1. A Mesh subclass that answers `material` with its own accessor, casting a shadow: every `render()` throws.** Fixed in c42ea63.
"Cannot read properties of undefined (reading 'visible')". The shadow walk read `object[ kMaterial ]`, which only `Mesh.prototype`'s setter fills.
Likely: troika's `Text` and drei's `<Text>` with `castShadow` and shadows on. Repro: `3rs/test/ecosystem/repro/shadow-material-getter.js`.

**E2. An own accessor put on one mesh after it was first rendered is ignored.** Open. `Object.defineProperty( mesh, name, { get, set } )` for
`visible`, `castShadow`, `renderOrder`, `material`, `geometry` and `matrixWorld`: the renderer goes on with the old value.
Listed in TEST-DEVIATIONS.md with `position`. Unlikely: a search of the installed packages found one that defines
any of them on an object (instanced-mesh, `renderOrder`, on level-of-detail meshes that it has just made), and that scene is the same. State
stores or debug panels that watch a property this way would meet it. Cause: `classify()` in `src/wasm/cull.js` looks for own properties once per object and the
matrix order likewise; `defineProperty` cannot be observed. As an inexpensive improvement, look again
when the object's tree changes, as `position` does; a check per object and frame is not worth it.
Repros: `repro/late-own-*.js`. Two related probes are the same as stock: `Object3D.prototype` methods and `Mesh.prototype.onBeforeRender` patched late.

**Known already (`retain.md`), seen again.** In the fetched form a scene that is made and dropped before the kernel arrives stays in memory
until it arrives or fails to load. Short-lived; nothing to do.

## Fast paths: do these libraries lose what plain three.js code gets?

Counters per frame of cull, submit, shadow and matrix, as shipped (`run.mjs scale-... --counters --query 'n=3000&mat=shared'`, scenes in `scale/`).

**The frameworks lose nothing.** Plain three.js, R3F, tres and threlte with 3,000 and with 10,000 meshes sharing a material give the same counters: at 10,000,
matrix 10,005, cull 1, submit 10,000 (9,999 FAST), shadow 1. The small scenes declined because they are small and share few materials. R3F's pointer handlers, its loop,
`<Bvh>` before any ray, OrbitControls, cameras, Environment, ContactShadows, Line, Float, Billboard, Instances, Merged, PivotControls, TransformControls, Detailed,
Clone, Edges, Outlines, Sparkles, Stars, Grid, Center, MeshTransmissionMaterial, MeshReflectorMaterial, Trail, GizmoHelper, Html, SoftShadows, Bounds and Sky
leave a 500 to 1,000 mesh scene on it (Text was only seen in the small scenes drei-bvh-text and troika, where cull and submit work). EffectComposer: the main pass keeps it; its fullscreen passes are one-object scenes and go to stock (`cull.js:931`), harmless.
NormalPass and Outline draw the scene again with an override material; that second list is stock's by design (`WebGLRenderer.js:2171`, `submit.js:295`).

**F1. Reading `mesh.matrixWorld` once takes that mesh off the submit fast path for good.** `3rs/kernel/src/submit/plan.rs:184` asks for `exposed & 2 == 0`; the bit is
set by the getter and stays. The mesh is then drawn by three's own code. Cull, shadow and matrix still take it. Not a framework matter: plain code loses it the same way.
10,000 meshes, one material, everything read once before frame 2; ms of main thread per frame, with GL's draw and matrix calls stubbed, hearth loaded, three rounds:

| | stock | 3rs |
|---|---|---|
| nothing read | 18, 25, 34 | 6.2, 6.5, 6.9 |
| `matrixWorld` of each mesh read once | 25, 24, 31 | 20, 21, 22 |
| one three-mesh-bvh pick over the scene | 20, 30, 29 | 12, 21, 22 |

Who does it: three-mesh-bvh and so drei `<Bvh>`, at the first ray, for every mesh the ray is tried on (`ExtensionUtilities.js:95`; 52 of 54 meshes in the bvh scene);
@react-three/rapier for every mesh in a RigidBody (`react-three-rapier.esm.js:375`; 17 of 17); camera-controls `fitToSphere` (`camera-controls.module.js:2644`; 47 of 49);
and the everyday `v.setFromMatrixPosition( mesh.matrixWorld )` and `v.applyMatrix4( mesh.matrixWorld )`. Who does not: three's own `raycast`, `Box3.setFromObject`,
`getWorldPosition`, `localToWorld`, `attach`, `clone`, `toJSON`; reading `matrix` or `modelViewMatrix`.
Suggestion, not tried: cull already compares every held Matrix4 with the slab in each render (`cull.js:1004`). One found equal there could be let through by the plan
until user code runs in the list, where the replay plans again anyway.

**F2. An own accessor for `renderOrder`, `visible`, `frustumCulled` or `layers` on one object sends the whole scene to stock** (cull, and with it submit and the shadow walk): `cull.js:489`,
`:938`. InstancedMesh2 does it as soon as `addLOD` is used (its `LOD.js:189` defines `renderOrder` on each level): with 1,000 plain meshes beside one such object,
submit goes from 1,000 handled to 0. Without LOD nothing is lost. Suggestion: leave only that object to stock, or read the accessor.
The OrbitControls and gizmo scenes had the same cause, but it was TransformControls of three-stdlib, not OrbitControls: a class field `visible = false`. Fixed since, in 31dfc10 (class fields
are adopted); both scenes now reach cull, submit and shadow, and are the same as stock there.

**F3. A geometry and a material per mesh, the usual JSX way (`<mesh><boxGeometry /><meshStandardMaterial /></mesh>`), also A-Frame's:** the list is declined for the first 61 renders
(`submit.js:327`, `PROBE_EVERY`), then 980 of 1,000 are drawn as HEAD. The same in plain three.js. So about a second at 60 fps, and again whenever a new render list begins.

## How far to trust "same"

- **The kernels ran.** The runner fails a scene whose forced run never entered the matrix kernel, and prints handled and declined counts per
  organ. instanced-mesh2 never reaches the cull, submit and shadow-walk kernels in any configuration (F2). In r3f, r3f-postprocessing, r3f-rapier, threlte, tres and aframe
  the default run declines every draw list (few objects, or F1, F3); there only `forced` and `fetched` test submit, and in r3f-rapier nothing does (F1).
- **Mutants: 6 of 9 caught** (`mutants.mjs`), the troika fault among them. Missed: direct edits of a `children` array, a matrix replaced after the
  order was built, vertices changed after the first ray. I did not trace why; for the first, R3F also writes `parent` or adds and removes in the same
  commits, which may hide it. Those three rest on the first-touch and children tests, not on this one.
- **Memory.** In globe, stdlib-controls and tiles nearly everything outlives the scene on stock too, so a leak of 3rs's own would not show there.
  drei-gizmos is partly blind the same way.
- What is deleted at the end depends on garbage collection in r187 itself (`renderer.dispose()` goes through WeakRefs), so the harness collects first.

## Not covered

A-Frame as it is shipped (with its own three inside, 3rs is not used at all), A-Frame's text and controllers, Theatre.js studio, three-gpu-pathtracer (installed, not run), loaders that need decoders
(Draco, KTX2, Meshopt), WebXR, WebGPU, workers and OffscreenCanvas, Firefox and Safari, a real GPU, speed beyond F1. Libraries were bundled against `src/`, not
against a published build.
