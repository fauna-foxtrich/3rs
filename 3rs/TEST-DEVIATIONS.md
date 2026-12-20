# Test deviations

Changes under `test/` relative to three.js r187, and tests known to differ from stock.

- `test/unit/puppeteer.unit.js` (2 lines): port read from `PORT`; a null failure message no longer crashes the reporter. Harness only, no test changed.
- `test/unit/UnitTests.html`: back to stock on branch `seam` (the spike's `alwaysWasm` line is gone; configs are injected from outside by `3rs/diff/unit.mjs`).

Failing tests versus stock: none. `UnitTests.html` 1982 pass / 0 fail / 1 todo and `UnitTestsAddons.html` 145 / 0, both with the seam on and with `__3RS.off = true` (Chrome 156, 2026-12-19). The five trunk failures (`Object3D` translateOnAxis, updateMatrix, updateMatrixWorld, updateWorldMatrix; addons `LightMapper`) all came from `matrix.elements` being a Float64Array and `position.x` not being an own property; both are fixed in the seam, no test was edited.

## Behaviour deviations

Places where the Rust path knowingly does not reproduce stock r187. No test under `test/` covers any of them.

- **`Mesh.raycast`, rays lying exactly in a triangle's plane (organ `raycast`; accepted 2026-12-19).** Stock's `Ray.intersectTriangle` has no coplanar rejection: for a ray that lies in the plane of a triangle not aligned with the axes, rounding noise passes for a determinant and stock sometimes reports a hit on a triangle the ray passes beside, at an arbitrary distance, with a barycentric coordinate far outside [0,1]. Measured on stock alone (`3rs/bench/raycast/probe-noise.mjs`): 25,540 such hits in 400,000 coplanar tests against one skew triangle (6.4%), the reported point up to 284 units from the triangle. The BVH never visits those triangles, so the Rust path does not report these hits; every hit it does report is identical to stock's. In the seeded differential (`3rs/bench/raycast/diff.js`): 4 rays of 229,414, all in-plane rays against `CylinderGeometry` caps and walls, each missing exactly the stock hits whose barycoord is more than 1e-6 outside [0,1]; and 78 rays of 8,000 in the class built to provoke it. Rays in the plane of an axis-aligned triangle are not affected (the determinant is an exact zero there, on both paths). `__3RS.off = [ 'raycast' ]` restores stock's behaviour, phantom hits included.
