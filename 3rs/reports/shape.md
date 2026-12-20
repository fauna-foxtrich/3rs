# shape organ: report

Branch `organ/shape`, cut from trunk at `dd33c67`; trunk `8a7f8c0` merged in (section 10).
Date 2026-12-19. Sections 1 to 9 were measured on the Mac bed, Chrome 159 headless, muted, `PORT=8333`,
before the merge; section 10 is the finishing round on hearth after it, and its minimum sizes replace
the ones quoted in sections 3 and 6 where they differ.

Earcut, shape winding and hole classification, bulk curve sampling, Frenet frames, and the buffers of
ShapeGeometry, ExtrudeGeometry and TubeGeometry now run in the kernel. Every routed result is
bit-identical to stock on everything tested; inputs the kernel cannot reproduce exactly go to the
unchanged stock JS.

## 1. Unit suite

`PORT=8333 npm run test-unit` on the Mac: **1983 tests, 1978 pass, 4 fail, 1 todo**. Same as trunk.
No test changed status. The four failures are trunk's own: Core > Object3D > translateOnAxis,
updateMatrix, updateMatrixWorld, updateWorldMatrix. Nothing under `test/` was edited.

## 2. Differential (stock via `__3RS.off` against this organ, same page)

Compared as raw bits: every index, every Float32 of every attribute, groups, and thrown errors.

| run | cases | failed | max abs diff | through the kernel | numbers compared |
|---|---:|---:|---:|---:|---:|
| Chrome, no minimum sizes (`alwaysWasm`) | 50,423 | 0 | 0 | 48,113 | 625,454,010 |
| Chrome, shipping minimum sizes | 50,423 | 0 | 0 | 44,494 | 625,454,010 |
| node, earcut only, seeds 1 to 3 | 1,920 | 0 | 0 | all but the single-point-hole family | index lists |
| node, earcut with node buffer forced too small (retry path) | 640 | 0 | 0 | 152 traps, all recovered | index lists |
| oracle fixtures (Shape 7, Extrude 6, Tube 6, Lathe 4 cases, and the other 46 files) | 4,985 | 0 | 0 | 90 crossings, 0 declined | bit-exact replay |

What the Chrome run covers:

| group | cases | notes |
|---|---:|---|
| seeded polygons through Earcut and triangulateShape | 5,693 | convex, concave, 0 to 50 holes, 10 to 200,000 vertices, collinear runs, duplicate points, self-touching, spikes, zero area |
| the same polygons through ShapeGeometry and ExtrudeGeometry (default, flat, bevel) | 2,561 | 160 threw a TypeError in stock and in ours alike (single-point holes) |
| every glyph of all 12 typeface.json fonts under `examples/fonts/` (the 6 at the top level and 6 in subfolders): toShapes | 5,342 | |
| the same glyphs: ShapeGeometry | 5,342 | |
| the same glyphs: ExtrudeGeometry, with and without bevel | 10,708 | |
| the 38 SVG files under `examples/models/svg/` through SVGLoader and createShapes | 5,402 | toShapes, ShapeGeometry, ExtrudeGeometry per path |
| curves: getPoints, getSpacedPoints, getLengths, computeFrenetFrames, TubeGeometry | 12,650 | 12 curve kinds, open and closed, all three CatmullRom types, repeated control points |
| CurvePath and Shape getPoints, mixed curve kinds | 2,700 | |
| escape hatch: subclasses, overridden methods, custom UVGenerator, non-number data, NaN, Infinity | 25 | all must equal stock, and do |

162 cases throw on both sides with the same error type. They count as equal, and are listed in the
result file so that they cannot hide a vacuous pass.

Result files: `3rs/shape-test/results/diff-full2.json`, `diff-thresholds.json`.

## 3. Speed

Chrome 159 on the Mac, JIT warm, median of 15 interleaved samples (7 to 9 for the rows that take over 100 ms), each sample a batch
sized to about 25 ms, or one call when a call is longer. "3rs" is the shipping configuration (minimum sizes on) and includes
every copy in and out and the construction of the returned JS objects. Result file
`3rs/shape-test/results/bench-final.json`; the six tiny-shape rows were remeasured after the last
change (`bench-tiny.json`).

### Earcut

| case | stock ms | 3rs ms | speedup | crossings |
|---|---:|---:|---:|---:|
| concave 1000: Earcut.triangulate( flat ) | 0.2968 | 0.2147 | x1.38 | 1 |
| concave 1000: ShapeUtils.triangulateShape( Vector2[] ) | 0.3250 | 0.2193 | x1.48 | 1 |
| convex 1000: Earcut.triangulate( flat ) | 0.0993 | 0.0601 | x1.65 | 1 |
| concave 1000 with 50 holes: Earcut.triangulate( flat ) | 0.4630 | 0.3630 | x1.28 | 1 |
| concave 10000: Earcut.triangulate( flat ) | 15.85 | 11.25 | x1.41 | 1 |
| concave 10000: ShapeUtils.triangulateShape( Vector2[] ) | 16.10 | 11.35 | x1.42 | 1 |
| convex 10000: Earcut.triangulate( flat ) | 1.47 | 0.9818 | x1.50 | 1 |
| concave 10000 with 50 holes: Earcut.triangulate( flat ) | 7.22 | 5.83 | x1.24 | 1 |
| concave 100000: Earcut.triangulate( flat ) | 2087 | 1680 | x1.24 | 1 |
| concave 100000: ShapeUtils.triangulateShape( Vector2[] ) | 2081 | 1673 | x1.24 | 1 |
| convex 100000: Earcut.triangulate( flat ) | 16.40 | 11.45 | x1.43 | 1 |
| concave 100000 with 50 holes: Earcut.triangulate( flat ) | 354 | 262 | x1.35 | 1 |

