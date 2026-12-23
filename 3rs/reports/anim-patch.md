# Animation steps patched after the mixer's first update (branch fix/anim-patch)

Off trunk 929feaa. Lab notes: `3rs/LAB_NOTES-anim-patch.md`. Follows the "found, not fixed" note in
`growth-hazards.md`: an interpolant patched after its action's first update was not honoured on the kernel path.

**It reproduces, and it is a class, not one case.** Stock looks up every method, array and target again on each
update. The kernel path decided once, when it built its tables, and then never looked again. Of 93 cases of user code
changing something, trunk differs from stock in 85. All 93 now match stock bit for
bit, with nothing added per track.

## The class

`node 3rs/tools/anim-patch-cases.mjs` runs every case on stock and on the kernel path (in Node, 1 s). "Plausible" is a
judgement, not a count of real projects.

| what user code changes after the first update | stock, next update | trunk | plausible? | here |
|---|---|---|---|---|
| **keyframes**: `track.values[i] =`, `track.times[i] =`, `track.scale()`, `track.shift()`, `makeClipAdditive()` on a clip already played | plays the new numbers | played its copy, for good: also after stop/play and in new mixers | **yes, the likeliest** (moving a target, retiming, removing root motion) | fixed |
| **interpolants** from `action._interpolants`: `evaluate`, `interpolate_`, `copySampleValue_` patched; one or the whole list replaced; `sampleValues`, `parameterPositions`, `resultBuffer`, `settings` swapped or edited | honours it | ignored | yes (private field, but the way in that people use) | fixed |
| an interpolant kept by a wrapped `track.createInterpolant` | honours it | ignored | some | fixed |
| `action._interpolantSettings` replaced | ignores it (the interpolants hold the old object) | used the new one | no; costs nothing | fixed |
| **PropertyMixers and bindings** from `action._propertyBindings`, `mixer._bindings`, `mixer._bindingsByRootAndName`: `apply`, `accumulate`, `accumulateAdditive`, mixing steps, `buffer`; `setValue`, `targetObject`, `resolvedProperty`, `propertyIndex`; either object replaced | honours it | ignored | yes for `setValue` and `apply` | fixed |
| **prototypes and statics**: the four interpolants, `PropertyMixer.prototype`, `Quaternion.slerpFlat` / `multiplyQuaternionsFlat`, `fromArray` of Vector3 and Quaternion | honours it | ignored (the PropertyMixer's and Quaternion's even when patched before the first update) | yes, mostly at start-up; instrumentation later | fixed |
| `quaternion._onChange( fn )` on an animated object | calls fn | never called it | yes (change watchers) | fixed |
| `blendMode`, `weight`, `timeScale`, endings, loop modes, `cumulativeWeight` | honours it | honours it (read on every update) | yes | unchanged, now tested |
| `track.values = other`, `trim()`, `optimize()`, `object.position` redefined | no effect: interpolants and bindings hold the old one | same | | unchanged, now tested |

## How it is noticed

Checking each track and each binding on every update was measured first (hearth, Node, `mixer.update`, us per mixer
of 180 tracks): 300 mixers 8.1 -> 19.2, one mixer 6.5 -> 10.2, three blended clips 27 -> 44. That gives back about half
of what the organ saves. An array element written in place cannot be seen even then. So the code notices that
somebody *took* the thing, not that they changed it:

1. **Private arrays are accessors.** Reading `action._interpolants` moves that action's tracks to three's JS for good and
   retires the keyframe copies it used. Reading either list of PropertyMixers marks the mixer; a marked mixer is verified
   binding by binding on every update and stays on the kernel while everything is intact. three's own code reads the
   arrays through symbols.
2. **`track.times` and `track.values` are accessors** (own and enumerable, so `Object.keys` and spread see what stock shows).
   A read after the kernel copied the array retires the copy; from then on JS plays the array itself. Track factories
   are exempt, or the second character playing a clip would retire the first one's copies (my first version did that, and
   was 3x slower on a crowd). The scenario now checks that a crowd spawned later stays on the kernel.
3. **25 compares per `mixer.update`** cover the prototypes and statics. Written against constants they cost about 10 ns;
   the same list through `X.prototype` cost 40.
4. **`_onChange` on a slab quaternion** calls a hook, which also computes the Euler the old callback still owed.

Patches made by a `loop` / `finished` listener count for the rest of the same update, as in stock.

**What a hand-out costs.** An action whose interpolants were read runs at about stock's speed for the rest of its life
(24 us against 8 in the scene above). So does any track whose array was read after it was first played, and every track
sharing that array. A mixer whose bindings were read costs 21 us against 8. Code that only looks pays too: a timeline
that reads `track.times` of a playing clip, or `clip.optimize()` / `trim()` / `toJSON()` / `validate()` after it has
played (`clone()`, `resetDuration()`, `getValueSize()` and `mixer.stats` do not count). Results stay exact in every case.

## Documented, not fixed

Stock honours these and the kernel path does not. `node 3rs/tools/anim-patch-cases.mjs documented` shows all six still differ.

| change | why not |
|---|---|
| a keyframe array held from **before** the first update, then edited: the caller's own `Float32Array`, or `track.values` read during setup | the plausible one. No trace is left, and only comparing whole arrays on every update would find it. Counting every early read as a hand-out would send ordinary retargeting code (mixamo to VRM loaders pass `track.times` on to new tracks) to JS. **Remedy: read `track.values` or `track.times` once after the clip has started**; that is enough for good |
| `position.fromArray = fn` on one object's vector | a check per binding on every update; I know of no code that does it |
| `quaternion._onChangeCallback = fn` assigned directly | `_onChange()` is the method for it, and is honoured |
| an accessor defined over `position.x` | leaves the slab's own column behind; the matrix organ has the same limit |
| an accessor defined over one object's `matrixWorldNeedsUpdate` | a descriptor lookup per binding |

