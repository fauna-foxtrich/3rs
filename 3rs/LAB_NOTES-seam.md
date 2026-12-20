# Lab notes: branch `seam`

2026-12-19, hearth, Chrome 156, load average 8-12 throughout (other agents). All timings come from `3rs/bench-matrix` with every variant loaded into one page and interleaved; single runs are noisy by 10-20%.

- 14:5x trunk unit suite: 1978 pass / 4 fail / 1 todo (the four Object3D tests). Kill switch + differential harness first (commit 6976e75).
- Own accessors cost 170-280 ns each to define in V8 (5 of them: 0.85 us). Own accessors for the Object3D flags made construction 1.6x stock: they went back onto the prototype, installed lazily. Own x/y/z on position and scale stayed (needed by `translateOnAxis`' deepEqual and by JSON/spread/structuredClone).
- Typed `elements`: a Float64Array subclass with toStringTag 'Array' passes QUnit but any plain Matrix4 math that ever sees one goes polymorphic: multiplyMatrices 1.6-1.9x, invert 1.3-1.4x, InstancedMesh raycast 1.55x. Making every Matrix4 typed costs `new Matrix4` 21x (4x with a pooled buffer). Dead end.
- Resizable wasm buffers (`toResizableBuffer`) work in Chrome 156 and keep views valid, but every typed-array access through one is slower: plain multiply 5.5x, updateMatrix by hand 4.9x, construction 1.74x (views.json run). Dead end as a default.
- What dissolved both: matrices are plain Matrix4 "mirrors" of the slab. No typed elements anywhere, no per-object typed arrays, so growth is plain `memory.grow()` plus replacing eight module-level arrays. Kernel exposure bits became "JS wrote this" bits that the glue sets when its copy differs from the slab.
- First mirror version chased object -> handle -> Matrix4 -> elements per exposed node: 130 ns per node, slower than stock. Parallel arrays of the elements arrays themselves: 45-70 ns per node at 100k (memory bound; 20 ns in cache at 3k).
- Bug found by the differential scenario after the change: turning `matrixAutoUpdate` back on must mark the local for recomposition (stock recomposes from position/quaternion/scale and overwrites a hand-written matrix).
- Latent bug in the earlier view design, fixed by the same change: a world matrix hand-written to exactly the value the update would compute left children stale. A detected write now always bumps the world version.
- Mutation checks (16 seeds of matrix-dirty each): 11 of 11 semantic mutations of glue and kernel caught; the one that only costs speed stays exact as expected.
- organ/anim, raycast, batched, cull each grew their own memory scheme; folded into `slab.alloc / malloc / free / mallocFor / addColumn`.