Below the minimum size the call stays on stock JS (crossings 0) and pays only the routing check:

| case | stock ms | 3rs ms | speedup | crossings |
|---|---:|---:|---:|---:|
| concave 3: Earcut.triangulate( flat ) | 0.000046 | 0.000051 | x0.90 | 0 |
| concave 3: ShapeUtils.triangulateShape | 0.000087 | 0.000094 | x0.93 | 0 |
| concave 4: Earcut.triangulate( flat ) | 0.000063 | 0.000068 | x0.94 | 0 |
| concave 4: ShapeUtils.triangulateShape | 0.000120 | 0.000127 | x0.95 | 0 |
| concave 6: Earcut.triangulate( flat ) | 0.000091 | 0.000097 | x0.94 | 0 |
| concave 6: ShapeUtils.triangulateShape | 0.000185 | 0.000193 | x0.96 | 0 |
| concave 8: Earcut.triangulate( flat ) | 0.000123 | 0.000129 | x0.95 | 0 |
| concave 8: ShapeUtils.triangulateShape | 0.000259 | 0.000229 | x1.13 | 1 |
| concave 12: Earcut.triangulate( flat ) | 0.000227 | 0.000233 | x0.98 | 0 |
| concave 12: ShapeUtils.triangulateShape | 0.000458 | 0.000312 | x1.47 | 1 |
| concave 16: Earcut.triangulate( flat ) | 0.000318 | 0.000324 | x0.98 | 0 |
| concave 16: ShapeUtils.triangulateShape | 0.000623 | 0.000403 | x1.55 | 1 |
| concave 24: Earcut.triangulate( flat ) | 0.000648 | 0.000656 | x0.99 | 0 |
| concave 24: ShapeUtils.triangulateShape | 0.001145 | 0.000656 | x1.74 | 1 |
| concave 32: Earcut.triangulate( flat ) | 0.001093 | 0.001097 | x1.00 | 0 |
| concave 32: ShapeUtils.triangulateShape | 0.001758 | 0.000973 | x1.81 | 1 |
| concave 48: Earcut.triangulate( flat ) | 0.003054 | 0.003054 | x1.00 | 0 |
| concave 48: ShapeUtils.triangulateShape | 0.004225 | 0.002220 | x1.90 | 1 |
| concave 64: Earcut.triangulate( flat ) | 0.005762 | 0.005723 | x1.01 | 0 |
| concave 64: ShapeUtils.triangulateShape | 0.006926 | 0.004205 | x1.65 | 1 |
| concave 128: Earcut.triangulate( flat ) | 0.0114 | 0.006946 | x1.64 | 1 |
| concave 128: ShapeUtils.triangulateShape | 0.0147 | 0.006985 | x2.10 | 1 |
| concave 256: Earcut.triangulate( flat ) | 0.0263 | 0.0155 | x1.70 | 1 |
| concave 256: ShapeUtils.triangulateShape | 0.0323 | 0.0156 | x2.07 | 1 |

### Text and SVG (ShapeGeometry, ExtrudeGeometry, toShapes)

The paragraph is 2,000 glyphs (2,232 shapes) of helvetiker.

| case | stock ms | 3rs ms | speedup | crossings |
|---|---:|---:|---:|---:|
| 2000 glyphs: font.generateShapes (toShapes) | 14.35 | 7.35 | x1.95 | 2000 |
| 2000 glyphs: ShapeGeometry( shapes, 12 ) | 86.10 | 37.50 | x2.30 | 1 |
| 2000 glyphs: ExtrudeGeometry( shapes ), no bevel | 308 | 142 | x2.17 | 1 |
| 2000 glyphs: ExtrudeGeometry( shapes ), bevel 3 segments | 951 | 417 | x2.28 | 1 |
| 2000 glyphs: TextGeometry, no bevel (shapes + extrude) | 314 | 156 | x2.01 | 2001 |
| 2000 glyphs: TextGeometry, bevel 3 segments | 983 | 443 | x2.22 | 2001 |
| 2000 glyphs: TextGeometry, curveSegments 4, no bevel | 127 | 65.70 | x1.93 | 2001 |
| 45 single-glyph ExtrudeGeometry, bevel | 17.10 | 6.90 | x2.48 | 45 |
| 45 single-glyph ShapeGeometry | 2.11 | 1.04 | x2.03 | 45 |
| one glyph 'l' (4 points): ShapeGeometry | 0.001312 | 0.001396 | x0.94 | 1 |
| one glyph 'l': ExtrudeGeometry, no bevel | 0.003841 | 0.002856 | x1.35 | 1 |
| one glyph '8' (384 points): ShapeGeometry | 0.1223 | 0.0524 | x2.33 | 1 |
| one glyph '8': ExtrudeGeometry, bevel | 0.9833 | 0.3867 | x2.54 | 1 |
| triangle Shape: ShapeGeometry | 0.001148 | 0.001248 | x0.92 | 1 |
| triangle Shape: ExtrudeGeometry default | 0.008835 | 0.004848 | x1.82 | 1 |
| tiger.svg: toShapes on 240 paths | 1.05 | 0.3464 | x3.02 | 240 |
| tiger.svg: ShapeGeometry( 238 shapes ) | 6.24 | 3.10 | x2.01 | 1 |
| tiger.svg: ExtrudeGeometry( 238 shapes ), no bevel | 19.85 | 8.20 | x2.42 | 1 |

