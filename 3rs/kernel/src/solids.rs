//! 3rs organ `solids`: the shape builders (Circle, Ring, Cylinder / Cone, Lathe, Torus, TorusKnot, Capsule,
//! Polyhedron) and the two edge extractors (EdgesGeometry, WireframeGeometry). A module of its own, so that only pages
//! that import one of these classes carry it; built for size (3rs/build.sh). Glue: src/wasm/solids.js.
//!
//! Every function mirrors the three.js r187 constructor operation for operation in f64 and rounds to f32 where three
//! stores into a Float32Array. sin, cos and atan2 are the host's. Where three computes the same call again for every
//! vertex (the angle of a column, the azimuth of a vertex shared by six triangles), it is computed once here: the
//! arguments are equal bit for bit, so the results are. Buffers (inputs, outputs, scratch) all come from the glue.
//! Index lists are written as u32; `solids_index` then narrows them where three would have chosen Uint16.

use crate::exact::{floor, sqrt};
use crate::host::{js_atan2, js_cos, js_sin};
use core::f64::consts::PI;

type V3 = (f64, f64, f64);

/// Vector3.normalize(): divideScalar( length || 1 ), which multiplies by the reciprocal.
#[inline(always)]
fn normalize(v: V3) -> V3 {
    let l = sqrt(v.0 * v.0 + v.1 * v.1 + v.2 * v.2);
    let s = 1.0 / if l > 0.0 { l } else { 1.0 }; // 0 and NaN are falsy
    (v.0 * s, v.1 * s, v.2 * s)
}

#[inline(always)]
fn sub(a: V3, b: V3) -> V3 {
    (a.0 - b.0, a.1 - b.1, a.2 - b.2)
}

#[inline(always)]
fn cross(a: V3, b: V3) -> V3 {
    (a.1 * b.2 - a.2 * b.1, a.2 * b.0 - a.0 * b.2, a.0 * b.1 - a.1 * b.0)
}

/// Vector3.lerp
#[inline(always)]
fn lerp(a: V3, b: V3, t: f64) -> V3 {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t, a.2 + (b.2 - a.2) * t)
}

/// The three vertex buffers being written, in step.
struct Out {
    p: *mut f32,
    n: *mut f32,
    t: *mut f32,
}

impl Out {
    #[inline(always)]
    unsafe fn put(&mut self, p: V3, n: V3, u: f64, v: f64) {
        *self.p = p.0 as f32;
        *self.p.add(1) = p.1 as f32;
        *self.p.add(2) = p.2 as f32;
        *self.n = n.0 as f32;
        *self.n.add(1) = n.1 as f32;
        *self.n.add(2) = n.2 as f32;
        *self.t = u as f32;
        *self.t.add(1) = v as f32;
        self.p = self.p.add(3);
        self.n = self.n.add(3);
        self.t = self.t.add(2);
    }
}

struct Idx {
    p: *mut u32,
    n: usize,
}

impl Idx {
    #[inline(always)]
    unsafe fn tri(&mut self, a: usize, b: usize, c: usize) {
        let q = self.p.add(self.n);
        *q = a as u32;
        *q.add(1) = b as u32;
        *q.add(2) = c as u32;
        self.n += 3;
    }
}

/// BufferGeometry.setIndex( Array )'s choice (arrayNeedsUint32): 4 when some index is 65535 or more; else the list is
/// narrowed to u16 in place, and 2.
#[no_mangle]
pub unsafe extern "C" fn solids_index(p: *mut u32, n: usize) -> u32 {
    let mut max = 0;
    for i in 0..n {
        let v = *p.add(i);
        if v > max {
            max = v;
        }
    }
    if max >= 65535 {
        return 4;
    }
    let q = p as *mut u16;
    for i in 0..n {
        *q.add(i) = *p.add(i) as u16;
    }
    2
}