Also: a prototype patched from inside a track's own `evaluate` or a setter (not a listener) counts from the next update.

## Tests

- `3rs/diff/scenarios/anim-patch.js` (gate entry `anim-patch.scenario.mjs`, 4 seeds): 93 cases, each run twice, once
  with the hand-out in the same step as the change and once two frames before it. 2,988 records and 92,510 numbers per
  seed. Bit-exact here; on trunk 85 of the 93 differ.
- `python3 3rs/tools/anim-patch-mutants.py`: 80 mutants, one per compare, hook, accessor and rebuild. **All 80 fail.**
  Not mutated: the setters of the three PropertyMixer accessors (a case would need a hand-built list of PropertyMixers).
- `growth-hazards` still bit-exact, and its two anim mutants still fail. Its patched action now runs wholly in JS, because the
  scenario reads `_interpolants`; the growth sites it aims at are in that path.
- `mixer-diff` (40 seeds, 19 M values) and `gltf-diff` (Soldier, Xbot, Michelle, Horse, RobotExpressive, 52 M values): 0
  mismatches, 0 JS tracks on the glTF models, the same conflicts as trunk (912 against 910 in the mixed suite).


## Speed

**The one Mac job allowed measured 31f899a, not the final code, and found a regression.** It is fixed since, but the fix has
only been timed on hearth. Ratios are branch / trunk, `mixer.update` only, `3rs/test/anim/cov-bench.js` in Chrome.

| scene | Mac trunk | Mac, 31f899a (6 pages) | hearth, 31f899a (8 pages) | hearth, final code (8 pages) |
|---|---:|---:|---:|---:|
| gate clip x 300 | 1.14 ms | **1.159** [1.138-1.175] | 1.094 [0.983-1.124] | 1.005 [0.917-1.135] |
| gate clip x 1 | 2.8 us | **1.136** | 1.10 (10 pages) | 0.985 (10 pages) |
| Horse x 3000 | 0.525 ms | **1.053** [1.024-1.098] | 1.072 [0.935-1.263] | 0.994 [0.774-1.250] |
| 180 tracks x 300 | 1.60 ms | 0.993 [0.960-1.000] | 1.003 [0.946-1.057] | 1.000 [0.946-1.041] |

Mac: mean ratio; hearth: median of paired ratios, pages interleaved; [min-max] over pages. The cause: `kWBGen` was added to
each PropertyMixer at first use, so PropertyMixers ended up with several hidden classes. I infer that from the effect: the
fix is the one line that gives them all one shape, in `mixerBuffer`. hearth was a shared, loaded box (load 3 to 6), so it rules out
the 5 to 16 % seen before, not a 1 or 2 % effect. **The Mac rows need a rerun on the final commit.**
Raw logs: `anim-patch-mac/run.log` (Mac), `anim-patch-mac/hearth-chrome.log` (there `r187` is 31f899a and `tree` is the final code).

Set-up costs, hearth Node, trunk / 31f899a: `new KeyframeTrack` 0.37 / 0.69 us; first update of 120 tracks 64 / 93 us (once per
action); mixer + clipAction + play about 295 us both; `new Object3D` 3.9 us both.

## Bundle

`node 3rs/shake-report.mjs` (unminified bytes), trunk 929feaa, then this branch:

| entry | trunk | branch | wasm kept |
|---|---:|---:|---|
| Object3D only | 347,732 | 347,912 (+180) | KERNEL |
| Scene+Mesh+BoxGeometry+camera | 700,276 | 700,456 (+180) | KERNEL GEOM |
| +Raycaster | 740,708 | 740,888 (+180) | KERNEL GEOM RAYCAST |
| +AnimationMixer | 520,603 | 536,789 (+16,186) | KERNEL ANIM |

The gate allows 2 KB min+gzip per entry; +AnimationMixer uses most of that (figure under State). No new wasm module.

## For the maintainer

- Touches one seam-owned file: `src/wasm/slab.js` (+12 lines: `onQuaternionRebind`, `_onChange` on SlabQuaternion).
- Proposed for SEAM.md: **a table built from user-reachable objects needs a way to notice the hand-out**, and three's own
  code must read those objects by another route (symbols), or it trips the notice itself.
- Proposed for SEAM.md: **give an object all its organ symbols in one place, when it is made.** One added at first
  use cost 5 to 16 % here with no other change in work.

## State

- Merge-ready: yes for correctness; rerun the Mac speed rows first (above). Branch fix/anim-patch, not merged, not pushed. No kernel
  change. Trunk was still 929feaa when the gate finished.
- Gate: quick gate **PASS** on b21142a (`3rs-thor-run animp`, Thor, 585 s; the commit after it touches only this report):
  oracle PASS 4985 x 3 (45 within tolerance, Thor's clean-tree baseline); bundle PASS against 929feaa (+1,659 B
  min+gzip largest, +AnimationMixer, of 2 KB allowed; no new wasm); unit PASS +0 −0; diff PASS 16 scenarios, 1,226,635,719
  cases, 0 mismatches; trace PASS 25/25 identical (83,159 GL calls); coverage PASS (anim 92 %, all equal to base); churn PASS.
- Also rerun on that code: the 93 cases (0 differ) and the 80 mutants (all fail). `mixer-diff` and `gltf-diff` ran on
  31f899a, before the one-line shape fix.
- Left: a Mac rerun of the gate clip and Horse; the six documented cases, of which the array held from before the first update matters most.