`ExtrudeGeometry` still calls `computeVertexNormals` in JS on this branch. Measured on its own it
is 279 ms of the 417 ms bevel row and 70 ms of the 142 ms no-bevel row, so what this organ replaced
went from about 670 ms to about 140 ms. Trunk's geom organ already has that function; the two
should compose after a rebase. Not measured together.

### TubeGeometry

| case | stock ms | 3rs ms | speedup | crossings |
|---|---:|---:|---:|---:|
| CatmullRomCurve3, 64 x 8 | 0.1708 | 0.0275 | x6.21 | 5 |
| CatmullRomCurve3 closed, 64 x 8 | 0.1812 | 0.0297 | x6.10 | 6 |
| QuadraticBezierCurve3, 64 x 8 | 0.1132 | 0.0182 | x6.23 | 5 |
| CatmullRomCurve3, 1000 x 8 | 2.15 | 0.2583 | x8.32 | 5 |
| CatmullRomCurve3 closed, 1000 x 8 | 2.21 | 0.2643 | x8.35 | 6 |
| QuadraticBezierCurve3, 1000 x 8 | 1.76 | 0.1833 | x9.58 | 5 |
| CatmullRomCurve3, 10000 x 16 | 28.70 | 3.00 | x9.57 | 5 |
| CatmullRomCurve3 closed, 10000 x 16 | 29.00 | 3.30 | x8.79 | 6 |
| QuadraticBezierCurve3, 10000 x 16 | 25.10 | 2.40 | x10.46 | 5 |
| CatmullRomCurve3, 100000 x 16 | 316 | 42.30 | x7.48 | 5 |
| CatmullRomCurve3 closed, 100000 x 16 | 319 | 43.10 | x7.41 | 6 |
| QuadraticBezierCurve3, 100000 x 16 | 275 | 35.30 | x7.80 | 5 |

### Curves (a selection; all 120 rows are in the result file)