/// CircleGeometry
#[no_mangle]
pub unsafe extern "C" fn solids_circle(radius: f64, start: f64, length: f64, segments: usize, pos: *mut f32, nor: *mut f32, uv: *mut f32, idx: *mut u32) {
    let mut o = Out { p: pos, n: nor, t: uv };
    let up = (0.0, 0.0, 1.0);
    o.put((0.0, 0.0, 0.0), up, 0.5, 0.5);
    for s in 0..=segments {
        let a = start + s as f64 / segments as f64 * length;
        let x = radius * js_cos(a);
        let y = radius * js_sin(a);
        o.put((x, y, 0.0), up, (x / radius + 1.0) / 2.0, (y / radius + 1.0) / 2.0);
    }
    let mut k = Idx { p: idx, n: 0 };
    for i in 1..=segments {
        k.tri(i, i + 1, 0);
    }
}

/// RingGeometry. `cols`: ( ts + 1 ) pairs of scratch.
#[no_mangle]
pub unsafe extern "C" fn solids_ring(
    inner: f64,
    outer: f64,
    ts: usize,
    ps: usize,
    start: f64,
    length: f64,
    cols: *mut f64,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u32,
) {
    for i in 0..=ts {
        let a = start + i as f64 / ts as f64 * length;
        *cols.add(i * 2) = js_cos(a);
        *cols.add(i * 2 + 1) = js_sin(a);
    }
    let mut radius = inner;
    let step = (outer - inner) / ps as f64;
    let mut o = Out { p: pos, n: nor, t: uv };
    for _ in 0..=ps {
        for i in 0..=ts {
            let x = radius * *cols.add(i * 2);
            let y = radius * *cols.add(i * 2 + 1);
            o.put((x, y, 0.0), (0.0, 0.0, 1.0), (x / outer + 1.0) / 2.0, (y / outer + 1.0) / 2.0);
        }
        radius += step;
    }
    let mut k = Idx { p: idx, n: 0 };
    for j in 0..ps {
        for i in 0..ts {
            let a = i + j * (ts + 1);
            let (b, c, d) = (a + ts + 1, a + ts + 2, a + 1);
            k.tri(a, b, d);
            k.tri(b, c, d);
        }
    }
}

/// CylinderGeometry, both caps included unless `open`. `cols`: ( rs + 1 ) triples of scratch. Returns the number of
/// indices of the torso; each cap that is there adds rs * 3.
#[no_mangle]
pub unsafe extern "C" fn solids_cylinder(
    top: f64,
    bottom: f64,
    height: f64,
    rs: usize,
    hs: usize,
    open: u32,
    start: f64,
    length: f64,
    cols: *mut f64,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u32,
) -> usize {
    let half = height / 2.0;
    let slope = (bottom - top) / height;
    for x in 0..=rs {
        let u = x as f64 / rs as f64;
        let theta = u * length + start;
        let c = cols.add(x * 3);
        *c = js_sin(theta);
        *c.add(1) = js_cos(theta);
        *c.add(2) = u;
    }
    let mut o = Out { p: pos, n: nor, t: uv };
    for y in 0..=hs {
        let v = y as f64 / hs as f64;
        let radius = v * (bottom - top) + top;
        let py = -v * height + half;
        for x in 0..=rs {
            let c = cols.add(x * 3);
            let (s, c, u) = (*c, *c.add(1), *c.add(2));
            o.put((radius * s, py, radius * c), normalize((s, slope, c)), u, 1.0 - v);
        }
    }
    let mut k = Idx { p: idx, n: 0 };
    for x in 0..rs {
        for y in 0..hs {
            let a = y * (rs + 1) + x;
            let b = a + rs + 1;
            let (c, d) = (b + 1, a + 1);
            if top > 0.0 || y != 0 {
                k.tri(a, b, d);
            }
            if bottom > 0.0 || y != hs - 1 {
                k.tri(b, c, d);
            }
        }
    }
    let torso = k.n;
    let mut index = (rs + 1) * (hs + 1);
    for cap in 0..2 {
        let (radius, sign) = if cap == 0 { (top, 1.0) } else { (bottom, -1.0) };
        if open != 0 || !(radius > 0.0) {
            continue;
        }
        let y = half * sign;
        for _ in 0..rs {
            o.put((0.0, y, 0.0), (0.0, sign, 0.0), 0.5, 0.5);
        }
        for x in 0..=rs {
            let c = cols.add(x * 3);
            let (s, c) = (*c, *c.add(1));
            o.put((radius * s, y, radius * c), (0.0, sign, 0.0), c * 0.5 + 0.5, s * 0.5 * sign + 0.5);
        }
        for x in 0..rs {
            let (c, i) = (index + x, index + rs + x);
            if cap == 0 {
                k.tri(i, i + 1, c);
            } else {
                k.tri(i + 1, i, c);
            }
        }
        index += 2 * rs + 1;
    }
    torso
}

