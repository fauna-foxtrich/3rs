# The scratch Object3D: `inst:10000` was slower than stock

`webgl_instancing_dynamic` uses one Object3D that is never in a scene as a calculator: decompose a matrix into it,
turn it, `updateMatrix()`, read `.matrix`, ten thousand times a frame. On the Mac trunk took 1.95 ms of CPU for that
frame where stock took 1.54.

## Cause (confirmed before changing anything)

The scratch object is slab-backed, so each of its ~12 component writes and reads per instance went through accessors
onto the wasm memory, and each quaternion write ran the full quaternion -> Euler conversion. Trunk with only that one
object built from stock classes runs the same frame in **1.23 ms** (stock 1.55, trunk 1.96; 4 fresh pages each). So the
whole loss, and more, is the scratch object; the InstancedMesh organ already wins the rest.

## What changed

1. **An object's transform stays in its views until something needs it in the slab.** `position`, `quaternion` and
   `scale` hold their own numbers (`kPX..kPW`, `kO = -1`) from birth. The first matrix pass or organ that reaches the
   object moves them into the slab, once, one way (`settleTRS` in `slab.js`). The view objects are the same before and
   after, so `const p = obj.position` taken at any time stays good. An object never reached never pays.
2. **Euler angles are lazy after quaternion writes.** The write sets one stale byte; `rotation.x` computes on read.
   Replacing `quaternion._onChange`, or `setFromEuler( e, false )`, settles stale angles first.
3. **`updateMatrix()` composes straight into the Matrix4 the caller holds** when `.matrix` has been handed out, and
   `.matrix` returns that object without a flag test in wasm memory.
4. Per-axis Euler accessors are written out: one shared keyed site saw three symbols and was megamorphic.

No Rust changed, no column added, no property added to user objects (views and handles carry the fields).

## Speed

@@SPEED@@

## The three small scenes

Mac, 6 fresh pages a side, CPU ms (`inst-data/small.jsonl`); trunk is 152fbdf:

| scene | stock | trunk | trunk/stock [95%] | verdict |
|---|---:|---:|---|---|
| bloom:1 | 0.175 | 0.176 | 1.007 [0.97-1.07] | not real |
| skin:1 | 0.070 | 0.070 | 1.000 (timer step 0.005 ms) | not real |
| gltf:1 | 0.395 | 0.420 | 1.063 [1.04-1.17] | real, about 0.025 ms |

gltf is the organs deciding, per frame, that a small scene is not worth them (render, cull and shadow each look and
decline). It is 0.025 ms of a frame of 0.6-2.3 ms. No cheap fix inside this branch's files; the deciding code belongs
to s8, s9 and cull2, open today. `frame` in bloom and gltf is useless for a verdict: it is GPU-bound and jumps between
two GPU clock states from page to page (0.4 or 2.3 ms, every build alike).

## Correctness

- New adversarial scenario `scratch-object` (in the gate's diff list): random mixes of decompose, set, component writes,
  Euler and quaternion both ways, held views, `_onChange` replaced, reparenting into and out of a rendered scene,
  clones, raw matrix writes. 30 seeds bit-exact. It caught one real bug in change 2 on the way (stale angles when
  `_onChange` was replaced), now fixed and covered.
- matrix-dirty, matrix-tree, anim-mixer, anim-skeleton: 8 seeds each, bit-exact. Slab selftest 6071 checks, 0 failed.

## Costs and things to know

- **JS heap: 1892 B per Mesh** (stock 1719, trunk 1603): +289 B over trunk, the detached numbers and handle fields.
- The views are still accessors, so some isolated calls on a scratch object stay slower than stock (table above).
- Patching `setFromEuler` on one instance (`obj.quaternion.setFromEuler = ...`) is no longer seen by `rotation` writes;
  patching it on `Quaternion.prototype` still works.
- Code that writes the private `quaternion._x` directly while angles are stale gets angles from the new numbers.
- **On trunk already, not from this branch:** if user code replaces `quaternion._onChange` *after* a mixer has bound the
  object, the anim organ does not call the new callback (it looks once, at bind). three.js itself never does this.
  The scenario avoids it. Fix belongs in `anim.js`'s bind check.
- `src/wasm/anim.js` (the Euler view lives there) is edited here: about 75 lines; anim branches will want to look.
- **Process slip:** one Node microbench ran on the Mac without the lock (08:48:35-08:49:37), overlapping the
  wasm-uploads batch. Reported at once; that agent reran. None of its numbers are used here.

Harness: `3rs/bench-fresh/run.mjs` (one build per page, one browser per page, builds interleaved, results per page as
JSON lines) and `table.mjs` (medians, bootstrap intervals); micros in `3rs/bench-inst/`; data in `inst-data/`.

## State

@@STATE@@
