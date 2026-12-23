# LAB NOTES: patched animation steps (branch fix/anim-patch, off trunk 929feaa)
- 2026-12-23 11:23 Reproduced against stock in Node (3rs/diff/scenarios/anim-patch.js, 3rs/tools/anim-patch-cases.mjs): of the first 61 cases, 52 differ on trunk. Not one bug but a class: everything the tables were decided on.
- 11:24 Ceiling for the obvious fix, checking every track and binding on every update (hearth Node, 180 tracks per mixer): 300 mixers 8.1 -> 19.2 us each, 1 mixer 6.5 -> 10.2 us, three clips 27 -> 44 us. Rejected.
- 11:27 Design: notice the hand-out instead of the change. Private arrays and track.times/values become accessors; prototypes get one fixed compare list per update; quaternion._onChange a hook.
- 11:29 First version was 3x slower on a crowd: InterpolantFactoryMethodLinear read this.times, so the second character retired the first one's keyframe copies. Factories now run under makeInterpolant(); the scenario checks that a crowd spawned later stays on the kernel.
- 11:33 The prototype compares cost 40 ns per update through `X.prototype`, 10 ns through constants (25 compares either way; nine cost the same 40). One-bone mixer: 0.22 us on trunk, 0.23 here.
- 11:38 80 mutants, all fail. 19 survived the first round: most because the change came in the same step as the hand-out. Every case now also runs with the hand-out two frames earlier.
- 11:47 The one Mac job (on 31f899a): gate clip +16 %, Horse +5 %, 180-track scene level.
- 11:59 Same rows on hearth's Chrome reproduce it (+9 %, +7 %). kWBGen was added to PropertyMixers at first use; set in mixerBuffer instead, both are level (1.005, 0.994). Not re-timed on the Mac: the task allowed one job.