/// LatheGeometry. `pts`: n pairs x, y; `prof`: n pairs of scratch (the x and y of the profile's normals).
#[no_mangle]
pub unsafe extern "C" fn solids_lathe(
    pts: *const f64,
    n: usize,
    segments: usize,
    start: f64,
    length: f64,
    prof: *mut f64,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u32,
) {
    let mut prev = (0.0, 0.0, 0.0);
    for j in 0..n {
        let m = if j == n - 1 {
            normalize(prev)
        } else {
            let q = pts.add(j * 2);
            let dx = *q.add(2) - *q;
            let dy = *q.add(3) - *q.add(1);
            let cur = (dy * 1.0, -dx, dy * 0.0);
            let m = if j == 0 { cur } else { (cur.0 + prev.0, cur.1 + prev.1, cur.2 + prev.2) };
            prev = cur;
            normalize(m)
        };
        *prof.add(j * 2) = m.0;
        *prof.add(j * 2 + 1) = m.1;
    }
    let inverse = 1.0 / segments as f64;
    let mut o = Out { p: pos, n: nor, t: uv };
    for i in 0..=segments {
        let phi = start + i as f64 * inverse * length;
        let (s, c) = (js_sin(phi), js_cos(phi));
        let u = i as f64 / segments as f64;
        for j in 0..n {
            let (x, y) = (*pts.add(j * 2), *pts.add(j * 2 + 1));
            let (nx, ny) = (*prof.add(j * 2), *prof.add(j * 2 + 1));
            o.put((x * s, y, x * c), (nx * s, ny, nx * c), u, j as f64 / (n - 1) as f64);
        }
    }
    let mut k = Idx { p: idx, n: 0 };
    for i in 0..segments {
        for j in 0..n - 1 {
            let a = j + i * n;
            let b = a + n;
            k.tri(a, b, a + 1);
            k.tri(b + 1, a + 1, b);
        }
    }
}

/// TorusGeometry. `cols`: ( ts + 1 ) quintuples of scratch.
#[no_mangle]
pub unsafe extern "C" fn solids_torus(
    radius: f64,
    tube: f64,
    rs: usize,
    ts: usize,
    arc: f64,
    start: f64,
    length: f64,
    cols: *mut f64,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u32,
) {
    for i in 0..=ts {
        let t = i as f64 / ts as f64;
        let u = t * arc;
        let (c, s) = (js_cos(u), js_sin(u));
        let q = cols.add(i * 5);
        *q = c;
        *q.add(1) = s;
        *q.add(2) = radius * c; // center
        *q.add(3) = radius * s;
        *q.add(4) = t;
    }
    let mut o = Out { p: pos, n: nor, t: uv };
    for j in 0..=rs {
        let v = start + j as f64 / rs as f64 * length;
        let ring = radius + tube * js_cos(v);
        let z = tube * js_sin(v);
        for i in 0..=ts {
            let q = cols.add(i * 5);
            let p = (ring * *q, ring * *q.add(1), z);
            o.put(p, normalize(sub(p, (*q.add(2), *q.add(3), 0.0))), *q.add(4), j as f64 / rs as f64);
        }
    }
    let mut k = Idx { p: idx, n: 0 };
    for j in 1..=rs {
        for i in 1..=ts {
            let a = (ts + 1) * j + i - 1;
            let b = (ts + 1) * (j - 1) + i - 1;
            k.tri(a, b, a + 1);
            k.tri(b, b + 1, a + 1);
        }
    }
}

