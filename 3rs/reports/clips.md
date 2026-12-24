# Clips: animation work outside the mixer (branch port/clips, off cce2c49)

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
| pose (bones 8, 20, 300; final code, `clips-mac-pose.log`) | 1.03 | 0.61 | 0.51 |

**Not met at the smallest sizes:** deciding to decline costs a constant per call. Up to about 35 ns for makeClipAdditive on
quaternions (1.17x at 8 keys), about 27 ns for f32 weights (1.38x at 16 vertices), 2 to 10 ns for validate, 2 for shift and
scale, 12 to 50 for pose under 10 bones (1.03 to 1.10x in the last run, 0.97 to 0.99 in the one before). All are load-time calls. The bench also shows calculateInverses 1.45x slower; its code is unchanged and swapping the
trees moves the difference to the other tree (`clips-mac-swapped.log`).

Size: anim.wasm 13,316 -> 20,934 B raw, 5,434 -> 9,051 gzip; +5,460 B on the +AnimationMixer bundle entry, +0 on the other
four. Declared in BUNDLE-CHANGES.md.

## Checks

- Differential on the final code: `clips.js` 8 seeds in Node and 8 in Chrome; anim-skeleton, anim-patch, anim-mixer 8 each in Chrome.
- Gate parts deviations, unit (+0 -0), oracle (4,985 x 3), bundle: PASS. Not run: the full gate (the maintainer's), so also
  pixels, trace, churn and coverage.
- Mutants (`3rs/tools/clips-mutants.py`): 59 of 59 caught (`clips-mutants.log`), after controls that must pass. The first full run
  caught 50 of 60. The survivors gave six new cases, removed two checks that did nothing, and left two that cannot show here; those and
  two more dropped earlier are explained in the script.

## State

None is kept. Each call takes a block of wasm memory, copies in, runs, copies out and frees it. Results are ordinary arrays.
`pose` reads and writes the Object3D columns in place.

`anim.js` also changed: `skinnedBounds` held on to the last attribute's array; it no longer does.

## Known gaps

- `posable()`'s test for an object born before the kernel arrived (async bundles) is not exercised by any test here.
- Stock's optimize and interpolants never return on a fractional value size; the scenario skips those calls.
