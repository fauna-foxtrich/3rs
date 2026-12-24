# Animation steps patched after the mixer's first update (branch fix/anim-patch)

Off trunk 929feaa; trunk 6622479 merged. Lab notes: `3rs/LAB_NOTES-anim-patch.md`. Follows the "found, not fixed" note in
`growth-hazards.md`: an interpolant patched after its action's first update was not honoured on the kernel path.

**It reproduces, and it is a class, not one case.** Stock looks up every method, array and target again on each
update. The kernel path decided once, when it built its tables, and then never looked again. Of the first 93 cases of user code
changing something, trunk differs from stock in 85. All 96 now match stock bit for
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
   An array that user code passed to a constructor, assigned, or read, before the copy was made or after, is *loose*: before each
   evaluation the keyframes it is about to read (and their times) are copied again, so the track stays on the kernel and an edit
   shows at the next update, as in stock (branch fix/keyframes; before that a read retired the copy, and an array held from before
   went unnoticed). Arrays three made itself are not loose, nor are GLTFLoader's: it calls
   `track[ Symbol.for( '3rs.ownKeyframes' ) ]()`, which any loader may. A loose cubic track plays in JS. Price: see "Loose keyframes".
3. **25 compares in `AnimationMixer.update`** cover the prototypes and statics. Every operand hangs off one module constant,
   so V8 folds them away; written out in place, because as a function they cost the call (see Speed).
4. **`_onChange` on a slab quaternion** computes the Euler the old callback still owed, then calls a hook for the mixer.

Patches made by a `loop` / `finished` listener count for the rest of the same update, as in stock.

**What a hand-out costs.** An action whose interpolants were read runs at about stock's speed for the rest of its life
(24 us against 8 in the scene above). So does any track whose array was read after it was first played, and every track
sharing that array. A mixer whose bindings were read costs 21 us against 8. Code that only looks pays too: a timeline
that reads `track.times` of a playing clip, or `clip.optimize()` / `trim()` / `toJSON()` / `validate()` after it has
played (`clone()`, `resetDuration()`, `getValueSize()` and `mixer.stats` do not count). Results stay exact in every case.

## Documented, not fixed

Stock honours these and the kernel path does not. `node 3rs/tools/anim-patch-cases.mjs documented` shows that the four it covers still differ (the parser row has no case there).

| change | why not |
|---|---|
| the array of a glTF animation taken from the **parser** (`parser.getDependency( 'accessor', n )`, which hands out the very array the track plays) and edited | GLTFLoader says its arrays are its own, which keeps loaded clips free of cost. **Remedy: read `track.values` or `track.times` once, at any time**; or edit what that returns |
| `position.fromArray = fn` on one object's vector | a check per binding on every update; I know of no code that does it |
| `quaternion._onChangeCallback = fn` assigned directly | `_onChange()` is the method for it, and is honoured |
| an accessor defined over `position.x` | leaves the slab's own column behind; the matrix organ has the same limit |
| an accessor defined over one object's `matrixWorldNeedsUpdate` | a descriptor lookup per binding |

Also: a prototype patched from inside a track's own `evaluate` or a setter (not a listener) counts from the next update.

## Tests

- `3rs/diff/scenarios/anim-patch.js` (gate entry `anim-patch.scenario.mjs`, 4 seeds): 96 cases, each run three times: with
  the hand-out in the same step as the change, with it two frames earlier, and on targets whose transforms are detached from
  the slab (`detachTRS`). 5,760 records and 198,960 numbers per seed. Bit-exact here; on trunk 85 of the 93 differ.
- `python3 3rs/tools/anim-patch-mutants.py`: 107 mutants, one per compare, hook, accessor and rebuild. **All 107 fail.**
  Not mutated: the setters of the three PropertyMixer accessors (a case would need a hand-built list of PropertyMixers).
- `growth-hazards` still bit-exact, and its two anim mutants still fail. Its patched action now runs wholly in JS, because the
  scenario reads `_interpolants`; the growth sites it aims at are in that path.
- `mixer-diff` (40 seeds, 19 M values) and `gltf-diff` (Soldier, Xbot, Michelle, Horse, RobotExpressive, 52 M values): 0
  mismatches, 0 JS tracks on the glTF models, the same conflicts as trunk (912 against 910 in the mixed suite).


## Loose keyframes

Branch fix/keyframes against integ/ports 3640758 and r187, Mac, Node, medians of 7 and 3 rounds (`3rs/bench/keyframes.mjs`,
`3rs/reports/keyframes-mac.log`; ms per frame, ratio [min-max]):