| case | stock ms | 3rs ms | speedup | crossings |
|---|---:|---:|---:|---:|
| LineCurve.getPoints( 5 ) | 0.000044 | 0.000044 | x1.00 | 0 |
| LineCurve.getPoints( 12 ) | 0.000307 | 0.000176 | x1.74 | 1 |
| LineCurve.getPoints( 50 ) | 0.001151 | 0.000371 | x3.10 | 1 |
| LineCurve.getPoints( 1000 ) | 0.0222 | 0.005175 | x4.28 | 1 |
| LineCurve.getLengths( 50 ), cold | 0.000479 | 0.000316 | x1.51 | 1 |
| LineCurve.getLengths( 1000 ), cold | 0.0207 | 0.004146 | x4.98 | 1 |
| LineCurve.getSpacedPoints( 5 ), warm table | 0.000047 | 0.000050 | x0.94 | 0 |
| LineCurve.getSpacedPoints( 50 ), warm table | 0.000335 | 0.000339 | x0.99 | 0 |
| LineCurve.getSpacedPoints( 1000 ), warm table | 0.006901 | 0.005169 | x1.33 | 1 |
| LineCurve.getSpacedPoints( 50 ), cold table | 0.000309 | 0.000312 | x0.99 | 0 |
| QuadraticBezierCurve.getPoints( 5 ) | 0.000131 | 0.000132 | x1.00 | 0 |
| QuadraticBezierCurve.getPoints( 12 ) | 0.000284 | 0.000184 | x1.55 | 1 |
| QuadraticBezierCurve.getPoints( 50 ) | 0.001060 | 0.000388 | x2.73 | 1 |
| QuadraticBezierCurve.getPoints( 1000 ) | 0.0204 | 0.005599 | x3.65 | 1 |
| QuadraticBezierCurve.getLengths( 50 ), cold | 0.000921 | 0.000346 | x2.66 | 1 |
| QuadraticBezierCurve.getLengths( 1000 ), cold | 0.0180 | 0.004783 | x3.76 | 1 |
| QuadraticBezierCurve.getSpacedPoints( 5 ), warm table | 0.000556 | 0.000364 | x1.53 | 1 |
| QuadraticBezierCurve.getSpacedPoints( 50 ), warm table | 0.004844 | 0.000953 | x5.08 | 1 |
| QuadraticBezierCurve.getSpacedPoints( 1000 ), warm table | 0.1003 | 0.0153 | x6.57 | 1 |
| QuadraticBezierCurve.getSpacedPoints( 50 ), cold table | 0.008393 | 0.001941 | x4.32 | 2 |
| CubicBezierCurve.getPoints( 5 ) | 0.000140 | 0.000140 | x1.01 | 0 |
| CubicBezierCurve.getPoints( 12 ) | 0.000303 | 0.000194 | x1.56 | 1 |
| CubicBezierCurve.getPoints( 50 ) | 0.001116 | 0.000419 | x2.66 | 1 |
| CubicBezierCurve.getPoints( 1000 ) | 0.0215 | 0.006231 | x3.45 | 1 |
| CubicBezierCurve.getLengths( 50 ), cold | 0.001308 | 0.000406 | x3.22 | 1 |
| CubicBezierCurve.getLengths( 1000 ), cold | 0.0255 | 0.005922 | x4.30 | 1 |
| CubicBezierCurve.getSpacedPoints( 5 ), warm table | 0.000576 | 0.000380 | x1.52 | 1 |
| CubicBezierCurve.getSpacedPoints( 50 ), warm table | 0.004976 | 0.000982 | x5.07 | 1 |
| CubicBezierCurve.getSpacedPoints( 1000 ), warm table | 0.1101 | 0.0161 | x6.84 | 1 |
| CubicBezierCurve.getSpacedPoints( 50 ), cold table | 0.009919 | 0.002200 | x4.51 | 2 |
| SplineCurve.getPoints( 5 ) | 0.000193 | 0.000194 | x1.00 | 0 |
| SplineCurve.getPoints( 12 ) | 0.000410 | 0.000275 | x1.49 | 1 |
| SplineCurve.getPoints( 50 ) | 0.001544 | 0.000686 | x2.25 | 1 |
| SplineCurve.getPoints( 1000 ) | 0.0302 | 0.0114 | x2.65 | 1 |
| SplineCurve.getLengths( 50 ), cold | 0.001734 | 0.000697 | x2.49 | 1 |
| SplineCurve.getLengths( 1000 ), cold | 0.0335 | 0.0113 | x2.97 | 1 |
| SplineCurve.getSpacedPoints( 5 ), warm table | 0.000640 | 0.000435 | x1.47 | 1 |
| SplineCurve.getSpacedPoints( 50 ), warm table | 0.005505 | 0.001221 | x4.51 | 1 |
| SplineCurve.getSpacedPoints( 1000 ), warm table | 0.1150 | 0.0210 | x5.48 | 1 |
| SplineCurve.getSpacedPoints( 50 ), cold table | 0.0121 | 0.003516 | x3.44 | 2 |
| CubicBezierCurve3.getPoints( 5 ) | 0.000161 | 0.000163 | x0.99 | 0 |
| CubicBezierCurve3.getPoints( 12 ) | 0.000337 | 0.000215 | x1.57 | 1 |
| CubicBezierCurve3.getPoints( 50 ) | 0.001261 | 0.000483 | x2.61 | 1 |
| CubicBezierCurve3.getPoints( 1000 ) | 0.0249 | 0.007459 | x3.34 | 1 |
| CubicBezierCurve3.getLengths( 50 ), cold | 0.001509 | 0.000459 | x3.29 | 1 |
| CubicBezierCurve3.getLengths( 1000 ), cold | 0.0285 | 0.006543 | x4.36 | 1 |
| CubicBezierCurve3.getSpacedPoints( 5 ), warm table | 0.000633 | 0.000400 | x1.58 | 1 |
| CubicBezierCurve3.getSpacedPoints( 50 ), warm table | 0.005523 | 0.001021 | x5.41 | 1 |
| CubicBezierCurve3.getSpacedPoints( 1000 ), warm table | 0.1172 | 0.0172 | x6.80 | 1 |
| CubicBezierCurve3.getSpacedPoints( 50 ), cold table | 0.0111 | 0.002416 | x4.61 | 2 |
| CatmullRomCurve3.getPoints( 5 ) | 0.000970 | 0.000970 | x1.00 | 0 |
| CatmullRomCurve3.getPoints( 12 ) | 0.002068 | 0.000685 | x3.02 | 1 |
| CatmullRomCurve3.getPoints( 50 ) | 0.008092 | 0.001586 | x5.10 | 1 |
| CatmullRomCurve3.getPoints( 1000 ) | 0.1550 | 0.0245 | x6.33 | 1 |
| CatmullRomCurve3.getLengths( 50 ), cold | 0.008177 | 0.001589 | x5.15 | 1 |
| CatmullRomCurve3.getLengths( 1000 ), cold | 0.1573 | 0.0245 | x6.43 | 1 |
| CatmullRomCurve3.getSpacedPoints( 5 ), warm table | 0.001504 | 0.000757 | x1.99 | 1 |
| CatmullRomCurve3.getSpacedPoints( 50 ), warm table | 0.0135 | 0.002213 | x6.12 | 1 |
| CatmullRomCurve3.getSpacedPoints( 1000 ), warm table | 0.2583 | 0.0357 | x7.24 | 1 |
| CatmullRomCurve3.getSpacedPoints( 50 ), cold table | 0.0452 | 0.007335 | x6.16 | 2 |
| CubicBezierCurve3.computeFrenetFrames( 4 ), warm table | 0.001012 | 0.000702 | x1.44 | 2 |
| CubicBezierCurve3.computeFrenetFrames( 64 ), warm table | 0.0136 | 0.004576 | x2.97 | 2 |
| CubicBezierCurve3.computeFrenetFrames( 1000 ), warm table | 0.2070 | 0.0627 | x3.30 | 2 |
| CatmullRomCurve3.computeFrenetFrames( 4 ), warm table | 0.002408 | 0.001118 | x2.15 | 2 |
| CatmullRomCurve3.computeFrenetFrames( 64 ), warm table | 0.0317 | 0.007482 | x4.24 | 2 |
| CatmullRomCurve3.computeFrenetFrames( 1000 ), warm table | 0.4688 | 0.1000 | x4.69 | 2 |
| CatmullRomCurve3 closed.computeFrenetFrames( 4 ), warm table | 0.002621 | 0.001229 | x2.13 | 3 |
| CatmullRomCurve3 closed.computeFrenetFrames( 64 ), warm table | 0.0351 | 0.008691 | x4.04 | 3 |
| CatmullRomCurve3 closed.computeFrenetFrames( 1000 ), warm table | 0.5172 | 0.1172 | x4.41 | 3 |
| Path of 1 curves: getPoints( 12 ) | 0.000322 | 0.000210 | x1.54 | 1 |
| Path of 2 curves: getPoints( 12 ) | 0.000382 | 0.000240 | x1.59 | 1 |
| Path of 4 curves: getPoints( 12 ) | 0.000760 | 0.000363 | x2.10 | 1 |
| Path of 8 curves: getPoints( 12 ) | 0.001536 | 0.000625 | x2.46 | 1 |
| Path of 20 curves: getPoints( 12 ) | 0.003763 | 0.001380 | x2.73 | 1 |
| Path of 100 curves: getPoints( 12 ) | 0.0190 | 0.006441 | x2.95 | 1 |
| Path of 49 lines: getPoints() | 0.002861 | 0.001494 | x1.92 | 1 |

