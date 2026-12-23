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

1. **An object used as a calculator leaves the slab.** Objects are born in it as before. When `updateMatrix()` is called by
   hand on one that no matrix pass and no organ has reached, its ten numbers move to a plain object on its handle
   (`detachTRS` in `slab.js`). The first pass or organ that does reach it moves them back, for good (`settleTRS`). The view
   objects are the same throughout, so `const p = obj.position` taken at any time stays good.
2. **Euler angles are lazy after quaternion writes.** The write sets one stale byte; `rotation.x` computes on read.
   Replacing `quaternion._onChange`, or `setFromEuler( e, false )`, settles stale angles first.
3. **`updateMatrix()` composes straight into the Matrix4 the caller holds** when `.matrix` has been handed out, and
   `.matrix` returns that object without a flag test in wasm memory.
4. **A write to `rotation` goes straight to the quaternion** while three's own callback is installed, instead of through the
   constructor's closure and its context (two cache misses per write in a large scene).
5. Per-axis Euler accessors are written out: one shared keyed site saw three symbols and was megamorphic.

No Rust changed, no column added, no property added to user objects. An attached object carries one handle field more, and
one symbol each in its quaternion and Euler views; the public API is unchanged.

## Speed

**On trunk 7832685** (cull coverage merged, which culls InstancedMesh in the kernel) the regression is still there, and the
branch at 0488ce6 fixes it. Mac, 6 pages a side (`inst-data/on-7832685*.jsonl`):

| scene | stock r187 | trunk 7832685 | this branch | against stock | against trunk |
|---|---:|---:|---:|---|---|
| **inst:10000**, CPU | 1.543 | 1.945 | **1.493** | **0.968 [0.963-0.975]** (trunk 1.261) | 0.767 [0.764-0.770] |
| inst:10000, whole frame | 1.672 | 2.090 | 1.635 | 0.978 [0.973-0.985] (trunk 1.250) | 0.782 [0.778-0.787] |
| moving:10000, CPU | - | 3.438 | 3.379 | - | 0.983 [0.963-1.015] |
| skin:50, CPU | - | 1.589 | 1.616 | - | 1.017 [0.967-1.106] |

The longer comparison was made on the trunk before that merge. Mac (M1 Max, Chrome 159), one build per page, one browser per page, interleaved. CPU ms per frame, median of page
medians; ratio with 95% bootstrap interval. Trunk is 5b64a53 (`inst-data/final6*.jsonl`).

| scene | stock r187 | trunk | this branch | against stock | against trunk | pages |
|---|---:|---:|---:|---|---|---|
| **inst:10000** | 1.544 | 1.950 | **1.491** | **0.966 [0.964-0.972]** (trunk 1.263) | 0.76 | 6 |
| inst:10000, whole frame | 1.670 | 2.083 | 1.635 | 0.979 [0.978-0.984] (trunk 1.247) | 0.78 | 6 |
| moving:10000 | - | 3.405 | 3.417 | - | 1.004 [0.980-1.047] | 12 |
| unique-moving:10000 | - | 30.02 | 30.12 | - | 1.003 [0.987-1.032] | 3 |
| skin:50 | - | 2.05 or 2.51 | 2.06 or 2.54 | - | about 1.01, see below | 12 |

skin:50 falls into one of two modes per page, on trunk as well (low mode 13 of 36 trunk pages over the day; here 6 of 12
trunk, 4 of 12 this branch), so a ratio of medians says nothing. Mode against mode the branch is 0.015-0.03 ms behind (1%).