| scene | integ/ports | fix | fix / integ/ports | fix / r187 |
|---|---:|---:|---:|---:|
| Horse, GLTFLoader | 0.343 | 0.334 | 0.991 [0.923-1.032] | **1.340** [1.318-1.349] |
| RobotExpressive, GLTFLoader | 0.990 | 0.990 | 1.000 [0.901-1.107] | 0.405 |
| the same clips, loader without the mark | 0.992 | 1.641 | **1.656** [1.493-1.775] | 0.682 |
| tracks from the caller's Float32Arrays | 4.122 | 7.392 | **1.793** [1.769-1.801] | 0.503 |
| tracks from plain lists | 4.174 | 4.183 | 1.001 [0.995-1.006] | 0.283 |

- Clips from our GLTFLoader or from plain lists pay nothing that shows; the ranges of the two glTF rows are wider than 3 %.
- Anyone who hands over a Float32Array pays 1.7 to 1.8x of our own time, and stays faster than stock in these scenes. That
  includes an app with its own copy of GLTFLoader, and clips whose `values` were read. The way back is the mark above.
- Horse (many mixers, one track each) is slower than r187 with or without this branch; see the next section for what fix/horse did.

## Small mixers

Branch fix/horse. Horse is 3,000 mixers with one track each: 16 keyframes of 15 morph target influences. It took 1.34 to 1.42 of r187's
time (pristine: the tag's tree, a process of its own), and now takes 0.88 [0.86-0.95]. Two causes, both needed for that:

- **A fixed cost per mixer.update**: the running mixer was held by a `WeakRef`, and `deref()` has the engine keep the target until the
  end of the job, a hash insert per mixer and frame (a fifth of the update of a one-track mixer). It is a plain reference now, which
  `mixerThrew` clears; mixers whose listener throws, nested ones too, are still collected. The checks for the organ and the counters were trimmed.
- **Morph tracks gained nothing from the kernel**: it evaluated, then `PropertyMixer.apply` blended and compared in JS and went through the seam's
  `matrixWorldNeedsUpdate` setter. The kernel now does all of that, and JS only copies the numbers if they changed (`arrayTarget`).

Mac, Node, ratio to r187, before -> after (`3rs/bench/small-mixers.mjs`, `3rs/reports/small-mixers-mac.log`; 3,000 mixers with one track,
fewer with more; medians of 5):

| tracks per mixer | morph x 1 | morph x 15 | morph x 50 | position | quaternion |
|---|---:|---:|---:|---:|---:|
| 1 | 2.11 -> **1.35** | 1.43 -> **1.16** | 1.19 -> 0.99 | 1.31 -> **1.09** | 0.83 -> 0.70 |
| 2 | | 1.29 -> 0.95 | | 0.94 -> 0.70 | 0.57 -> 0.46 |
| 4 | | 1.23 -> 0.80 | | 0.67 -> 0.52 | 0.44 -> 0.38 |
| 8 | | | | 0.49 -> 0.39 | 0.37 -> 0.33 |
| 16 / 32 | | 1.23 -> 0.70 | | 0.37 -> 0.35 | |

**Still slower: a mixer with exactly one cheap track**, by 12 to 58 ns per update; with 100 mixers (everything in the caches) 1.21 for 15 influences,
1.35 for a position, 1.44 for one influence, and 1.18 for two positions. What was tried and is not in the branch:

- the same arithmetic in JS over the kernel's memory, without a call: slower (1.39 where the kernel had 1.23). The call is not the cost.
- r187's own animation files on this core, the best that leaving small mixers to stock's loop could give: 1.12 for 15 influences, 1.48 for a
  position (writes to a slab-backed object cost more from JS). So no size rule: it would lose more than it gains, and nothing can flip.
- `slab.crossings ++` costs 7 ns here: `slab` has 46 properties and is in dictionary mode. A plain counter in slab.js would give that back to every organ.

## Speed

### Final: e837974 against trunk 6622479 on the Mac (Chrome 159, 15:22 to 15:27; Spotlight 5.5 % before a page, 3.4 % after, 15.9 % at most)

| scene | trunk | branch | ratio [min-max over pages] | pages |
|---|---:|---:|---:|---:|
| gate clip x 300 | 1.160 ms | 1.145 ms | 0.998 [0.983-1.018] | 6 |
| gate clip x 1 | 2.8 us | 2.8 us | 0.997 [0.982-1.000] | 6 |
| 180 tracks x 300 | 1.600 ms | 1.600 ms | 1.002 [0.990-1.011] | 6 |
| Horse x 3000 | 0.516 ms | 0.527 ms | **median 1.014, mean 1.020** (s.e. 0.004) [1.000-1.062] | 20 |

**Horse costs about 2 %, some 3 ns per `mixer.update`.** It is small but real: no page of 20 was faster than trunk. The row is
3,000 mixers with one track each, so it shows only the fixed cost; from 180 tracks per mixer (or the gate clip) on, nothing shows.

How it got from 8 % to 2 %, by ablation on the Mac (`anim-patch-mac/ablation-*.log`):

- The prototype check was most of it, and in the end **the cost was the call, not the compares**: a function of the same size
  with nothing to do cost as much (1.040 and 1.040), the same compares written out in `AnimationMixer.update` 1.012.
- Two guesses of mine were wrong on the way: that the compares did not fold (they mostly did), and that the check pushed
  `mixerBegin` out of V8's inlining (it did, but undoing that changed nothing: 1.065). Making `actionEvaluate` small enough to inline
  gained nothing measurable either, and is not in the branch.
- A generation stamp on every PropertyMixer and two fields on every track table are gone; about 2 % each at the time.
- What is left has no single cause: each remaining piece undone alone moves the row by 1 % or less, and with all of them undone it
  still reads 1.011 (14 pages each, `ablation-8.log`, against fix/inst-regression 65832de).

The sections below are the history.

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

`node 3rs/shake-report.mjs` (unminified bytes), trunk 6622479, then this branch:

| entry | trunk | branch | wasm kept |
|---|---:|---:|---|
| Object3D only | 366,007 | 366,077 (+70) | KERNEL |
| Scene+Mesh+BoxGeometry+camera | 718,595 | 718,665 (+70) | KERNEL GEOM |
| +Raycaster | 759,027 | 759,097 (+70) | KERNEL GEOM RAYCAST |
| +AnimationMixer | 539,038 | 557,739 (+18,701) | KERNEL ANIM |

## For the maintainer

- Touches one seam-owned file: `src/wasm/slab.js` (`onQuaternionRebind`, and `_onChange` on SlabQuaternion, merged with inst-regression's).
- `quaternion._onChange( fn )` on an object a mixer already drives is called now. Its entry in TEST-DEVIATIONS.md is gone, and
  `scratch-object` no longer avoids it.
- Not mine, on trunk too: with `object.position` redefined by `Object.defineProperty`, `updateMatrix()` still uses the old one (no
  mixer needed). In no list yet.
- first-touch: take `mixer-patched` out of `known.mjs` when this merges. While it is there, the random programs avoid patched mixers.
- Proposed for SEAM.md: **a table built from user-reachable objects needs a way to notice the hand-out**, and three's own
  code must read those objects by another route (symbols), or it trips the notice itself.
- Proposed for SEAM.md: **give an object all its organ symbols in one place, when it is made.** One added at first
  use cost 5 to 16 % here with no other change in work.
- Proposed for SEAM.md: **on a path that runs once per object, a call is worth about 5 ns on the M1**, whatever is in it. Measure an empty
  one before optimizing its body.

## State

- Merge-ready: yes, if 2 % on a crowd of one-track mixers is acceptable (the maintainer's call; every other row is level).
- Branch fix/anim-patch, trunk 6622479 merged, not pushed. No kernel change.
- Gate: quick gate **PASS** on e837974 (`3rs-thor-run animp`, Thor; the commit after it touches only reports, logs and lab notes):
  oracle PASS 4985 x 3 (45 within tolerance, Thor's baseline); bundle PASS against 6622479 (+2,010 B min+gzip largest,
  +AnimationMixer, of 2,048 allowed; no new wasm); unit PASS +0 −0; diff PASS 16 scenarios, 1,229,047,613 cases, 0 mismatches;
  trace PASS 25/25 (83,159 GL calls); coverage PASS, all equal to base; churn PASS.
- first-touch (its commit 0805e48, seeds 1 to 3000), this tree against trunk 6622479: as shipped, the same 677 seeds differ from r187 at
  the same record. With `--all`, which lets it patch mixers, 821 on both; seed 464 gets further here (trunk misses a patched
  `evaluate`). The fixed case `mixer-patched` now matches r187. **No difference that trunk does not have.**
- The bundle has 38 B of room left: the next addition to the animation organ has to save something first.
- `mixer-diff` and `gltf-diff` last ran on 31f899a. Left: the six documented cases.
