# 3rs oracle

Runs the real three.js under Node and dumps ground-truth fixtures for the 3rs Rust port to be tested
against. Nothing here knows anything about the Rust side: a fixture is "three.js was given these inputs
and produced this output".

- three.js version: see `THREE_VERSION` (pinned exactly in `package.json` and `package-lock.json`).
- Only dependency: `three`. No browser, no WebGL; everything covered is pure CPU code in three's core.

## Regenerate

    npm ci            # installs three at the pinned version (24 MB)
    node dump.mjs     # rewrites fixtures/ and the table at the bottom of this file
    node verify.mjs   # replays every case from op + inputs and compares bit-exactly

`dump.mjs` is deterministic: no `Math.random`, no clock. Two runs give byte-identical files. Every op
draws from its own mulberry32 stream seeded by `FNV1a(op name) ^ MASTER_SEED` (`lib/prng.mjs`), so
adding an op does not disturb any other op's inputs. Consumers never need the PRNG: all inputs are
stored in the fixtures.

To move to a new three release: change the version in `package.json` and `THREE_VERSION`, `npm install`,
`node dump.mjs && node verify.mjs`, and read the git diff of `fixtures/`. `dump.mjs` fails loudly if a
method in the op table no longer exists or stops returning what the table says it returns.

## Layout

    dump.mjs  verify.mjs
    lib/prng.mjs     seeded PRNG
    lib/codec.mjs    number encoding, canonical JSON writer, exact comparison
    lib/build.mjs    wire description -> live three object (geometries, curves, shapes, nodes, cameras)
    ops/math.mjs     table of 384 method-call ops + type converters, generators, edge pools
    ops/geometry.mjs ops/scene.mjs ops/raycast.mjs ops/camera.mjs    the structured ops
    fixtures/<area>/<Class>.json     the cases
    fixtures/manifest.json           three version, file list with counts, and the signature of every op

## Fixture schema

Each fixture file is a JSON array with one case per line:

    {"id": "math/Vector3/cross#003", "op": "Vector3.cross", "inputs": {...}, "expected": ..., "tags": ["random"]}

- `id`: `<area>/<file>/<op without class>#<n>`, unique across the whole tree, stable while the op's generator is unchanged.
- `op`: key into `manifest.json` `ops`, which gives the op's signature and tolerance class.
- `inputs` / `expected`: everything needed to replay, and the result. Shapes depend on the op kind (below).
- `tags`: `random` (seeded PRNG), `edge` (drawn from the hand-chosen edge pools, or degenerate by construction),
  `hand` (written out by hand), `defaults` (constructor called with no arguments).

### Numbers

All numbers are IEEE doubles written in shortest round-trip form, so a correct parser recovers the exact bits.
Three values JSON cannot carry are encoded as:

| value | written as |
|---|---|
| -0 | the JSON number `-0.0` (JSON.parse and serde_json both yield negative zero) |
| NaN | the string `"NaN"` |
| +Infinity / -Infinity | the strings `"Infinity"` / `"-Infinity"` |

So a numeric slot holds either a JSON number or one of those three strings; no real string value collides with them.
Geometry attribute arrays are Float32 in three; each element is written as the exact double value of that
float32 (cast to f32 after parsing to get the stored value back). Indices are integers.

### Wire types

