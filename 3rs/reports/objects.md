# objects: findings of the outside review in Object3D.js, slab.js and submit.js

Branch `fix/objects`, from integ/touch fcbfa41. The kernel source is unchanged.

| Finding | State |
|---|---|
| 1/f01 a mesh of a second copy of three.js makes the render throw | fixed; tested with a second 3rs, stock r187 and r188 |
| 1/f03 class fields and class accessors over the prototype accessors are ignored | fixed for every accessor-backed name |
| 1/f04 spread and JSON lose properties | JSON fixed; spread and own keys are a listed deviation |
| 2/f03, g5/f05 an exception in a draw misplaces the first mesh for a frame | fixed; the shadow pass had the same fault, fixed too |
| 1/f02, f07, f08, f10, f11, f12, 2/f02, f04, f06 | fixed |
| 1/f05 patched `modelViewMatrix.multiplyMatrices`, 1/f06 a shared `elements` array | not fixed, listed |
| `child.matrixWorld = parent.matrixWorld`: later siblings placed by the wrong world | fixed (`shareWorld` in slab.js) |
| `o.matrix = light.matrixWorld` with `o.matrixAutoUpdate` true (first-touch seed 120000313) | fixed (`checkGiven`); three's helpers, which set the flag to false, leave their light in the kernel |
| g5/f04 shadow draw after an upload callback that grows the memory | fixed (not asked for; one line in shadow.js) |

## Worth knowing

- **Copies of three.js count `geometry.id` alike**, so two geometries of different copies can share a binding state. The second-copy test
  found the wrong geometry drawn for it. `bindKeep` now forgets the kept state first.
- **Class fields are adopted, not avoided.** The own property is deleted and its value given to the accessor, once per object, so such objects
  stay on the fast path. What cannot be adopted (read-only, a getter, an accessor of a class in between) goes to three's own code.
- **A shared matrixWorld.** The setter notes the matrix and has the tree ordered again; where an order is made, the object that handed that matrix
  out goes to three's own code. Nothing in the per-frame path. Assigning a new matrixWorld to an object in every frame orders its tree again in every frame.
- **`children` and `parent` as class fields** are adopted too, so such trees keep their order (before, they were walked at every use).
- **No finally in the draw loop.** replay() notes the last draw; a try/catch round the whole call brings the caches to exactly where stock's are.
  Emptying them instead cost extra uploads in 5 of 1500 random programs.

## Tests

`3rs/test/objects/run.mjs` against pristine r187 (gate entry `3rs/diff/objects.scenario.mjs`); set `OTHER_TREE` to a checkout of another
release for the rest of the second-copy cases. `mutants.mjs` takes each fix out again.

## State

integ/set2 (43fac88) is merged. A quick gate on Thor passed on f9bef8a, before the merges. After them: children, identity, retain, objects,
unit, oracle and 1,500 first-touch programs on 36489a6; the class-field fixes made after that had the objects cases, unit and 1,500
`--fields` programs (0 differ, once the generator set the fields before `bind()`; own properties added after it are listed in TEST-DEVIATIONS.md).
Not tested on the last version: trace, coverage, bundle, churn, pixels, speed.

## Speed (Mac, 6 pages, 31dfc10 against fcbfa41)

| Scene | base cpu ms | new cpu ms | new / base [95%] |
|---|---:|---:|---|
| moving:10000 | 3.449 | 3.424 | 0.993 [0.934-1.033] |
| unique-moving:10000 | 25.632 | 25.301 | 0.987 [0.982-1.018] |

No measurable change. Everything after 31dfc10, the merges included, was not timed.
