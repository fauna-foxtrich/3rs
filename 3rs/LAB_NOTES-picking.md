# LAB NOTES: port/picking (2026-12-23, hearth unless said)

- 16:28 first bench with the organ on: most cases faster; setFromPoints, Sphere.setFromPoints, setFromArray( plain ) 2.6 to 4.2x slower at 3000.
- 16:28 found: my `eslint --fix` had reformatted Object3D.js (not mine to edit), LOD, Skeleton, Sprite. Checked that each was exactly eslint's output over HEAD, restored them; undid the same noise in the hooked files.
- 16:31 min / max fold without f64x2.min (NaN and signed zero settled at the end): points still 1.8x, plain arrays 1.9x. Copying objects / boxed numbers costs what the loop costs. Declined, code removed.
- 16:31 integer attributes: fold on the raw integers, convert six results: 0.15 to 0.25x at 3000.
- 16:33 scenarios/picking.js written. First differences and causes:
  - box of a tree ignored a patched Box3.prototype.expandByPoint / setFromPoints / applyMatrix4: FIXED (pickBoxTree looks at them).
  - ray without a direction on a mesh with a missing bone: kernel said "no hits" before reading vertices, stock throws: FIXED (back to stock).
  - patched BufferAttribute.prototype.getX and a plain Mesh: also with picking off, so trunk's BVH raycast. Not mine; reported.
  - box tree matrices: scenario bug (unbounded self-raycast to stack overflow; stock did not agree with itself). One level now.
- 16:43 node-run, alwaysWasm: 40 seeds bit-exact; raycast-rays, batched 3 seeds bit-exact. geom-ops, growth-hazards need a browser (same on trunk).