/// TorusKnotGeometry's calculatePositionOnCurve
#[inline(always)]
unsafe fn knot(u: f64, p: f64, q: f64, radius: f64) -> V3 {
    let (cu, su) = (js_cos(u), js_sin(u));
    let qu = q / p * u;
    let cs = js_cos(qu);
    (radius * (2.0 + cs) * 0.5 * cu, radius * (2.0 + cs) * su * 0.5, radius * js_sin(qu) * 0.5)
}

/// TorusKnotGeometry. `cols`: ( rs + 1 ) triples of scratch.
#[no_mangle]
pub unsafe extern "C" fn solids_knot(
    radius: f64,
    tube: f64,
    ts: usize,
    rs: usize,
    p: f64,
    q: f64,
    cols: *mut f64,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u32,
) {
    for j in 0..=rs {
        let v = j as f64 / rs as f64 * PI * 2.0;
        let c = cols.add(j * 3);
        *c = -tube * js_cos(v);
        *c.add(1) = tube * js_sin(v);
        *c.add(2) = j as f64 / rs as f64;
    }
    let mut o = Out { p: pos, n: nor, t: uv };
    for i in 0..=ts {
        let u = i as f64 / ts as f64 * p * PI * 2.0;
        let p1 = knot(u, p, q, radius);
        let p2 = knot(u + 0.01, p, q, radius);
        let t = sub(p2, p1);
        let b = cross(t, (p2.0 + p1.0, p2.1 + p1.1, p2.2 + p1.2));
        let n = normalize(cross(b, t));
        let b = normalize(b);
        let tu = i as f64 / ts as f64;
        for j in 0..=rs {
            let c = cols.add(j * 3);
            let (cx, cy) = (*c, *c.add(1));
            let v = (p1.0 + (cx * n.0 + cy * b.0), p1.1 + (cx * n.1 + cy * b.1), p1.2 + (cx * n.2 + cy * b.2));
            o.put(v, normalize(sub(v, p1)), tu, *c.add(2));
        }
    }
    let mut k = Idx { p: idx, n: 0 };
    for j in 1..=ts {
        for i in 1..=rs {
            let a = (rs + 1) * (j - 1) + (i - 1);
            let b = a + rs + 1;
            k.tri(a, b, a + 1);
            k.tri(b, b + 1, a + 1);
        }
    }
}

