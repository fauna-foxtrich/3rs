# Lab notes: first-touch (branch test/first-touch, 2026-12-23, times PST)

Times are those of the commits and logs; where an entry has none, only the order is known.

- Start from trunk 7832685. Test in plain Node over a fake GL: a program of plain operations, both copies in one process, records compared bit for bit.
- `--jobs` run hung. A shrunk program with a render inside `onBeforeRender` never ended in 3rs: F8. Reported at once; fixed by the maintainer (2039345). Added a watchdog thread that names the seed.
- "end | end" differences: hits left in r187's module-wide list by a raycast that threw. Harness, not 3rs; the harness flushes it.
- 14:21 first commit, merged fix/nested-render. 14:27-14:30 the matrix, shadow, cull and render fixes, one commit each (F1, F3, F4/6/7, B1, B2, B4, B6, B8, B9).
- 14:35 B15. 14:36 gate entry and mutants.
- 14:43 the old override bug as a mutant was MISSED. Reason: since B8's `refreshLate()` either half of its fix is enough. The mutant now takes out both and is caught; half of it is listed as equivalent.
- Three runs of 20,000 cases died of heap exhaustion after about 18,000: L1 (meshes never collected) and L2 (classes never collected). L2 fixed (1035219), L1 went to fix/retain. Long runs now go in blocks of 4,000 per process.
- 14:50 B18. Mutants missed: changes after a quiet frame. Added nearly still programs (one in four); caught.
- Mutant "upload callback during culling" missed by a hand-written case. The case had 4 objects, and cull declines trees of 4 or fewer. Same for my reproductions of two other seeds.
- 15:04-15:14 first Thor gate (68400033e): FAIL. (1) bundle +2,159 B, against a base without inst; +934 B once trunk was merged. (2) shadow and async: the shadow-casters scenario records through a patched `renderBufferDirect`, and B1 sends such a walk to stock. Hence the observer mark. The gate page's shadow timer would have hit the same thing silently, as a speed loss.
- B17, the second half of B15. Trunk 6622479 merged.
- B19 found by adding "the user's own vector" to the generator, all eight differences of the first run at once. A check per pass costs about as much as the pass (hearth, busy: 74 against 74+80 ns per object), a check at every order build 57% more build time. Taken: first order, new in the order, single-object paths.
- A `sed` for the mark's new name also hit `observer` in five of three's node files; seen in the diff, reverted before any commit.
- 15:26-15:36 second gate (4d4afbc): shadow and async pass; one mismatch.
- 15:40-15:51 third gate (156e78c): one mismatch, growth seed 933, "organ shadow did no wasm work". Culling treated any wasm call as user code, also three's own bounding sphere. Now only known user code ends the shadow pass's facts.
- 15:42 Mac: moving:10000 0.999 of trunk. 15:47 inst:10000 **1.112**: B19's check in every `updateMatrix()` by hand, the scratch-object path. Moved into the moment such an object detaches. 15:49 again: inst 1.000, skin:50 1.011 [0.965-1.105].
- Trunk cce2c49 (anim-patch) merged; B5 no longer differs.
- Mutants missed on a full run: facts after a draw hook, upload callback not counted as user code. The generator hits both rarely (one was caught by seed 1054 of an older generator). A fixed case for each.
- 15:58-16:10 `--behind`: nothing new behind the known differences.
- 16:12 load 26 on hearth, mostly these runs. Reniced; run.mjs and mutants.mjs now lower their own priority. Long runs go to Thor.
- 16:25 gate on b87ee3c: PASS. Full mutant run: 23 of 30, five real misses. Each was a hole in the generator (one action per mixer, writes always with `needsUpdate`, batches never given a new geometry), and the batched mutant was badly made. Cases added, all caught.
- 16:31 one block of 4,000 seeds of an earlier long run had died without a word (cause unknown; probably killed). Run again: 0 different. run.mjs now reports a block that gives no result.
- 16:44 1ada2ed handed over; merged by the maintainer as fcbfa41. Read `composeLocal` there: `t.p === null` in place of the identity test is right (FRESH's `p` is never written, a detached transform always has one).
- Merged with trunk 7edcaba in a scratch tree: 6,000 seeds, with the ends of tasks as an operation, 0 different.

## 2026-12-23, evening: second round

- `reports/first-touch-2.md` has the findings. What cost time: a generator that misses a bug another agent finds by reading is a missing kind of program, not bad luck; `--depth` came out of that.
- Passes that add ops after the filter for known differences can put a first use in front of an op the filter let through. The late-transform filter now runs again after them.
- r187 itself never ends in `KeyframeTrack.optimize()` when values are not a whole number per key, so there is no program for that.
- A class field on a skinned mesh has to be set before `bind()`: `bind()` updates the tree, and a real class has its fields by then.
- Random mutants cost more than they told: the runner now plays the fixed cases first, and the seeds only when those miss.
