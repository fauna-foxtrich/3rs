# first-touch, second round

The same test as `first-touch.md` (random programs, pristine r187 against this tree, every GL call and result compared), with more kinds of program, and run
against the other branches before they were merged. Branch `test/first-touch-2`, on integ/fixes b8b6026.

## Found and fixed

| | what a program did | cause | fixed in |
|---|---|---|---|
| B20 | rendered after the WebGL context was lost and restored | the submit organ kept the old context's bindings | `WebGLRenderer.js` |
| B21 | gave a mesh another geometry after it was listed for drawing | the planned run compared the object with a list made earlier | `submit.js` |
| B23 | replaced `camera.layers` in a draw hook, in a list already planned the most times allowed | that last loop still tested the old Layers | `submit.js` |
| B24 | drew a Proxy or `Object.create()` of a geometry, then the source | both have one id; the copy could not be recorded and the source's old record stayed | `bind.js` |
| B26 | gave a skeleton its own `update()` whose mesh is out of view, first called in the shadow walk | it was not counted as user code there | `WebGLObjects.js` |
| B27 | took an object out of the array the shadow walk is in, so that it throws, while a queued draw runs user code | the draws queued before the exception were done, but the rest was not walked anew | `WebGLShadowMap.js` |
| B28 | switched a material to wireframe in the `onUpload` of the index its own draw is binding | three reads `wireframe` again after the setup; the replay did not | `submit.js` |
| B29 | played a clip with a track for a node that does not exist | `getValue` writes nothing then; three's buffer stays 0, ours became NaN, so the setter was called at every update | `anim.js` |

B25 was B26's first, incomplete fix. Each has a fixed case in `3rs/test/first-touch/cases/` and a mutant.

Not fixed, in `TEST-DEVIATIONS.md` and `known.mjs`: B22 (`uncacheAction`, `stop`, `stopAllAction` from inside a patched `PropertyMixer.apply` or `setValue`), a parent set
by hand that is walked later, and what an `Object.create( mesh )` shares with its source.

## New kinds of program

- `--kids`: `children` and `parent` edited by hand. `--copies`: `Object.create`, `Object.assign`. `--proxies`: objects, geometries and materials in Vue's `reactive()`
  (a stand-in of ours; `FT_VUE=<file>` takes the real package). `--fields`: class fields over three's properties.
- `--depth`: user code between the draws of one shadow map (`customDepthMaterial` compiled there). Written after `--kids` missed a bug of the children branch
  (7b393ee: a shadow walk interrupted twice went on in the wrong array). It finds that one within 9 programs; `--kids` did not in 1,500.
- `--ports`: solids, curves, keyframe tracks, clips, bounds, attributes of every type, line distances, skin weights, wide rays.
- `--mix`: a random subset of all these, by seed. `fields` is left out until fix/objects is merged (one condition in `run.mjs`).
- Without a flag: material values, fog, lights, tone mapping, two renderers, lost contexts, and steady programs that change one thing a frame.

## Runs

Every program is a new seed. "fast" is `alwaysWasm` (no minimum sizes), "shipped" is `--default`.

| tree | programs | different | which |
|---|---:|---:|---|
@RUNS@

## Teeth

@MUTANTS@

## Findings on render/s9-material (not merged)

The branch stopped at d798f5e; these stand for whoever picks it up. Programs: `first-touch-s9/*.json`, and the fixed case `upload-in-run`.

1. **`syncEarly()` in `src/wasm/submit.js` walks past the draw it is asked about.** It then meets a SYNC word that has not run yet, takes its number (a draw's, not a
   position) for a position, and forgets the last draw: uniforms of the wrong draw are written. An `onUpload` in the middle of a run shows it. Fix, in the `OP_FAST` branch after `k ++;`:

   ```js
   if ( pos + 1 >= to ) break;
   ```

   14,000 programs: 3 different without the line, 0 with it. `upload-in-run-2.json`, case `upload-in-run`.
2. **`leave()` in `src/wasm/material.js` writes the last colour into a new `uniforms` object** after a hook has set `material.color = null` and three has built
   the material's uniforms again. Suggested, not tested: remember the `uniforms` object in `recordMaterial` and return if it is another one. `colour-null-instanced.json`, `colour-null-tonemapping.json`.
3. **A getter put on a material's colour after the first render is called while the list is planned**, not when its draw comes. Found by reading, no program.

## Not covered

- `examples/jsm` (loaders, controls, `BufferGeometryUtils`), `ImageUtils`, and everything under "Not covered" in `first-touch.md` but lost contexts, several renderers, and Proxies.
- r187 itself throws on a mesh held in `reactive()`; such programs are compared up to that frame, and the run prints how many.
- After a clip is edited, or a prototype of three's maths classes is patched, only what `--ports` does is tried: instances are patched, not prototypes.