| type | JSON shape |
|---|---|
| `num` `int` `bool` `str` | scalar. `order` = Euler order string, `cs` = `"srgb"` or `"srgb-linear"`, `coord` = 2000 (WebGL) or 2001 (WebGPU), `hex` = 0xRRGGBB integer |
| `v2` `v3` `v4` | `[x,y]` `[x,y,z]` `[x,y,z,w]` |
| `quat` | `[x,y,z,w]` |
| `euler` | `[x,y,z,"XYZ"]` |
| `m3` `m4` | 9 / 16 numbers, column-major, exactly three's `.elements` |
| `color` | `[r,g,b]` as stored (linear-sRGB working space) |
| `hsl` | `[h,s,l]` |
| `box2` `box3` | `{min, max}` (the empty box is `min = +Infinity`, `max = -Infinity`) |
| `sphere` | `{center, radius}` |
| `plane` | `{normal, constant}` |
| `ray` | `{origin, direction}` |
| `tri` | `{a, b, c}` |
| `line3` | `{start, end}` |
| `spherical` / `cyl` | `{radius, phi, theta}` / `{radius, theta, y}` |
| `frustum` | 6 planes, in three's order (right, left, bottom, top, far, near) |
| `T[]` / `T?` | array of T / T or `null` |
| TRS | `{position: v3, quaternion: quat` or `euler: euler, scale: v3}` |

### Op kind `method` (all of `fixtures/math/`)

`manifest.ops[op]` is `{kind: "method", class, method, this, args, ret, tol}`.

- `inputs.this`: the receiver, of wire type `this` (absent for `MathUtils`, which are free functions).
- `inputs.args`: the arguments in order, **skipping** those listed as `out:T` in the signature. An `out:T`
  argument is a fresh default-constructed target object three writes into.
- `expected`, by `ret`: `this` = the receiver after the call; a wire type = the returned value (`T?` may be `null`);
  `outs` = array of the out-arguments after the call; `ret+outs` = `{ret, outs}`.
- An op named `Class.method@variant` calls `Class.method`; the variant only marks a second input domain
  or arity (`Sphere.setFromPoints@center`, `Matrix4.invert@trs`).
- Optional arguments three would default are always passed explicitly (notably colour space on `Color` methods).

Replay is therefore mechanical: build the receiver, build the args, call, serialise by `ret`.
`Quaternion.slerpFlat` and `Quaternion.multiplyQuaternionsFlat` are `custom` ops with named inputs.

### Op kind `custom` (everything else)

`manifest.ops[op]` carries `inputs` and `expected` shape strings. In full:

| op | inputs | expected |
|---|---|---|
| `Geometry.build` | `{class, args}`: constructor arguments, trailing ones omitted to get three's defaults | `{attributes: {name: {itemSize, array}}, index \| null, groups: [{start, count, materialIndex}], boundingBox, boundingSphere}` |
| `SceneGraph.updateMatrixWorld` | `{nodes}` | `{matrix: [m4], matrixWorld: [m4]}`, one per node |
| `SceneGraph.worldTransforms` | `{nodes}` | per node `{position, quaternion, scale, direction}` from `getWorld*` |
| `SceneGraph.attach` | `{nodes, child, parent}` | `{child: TRS, matrixWorld: [m4]}` after `root.updateMatrixWorld(); nodes[parent].attach(nodes[child]); root.updateMatrixWorld()` |
| `SceneGraph.add` | `{nodes, child, parent}` | `{matrixWorld: [m4]}` (plain reparent, local TRS kept) |
| `SceneGraph.lookAt` | `{nodes, node, target}` | `{quaternion, matrixWorld}` of that node |
| `SceneGraph.localToWorld` / `worldToLocal` | `{nodes, node, point}` | `v3` |
| `Object3D.transformOps` | `{TRS, ops: [[method, ...args]]}` | `{position, quaternion, rotation, scale, matrix}` after applying the calls in order |
| `Raycaster.intersectMesh` | `{object, parent?, ray, near, far}` | `[{distance, point, faceIndex, face: {a, b, c, normal, materialIndex}, uv?, normal?, barycoord}]` |
| `Raycaster.intersectLine` | `{object, ray, near, far, lineThreshold}` | `[{distance, point, index}]` |
| `Raycaster.intersectPoints` | `{object, ray, near, far, pointsThreshold}` | `[{distance, distanceToRay, point, index}]` |
| `Raycaster.intersectScene` | `{objects, ray, near, far, lineThreshold, pointsThreshold, recursive}` | hits as above plus `object` (index into `objects`) |
| `Raycaster.setFromCamera` | `{camera, coords}` | `{origin, direction}` |
| `PerspectiveCamera.projection` | camera description | `{fov, projectionMatrix, projectionMatrixInverse, effectiveFOV, focalLength, filmWidth, filmHeight, viewBounds, viewSize}` (bounds and size at distance 10) |
| `OrthographicCamera.projection` | camera description | `{projectionMatrix, projectionMatrixInverse}` |
| `Camera.project` / `Camera.unproject` | `{camera, point}` | `v3` |
| `Camera.frustum` | `{camera}` | `{matrixWorld, matrixWorldInverse, direction, planes}` |