/// CapsuleGeometry; `height` and the counts already clamped as three does. `cols`: ( rs + 1 ) triples of scratch.
#[no_mangle]
pub unsafe extern "C" fn solids_capsule(
    radius: f64,
    height: f64,
    caps: usize,
    rs: usize,
    hs: usize,
    cols: *mut f64,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u32,
) {
    for ix in 0..=rs {
        let u = ix as f64 / rs as f64;
        let theta = u * PI * 2.0;
        let c = cols.add(ix * 3);
        *c = js_cos(theta);
        *c.add(1) = js_sin(theta);
        *c.add(2) = u;
    }
    let half = height / 2.0;
    let cap_arc = (PI / 2.0) * radius;
    let total = 2.0 * cap_arc + height;
    let rows = caps * 2 + hs;
    let mut o = Out { p: pos, n: nor, t: uv };
    let mut k = Idx { p: idx, n: 0 };
    for iy in 0..=rows {
        let (y, r, ny, arc);
        if iy <= caps {
            let s = iy as f64 / caps as f64;
            let a = (s * PI) / 2.0;
            let c = js_cos(a);
            y = -half - radius * c;
            r = radius * js_sin(a);
            ny = -radius * c;
            arc = s * cap_arc;
        } else if iy <= caps + hs {
            let s = (iy - caps) as f64 / hs as f64;
            y = -half + s * height;
            r = radius;
            ny = 0.0;
            arc = cap_arc + s * height;
        } else {
            let s = (iy - caps - hs) as f64 / caps as f64;
            let a = (s * PI) / 2.0;
            let sn = js_sin(a);
            y = half + radius * sn;
            r = radius * js_cos(a);
            ny = radius * sn;
            arc = cap_arc + height + s * cap_arc;
        }
        // Math.max( 0, Math.min( 1, arc / total ) ): NaN stays NaN, -0 becomes 0
        let w = arc / total;
        let v = if w > 1.0 {
            1.0
        } else if w <= 0.0 {
            0.0
        } else {
            w
        };
        let du = if iy == 0 {
            0.5 / rs as f64
        } else if iy == rows {
            -0.5 / rs as f64
        } else {
            0.0
        };
        for ix in 0..=rs {
            let c = cols.add(ix * 3);
            let (x, z) = (-r * *c, r * *c.add(1));
            o.put((x, y, z), normalize((x, ny, z)), *c.add(2) + du, v);
        }
        if iy > 0 {
            for ix in 0..rs {
                let i1 = (iy - 1) * (rs + 1) + ix;
                let i3 = i1 + rs + 1;
                k.tri(i1, i1 + 1, i3);
                k.tri(i1 + 1, i3 + 1, i3);
            }
        }
    }
}

// ---- PolyhedronGeometry ----------------------------------------------------------------------------------------

/// A vertex of the subdivided face, after applyRadius, with the uv generateUVs gives it (v as 1 - v).
#[derive(Clone, Copy)]
#[repr(C)]
struct Pv {
    p: V3,
    u: f64,
    v: f64,
}

#[inline(always)]
unsafe fn azimuth(x: f64, z: f64) -> f64 {
    js_atan2(z, -x)
}

#[inline(always)]
unsafe fn pv(p: V3, radius: f64) -> Pv {
    let n = normalize(p);
    let p = (n.0 * radius, n.1 * radius, n.2 * radius);
    let u = azimuth(p.0, p.2) / 2.0 / PI + 0.5;
    let v = js_atan2(-p.1, sqrt(p.0 * p.0 + p.2 * p.2)) / PI + 0.5;
    Pv { p, u, v: 1.0 - v }
}

/// One triangle: correctUVs and correctSeam, then out.
#[inline(always)]
unsafe fn face(t: [&Pv; 3], pos: &mut *mut f32, uv: &mut *mut f32) {
    let s = 1.0 / 3.0; // the centroid's divideScalar( 3 )
    let azi = azimuth((t[0].p.0 + t[1].p.0 + t[2].p.0) * s, (t[0].p.2 + t[1].p.2 + t[2].p.2) * s);
    let mut u = [t[0].u, t[1].u, t[2].u];
    for i in 0..3 {
        if azi < 0.0 && u[i] == 1.0 {
            u[i] = 0.0; // uv.x - 1
        }
        if t[i].p.0 == 0.0 && t[i].p.2 == 0.0 {
            u[i] = azi / 2.0 / PI + 0.5;
        }
    }
    // Math.max and Math.min are NaN with a NaN among them, and then neither comparison holds
    let nan = u[0] != u[0] || u[1] != u[1] || u[2] != u[2];
    if !nan && (u[0] > 0.9 || u[1] > 0.9 || u[2] > 0.9) && (u[0] < 0.1 || u[1] < 0.1 || u[2] < 0.1) {
        for x in u.iter_mut() {
            if *x < 0.2 {
                *x += 1.0;
            }
        }
    }
    for i in 0..3 {
        let q = *pos;
        *q = t[i].p.0 as f32;
        *q.add(1) = t[i].p.1 as f32;
        *q.add(2) = t[i].p.2 as f32;
        *pos = q.add(3);
        let w = *uv;
        *w = u[i] as f32;
        *w.add(1) = t[i].v as f32;
        *uv = w.add(2);
    }
}

