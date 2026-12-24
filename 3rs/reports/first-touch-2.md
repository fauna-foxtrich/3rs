# first-touch, second round

The same test as `first-touch.md` (random programs, pristine r187 against this tree, every GL call and result compared), with more kinds of program, and run
against the other branches before they were merged. Branch `test/first-touch-2`, with integ/set2 c227855 merged.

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
| B30 | changed an `InstancedMesh`'s `count` in the geometry's own `computeBoundingSphere` | three has read the count by then; the organ read it afterwards | `batched.js`, `InstancedMesh.js` |

B25 was B26's first, incomplete fix. Each has a fixed case in `3rs/test/first-touch/cases/` and a mutant.

Not fixed, in `TEST-DEVIATIONS.md` and `known.mjs`: B22 (`uncacheAction`, `stop`, `stopAllAction` from inside a patched `PropertyMixer.apply` or `setValue`), a parent set
by hand that is walked later, and what an `Object.create( mesh )` shares with its source.

## New kinds of program

- `--kids`: `children` and `parent` edited by hand. `--copies`: `Object.create`, `Object.assign`. `--proxies`: objects, geometries and materials in Vue's `reactive()`
  (a stand-in of ours; `FT_VUE=<file>` takes the real package). `--fields`: class fields over three's properties.
- `--depth`: user code between the draws of one shadow map (`customDepthMaterial` compiled there). Written after `--kids` missed a bug of the children branch
  (7b393ee: a shadow walk interrupted twice went on in the wrong array). It finds that one within 9 programs; `--kids` did not in 1,500.
- `--ports`: solids, curves, keyframe tracks, clips, bounds, attributes of every type, line distances, skin weights, wide rays.
- `--mix`: a random subset of all these, by seed. It has `--fields` in it, so a tree without fix/objects fails.
- Without a flag: material values, fog, lights, tone mapping, two renderers, lost contexts, and steady programs that change one thing a frame.

## Runs

Every program is a new seed. "fast" is `alwaysWasm` (no minimum sizes), "shipped" is `--default`.

| tree | programs | different | which |
|---|---:|---:|---|
| trunk + render/s9-material 6631250 | 14,000, twice | 3, then 0 | finding 1 below, before and after the line |
| fix/children 7b393ee | 24,000 | 1 | B23 |
| this branch 2d72920, fast 80,000, shipped 40,000 | 120,000 | 4 | B26, B28, B29, and B22 (listed) |
| integ/fixes d7c8840 | 32,000 | 15 | B24, one parent walked later, the rest `Object.create` (listed) |
| fix/area4 2deda8c | 30,000 | 1 | `Object.create` (listed) |
| integ/set2 43fac88, `--mix` and `--depth` | 20,000 | 2 | B30, and a transform replaced late (listed) |
| fix/objects 36489a6, plain, `--kids`, `--copies` (stopped for the release) | 6,000 | 0 | |
| fix/objects 36489a6, `--fields` | 1,500 | 20 | fields read before the first update; fixed in 0bee99c, but 7 that were our own order of `bind()` and fields |
| fix/objects 9942989, `--fields`, fields now set before `bind()` | 1,500 | 0 | |
| integ/ports 788f94f (shapes, clips), `--ports` | 800 | 0 | |

For a release: `node 3rs/test/first-touch/release.mjs --minutes 14 --jobs 4` plays every kind in both settings with new seeds, the kinds that found most more often.

## Teeth

`node 3rs/test/first-touch/mutants.mjs --jobs 4` plays all mutants, those of the port organs included, against the fixed cases and then, if those do not catch it,
against 1,500 programs. Not run as a whole on the present list. On 2d72920 the older list was caught but for two that nothing can show, three nobody had a case for (they have one now)
and three whose text had changed (corrected, not run again). The mutants of B8, B17, B20, B21, B23, B24 and B26 to B30 are caught by fixed cases. Of the port mutants, each played by hand, all but
two are caught, and the list says why nothing shows for those.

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