Structured inputs (authoritative reader: `lib/build.mjs`, about 120 lines):

- **nodes**: `[{parent, type?, ...TRS}]`. `parent` is an index into the same list or -1; a parent always precedes its
  children and node 0 is the only root. `type` is `"PerspectiveCamera"` where it matters (`lookAt` faces cameras down -Z).
  Children are added in index order.
- **geometry**: `{class, args}`. `args` are passed to the constructor as-is except: `LatheGeometry` arg 0 is `[[x,y],...]`;
  `TubeGeometry` arg 0 is a curve `{type: "CatmullRomCurve3" | "QuadraticBezierCurve3" | "CubicBezierCurve3" | "LineCurve3", ...}`;
  `ShapeGeometry` / `ExtrudeGeometry` arg 0 is a shape `{points, holes?}` or `{ops: [[pathMethod, ...args]], holes?}` or an array of shapes
  (`ExtrudeGeometry` options may hold `extrudePath`, a curve); `EdgesGeometry` / `WireframeGeometry` arg 0 is a nested geometry.
  `{class: "BufferGeometry", position, normal?, uv?, index?, groups?, drawRange?}` is a raw mesh with float32-representable values:
  these raycast cases do not depend on any geometry generator being right.
- **object** (raycasting): `{kind: "Mesh" | "Line" | "LineSegments" | "LineLoop" | "Points" | "Group", geometry, material: {side} | materials: [{side}], ...TRS}`,
  `side` one of `front`, `back`, `double`. Optional `parent` (a TRS) puts the object under a transformed parent.
- **camera**: `{type, fov, aspect, near, far}` or `{type, left, right, top, bottom, near, far}`, plus optional `zoom`, `filmGauge`,
  `filmOffset`, `focalLength` (applied with `setFocalLength`), `view` (`setViewOffset` arguments), `coordinateSystem`, `transform` (TRS).

Intersections are in the order `Raycaster` returns them: ascending `distance`, ties left in traversal order
(JS sort is stable). A hit only carries the fields three defines for that object kind.

## Recommended tolerances

`manifest.ops[op].tol` names a class per op. These are reasoned from which floating-point operations each
three.js routine performs; they have **not** yet been measured against a Rust implementation, so treat the
numbers as starting points and tighten or loosen with evidence.