/// PolyhedronGeometry's position (its normal starts as the same numbers) and uv. `indices` are all in range.
/// `rows`: 2 * ( detail + 2 ) Pv (40 bytes each) of scratch.
#[no_mangle]
pub unsafe extern "C" fn solids_polyhedron(vertices: *const f64, indices: *const u32, ni: usize, radius: f64, detail: usize, rows: *mut u8, pos: *mut f32, uv: *mut f32) {
    let (mut pos, mut uv) = (pos, uv);
    let cols = detail + 1;
    let corner = |i: usize| {
        let q = vertices.add(*indices.add(i) as usize * 3);
        (*q, *q.add(1), *q.add(2))
    };
    // row i of the face's grid: from a to c and from b to c by i / cols, then across
    let row = |a: V3, b: V3, c: V3, i: usize, out: *mut Pv| {
        let t = i as f64 / cols as f64;
        let (aj, bj) = (lerp(a, c, t), lerp(b, c, t));
        let n = cols - i;
        for j in 0..=n {
            *out.add(j) = pv(if n == 0 { aj } else { lerp(aj, bj, j as f64 / n as f64) }, radius);
        }
    };
    let mut f = 0;
    while f < ni {
        let (a, b, c) = (corner(f), corner(f + 1), corner(f + 2));
        let mut r0 = rows as *mut Pv;
        let mut r1 = r0.add(cols + 1);
        row(a, b, c, 0, r0);
        for i in 0..cols {
            row(a, b, c, i + 1, r1);
            for j in 0..2 * (cols - i) - 1 {
                let k = j / 2;
                if j % 2 == 0 {
                    face([&*r0.add(k + 1), &*r1.add(k), &*r0.add(k)], &mut pos, &mut uv);
                } else {
                    face([&*r0.add(k + 1), &*r1.add(k + 1), &*r1.add(k)], &mut pos, &mut uv);
                }
            }
            core::mem::swap(&mut r0, &mut r1);
        }
        f += 3;
    }
}

// ---- EdgesGeometry, WireframeGeometry --------------------------------------------------------------------------

/// Math.round
#[inline(always)]
fn round(x: f64) -> f64 {
    let f = floor(x);
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// The bits of a number up to what its decimal string tells apart: one zero, one NaN.
#[inline(always)]
fn bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x != x {
        0x7ff8_0000_0000_0000
    } else {
        x.to_bits()
    }
}

#[inline(always)]
fn mix(h: u64) -> u64 {
    let h = (h ^ (h >> 32)).wrapping_mul(0xd6e8_feb8_6659_fd93);
    h ^ (h >> 32)
}

/// Everything both extractors share. Three names a vertex by a string of its coordinates (rounded to 4 digits, or
/// not); here its name is the number (from 1) of the first vertex met with equal coordinates.
struct Mesh {
    pos: *const f32,
    stride: usize,
    count: usize,
    idx: *const u8,
    kind: u32, // 0 (no index), 2, 4
    rounded: bool,
    names: *mut u32, // per vertex; 0: not met yet
    table: *mut u32, // open addressing
    mask: usize,
}

