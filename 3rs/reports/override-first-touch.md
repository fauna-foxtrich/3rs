# A world matrix first read inside an overridden updateMatrixWorld was thrown away

**Found** 2026-12-23 by the pixel comparison on an NVIDIA GPU (Thor): `webgl_lights_rectarealight` drew its light panels at the
origin on the first frame, 24,032 pixels different in 128 of 128 stock/trunk pairs. Present since d490354 (2026-12-19).

**Cause.** A tree pass does not compute an object that overrides `updateMatrixWorld`, nor anything below it; it calls the
override. If the override was the first code ever to read that object's (or a child's) `matrixWorld`, `exposeWorld()` added the
matrix to the running pass's list of late hand-outs. The pass then refreshed that list from the slab, as it should for objects
it computes, and so replaced what the override had written with the slab's stale matrix. An object read before the pass was not
affected, because `walkListed()` never lists what is below such an object.

**Fix.** `listExposed()` stops climbing at such an object (`isBarrier()`, now one function shared with `walk()`): the orders
from further up do not list what is below it. The cost is one test per ancestor when a matrix is first handed out, and nothing per frame.

**Test.** `3rs/diff/scenarios/matrix-override.js`, in the matrix gate entry: 60 random small trees per seed whose overrides write
their own and their children's world matrices, with most matrices unread until the last frame. Without the fix 5 of 6 seeds
differ from stock; with it 40 of 40 are bit-exact. Every earlier scenario read its matrices up front, which hid this.