| class | where | recommendation | why |
|---|---|---|---|
| `exact` | vectors, matrices, most of Quaternion, Box/Sphere/Plane/Ray/Triangle/Line3, most of MathUtils, orthographic projection | Bit-exact if the port keeps three's operation order. Otherwise relative 1e-12 (absolute floor 1e-12 times the input scale). | Only `+ - * /`, `sqrt`, comparisons, min/max, floor/round. IEEE 754 fixes all of these, and Rust does not contract to FMA on its own. A port built on glam or nalgebra will reorder and lose the last bits, nothing more. |
| `ulp` | anything through `sin cos tan atan2 pow exp log`: Euler to quaternion or matrix, axis-angle, `makeRotation*`, spherical and cylindrical, Color sRGB transfer and HSL, perspective cameras (`tan`), scene graph, `damp` | relative 1e-12, absolute floor 1e-12 | V8's libm (an fdlibm port) and Rust's are each within about 1 ulp of the true value but not identical; the following arithmetic amplifies that slightly. Integer and string results in this class (`Color.getHex`, `getHexString`, `getStyle`) should match exactly: an 8-bit rounding boundary would have to fall inside 1 ulp. |
| `cond` | `acos` / `asin` / `atan2` extraction and branchy rotation code: `angleTo`, `slerp`, `rotateTowards`, `Euler.setFrom*`, `reorder`, `Spherical.setFrom*`, `Vector4.setAxisAngleFrom*`, `lookAt`, `Object3D.transformOps` | absolute 1e-9 on `random` cases; 1e-6 on `edge` cases, or compare the rotation they produce instead of the components | `acos` near +-1 turns 1 ulp of input into about 1e-8 of output, and gimbal-lock or antiparallel inputs pick a branch on a comparison that 1 ulp can flip. The fixtures contain those inputs on purpose. |
| `f32` | `Geometry.build` | Index, groups, vertex counts, itemSize: exact. Attributes: exact after casting to f32 if the port computes in f64 and rounds once, as three does; absolute 1e-6 times the geometry's size if it computes in f32. boundingBox follows the positions; boundingSphere relative 1e-6. | three computes vertices in doubles and stores Float32. Trig-built geometries can differ by one f32 ulp when a 1-ulp f64 difference straddles an f32 rounding boundary. |
| `ray` | `Raycaster.intersect*` | Discrete fields (hit count, order, `faceIndex`, `face.a/b/c`, `materialIndex`, `index`, `object`): exact. Continuous fields: relative 1e-9, absolute floor 1e-9. For `edge` cases, exact discrete agreement is only owed by a port that mirrors `Ray.intersectTriangle`, `Ray.distanceSqToSegment` and the bounding-sphere and box early-outs literally. | Vertex data is f32 but the arithmetic is f64 and `exact`-class once the mesh's inverse world matrix is fixed. The `edge` cases put rays exactly through vertices, along edges, in the triangle's plane, and at exactly the threshold or near/far distance, where hit or miss is decided by the last bit. |

The same caveat applies to boolean and nullable results in `fixtures/math/` (`intersects*`, `contains*`, `intersect*`):
`random` cases are generically far from the boundary and must match; `edge` cases sit on it.

JavaScript semantics a port has to reproduce deliberately (fixtures exist for each):

- `Math.round` rounds halves toward +Infinity: `round(-2.5) = -2`, `round(-0.5) = -0`. Rust's `f64::round` rounds halves away from zero.
- `Math.min` / `Math.max` return NaN if either argument is NaN, and order -0 below +0. Rust's `f64::min` / `max` ignore a NaN operand and leave the zero's sign unspecified.
- three divides by a scalar as `x * ( 1 / s )` (`divideScalar`, and so `normalize`, `setLength`), which differs from `x / s` in the last bit.
- `-0` is preserved in fixtures and compared as distinct from `0` by `verify.mjs`. Whether the Rust runner should care is a policy choice; treating `-0 == 0` is reasonable everywhere except when chasing bit-exactness.
- Singular inputs are defined, not errors: `Matrix3/4.invert` of a singular matrix returns the zero matrix, `normalize` of a zero vector returns zero, `Triangle.getBarycoord` of a degenerate triangle returns `null`, dividing by zero yields `Infinity` / `NaN`.

## What verify.mjs proves, and what it does not

It parses every fixture as plain JSON, checks ids, counts and the manifest, then replays each case from
`op` + `inputs` through the op registry in a fresh process, in reverse file order, and requires `Object.is`
equality on every number. A pass shows the fixtures are deterministic, self-contained, survive the JSON
encoding, and do not depend on generator state or on each other. It shares the registry (`ops/`) with
`dump.mjs`, so it cannot catch an op that calls three incorrectly; that is covered only by reading `ops/`.

## Not covered