impl Mesh {
    #[inline(always)]
    unsafe fn index(&self, i: usize) -> usize {
        match self.kind {
            0 => i,
            2 => *(self.idx as *const u16).add(i) as usize,
            _ => *(self.idx as *const u32).add(i) as usize,
        }
    }
    #[inline(always)]
    unsafe fn at(&self, i: usize) -> V3 {
        let q = self.pos.add(i * self.stride);
        (*q as f64, *q.add(1) as f64, *q.add(2) as f64)
    }
    #[inline(always)]
    unsafe fn key(&self, i: usize) -> [u64; 3] {
        let v = self.at(i);
        if self.rounded {
            [bits(round(v.0 * 10000.0)), bits(round(v.1 * 10000.0)), bits(round(v.2 * 10000.0))]
        } else {
            [bits(v.0), bits(v.1), bits(v.2)]
        }
    }
    #[inline(always)]
    unsafe fn name(&self, i: usize) -> u32 {
        let known = *self.names.add(i);
        if known != 0 {
            return known;
        }
        let k = self.key(i);
        let mut h = mix(mix(mix(k[0]).wrapping_add(k[1])).wrapping_add(k[2])) as usize;
        loop {
            h &= self.mask;
            let e = *self.table.add(h);
            if e == 0 {
                *self.table.add(h) = i as u32 + 1;
                *self.names.add(i) = i as u32 + 1;
                return i as u32 + 1;
            }
            if self.key(e as usize - 1) == k {
                *self.names.add(i) = e;
                return e;
            }
            h += 1;
        }
    }
}

/// Finds the directed edge a -> b in `table` (entry number + 1): Ok( entry ), or Err( the free cell where it goes ).
#[inline(always)]
unsafe fn find(table: *const u32, mask: usize, entries: *const u32, width: usize, a: u32, b: u32) -> Result<usize, usize> {
    let mut h = mix(((a as u64) << 32) | b as u64) as usize;
    loop {
        h &= mask;
        let e = *table.add(h);
        if e == 0 {
            return Err(h);
        }
        let q = entries.add((e as usize - 1) * width);
        if *q == a && *q.add(1) == b {
            return Ok(e as usize - 1);
        }
        h += 1;
    }
}

const STOCK: i32 = -1;

/// EdgesGeometry: fills `out` with the vertex pairs of the edges, in three's order, and returns their number; STOCK if
/// an index points past the positions. `n` corners (a multiple of 3).
/// Scratch: names, one u32 per vertex, zeroed; vtable, vmask + 1 u32, zeroed; etable, emask + 1 u32, zeroed;
/// entries, n * 3 u32; normals, n f64.
#[no_mangle]
pub unsafe extern "C" fn solids_edges(
    pos: *const f32,
    stride: usize,
    count: usize,
    idx: *const u8,
    kind: u32,
    n: usize,
    threshold: f64,
    names: *mut u32,
    vtable: *mut u32,
    vmask: usize,
    etable: *mut u32,
    emask: usize,
    entries: *mut u32,
    normals: *mut f64,
    out: *mut u32,
) -> i32 {
    const MATCHED: u32 = u32::MAX;
    let m = Mesh { pos, stride, count, idx, kind, rounded: true, names, table: vtable, mask: vmask };
    let mut ne = 0; // entries of three's edgeData Map, in insertion order: name, name, corner (MATCHED once null)
    let mut k = 0;
    let mut i = 0;
    while i < n {
        let v = [m.index(i), m.index(i + 1), m.index(i + 2)];
        if v[0] >= m.count || v[1] >= m.count || v[2] >= m.count {
            return STOCK;
        }
        let h = [m.name(v[0]), m.name(v[1]), m.name(v[2])];
        if h[0] == h[1] || h[1] == h[2] || h[2] == h[0] {
            i += 3;
            continue;
        }
        // Triangle.getNormal
        let (a, b, c) = (m.at(v[0]), m.at(v[1]), m.at(v[2]));
        let w = cross(sub(c, b), sub(a, b));
        let l = w.0 * w.0 + w.1 * w.1 + w.2 * w.2;
        let w = if l > 0.0 {
            let s = 1.0 / sqrt(l);
            (w.0 * s, w.1 * s, w.2 * s)
        } else {
            (0.0, 0.0, 0.0)
        };
        let nq = normals.add(i);
        *nq = w.0;
        *nq.add(1) = w.1;
        *nq.add(2) = w.2;
        for j in 0..3 {
            let jn = (j + 1) % 3;
            if let Ok(e) = find(etable, emask, entries, 3, h[jn], h[j]) {
                let q = entries.add(e * 3 + 2);
                if *q != MATCHED {
                    let s = normals.add(*q as usize / 3 * 3);
                    if w.0 * *s + w.1 * *s.add(1) + w.2 * *s.add(2) <= threshold {
                        *out.add(k) = v[j] as u32;
                        *out.add(k + 1) = v[jn] as u32;
                        k += 2;
                    }
                    *q = MATCHED;
                    continue;
                }
            }
            if let Err(cell) = find(etable, emask, entries, 3, h[j], h[jn]) {
                let q = entries.add(ne * 3);
                *q = h[j];
                *q.add(1) = h[jn];
                *q.add(2) = (i + j) as u32;
                ne += 1;
                *etable.add(cell) = ne as u32;
            }
        }
        i += 3;
    }
    for e in 0..ne {
        let c = *entries.add(e * 3 + 2);
        if c != MATCHED {
            let c = c as usize;
            *out.add(k) = m.index(c) as u32;
            *out.add(k + 1) = m.index(c / 3 * 3 + (c + 1) % 3) as u32;
            k += 2;
        }
    }
    (k / 2) as i32
}