Position + rotation + updateMatrix per instance (`instpose`, three's other common way to fill an InstancedMesh), measured
on the version before the last (var5): stock 1.115, trunk 1.435, branch 1.025.

The scratch object alone, Node on the Mac, ns per operation (`bench-inst/scratch-micro.mjs`):

| | stock | trunk | this branch |
|---|---:|---:|---:|
| the example's loop body | 104 | 208 | 135 |
| decompose into it | 55 | 121 | 64 |
| updateMatrix() | 6.5 | 26.7 | 13.1 |
| set position + updateMatrix() | 20 | 53 | 37 |
| set position, rotation, scale + updateMatrix() | 76 | 171 | 105 |

**So the target "costs what stock costs" is met for the frame, not for the object by itself:** it costs about 1.3 times
stock's, where it cost 2.0. The rest is accessors; the InstancedMesh organ more than pays for it in the frame.

Building a scene, same machine, ns per object, trunk / branch (two runs each): Object3D 2380 / 2275, Mesh 2480 / 2565 (runs
differ by 3%), placing 165 / 150, add 22 / 21, first matrix pass 65 / 50, move + pass 171 / 158.

**What was tried on the way**, because it decides how the next one is built (data `var1`-`var5`): every object detached
from birth. That made inst faster still (1.32) and attached scenes slower: unique-moving 1.9%, moving up to 4%, skin's
`projectObject` 0.42 -> 0.72 ms (profile, `bench-fresh/prof.mjs`). None of that is code executed; it is cache misses. A few
fields more on a handle or a view, a changed field order (V8's collector lays objects out in the order it meets them), or
one small object per mesh that dies after the first pass: each shows at 10,000 meshes. An attached object must stay as small
as it is on trunk.

## The three small scenes

Mac, 6 fresh pages a side, CPU ms (`inst-data/small.jsonl`), taken in the morning before the Spotlight fix; trunk is 152fbdf:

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
  Euler and quaternion both ways, held views, `_onChange` of either replaced, reparenting into and out of a rendered scene,
  clones, raw matrix writes. 40 seeds bit-exact. It caught one real bug in change 2 on the way (stale angles when
  `_onChange` was replaced), now fixed and covered.
- matrix-dirty, matrix-tree, anim-mixer, anim-skeleton bit-exact (more seeds in the gate). Slab selftest 6067 checks, 0 failed.

## Costs and things to know

- JS heap: 1633 B per attached Mesh (trunk 1604, stock 1719).
- Patching `setFromEuler`, on `obj.quaternion` or on `Quaternion.prototype`, is no longer seen by writes to `rotation`.
- Code that writes the private `quaternion._x` directly while angles are stale gets angles from the new numbers.
- **On trunk already, not from this branch:** if user code replaces `quaternion._onChange` *after* a mixer has bound the
  object, the anim organ does not call the new callback. `fix/anim-patch` fixes it (`src/wasm/anim.js`, hook in `slab.js`).
- All three are listed in `3rs/TEST-DEVIATIONS.md`.
- **Merging with `fix/anim-patch` conflicts in `slab.js` and `anim.js`, and one side alone is wrong.** Both override `_onChange`
  on the quaternion view. Its hook brings a stale Euler up to date by calling the old callback; here that callback only marks
  the Euler stale again, so the angles would be computed late, from later numbers. The merged method must settle first:
  `if ( this[ kEu ] !== null ) settleEuler( this );`, then its `_rebindHook` line, then the assignment. In `anim.js` keep `kEQuat`
  (this branch) over `kESync`. After that, `scratch-object.js` can let a mixer and a replaced callback meet (its comment says where).
- `src/wasm/anim.js` (the Euler view lives there) is edited here: about 100 lines; anim branches will want to look.
- **Process slip:** one Node microbench ran on the Mac without the lock (08:48:35-08:49:37), overlapping the
  wasm-uploads batch. Reported at once; that agent reran. None of its numbers are used here.

Rows not taken, by the maintainer's rule of 11:20: the other whole-frame scenes; they come with the combined trunk.

Harness: `3rs/bench-fresh/run.mjs` (one build per page, one browser per page, builds interleaved, results per page as
JSON lines) and `table.mjs` (medians, bootstrap intervals); micros in `3rs/bench-inst/`; data in `inst-data/`.

## State

- Merge-ready: **yes**. Branch contains trunk 7832685; working tree clean; `build.sh` rebuilds identical wasm (no Rust changed).
- Gate: `3rs-thor-run inst` (`node 3rs/gate/run.mjs --quick --base 7e89746`) **PASS** on 0488ce6, the last code commit; what
  follows it changes only this report, its data and `TEST-DEVIATIONS.md`:

      deviations: PASS  1 files under test/ differ from base, 0 without a new entry
      oracle: PASS  4985 cases x 3 configurations, 45 within tolerance but not bit-exact
      size: PASS  kernel.wasm 29,782 B; three.core.js + three.module.js +501,787 B
      bundle: PASS  5 entries against 783268528: all within 2 KB min+gzip and no new wasm module; largest change +1,135 B (+Raycaster)
      unit: PASS  +0 -0
      diff: PASS  15 scenarios, 1228250637 cases, 0 mismatches, max abs diff 0
      trace: PASS  25/25 call streams identical to base (12 scenes x 6 frames, 13 examples, 83,159 GL calls)
      coverage: PASS  every organ at trunk's figure
      churn: PASS  952,000 objects in 56 bursts
      PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed
- Speed: inst:10000 0.966 of stock (trunk 1.263) on trunk 5b64a53, 0.968 (trunk 1.261) on 7832685; moving and unique-moving level with trunk.
- Left: the other whole-frame scenes, on the combined trunk.