### What was measured and left on JS

| case | stock ms | 3rs ms | speedup | crossings |
|---|---:|---:|---:|---:|
| ShapeUtils.area 8 points, kernel = copy + call | 0.000025 | 0.000066 | x0.37 | 0 |
| ShapeUtils.area 64 points, kernel = copy + call | 0.000089 | 0.000209 | x0.43 | 0 |
| ShapeUtils.area 1000 points, kernel = copy + call | 0.001105 | 0.002597 | x0.43 | 0 |
| ShapeUtils.area 100000 points, kernel = copy + call | 0.1212 | 0.2538 | x0.48 | 0 |

## 4. Crossings

No per-frame work; this organ only runs when geometry is built.

| call | crossings |
|---|---:|
| `Earcut.triangulate`, `ShapeUtils.triangulateShape` | 1 |
| `ShapePath.toShapes` | 1 per call |
| `Curve.getPoints`, `getLengths`, `CurvePath.getPoints` | 1 |
| `Curve.getSpacedPoints` | 1 with the length table cached, 2 without |
| `computeFrenetFrames` | 2 open, 3 closed (the `Math.acos` between passes is done in JS) |
| `ShapeGeometry`, any number of shapes | 1 |
| `ExtrudeGeometry`, any number of shapes | 1, plus the curve calls above when extruding along a path |
| `TubeGeometry` | 5 open, 6 closed (lengths, spaced points, frames, buffers) |
| a node buffer that turns out too small | 1 extra (trap, reset, retry at the worst-case size) |

Columns added: none. The organ keeps no state between calls.

## 5. Files

New: `src/wasm/shape.js`, `3rs/kernel/src/shape.rs`, `src/wasm/shape.wasm.js` (generated: this organ's
own wasm module, feature `shape`, window 4 at 0x170000; see section 10), and in `3rs/kernel/src/lib.rs`
`#[cfg(feature = "shape")] mod shape;`, plus a `shape` feature in `Cargo.toml` and a line in `3rs/build.sh`.

Existing three.js files touched, eight, not three: the organ has eight doors.

| file | lines |
|---|---:|
| `src/extras/Earcut.js` | +8 |
| `src/extras/ShapeUtils.js` | +19 |
| `src/extras/core/Curve.js` | +40 |
| `src/extras/core/CurvePath.js` | +9 |
| `src/extras/core/ShapePath.js` | +38 |
| `src/geometries/ShapeGeometry.js` | +34 |
| `src/geometries/ExtrudeGeometry.js` | +28 |
| `src/geometries/TubeGeometry.js` | +20 |

`slab.js`, `SEAM.md` and `test/` are untouched. Test harness: `3rs/shape-test/` (generators,
browser differential, bench, node differential, oracle replay).

