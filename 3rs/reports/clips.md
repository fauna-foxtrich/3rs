# Clips: animation work outside the mixer (branch port/clips, off cce2c49, trunk 378ab0e merged)

Keyframe tracks, AnimationUtils, `Skeleton.pose` and skin weights. Lab notes: `3rs/LAB_NOTES-clips.md`. Already in Rust on
trunk: `Skeleton.update`, skinned bounds, the mixer's evaluation. Bit-exact with r187, no listed deviation.

## Moved

Lines: code lines of the whole stock function; the kernel takes its loop, the rest stays JS.

| function | lines | from size |
|---|---|---|
| `KeyframeTrack.shift`, `scale` (tangents too) | 13 + 13 | 4,096 numbers |
| `KeyframeTrack.validate` (the "nothing wrong" answer; else stock's loops run and report) | 43 | 512 numbers |
| `KeyframeTrack.optimize` | 56 | 256 |
| `AnimationUtils.getKeyframeOrder` | 10 | 24 keys |
| `AnimationUtils.subclip`, key filter | 35 | 64 |
| `AnimationUtils.makeClipAdditive`, subtraction | 65 | 192 |
| `Skeleton.pose` | 20 | 10 bones |
| `SkinnedMesh.normalizeSkinWeights` (f32, normalized u8/u16, interleaved) | 14 | 1,024 vertices f32, 128 u8/u16 |

`AnimationClip.optimize` and `validate` gain through their tracks. Below the size, or for anything unusual (plain lists,
other array types, subclasses, patched methods, foreign bones), stock's loop runs.

## Declined

| function | why |
|---|---|
| `KeyframeTrack.trim` | measured: 1.35 to 2.8x slower; copying in costs more than the search |
| `sortedArray` | measured: 1.6 to 2.8x slower |
| `Skeleton.calculateInverses` | measured: 1.6 to 5x slower; the time is in making Matrix4 objects |
| `Skeleton.update`, the skeletons trunk leaves to stock | measured (Mac, 70 bones): stock 30.5 ns per bone, kernel with the matrices read in from JS 49.5 |
| mixer bookkeeping, plain action | measured (Mac): 17.8 ns per action, moving its fields alone 15.8 |
| mixer bookkeeping, fading and warping action | measured: 65.1 against 25.6 for moving fields. **Not zero:** at most about 40 ns per action, before arithmetic. Not built |
| `resetDuration` | not measured: one read per track |
| `CreateFromMorphTargetSequence` | not measured: 3 keys per target |
| `flattenJSON` | not measured: walks JS objects |

trim, sortedArray and calculateInverses were measured on hearth only.

## Speed

Mac, Node 22, branch / trunk (`clips-mac.log`; below 1 is faster).

| | small | middle | large |
|---|---|---|---|
| optimize (keys 128, 1,000, 30,000) | 0.96 | 0.90 | 0.44 |
| validate (1,000, 30,000) | | 0.29 | 0.20 |
| scale (1,000, 30,000) | | 1.00 | 0.56 |
| getKeyframeOrder, unsorted (32, 300, 30,000) | 0.50 | 0.13 | 0.30 |
| subclip (16, 1,000, 30,000) | 1.01 | 0.15 | 0.10 |
| makeClipAdditive, vector (1,000, 30,000) | | 0.55 | 0.38 |
| makeClipAdditive, quaternion (1,000, 30,000) | | 0.34 | 0.27 |
| skin weights f32 (1,000, 50,000) | | 1.00 | 0.78 |
| skin weights u8 (128, 50,000) | 0.45 | | 0.29 |
| pose (bones 8, 20, 300; final code, `clips-mac-small.log`) | 0.92 | 0.60 | 0.50 |

**Below the minimum sizes** the call pays one comparison, made before anything else (it used to come after other work and cost up to
50 ns). Mac, both orders (`clips-mac-small.log`; `3rs/bench/clips-small.mjs`): f32 weights at 16 vertices 0.99 to 1.01 (was up to 1.38);
quaternion makeClipAdditive at 8 keys 1.05 to 1.09, about 10 to 17 ns (was 1.17), at 32 keys 1.01 to 1.02; sorting 8 keys 1.00; pose of one
bone 1.09, 11 ns. u8 weights at 16 vertices were too noisy to read. The table above is from before the merge, but for pose.

Size: anim.wasm 13,312 -> 20,930 B raw, 5,434 -> 9,051 gzip; +5,470 B on the +AnimationMixer bundle entry against trunk 378ab0e. Declared in BUNDLE-CHANGES.md.

## Checks

- Differential in Chrome, 8 seeds each: `clips.js`, `clips-async.js`, anim-skeleton, anim-patch, anim-mixer.
- **The wasm arriving late** (`3rs/diff/scenarios/clips-async.js`, in `async.scenario.mjs`): rigs, clips and weights made before the arrival and
  used on both sides of it; matrices never asked for, or first read, kept, written or replaced before or after; new bones in old skeletons;
  parents outside the skeleton; two bones with one matrix. Five arrival plans, 6 seeds; the whole async scenario passes too.
- **First touch**: the plain programs reach `pose` about once in 350, so `run.mjs --pose` makes it common; 3,000 such programs (3,039 poses by
  the kernel) and 3,000 plain ones, 0 different. 200 of them are in the gate entry.
- Retention: two new cases (clips; pose and weights), nothing kept longer than in r187.
- Gate parts deviations, unit (+0 -0), oracle (4,985 x 3), bundle against trunk 378ab0e: PASS. Not run: the full gate, so also pixels, trace, churn
  and coverage.
- Mutants (`3rs/tools/clips-mutants.py`, `clips-mutants.log`): 63 of 63 caught, after three controls that must pass. Those that cannot show are
  explained in the script.

## Found on trunk, not fixed here (slab.js)

One world matrix shared by a child and its parent, default settings:

    root > parent > ( child, sibling );  child.matrixWorld = parent.matrixWorld;  root.updateMatrixWorld()

In r187 the child's update writes the shared matrix, and the sibling, updated next, is placed under that. In 3rs the sibling is placed under
the parent's own matrix. Not from this branch: it is there on plain 378ab0e, and with every organ of this branch off.

## State

None is kept. Each call takes a block of wasm memory, copies in, runs, copies out and frees it. Results are ordinary arrays.
`pose` reads and writes the Object3D columns in place.

`anim.js` also changed: `skinnedBounds` held on to the last attribute's array; it no longer does.

## Known gaps

- Stock's optimize and interpolants never return on a fractional value size; the scenario skips those calls.
