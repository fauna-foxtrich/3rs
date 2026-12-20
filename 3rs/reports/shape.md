# shape organ: report

Branch `organ/shape`, cut from trunk at `dd33c67` (trunk has moved 34 commits since; not rebased).
Date 2026-12-19. Measured on the Mac bed, Chrome 159 headless, muted, `PORT=8333`.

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

New: `src/wasm/shape.js` (1,533 lines), `3rs/kernel/src/shape.rs` (2,321 lines),
`3rs/kernel/src/lib.rs` (+2: `mod shape;`), `src/wasm/kernel.wasm.js` (regenerated by the build).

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

Scratch memory is a separate growable `WebAssembly.Memory` behind `alloc` / `free`, a second
instance of the kernel module, marked SCAFFOLD in the glue for the seam agent's shared arena.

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
- **`Earcut.triangulate` under 96 vertices** and `triangulateShape` under 8.
- **`Curve.getPoints` under 12 divisions** (x0.3 to x1.0 at 5, the default; CatmullRomCurve3 at 5
  would have been x1.9 and is left on JS by the single threshold).
- **LineCurve `getSpacedPoints` under 200 divisions**.
- **A single shape of 5 curves or fewer with no holes in ShapeGeometry** (triangle, quad). After
  the early exit these still measure x0.92 to x0.94: about 0.1 microseconds of routing check on a
  1.2 microsecond constructor. ExtrudeGeometry of the same triangle is x1.8, so it is routed.

Minimum sizes not measured below the smallest size benched: getLengths (50), getSpacedPoints (5),
frames (4), tube (64 x 8). The crossover for small curved single shapes in ShapeGeometry is a
guess, not a measurement.

## 7. Hazards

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

- ExtrudeGeometry along a path and TubeGeometry below 64 segments: differential only, no timing.
- Combined effect with the geom organ's `computeVertexNormals`.
- Memory high-water mark of the scratch memory (it grows on demand and is replaced by a fresh one once past
  `__3RS.shapeKeepMB`, default 64 MB; the 100,000 x 16 tube and the 13.8 million vertex bevel paragraph both ran).
- Any browser other than Chrome 159; any machine other than the Mac bed.