Scratch is a stack allocator over blocks of the seam's shared memory (`slab.mallocRaw` / `slab.free`):
one 256 kB block kept, larger ones taken per call and given back when it ends. (Before the merge it was
a second memory and a second kernel instance.)

## 6. What stays on JS, and why

Not exact, or not possible on this branch:

- **EllipseCurve and ArcCurve** as standalone curves. Trig must come from the host and this branch
  cannot add a host import without editing `slab.js`. Inside a Shape or Path they are sampled in JS
  and handed to the kernel as literal points, so shapes with arcs are still routed.
- **Polygons whose hole order depends on V8's sort internals**: holes whose comparator returns NaN
  (duplicate single-point holes with NaN slope). The kernel detects this and declines.
- **Non-finite or non-number coordinates**, `dim` other than 2, fractional `steps`,
  `bevelSegments` or `curveSegments`.
- **Custom anything**: a `UVGenerator`, a curve subclass, an overridden `getPoint`, `getPointAt`,
  `getUtoTmapping`, `getLengths`, `getTangent`, `extractPoints`, or a replaced `Earcut.triangulate`.
  Detected by comparing method identity against the stock functions captured at load.
- `CurvePath.getSpacedPoints`, `getLengths`, `getPoint`. Not ported.
- `computeVertexNormals` inside ExtrudeGeometry. Belongs to the geom organ.

Exact but slower, measured:

- **`ShapeUtils.area` and `isClockWise`** as public calls: x0.37 to x0.48 at every size, because
  the copy of an Array of Vector2 costs more than the sum. Inside the geometry and toShapes paths
  the winding test does run in the kernel, on data already there.
- **`Earcut.triangulate` under 96 vertices** and `triangulateShape` under 12 (was 8).
- **Lone curves under a per-kind minimum** (table in section 10). A lone LineCurve / LineCurve3 never
  routes `getPoints` or `getSpacedPoints`; a lone EllipseCurve never routes `getPoints`.
- **`CurvePath.getPoints` under a point bound of 24** (a Path of one quadratic, or under 12 lines).
- **A LineCurve3 TubeGeometry under 16 vertices.**
- **A single shape of 5 curves or fewer with no holes in ShapeGeometry** (triangle, quad). Its stock
  fallback no longer crosses in `CurvePath.getPoints` (it did: x0.85 in node, x0.86 on hearth); what is
  left is the routing check, inside the noise on hearth (x0.89 to x0.98, section 10).

## 7. Hazards

Hazards 1 and 2 were lifted before the finishing round: trig comes from `crate::host`, sqrt from
`crate::exact`. Hazard 10's reset is real again (section 10).

1. **No host imports from an organ branch.** The import object lives in `slab.js`. Everything that
   needs `Math.sin`, `cos`, `acos` or `pow` is computed in JS and passed in as a table: bevel
   profile, tube ring sines and cosines, the Frenet rotation angles, the CatmullRom knot
   intervals. It works and is exact, but it is why frames cost 2 to 3 crossings.
2. **`core` has no `sqrt` on stable.** Used a one-lane `f64x2_sqrt` under `simd128`. Marked
   SCAFFOLD: replace with the seam branch's `crate::exact::sqrt`.
3. **Earcut's `| 0` in zOrder is ToInt32**, which wraps modulo 2^32. A Rust `as i32` saturates.
   Ported the wrap.
4. **`Math.min` / `Math.max` semantics** (NaN, minus zero) and JS truthiness of `invSize` had to be
   mirrored by hand.
5. **Stock ExtrudeGeometry has an index quirk**: `removeDupEndPts` shortens a contour after the
   hole offsets were computed. Mirrored exactly, not fixed.
6. **`Curve.getLengths` caches**, and `autoClose` pushes the same Vector2 object twice (identity,
   not a copy). Both observable; both kept.
7. **`LineCurve.getPointAt` does not use arc length**, unlike every other curve.
8. **CatmullRomCurve3 with an unknown `curveType`** reuses the coefficients left by the previous
   call. Stock path.
9. **Node links as indices were slow.** With `static mut` base plus index times 48 the kernel
   earcut was x0.95 to x1.2 of V8. Making the link the node's address gave x1.24 to x1.65.
10. **Earcut's node count is not bounded by the vertex count** (hole bridges and splits add
    nodes). The kernel traps on overflow, the glue re-instantiates on the same memory and retries
    with 3 x (n + 2 x holes) + 4.

## 8. Found the hard way (for the list in SEAM.md)

- `Earcut` is not exported from `three`. A differential that calls `THREE.Earcut` throws on both
  sides and reports equality. Count the cases that throw, and print them.
- A differential that catches exceptions can pass vacuously. See above.
- Randomising an argument inside the closure that is run twice (once stock, once ours) gives false
  failures. Draw every random value before the A/B pair.
- The static server serves `.mjs` as `application/octet-stream`; browser test modules must be `.js`.
- Deciding to decline after staging the input costs more than a tiny stock call. Put the size
  check before the copy.
- A sort whose comparator can return NaN is implementation-defined in practice. Do not port it;
  detect it and decline.
