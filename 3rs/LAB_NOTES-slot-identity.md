# Lab notes: slot identity (2026-12-23)

- Reviewer's repro confirmed on f43a02b; cause as described (enumerable symbol in Space.claim).
- Micro on the M1 (1 / 2 / 8 shapes, ns a read): symbol 6.6 / 6.7 / 12.3; hasOwn + symbol 10.2 / 10.4 / 13.4; `#x in o` then read 5.9 / 7.1 / 14.0; WeakMap 16 / 24 / 21; loop alone 5.2. Private field it is.
- 5ca244f: stamps for geometry, material, raycast cache, shadow tables. Object.create( mesh ) handled by hasOwnProperty in the walk and all setters: rebuild 26 -> 44 ns, needsUpdate 4 -> 18. Too much for a corner case.
- Tried: the slab address as private fields of Object3D, read through handed-over functions. Worse everywhere (rebuild 48, visible 31, needsUpdate 31, make +8%). Dropped uncommitted.
- 7738a82: checked in add(), at the root of a pass and on changing writes only. Rebuild and needsUpdate back to the base.
- Whole frame 1.004 / 0.994 / 1.009: noise.
- Mutants found the first tests too weak for the raycast cache: a dead source's freed block is noticed by the default comparison, only trustVersion shows it. Case added.
