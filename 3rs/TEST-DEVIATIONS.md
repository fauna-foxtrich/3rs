# Test deviations

- `test/unit/puppeteer.unit.js`: port read from `PORT`; null failure message no longer crashes the reporter. Harness only.
- `test/unit/UnitTests.html`: one line added by the seam spike (see git blame).
- Known failing on trunk versus stock (to be resolved on branch `seam`): `Core > Object3D > translateOnAxis` (asserts own x/y/z on position), `updateMatrix`, `updateMatrixWorld`, `updateWorldMatrix` (deepEqual of `matrix.elements` against Array literals; now Float64Array).