- A background wrapper waiting on a finished Mac job was killed at its time limit; the job had
  completed and left nothing running. Run long Mac jobs under `nohup` with a done-marker file.

## 9. Not measured

Measured in section 10: ExtrudeGeometry along a path, TubeGeometry below 64 segments, the combination with the
geom organ, the memory high-water mark, and a second machine and Chrome (hearth, Chrome 156). Still not:

- Any browser other than Chrome; the 100,000-vertex earcut rows on hearth (2 to 5 s a call; left out of the run).
- ExtrudeGeometry along a path in Chrome (node only).

## 10. Finishing round (2026-12-19 evening, hearth)

**Merge.** The worktree was mid-merge of trunk `7558fce` (seam2). Concluded as `9b2e691`: `shape` became an
off-frame organ of its own, feature `shape` in `Cargo.toml`, window 4 (0x170000 .. 0x1b0000) in the memory map
and `3rs/build.sh`, `src/wasm/shape.wasm.js` generated, every `src/wasm/*.wasm.js` rebuilt, never hand-merged.
`src/wasm/shape.js` instantiates it on first use with `slab.loadOrgan( 'shape', ... )`. Trunk `8a7f8c0`
then merged without conflict (`7b37627`).

**Bundle rules** (`2894fe9`). On import the glue used to read `__3RS`, read nine prototypes, allocate its
16 kB staging buffer and write Curve.js's `_3rs` hooks. Now: the reads are pure-annotated, the buffer is
made on first use, the doors are pure-annotated, and the curve samplers are handed to Curve.js on the first
call through any door of this organ. The cost: a lone curve in a page that has not yet built a shape,
extrusion, tube, or triangulation samples on stock JS (same results; Curve.js cannot import the glue,
because the glue imports the curve classes, and a curve class importing it would make a cycle that puts
`extends Curve` in a TDZ). Shake report, unchanged in its four entries; two shape cases added by hand:

| bundle (rollup) | before | after |
|---|---:|---:|
| Object3D only | 296,613 B, KERNEL | 296,613 B, KERNEL |
| Scene+Mesh+BoxGeometry+camera | 637,937 B, KERNEL GEOM | same |
| +Raycaster | 678,116 B, KERNEL GEOM RAYCAST | same |
| +AnimationMixer | 461,066 B, KERNEL ANIM | same |
| CatmullRomCurve3 getPoints only | 292,479 B, KERNEL SHAPE | 179,913 B, KERNEL |
| Shape + ShapeGeometry | 638,884 B, KERNEL GEOM SHAPE | 644,860 B, KERNEL GEOM SHAPE |

`3rs/shake-report.mjs` now lists SHAPE among the modules it looks for.

**Also fixed on the way.** TubeGeometry compared `path.computeFrenetFrames` against the live
`Curve.prototype` method, so a patched prototype would have been bypassed; it is now captured at load like
the others. After a kernel trap the glue drops the module instance and loads a fresh one on the same memory
(a trap leaves the shadow stack pointer displaced; the stack sits just above the raycast window). Forced
with a too-small node buffer: 1,280 traps, 1,280 resets, 0 wrong results.

**Speed on a second machine.** hearth, Chrome 156 headless, and node 22, both under load from other agents'
runs (load average about 9 on 8 cores; the same stock code measured against itself drifts by up to x0.79, so
read anything within 0.8 to 1.2 on sub-microsecond rows as noise). The large cases hold:

| case (hearth, Chrome 156) | stock ms | 3rs ms | speedup |
|---|---:|---:|---:|
| concave 1000: Earcut.triangulate | 0.6047 | 0.4442 | x1.36 |
| concave 10000: Earcut.triangulate | 33.90 | 21.50 | x1.58 |
| 2000 glyphs: generateShapes (toShapes) | 26.40 | 15.80 | x1.67 |
| 2000 glyphs: ShapeGeometry | 144.4 | 62.40 | x2.31 |
| 2000 glyphs: ExtrudeGeometry, bevel 3 | 2844 | 539.0 | x5.28 |
| 2000 glyphs: TextGeometry, no bevel | 1099 | 240.4 | x4.57 |
| tiger.svg: ExtrudeGeometry, 238 shapes | 71.60 | 16.90 | x4.24 |
| TubeGeometry, CatmullRomCurve3 1000 x 8 | 6.283 | 0.7667 | x8.20 |
| TubeGeometry, CatmullRomCurve3 10000 x 16 | 109.5 | 13.20 | x8.30 |
| CatmullRomCurve3.getPoints( 200 ) | 0.06496 | 0.01094 | x5.94 |
| CatmullRomCurve3.computeFrenetFrames( 64 ) | 0.07242 | 0.01935 | x3.74 |
| Path of 20 curves: getPoints( 12 ) | 0.007727 | 0.004450 | x1.74 |

ExtrudeGeometry now composes with trunk's geom organ (its `computeVertexNormals`): x5.3 with bevel against
x2.3 on the Mac before the merge. In node: ExtrudeGeometry star with bevel, all organs off against shape
only x2.7, against shape + geom x3.5; a ring along a 200-step path x6.1 and x10.0.

