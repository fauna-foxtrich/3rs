# Direct edits of `children` and `parent`

Branch `fix/children`, 2026-12-23. Tests: `3rs/test/children/run.mjs` (fixed cases against pristine r187), `mutants.mjs`,
`3rs/test/first-touch/run.mjs --kids` (random programs), gate entry `3rs/diff/children.scenario.mjs`.

## What was wrong

The slab keeps the pre-order of a tree from one frame to the next. It heard of `add` and `remove`, and of nothing else:
`group.children.length = 0`, `= []`, `splice`, `filter`, `push`, `children[ 5 ] = other`, `child.parent = x` went unseen.

## Why the arrays are not simply compared

`3rs/bench/children/ceiling.mjs`, Mac M1 Max, Node, µs per check, warm / cold cache:

| tree | elements of every array | and `parent` of every child |
|---|---|---|
| flat, 10,000 | 13 / 55 | 43 / 184 |
| flat, 50,000 | 106 / 282 | 676 / 877 |
| groups of 4, 10,000 | 28 / 116 | 87 / 307 |
| groups of 4, 50,000 | 361 / 561 | 1223 / 1630 |

Exactness needs the second column (a leaf may have got its first child, `parent` may have changed). Too much for every frame.

## What is done instead

`children` and `parent` of a slab-backed object are accessors on `Object3D.prototype` (`src/wasm/kids.js`).

- Assigning either reports the change, as `add` does.
- An array nobody has read cannot have been edited. Three's own loops read with `kidsOf()`, which does not count.
- An array user code has read is held: every order it is in keeps a copy and compares it before use (first column above).
- In a pass with JS-driven children the comparison goes along with the pass, since such a child may edit the arrays
  the pass is in; on a difference three's own loops finish the pass from there, with the lengths they began with.
- `cull.js`, `shadow.js` and `WebGLShadowMap.js` go on after user code by the arrays and lengths of the loops they were in,
  no longer by `parent` and `indexOf`.
- An object whose `parent` is not the array's owner is driven from JS. Whether three forces it is taken from the array's
  owner; an object whose parent is itself or below it moves on with every pass, as in stock (`noteLoop`).

## What an accessor changes for user code

| | |
|---|---|
| `Object.keys`, spread, `Object.assign( {}, o )`, `hasOwnProperty`, `JSON.stringify` of an object without its `toJSON` | the two are missing; so were `matrix`, `matrixWorld`, `pivot`, `layers`, `visible`, `geometry`, `material` and others before this branch. TEST-DEVIATIONS.md |
| `for-in`, `in`, `toJSON`, `Object.assign( o, { children } )`, `clone`, assignment by name (react-three-fiber) | as stock, but for the place in `for-in` |
| `structuredClone` | throws in both |
| `assert.deepEqual` / `deepStrictEqual` of two groups with different children | differ in both |
| class field `children = []` or `parent = null` | followed; given to the accessor when the object joins an order (`ownFields`) |
| a getter of a subclass for either | followed; the order of that tree is made again at every use (correct, slow) |
| a deep reactive Proxy (Vue) | followed; the order is kept |
| `Object.create( mesh )` put into an array by hand | as stock in 72 cases (`run.mjs`): it shares the mesh's matrices there too |
| objects of a second copy of three | followed (driven from JS) |
| `Object.defineProperty( o, 'children', … )` after the first render | not noticed until the tree next changes. TEST-DEVIATIONS.md |

## Cost

Whole frame on the Mac (M1 Max, Chrome 159, Metal), this branch over trunk 378ab0e, median of the page pairs (range):
moving:10000 0.996 (0.978-1.040); moving:10000 with `scene.children` read once 1.000 (0.902-1.095); static:50000 with it read 0.998
(0.959-1.042). An earlier state of the branch over its base f43a02b + 98e8d96: static:50000 1.020 (0.974-1.037), 2,500 groups of 4 with
every array read 0.981 (0.938-1.006), moving:10000 1.026 (0.993-1.101) and, run again, 0.999. Nothing outside the noise, about 4%.

Building and walking (`3rs/bench/children/tree.mjs`, Node on the Mac, ns per object, median of 5 runs, against fcbfa41):

| | fcbfa41 | here | r187 (1 run) |
|---|---|---|---|
| `new Object3D` | 2143 | 2160 | 1355 |
| `new Mesh` | 2471 | 2430 | 1247 |
| `add` | 94 | 95 | 34 |
| `remove`, last first | 1185 | 1181 | 1165 |
| `traverse`, 10,000 flat | 35.7 | 37.6 (+5%) | 27.5 |
| `traverse`, groups of 4 | 39.8 | 42.6 (+7%) | 29.3 |
| user's own recursion over `children` | 28.1 | 38.9 | 11.9 |
| user's own walk up `parent` | 26.5 | 38.3 | 8.7 |
| heap bytes per Object3D | 1480 | 1480 | 1344 |

`traverse` is 2-3 ns per object slower: 0.03 ms for a traversal of 10,000 objects. `scene.traverse()` does not hold the arrays.

## Addresses above 2 GiB

All shifts in `src/wasm` are unsigned, and roundings with `& ~` are made unsigned again; `run.mjs` greps for both. `run.mjs --high 2304`
(and 3000) puts every block above 2 GiB, 2.5 GB of memory: all cases as r187.

## An array replaced and put back

An app that draws a short list of its scene for an effect sets `scene.children` to it, renders, and puts the whole array back, often
several times a frame. Each time both orders were made again. Now the order of the array that goes is set aside (at most 4 for an
object, only of 64 objects or more) and taken back with it (`kidsReplaced` in `src/wasm/slab.js`). Meanwhile it is told of every change
of its tree as the current one is. All are let go when the code that swapped has returned, so a list that stays does not keep the old
objects, and an app that swaps back only in a later task has its orders made again as before. Inside a pass nothing is set aside. Switch: `__3RS.off` with
`'asides'`. Test: `3rs/test/children/swap.mjs` (random programs against stock, and how many orders are made).
