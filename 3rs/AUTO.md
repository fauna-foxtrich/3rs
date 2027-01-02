# WebGPU for an app that uses WebGLRenderer

Your app makes a `WebGLRenderer`. With this switch, 3rs draws its heavy scenes with WebGPU and hands the picture to your WebGL canvas. Your code stays as it is: it keeps its renderer, its canvas, its context and its render targets. The switch is **off** until you turn it on.

```js
globalThis.__3RS = { auto: true }; // before the renderer is made
const renderer = new THREE.WebGLRenderer();
```

**When it uses WebGPU.** WebGL draws from the first frame. When a scene has 16 or more visible point and spot lights, and lights times pixels reach 16 million ( 16 lights on a canvas of a million pixels ), 3rs loads the WebGPU part, builds its shaders between frames, and then changes over. When fewer than 10 lights are left, WebGL takes the scene back. Light scenes stay on WebGL because the way between the two costs 1.5 to 4 ms a frame.

**It has to pay.** Once the shaders are there, 3rs times a few frames in turns, drawn by WebGL and by WebGPU, and keeps the faster way; WebGPU has to win by a tenth. If it does not, WebGL draws the scene, and 3rs looks again when the lights or objects have doubled or halved, or after a minute, each time less often.

**How much memory it may take.** WebGPU has its own copies of geometry, textures and targets. They may take 1.5 GB, or 0.5 GB where the browser says that the machine has 4 GB of memory or less (`navigator.deviceMemory`). Both numbers are judgement, not measured limits; `globalThis.__3RS.auto = { memory: bytes }` sets another. A scene that needs more stays on WebGL. If the limit is passed later, everything WebGPU has is freed and WebGL goes on; 3rs tries again only when the scene needs less than half of what it did.

**What you gain.** On an M1 Max at 1920x1080, a scene with 32 lights takes 1.6 ms a frame and not 11.5; one with 64 lights 1.6 and not 40. It costs memory: geometry and textures are on the GPU twice while both are in use.

**Random numbers.** WebGPU's side takes none from `Math.random()`: an app that puts a function with a fixed sequence in its place, to build the same world each time, gets that world with the switch on, too. One limit: three takes numbers for what `WebGLRenderer` makes for itself, when it first needs it. If the shadow map of a new light, the texture of morph targets or an environment is first needed while WebGPU draws, WebGL does not make it then, and the numbers after that are others.

**To force it, or turn it off.** `auto: { always: true }` uses WebGPU for every scene that it can draw, for tests. Leave `auto` out, or set it to `false`, and nothing of this runs. To leave the code out of your bundle, let the bundler define `__3RS_AUTO__` as `false`.

**The app's objects.** Both renderers draw from the same geometries, textures and materials, and none of them is changed for WebGPU. Arrays and pictures that an app lets go after the upload ( `attribute.onUpload()`, `texture.onUpdate` ) are not there for WebGPU any more: WebGL draws those objects.

**Files.** Vite, webpack and Parcel copy what is needed. Plain Rollup and esbuild do not: copy `three.auto.js` and the `.wasm` files from `node_modules/three/build/` to the folder of your bundle. A bundle that is not a module (esbuild's `iife`) does not know its own address: say where the file is with `globalThis.__3RS = { auto: { url: './three.auto.js' } }`, relative to the page. The url is tried first wherever it is given. If `three.auto.js` is missing, WebGL draws everything and the console says so once. The same holds if you bundle `three/src` itself.

**What stays on WebGL:**

- single objects, in the same picture as the rest: points with a size, line loops, materials with clipping planes, and shaders of your own that cannot be translated;
- whole scenes: glass (`transmission`), clipping planes of the renderer, rendering to a part of the canvas, WebXR, array and cube cameras;
- everything, if the browser has no WebGPU, has it only in software or on another graphics card, or if WebGPU pictures do not reach WebGL, as in Chrome on Linux;
- everything, after the WebGPU device was lost or after repeated WebGPU errors.

Where an object drawn by WebGL meets one drawn by WebGPU, a few pixels at the edge can differ.

**To see what it decided:**

```js
renderer._auto.log;             // when it changed over and why, or why it stays on WebGL
renderer._auto.twin?.report();  // for each scene: drawn by WebGPU, or the reason why not; how many objects WebGL draws
```

Tested in Chrome on a Mac. Safari and Firefox have not been tested.
