# Test deviations

Changes under `test/` relative to three.js r187, and tests known to differ from stock.

- `test/unit/puppeteer.unit.js` (2 lines): port read from `PORT`; a null failure message no longer crashes the reporter. Harness only, no test changed.
- `test/unit/UnitTests.html`: back to stock on branch `seam` (the spike's `alwaysWasm` line is gone; configs are injected from outside by `3rs/diff/unit.mjs`).

Failing tests versus stock: none. `UnitTests.html` 1982 pass / 0 fail / 1 todo and `UnitTestsAddons.html` 145 / 0, both with the seam on and with `__3RS.off = true` (Chrome 156, 2026-12-19). The five trunk failures (`Object3D` translateOnAxis, updateMatrix, updateMatrixWorld, updateWorldMatrix; addons `LightMapper`) all came from `matrix.elements` being a Float64Array and `position.x` not being an own property; both are fixed in the seam, no test was edited.
