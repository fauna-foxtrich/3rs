# Other people's libraries on 3rs (2026-12-23)

Tree: `test/ecosystem`, which is integ/fixes 2959e79 plus c42ea63. Stock: pristine r187. Harness: `3rs/test/ecosystem/`.

**Result.** 25 library packages in 26 scenes. One real difference, serious, found by troika-three-text and fixed the same evening (c42ea63).
On the fixed tree all 26 scenes, and a 27th without a library, are the same as stock in everything compared, in three 3rs configurations.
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
| meshline, three-custom-shader-material, three-spritetext | 3.3.1, 6.4.0, 1.10.0 | meshline-csm-sprite | same |

## Differences, by likelihood

**E1. A Mesh subclass that answers `material` with its own accessor, casting a shadow: every `render()` throws.** Fixed in c42ea63.
"Cannot read properties of undefined (reading 'visible')". The shadow walk read `object[ kMaterial ]`, which only `Mesh.prototype`'s setter fills.
Likely: troika's `Text` and drei's `<Text>` with `castShadow` and shadows on. Repro: `3rs/test/ecosystem/repro/shadow-material-getter.js`.

**E2. An own accessor put on one mesh after it was first rendered is ignored.** Open. `Object.defineProperty( mesh, name, { get, set } )` for
`visible`, `castShadow`, `renderOrder`, `material`, `geometry` and `matrixWorld`: the renderer goes on with the old value.
TEST-DEVIATIONS.md lists this for `position`, `quaternion`, `scale` and `children`, not for these six. Unlikely: a search of the installed packages found one that defines
any of them on an object (instanced-mesh, `renderOrder`, on level-of-detail meshes that it has just made), and that scene is the same. State
stores or debug panels that watch a property this way would meet it. Cause: `classify()` in `src/wasm/cull.js` looks for own properties once per object and the
matrix order likewise; `defineProperty` cannot be observed. Suggestion: add the six names to the existing deviation. As an inexpensive improvement, look again
when the object's tree changes, as `position` does; a check per object and frame is not worth it.
Repros: `repro/late-own-*.js`. Two related probes are the same as stock: `Object3D.prototype` methods and `Mesh.prototype.onBeforeRender` patched late.

**Known already (`retain.md`), seen again.** In the fetched form a scene that is made and dropped before the kernel arrives stays in memory
until it arrives or fails to load. Short-lived; nothing to do.

## How far to trust "same"

- **The kernels ran.** The runner fails a scene whose forced run never entered the matrix kernel, and prints handled and declined counts per
  organ. Three scenes never reach the cull, submit and shadow-walk kernels in any configuration, because 3rs leaves them to stock: instanced-mesh2, stdlib-controls,
  drei-gizmos. In r3f, r3f-postprocessing, threlte and tres the default run declines every draw list (few objects); there only `forced` and `fetched` test submit.
- **Mutants: 6 of 9 caught** (`mutants.mjs`), the troika fault among them. Missed: direct edits of a `children` array, a matrix replaced after the
  order was built, vertices changed after the first ray. I did not trace why; for the first, R3F also writes `parent` or adds and removes in the same
  commits, which may hide it. Those three rest on the first-touch and children tests, not on this one.
- **Memory.** In globe, stdlib-controls and tiles nearly everything outlives the scene on stock too, so a leak of 3rs's own would not show there.
  drei-gizmos is partly blind the same way.
- What is deleted at the end depends on garbage collection in r187 itself (`renderer.dispose()` goes through WeakRefs), so the harness collects first.

## Not covered

A-Frame (it bundles its own three fork, r184), three-gpu-pathtracer (installed, not run), Theatre.js, react-spring, @react-three/rapier, loaders that need decoders
(Draco, KTX2, Meshopt), WebXR, WebGPU, workers and OffscreenCanvas, Firefox and Safari, a real GPU, speed. Libraries were bundled against `src/`, not
against a published build.
