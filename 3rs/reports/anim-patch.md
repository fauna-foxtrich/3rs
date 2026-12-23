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
3. **25 compares per `mixer.update`** cover the prototypes and statics. Written so that every operand hangs off a module
   constant, V8 folds them away: no instructions measured beyond trunk (see Speed).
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
- `python3 3rs/tools/anim-patch-mutants.py`: 81 mutants, one per compare, hook, accessor and rebuild. **All 81 fail.**
  Not mutated: the setters of the three PropertyMixer accessors (a case would need a hand-built list of PropertyMixers).
- `growth-hazards` still bit-exact, and its two anim mutants still fail. Its patched action now runs wholly in JS, because the
  scenario reads `_interpolants`; the growth sites it aims at are in that path.
- `mixer-diff` (40 seeds, 19 M values) and `gltf-diff` (Soldier, Xbot, Michelle, Horse, RobotExpressive, 52 M values): 0
  mismatches, 0 JS tracks on the glTF models, the same conflicts as trunk (912 against 910 in the mixed suite).


## Speed

Two Mac jobs so far, and each found a regression that was then fixed. **The final code, 9f700f0, has not run on the Mac.**

### Second Mac job: b21142a against 929feaa (6 pages per side, one locked job, 12:33:09 to 12:35:23)

| scene | trunk | b21142a | ratio [min-max over pages] | reading |
|---|---:|---:|---:|---|
| gate clip x 300 | 1.160 ms | 1.160 ms | 1.007 [1.000-1.018] | level (the timer steps are 0.02 ms) |
| gate clip x 1 | 2.85 us | 2.85 us | 0.997 [0.982-1.000] | level |
| 180 tracks x 300 | 1.600 ms | 1.625 ms | 1.012 [1.000-1.021] | at most one timer step (0.033 ms); unresolved |
| Horse x 3000 | 0.525 ms | 0.5625 ms | **1.080** [1.048-1.107] | **slower in all six pages** |

TMPDIR was `~/3rs/tmp/`. Spotlight averaged 6.6 % CPU before a page and 3.8 % after, 24.9 % at most, so it was not
silent, but the Horse gap is also there on pages where it was near zero. Raw: `anim-patch-mac/run2-b21142a.log`.

**Why Horse was slower.** It is one track per mixer, so it shows the fixed cost: about 14 ns per `mixer.update`. Instructions
per `mixer.update` in Node on hearth (`perf stat`, a one-track morph clip x 3000, two runs each):

| trunk | b21142a | b21142a, prototype check stubbed out | 9f700f0 |
|---:|---:|---:|---:|
| 2,602-2,624 | 2,685-2,715 | 2,582-2,612 | 2,590-2,624 |

The prototype check accounts for all the extra instructions; that those are the 14 ns is inferred. 21 of its 25 compares already folded to nothing; the four on PropertyMixer read
their operands through `let` variables, which V8 cannot fold. They now go through constant objects, and the rare path is a
function of its own. Horse on hearth's Chrome, 16 pages: b21142a 1.053, 9f700f0 0.998, but single pages spread from 0.5 to 1.8, so
that is agreement, not proof (`anim-patch-mac/hearth-chrome-horse.log`; `r187` is b21142a, `tree` is 9f700f0).

### First Mac job: 31f899a

"Final code" in this table is b21142a. Ratios are branch / trunk, `mixer.update` only, `3rs/test/anim/cov-bench.js` in Chrome.

| scene | Mac trunk | Mac, 31f899a (6 pages) | hearth, 31f899a (8 pages) | hearth, final code (8 pages) |
|---|---:|---:|---:|---:|
| gate clip x 300 | 1.14 ms | **1.159** [1.138-1.175] | 1.094 [0.983-1.124] | 1.005 [0.917-1.135] |
| gate clip x 1 | 2.8 us | **1.136** | 1.10 (10 pages) | 0.985 (10 pages) |
| Horse x 3000 | 0.525 ms | **1.053** [1.024-1.098] | 1.072 [0.935-1.263] | 0.994 [0.774-1.250] |
| 180 tracks x 300 | 1.60 ms | 0.993 [0.960-1.000] | 1.003 [0.946-1.057] | 1.000 [0.946-1.041] |

Mac: mean ratio; hearth: median of paired ratios, pages interleaved; [min-max] over pages. The cause: `kWBGen` was added to
each PropertyMixer at first use, so PropertyMixers ended up with several hidden classes. I infer that from the effect: the
fix is the one line that gives them all one shape, in `mixerBuffer`. hearth was a shared, loaded box (load 3 to 6), and its
level Horse row was wrong: the second Mac job found 8 %. Raw logs: `anim-patch-mac/run.log` (Mac), `anim-patch-mac/hearth-chrome.log` (there `r187` is 31f899a and `tree` is the final code).

Set-up costs, hearth Node, trunk / 31f899a: `new KeyframeTrack` 0.37 / 0.69 us; first update of 120 tracks 64 / 93 us (once per
action); mixer + clipAction + play about 295 us both; `new Object3D` 3.9 us both.

## Bundle

`node 3rs/shake-report.mjs` (unminified bytes), trunk 929feaa, then this branch:

| entry | trunk | branch | wasm kept |
|---|---:|---:|---|
| Object3D only | 347,732 | 347,912 (+180) | KERNEL |
| Scene+Mesh+BoxGeometry+camera | 700,276 | 700,456 (+180) | KERNEL GEOM |
| +Raycaster | 740,708 | 740,888 (+180) | KERNEL GEOM RAYCAST |
| +AnimationMixer | 520,603 | 537,530 (+16,927) | KERNEL ANIM |

The gate allows 2 KB min+gzip per entry; +AnimationMixer uses most of that (figure under State). No new wasm module.

## For the maintainer

- Touches one seam-owned file: `src/wasm/slab.js` (+12 lines: `onQuaternionRebind`, `_onChange` on SlabQuaternion).
- Proposed for SEAM.md: **a table built from user-reachable objects needs a way to notice the hand-out**, and three's own
  code must read those objects by another route (symbols), or it trips the notice itself.
- Proposed for SEAM.md: **give an object all its organ symbols in one place, when it is made.** One added at first
  use cost 5 to 16 % here with no other change in work.

## State

- Merge-ready: correctness yes; speed not confirmed. Horse missed the bar at b21142a, and its fix (9f700f0) needs a Mac run.
- Branch fix/anim-patch, not merged, not pushed. No kernel change. Trunk was still 929feaa when the gate finished.
- Gate: quick gate **PASS** on 9f700f0 (`3rs-thor-run animp`, Thor, 551 s; the commit after it touches only this report, its logs and the lab notes):
  oracle PASS 4985 x 3 (45 within tolerance, Thor's clean-tree baseline); bundle PASS against 929feaa (+1,763 B
  min+gzip largest, +AnimationMixer, of 2 KB allowed; no new wasm); unit PASS +0 −0; diff PASS 16 scenarios, 1,226,635,719
  cases, 0 mismatches; trace PASS 25/25 identical (83,159 GL calls); coverage PASS (all equal to base); churn PASS.
- Also rerun on that code: the 93 cases (0 differ) and the 81 mutants (all fail). `mixer-diff` and `gltf-diff` last ran on 31f899a.
- Left: the Mac run; the six documented cases, of which the array held from before the first update matters most.