/// WireframeGeometry: as solids_edges, for the corners of `ng` groups (pairs of first corner, number of corners, the
/// latter rounded up to a multiple of 3; all inside the index). Scratch: entries, 2 u32 per corner; the rest as above.
#[no_mangle]
pub unsafe extern "C" fn solids_wireframe(
    pos: *const f32,
    stride: usize,
    count: usize,
    idx: *const u8,
    kind: u32,
    groups: *const u32,
    ng: usize,
    names: *mut u32,
    vtable: *mut u32,
    vmask: usize,
    etable: *mut u32,
    emask: usize,
    entries: *mut u32,
    out: *mut u32,
) -> i32 {
    let m = Mesh { pos, stride, count, idx, kind, rounded: false, names, table: vtable, mask: vmask };
    let mut ne = 0;
    for g in 0..ng {
        let mut i = *groups.add(g * 2) as usize;
        let end = i + *groups.add(g * 2 + 1) as usize;
        while i < end {
            let v = [m.index(i), m.index(i + 1), m.index(i + 2)];
            if v[0] >= m.count || v[1] >= m.count || v[2] >= m.count {
                return STOCK;
            }
            let h = [m.name(v[0]), m.name(v[1]), m.name(v[2])];
            for j in 0..3 {
                let jn = (j + 1) % 3;
                // three's Set holds both directions of every edge
                let (a, b) = if h[j] < h[jn] { (h[j], h[jn]) } else { (h[jn], h[j]) };
                if let Err(cell) = find(etable, emask, entries, 2, a, b) {
                    *entries.add(ne * 2) = a;
                    *entries.add(ne * 2 + 1) = b;
                    *out.add(ne * 2) = v[j] as u32;
                    *out.add(ne * 2 + 1) = v[jn] as u32;
                    ne += 1;
                    *etable.add(cell) = ne as u32;
                }
            }
            i += 3;
        }
    }
    ne as i32
}

/// The positions of `n` vertices in a row: the edge extractors' output buffer.
#[no_mangle]
pub unsafe extern "C" fn solids_gather(pos: *const f32, stride: usize, list: *const u32, n: usize, out: *mut f32) {
    for i in 0..n {
        let q = pos.add(*list.add(i) as usize * stride);
        let o = out.add(i * 3);
        *o = *q;
        *o.add(1) = *q.add(1);
        *o.add(2) = *q.add(2);
    }
}