The cases section 9 left unmeasured (node 22, `3rs/shape-test/bench-node.mjs`, `results/bench-node-hearth.txt`):

| case | speedup |
|---|---|
| TubeGeometry 2 x 3 to 64 x 8: CatmullRomCurve3, open and closed | x4.5 to x6.7 |
| the same, QuadraticBezierCurve3 | x1.2 to x3.9 |
| the same, LineCurve3 | x0.81 to x1.18 under 16 vertices (now stock), x1.03 to x4.6 above |
| ExtrudeGeometry along a CatmullRomCurve3, steps 1 to 400, three shapes | x3.7 to x8.0 |
| ExtrudeGeometry along a LineCurve3, steps 1 to 400, three shapes | x1.2 to x11.3 |

**Declined where slower.** hearth disagreed with the Mac on small curve calls. In a fresh page, where stock's
curve code is monomorphic, a lone LineCurve was x0.3 to x0.7 up to 50 samples and about x1.0 at 1000 (Mac:
x1.7 to x4.3); getSpacedPoints of Bezier and Spline curves at 5 to 12 was x0.44 to x0.97 (Mac: x1.5 to x2.8).
The same calls measured after the whole bench, with stock polymorphic, came out up to x1.95. The rule
applied: route a size only where every run won. Minimum sizes now (`alwaysWasm` removes them all):

| call | line | quadratic | cubic, spline | ellipse | CatmullRom |
|---|---:|---:|---:|---:|---:|
| `getPoints` | never | 32 | 16 | never | 12 |
| `getLengths` | 100 | 64 | 50 | 50 | 50 |
| `getSpacedPoints` | never | 16 | 16 | 12 | 5 |
| `computeFrenetFrames` | n/a | 16 | 16 | n/a | 4 |
| `CurvePath.getPoints` | point bound 24, counted before staging | | | | |
| `triangulateShape` / `Earcut.triangulate` | 12 / 96 vertices | | | | |
| TubeGeometry | 16 vertices for a LineCurve3, else none | | | | |

Every one of those checks now runs before `shapeOn()` and the door. One real loss it removed: a single tiny
shape in ShapeGeometry declined its own door but its stock fallback then crossed into the kernel through
`CurvePath.getPoints` (x0.85 node, x0.86 hearth); it no longer crosses. In the last hearth run
(`results/bench-hearth-ship3.json`) every row under x1.0 is a declined call (0 crossings) within the noise
band, except one triangulateShape row at 12 vertices, x0.94 there against x1.22 and x1.40 in the two runs
before it.

**Memory.** Scratch now lives in the shared memory, and a wasm memory never shrinks. A 100,000 x 16 tube
(1.7 million vertices) grew it from 4 MB to 162 MB in node, and it stays there; stock's arrays for the same
tube are about 55 MB and are collected. Later calls reuse that space. Not capped (`MAX_SCRATCH` is 1 GB);
see State.

**Found the hard way (for SEAM.md).**
- A minimum size measured once is a guess. The same stock curve call is two to six times faster in a page
  where it is monomorphic than after a mixed workload; measure in both states, and on two machines.
- A decline that runs after `shapeOn()` (which reads `globalThis.__3RS`) costs 5 to 15 percent of a
  0.2 microsecond call. Put the size check first.
- A stock fallback can itself be routed: check what the declined path calls.

## State

- **Merge-ready: yes.** Branch `organ/shape` contains trunk `8a7f8c0`; the earlier merge of `7558fce` is
  concluded; tree clean.
- **Gate:** `GATE_PORT=8420 node 3rs/gate/run.mjs --quick --base 7e89746` on the code of `adab06c`
  (the final commit adds only this report and the lab notes):

      deviations: PASS  1 files under test/ differ from base, 0 without a new entry in 3rs/TEST-DEVIATIONS.md
      oracle: PASS  4985 cases × 3 configurations, all bit-exact
      size: PASS  kernel.wasm 12,391 B (new); three.core.js + three.module.js +461,282 B
      unit: PASS  +0 −0
      diff: PASS  8 scenarios, 476924581 cases, 0 mismatches, max abs diff 0
      trace: PASS  20/20 call streams identical to base (7 scenes × 6 frames, 13 examples, 54,363 GL calls)
      PASS: passes the quick gate; the maintainer's --full run on a real GPU decides pixels and speed

- **Speed:** table above; headline TextGeometry x4.6 to x4.8, ExtrudeGeometry x4.2 to x5.3, TubeGeometry
  x6.7 to x8.3, earcut x1.4 to x1.8, on hearth Chrome 156.
- **Left undone:**
  - Memory high-water: proposal for the maintainer, a seam-wide policy (cap per-call scratch, or decline
    above some size when the memory would have to grow by more than N MB). Not done here because geom's
    copy mode has the same property and the choice should be one rule for every organ.
  - Lone curves before the first shape door stay on stock (bundle rule, above). A maintainer-level fix
    would be a registry Curve.js owns, which the rule as written forbids filling on import.
  - The minimum sizes were not re-measured on the Mac bed after this round (shared machine; not GPU work).
  - ExtrudeGeometry along a path was timed in node only.
