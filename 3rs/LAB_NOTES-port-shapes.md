# Lab notes: port/shapes

Result and numbers: `reports/port-shapes.md`. Entries without a clock time were written up afterwards, in order.

- 2026-12-23 Trunk already covers the curve samplers, frames, triangulation and toShapes. Left: the ten builders, CurvePath.getSpacedPoints.
- 2026-12-23 Dead end: builders in the geom module. geom.wasm +7.9 KB gz, paid by every BufferGeometry app. Own module `solids` instead.
- 2026-12-23 opt-level 3 is 8,384 B gz against 5,522 for s; kept s.
- 2026-12-23 Circle of 3 segments x0.97, so below 10 vertices stock runs. ShapeUtils.area stays declined (x0.37 to x0.48).
- 2026-12-23 Found a trunk bug: a getter that samples a curve corrupted the outer call in shape.js. Fixed with a re-entrancy guard.
- 2026-12-23 First mutant run (Thor, 89162477d): 94 of 100. Scenarios strengthened: full-turn lathes at 49/98/103/107, negative capsule
  radius, overflowing polyhedra, Math.round ties, several NaN payloads, `coverage.handled` instead of crossings.
- 2026-12-23 17:11 PST 2a994aabc: a NaN corner in the scenario shows the glue declines it, so the `!nan` mutant has no input I can find.
- 2026-12-23 17:22 to 17:38 PST Thor, 2a994aabc: deviations, unit, oracle PASS; solids and async scenarios 0 mismatches; mutants 99 of 100.
- 2026-12-23 17:39 PST Merged trunk 378ab0e; only BUNDLE-CHANGES.md and rebuilt wasm conflicted.
- 2026-12-23 17:41 PST geom guard, first form: about 15 ns (x1.06 at 12 vertices, but two identical trees gave up to x1.035). Prototypes held in constants: free.
- 2026-12-23 17:41 PST First shape in Chrome 1.82 against 1.34 ms. The 1.3 to 2.4 against 0.55 of before was mostly Node 22 decoding base64 (1.3 ms).
- 2026-12-23 evening Thor b8295c2df: all pass but growth-stress, whose cap my added growth used up. Moved to solids-growth.js.
- 2026-12-23 18:20 to 18:40 PST The same guard for geom's other bulk operations. computeBoundingSphere at 64 vertices was +3.4%; with Box3's prototype in a constant +2.4%.