Anything using `Math.random` (`generateUUID`, `randInt`, `randFloat`, `randFloatSpread`, `Vector*.random`,
`randomDirection`, `Quaternion.random`), object `id` / `uuid`, `toJSON` / `fromJSON`, `fromBufferAttribute`,
`toArray` / `fromArray`, `clone` / `copy`, the deprecated `Matrix3.scale/rotate/translate`,
`Box3.setFromObject` / `expandByObject`, `Frustum.intersectsObject` / `intersectsSprite`, `Raycaster.layers`,
`Camera.reversedDepth` on camera objects (read-only there; the reversed-depth projection is covered through
`Matrix4.makePerspective` / `makeOrthographic` and `Frustum.setFromProjectionMatrix`), morph targets, skinning,
instancing, `Sprite` / `LOD` / `InstancedMesh` / `BatchedMesh` raycasts, and anything that needs a renderer.

## Fixture files

<!-- counts:begin -->
| file | cases | KiB |
|---|---:|---:|
| **math/** (19 files) | **4181** | **1214** |
| math/Vector2.json | 433 | 81 |
| math/Vector3.json | 623 | 150 |
| math/Vector4.json | 393 | 99 |
| math/Matrix3.json | 171 | 66 |
| math/Matrix4.json | 359 | 170 |
| math/Quaternion.json | 259 | 72 |
| math/Euler.json | 91 | 26 |
| math/Color.json | 295 | 62 |
| math/Box2.json | 181 | 49 |
| math/Box3.json | 255 | 85 |
| math/Sphere.json | 164 | 50 |
| math/Plane.json | 167 | 49 |
| math/Ray.json | 247 | 77 |
| math/Frustum.json | 57 | 56 |
| math/Triangle.json | 140 | 45 |
| math/Spherical.json | 40 | 12 |
| math/Cylindrical.json | 30 | 9 |
| math/Line3.json | 91 | 25 |
| math/MathUtils.json | 185 | 29 |
| **geometry/** (21 files) | **94** | **1137** |
| geometry/BoxGeometry.json | 6 | 14 |
| geometry/CapsuleGeometry.json | 4 | 25 |
| geometry/CircleGeometry.json | 5 | 7 |
| geometry/ConeGeometry.json | 4 | 20 |
| geometry/CylinderGeometry.json | 5 | 29 |
| geometry/DodecahedronGeometry.json | 3 | 203 |
| geometry/IcosahedronGeometry.json | 3 | 105 |
| geometry/OctahedronGeometry.json | 4 | 76 |
| geometry/TetrahedronGeometry.json | 4 | 42 |
| geometry/PolyhedronGeometry.json | 4 | 30 |
| geometry/PlaneGeometry.json | 4 | 2 |
| geometry/RingGeometry.json | 4 | 12 |
| geometry/SphereGeometry.json | 5 | 93 |
| geometry/TorusGeometry.json | 4 | 115 |
| geometry/TorusKnotGeometry.json | 4 | 128 |
| geometry/LatheGeometry.json | 4 | 16 |
| geometry/TubeGeometry.json | 6 | 112 |
| geometry/ShapeGeometry.json | 7 | 6 |
| geometry/ExtrudeGeometry.json | 6 | 77 |
| geometry/EdgesGeometry.json | 4 | 16 |
| geometry/WireframeGeometry.json | 4 | 8 |
| **scene/** (2 files) | **332** | **650** |
| scene/SceneGraph.json | 267 | 585 |
| scene/Object3D.json | 65 | 65 |
| **raycasting/** (5 files) | **224** | **235** |
| raycasting/Mesh.json | 126 | 118 |
| raycasting/Line.json | 31 | 27 |
| raycasting/Points.json | 24 | 26 |
| raycasting/Scene.json | 19 | 51 |
| raycasting/Raycaster.json | 24 | 13 |
| **cameras/** (3 files) | **154** | **110** |
| cameras/PerspectiveCamera.json | 45 | 37 |
| cameras/OrthographicCamera.json | 27 | 16 |
| cameras/Camera.json | 82 | 57 |
| **total** (50 files, 405 ops) | **4985** | **3345** |
<!-- counts:end -->
