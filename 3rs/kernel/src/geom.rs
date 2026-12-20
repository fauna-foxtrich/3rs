//! 3rs organ `geom`: bulk geometry processing (whole-vertex-buffer loops of BufferGeometry,
//! BufferAttribute, Box3.setFromBufferAttribute and BufferGeometryUtils).
//!
//! Every function mirrors the three.js r187 routine operation-for-operation: attribute values are
//! f32, widened to f64, combined in three's order, and rounded to f32 exactly where three stores
//! into a Float32Array. No allocation: every buffer (inputs, outputs, scratch) is handed in by
//! src/wasm/geom.js. A function that meets an input three defines only through JS out-of-bounds
//! semantics (index past the end) returns a "use the stock path" status instead of guessing.

use crate::exact::{sqrt as f64_sqrt, trunc as f64_trunc};
use crate::host::{js_cos, js_sin};

const STOCK: u32 = 1; // status: caller must run three's JS
const OK: u32 = 0;

// ---- JS number semantics -------------------------------------------------------------------

/// Math.min for two doubles: NaN if either is NaN, -0 below +0.
#[inline(always)]
fn jmin(a: f64, b: f64) -> f64 {
    if a < b {
        a
    } else if b < a {
        b
    } else if a == b {
        f64::from_bits(a.to_bits() | b.to_bits())
    } else {
        f64::NAN
    }
}

/// Math.max for two doubles: NaN if either is NaN, +0 above -0.
#[inline(always)]
fn jmax(a: f64, b: f64) -> f64 {
    if a > b {
        a
    } else if b > a {
        b
    } else if a == b {
        f64::from_bits(a.to_bits() & b.to_bits())
    } else {
        f64::NAN
    }
}

/// `1 / ( length || 1 )`: Vector3.normalize()'s scale factor.
#[inline(always)]
fn inv_len(x: f64, y: f64, z: f64) -> f64 {
    let l = f64_sqrt(x * x + y * y + z * z);
    // `l || 1`: 0 and NaN are falsy (l is never -0)
    let l = if l > 0.0 { l } else { 1.0 };
    1.0 / l
}

#[inline(always)]
unsafe fn v3(p: *const f32) -> (f64, f64, f64) {
    (*p as f64, *p.add(1) as f64, *p.add(2) as f64)
}

#[inline(always)]
unsafe fn idx_at(p: *const u8, kind: u32, i: usize) -> usize {
    if kind == 2 {
        *(p as *const u16).add(i) as usize
    } else {
        *(p as *const u32).add(i) as usize
    }
}

/// Largest index (0 for an empty list).
#[no_mangle]
pub unsafe extern "C" fn geom_index_max(p: *const u8, kind: u32, n: usize) -> u32 {
    let mut m = 0u32;
    if kind == 2 {
        let p = p as *const u16;
        for i in 0..n {
            let v = *p.add(i) as u32;
            if v > m {
                m = v;
            }
        }
    } else {
        let p = p as *const u32;
        for i in 0..n {
            let v = *p.add(i);
            if v > m {
                m = v;
            }
        }
    }
    m
}

// ---- bounds ---------------------------------------------------------------------------------

struct B3 {
    min: [f64; 3],
    max: [f64; 3],
}

/// Maps f32 bits to an i32 whose signed order is the order Math.min / Math.max use, extended to
/// NaN: -NaN < -Infinity < ... < -0 < +0 < ... < +Infinity < +NaN. Its own inverse.
#[inline(always)]
fn order_key(bits: u32) -> i32 {
    (bits ^ (((bits as i32) >> 31) as u32 >> 1)) as i32
}

const KEY_INF: i32 = 0x7F80_0000;
const KEY_NEG_INF: i32 = 0x807F_FFFFu32 as i32;

/// Box3.setFromBufferAttribute: a Math.min / Math.max fold from the empty box. The fold does not
/// depend on order (NaN is sticky, -0 sorts below +0), so it runs as an integer min / max over
/// order keys; a key beyond an infinity's means some component was NaN.
#[inline(always)]
unsafe fn box_of(p: *const f32, count: usize, stride: usize) -> B3 {
    let mut mn = [KEY_INF; 3];
    let mut mx = [KEY_NEG_INF; 3];
    let mut q = p as *const u32;
    for _ in 0..count {
        for c in 0..3 {
            let k = order_key(*q.add(c));
            if k < mn[c] {
                mn[c] = k;
            }
            if k > mx[c] {
                mx[c] = k;
            }
        }
        q = q.add(stride);
    }
    let mut b = B3 { min: [0.0; 3], max: [0.0; 3] };
    for c in 0..3 {
        if mx[c] > KEY_INF || mn[c] < KEY_NEG_INF {
            b.min[c] = f64::NAN;
            b.max[c] = f64::NAN;
        } else {
            b.min[c] = f32::from_bits(order_key(mn[c] as u32) as u32) as f64;
            b.max[c] = f32::from_bits(order_key(mx[c] as u32) as u32) as f64;
        }
    }
    b
}

#[inline(always)]
fn expand(b: &mut B3, p: [f64; 3]) {
    for c in 0..3 {
        b.min[c] = jmin(b.min[c], p[c]);
        b.max[c] = jmax(b.max[c], p[c]);
    }
}

/// computeBoundingBox (mode 0) / computeBoundingSphere (mode 1) / Box3.setFromBufferAttribute
/// (mode 0, no morphs). `morphs` is `nmorph` triples (ptr, count, stride) of u32.
/// out[0..3] = min, out[3..6] = max, and for mode 1 out[6..9] = centre, out[9] = radius.
#[no_mangle]
pub unsafe extern "C" fn geom_bounds(
    p: *const f32,
    count: usize,
    stride: usize,
    morphs: *const u32,
    nmorph: usize,
    relative: u32,
    mode: u32,
    out: *mut f64,
) {
    let mut b = box_of(p, count, stride);
    for m in 0..nmorph {
        let mp = *morphs.add(m * 3) as *const f32;
        let mb = box_of(mp, *morphs.add(m * 3 + 1) as usize, *morphs.add(m * 3 + 2) as usize);
        if relative != 0 {
            let v = [b.min[0] + mb.min[0], b.min[1] + mb.min[1], b.min[2] + mb.min[2]];
            expand(&mut b, v);
            let v = [b.max[0] + mb.max[0], b.max[1] + mb.max[1], b.max[2] + mb.max[2]];
            expand(&mut b, v);
        } else {
            expand(&mut b, mb.min);
            expand(&mut b, mb.max);
        }
    }
    for c in 0..3 {
        *out.add(c) = b.min[c];
        *out.add(3 + c) = b.max[c];
    }
    if mode == 0 {
        return;
    }

    // Box3.getCenter
    let empty = b.max[0] < b.min[0] || b.max[1] < b.min[1] || b.max[2] < b.min[2];
    let (cx, cy, cz) = if empty {
        (0.0, 0.0, 0.0)
    } else {
        ((b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5)
    };

    // maxRadiusSq = Math.max( maxRadiusSq, d ). d is a sum of squares: never negative, never -0,
    // so with the sign bit cleared its bits order like its value and any NaN sorts above
    // Infinity. An unsigned max over those bits is the same fold, NaN-sticky included.
    const ABS: u64 = 0x7FFF_FFFF_FFFF_FFFF;
    let mut r = 0u64;
    let mut q = p;
    for _ in 0..count {
        let (x, y, z) = v3(q);
        let (dx, dy, dz) = (cx - x, cy - y, cz - z);
        let d = (dx * dx + dy * dy + dz * dz).to_bits() & ABS;
        if d > r {
            r = d;
        }
        q = q.add(stride);
    }
    for m in 0..nmorph {
        let mut mp = *morphs.add(m * 3) as *const f32;
        let mc = *morphs.add(m * 3 + 1) as usize;
        let ms = *morphs.add(m * 3 + 2) as usize;
        let mut q = p;
        for _ in 0..mc {
            let (mut x, mut y, mut z) = v3(mp);
            if relative != 0 {
                let (ox, oy, oz) = v3(q);
                x += ox;
                y += oy;
                z += oz;
                q = q.add(stride);
            }
            let (dx, dy, dz) = (cx - x, cy - y, cz - z);
            let d = (dx * dx + dy * dy + dz * dz).to_bits() & ABS;
            if d > r {
                r = d;
            }
            mp = mp.add(ms);
        }
    }
    *out.add(6) = cx;
    *out.add(7) = cy;
    *out.add(8) = cz;
    *out.add(9) = if r > 0x7FF0_0000_0000_0000 { f64::NAN } else { f64_sqrt(f64::from_bits(r)) };
}

// ---- normals --------------------------------------------------------------------------------

#[inline(always)]
unsafe fn normalize_run(n: *mut f32, count: usize, stride: usize) {
    let mut q = n;
    for _ in 0..count {
        let (x, y, z) = v3(q);
        let s = inv_len(x, y, z);
        *q = (x * s) as f32;
        *q.add(1) = (y * s) as f32;
        *q.add(2) = (z * s) as f32;
        q = q.add(stride);
    }
}

/// BufferGeometry.normalizeNormals.
#[no_mangle]
pub unsafe extern "C" fn geom_normalize(n: *mut f32, count: usize, stride: usize) {
    normalize_run(n, count, stride);
}

/// BufferGeometry.computeVertexNormals. `kind`: 0 non-indexed, 2 Uint16 index, 4 Uint32 index.
/// `nor` is itemSize 3 and is zeroed here. Returns STOCK if an index is out of range.
#[no_mangle]
pub unsafe extern "C" fn geom_normals(
    pos: *const f32,
    nv: usize,
    ps: usize,
    idx: *const u8,
    ni: usize,
    kind: u32,
    nor: *mut f32,
    normalize: u32,
) -> u32 {
    if kind != 0 {
        if ni > 0 && geom_index_max(idx, kind, ni) as usize >= nv {
            return STOCK;
        }
        core::ptr::write_bytes(nor, 0, nv * 3);
        let mut i = 0;
        while i + 2 < ni {
            let a = idx_at(idx, kind, i);
            let b = idx_at(idx, kind, i + 1);
            let c = idx_at(idx, kind, i + 2);
            let (ax, ay, az) = v3(pos.add(a * ps));
            let (bx, by, bz) = v3(pos.add(b * ps));
            let (cx, cy, cz) = v3(pos.add(c * ps));
            let (cbx, cby, cbz) = (cx - bx, cy - by, cz - bz);
            let (abx, aby, abz) = (ax - bx, ay - by, az - bz);
            let nx = cby * abz - cbz * aby;
            let ny = cbz * abx - cbx * abz;
            let nz = cbx * aby - cby * abx;
            // three reads all three normals before writing any (matters when two indices coincide)
            let (na, nb, nc) = (nor.add(a * 3), nor.add(b * 3), nor.add(c * 3));
            let va = v3(na);
            let vb = v3(nb);
            let vc = v3(nc);
            *na = (va.0 + nx) as f32;
            *na.add(1) = (va.1 + ny) as f32;
            *na.add(2) = (va.2 + nz) as f32;
            *nb = (vb.0 + nx) as f32;
            *nb.add(1) = (vb.1 + ny) as f32;
            *nb.add(2) = (vb.2 + nz) as f32;
            *nc = (vc.0 + nx) as f32;
            *nc.add(1) = (vc.1 + ny) as f32;
            *nc.add(2) = (vc.2 + nz) as f32;
            i += 3;
        }
    } else {
        let mut i = 0;
        while i + 2 < nv {
            let (ax, ay, az) = v3(pos.add(i * ps));
            let (bx, by, bz) = v3(pos.add((i + 1) * ps));
            let (cx, cy, cz) = v3(pos.add((i + 2) * ps));
            let (cbx, cby, cbz) = (cx - bx, cy - by, cz - bz);
            let (abx, aby, abz) = (ax - bx, ay - by, az - bz);
            let nx = (cby * abz - cbz * aby) as f32;
            let ny = (cbz * abx - cbx * abz) as f32;
            let nz = (cbx * aby - cby * abx) as f32;
            let n = nor.add(i * 3);
            for k in 0..3 {
                *n.add(k * 3) = nx;
                *n.add(k * 3 + 1) = ny;
                *n.add(k * 3 + 2) = nz;
            }
            i += 3;
        }
    }
    if normalize != 0 {
        normalize_run(nor, nv, 3);
    }
    OK
}

// ---- attribute transforms -------------------------------------------------------------------

/// BufferAttribute.applyMatrix4 (Vector3.applyMatrix4, with its perspective divide).
#[no_mangle]
pub unsafe extern "C" fn geom_apply_m4(p: *mut f32, count: usize, stride: usize, m: *const f64) {
    let e = core::ptr::read(m as *const [f64; 16]);
    let mut q = p;
    for _ in 0..count {
        let (x, y, z) = v3(q);
        let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
        *q = ((e[0] * x + e[4] * y + e[8] * z + e[12]) * w) as f32;
        *q.add(1) = ((e[1] * x + e[5] * y + e[9] * z + e[13]) * w) as f32;
        *q.add(2) = ((e[2] * x + e[6] * y + e[10] * z + e[14]) * w) as f32;
        q = q.add(stride);
    }
}

/// BufferAttribute.applyMatrix3 for itemSize 3 (`normalize` = 0) and applyNormalMatrix (= 1).
#[no_mangle]
pub unsafe extern "C" fn geom_apply_m3(p: *mut f32, count: usize, stride: usize, m: *const f64, normalize: u32) {
    let e = core::ptr::read(m as *const [f64; 9]);
    let mut q = p;
    for _ in 0..count {
        let (x, y, z) = v3(q);
        let mut rx = e[0] * x + e[3] * y + e[6] * z;
        let mut ry = e[1] * x + e[4] * y + e[7] * z;
        let mut rz = e[2] * x + e[5] * y + e[8] * z;
        if normalize != 0 {
            let s = inv_len(rx, ry, rz);
            rx *= s;
            ry *= s;
            rz *= s;
        }
        *q = rx as f32;
        *q.add(1) = ry as f32;
        *q.add(2) = rz as f32;
        q = q.add(stride);
    }
}

/// BufferAttribute.applyMatrix3 for itemSize 2 (Vector2.applyMatrix3).
#[no_mangle]
pub unsafe extern "C" fn geom_apply_m3_v2(p: *mut f32, count: usize, m: *const f64) {
    let e = core::ptr::read(m as *const [f64; 9]);
    let mut q = p;
    for _ in 0..count {
        let (x, y) = (*q as f64, *q.add(1) as f64);
        *q = (e[0] * x + e[3] * y + e[6]) as f32;
        *q.add(1) = (e[1] * x + e[4] * y + e[7]) as f32;
        q = q.add(2);
    }
}

/// BufferAttribute.transformDirection.
#[no_mangle]
pub unsafe extern "C" fn geom_transform_dir(p: *mut f32, count: usize, stride: usize, m: *const f64) {
    let e = core::ptr::read(m as *const [f64; 16]);
    let mut q = p;
    for _ in 0..count {
        let (x, y, z) = v3(q);
        let rx = e[0] * x + e[4] * y + e[8] * z;
        let ry = e[1] * x + e[5] * y + e[9] * z;
        let rz = e[2] * x + e[6] * y + e[10] * z;
        let s = inv_len(rx, ry, rz);
        *q = (rx * s) as f32;
        *q.add(1) = (ry * s) as f32;
        *q.add(2) = (rz * s) as f32;
        q = q.add(stride);
    }
}

// ---- tangents -------------------------------------------------------------------------------

/// BufferGeometry.computeTangents. `groups` = `ngroups` pairs (start, count), validated by the
/// caller to lie inside the index with count a multiple of 3. `tan` = 6 f64 per vertex scratch
/// (tan1 xyz, tan2 xyz), `used` = 1 byte per vertex; both are zeroed here. `out` is itemSize 4.
/// Returns STOCK if an index is out of range.
#[no_mangle]
pub unsafe extern "C" fn geom_tangents(
    pos: *const f32,
    ps: usize,
    nor: *const f32,
    ns: usize,
    uv: *const f32,
    us: usize,
    nv: usize,
    idx: *const u8,
    ni: usize,
    kind: u32,
    groups: *const u32,
    ngroups: usize,
    tan: *mut f64,
    used: *mut u8,
    out: *mut f32,
) -> u32 {
    if ni > 0 && geom_index_max(idx, kind, ni) as usize >= nv {
        return STOCK;
    }
    core::ptr::write_bytes(tan, 0, nv * 6);
    core::ptr::write_bytes(used, 0, nv);

    for g in 0..ngroups {
        let start = *groups.add(g * 2) as usize;
        let end = start + *groups.add(g * 2 + 1) as usize;
        let mut j = start;
        while j < end {
            let a = idx_at(idx, kind, j);
            let b = idx_at(idx, kind, j + 1);
            let c = idx_at(idx, kind, j + 2);
            j += 3;
            *used.add(a) = 1;
            *used.add(b) = 1;
            *used.add(c) = 1;

            let (ax, ay, az) = v3(pos.add(a * ps));
            let (mut bx, mut by, mut bz) = v3(pos.add(b * ps));
            let (mut cx, mut cy, mut cz) = v3(pos.add(c * ps));
            let (uax, uay) = (*uv.add(a * us) as f64, *uv.add(a * us + 1) as f64);
            let (mut ubx, mut uby) = (*uv.add(b * us) as f64, *uv.add(b * us + 1) as f64);
            let (mut ucx, mut ucy) = (*uv.add(c * us) as f64, *uv.add(c * us + 1) as f64);

            bx -= ax;
            by -= ay;
            bz -= az;
            cx -= ax;
            cy -= ay;
            cz -= az;
            ubx -= uax;
            uby -= uay;
            ucx -= uax;
            ucy -= uay;

            let r = 1.0 / (ubx * ucy - ucx * uby);
            // ! isFinite( r )
            if !(r - r == 0.0) {
                continue;
            }

            let nuby = -uby;
            let nucx = -ucx;
            let sx = (bx * ucy + cx * nuby) * r;
            let sy = (by * ucy + cy * nuby) * r;
            let sz = (bz * ucy + cz * nuby) * r;
            let tx = (cx * ubx + bx * nucx) * r;
            let ty = (cy * ubx + by * nucx) * r;
            let tz = (cz * ubx + bz * nucx) * r;

            // sequential adds: a repeated index accumulates twice, as in three
            for v in [a, b, c] {
                let t = tan.add(v * 6);
                *t += sx;
                *t.add(1) += sy;
                *t.add(2) += sz;
                *t.add(3) += tx;
                *t.add(4) += ty;
                *t.add(5) += tz;
            }
        }
    }

    for v in 0..nv {
        if *used.add(v) == 0 {
            continue;
        }
        let (nx, ny, nz) = v3(nor.add(v * ns));
        let t = tan.add(v * 6);
        let (tx, ty, tz) = (*t, *t.add(1), *t.add(2));

        // Gram-Schmidt: tmp = t - n * dot( n, t ), normalized
        let d = nx * tx + ny * ty + nz * tz;
        let x = tx - nx * d;
        let y = ty - ny * d;
        let z = tz - nz * d;
        let s = inv_len(x, y, z);

        // handedness
        let c0 = ny * tz - nz * ty;
        let c1 = nz * tx - nx * tz;
        let c2 = nx * ty - ny * tx;
        let test = c0 * *t.add(3) + c1 * *t.add(4) + c2 * *t.add(5);
        let w: f32 = if test < 0.0 { -1.0 } else { 1.0 };

        let o = out.add(v * 4);
        *o = (x * s) as f32;
        *o.add(1) = (y * s) as f32;
        *o.add(2) = (z * s) as f32;
        *o.add(3) = w;
    }
    OK
}

// ---- gather (toNonIndexed, remapAttribute) --------------------------------------------------

/// dst[i] = src[idx[i]] for items of `item` bytes. Indices are validated by the caller
/// (geom_index_max). Typed-array element type does not matter: items move as bytes.
#[no_mangle]
pub unsafe extern "C" fn geom_gather(src: *const u8, item: usize, idx: *const u8, kind: u32, n: usize, dst: *mut u8) {
    match item {
        12 => {
            let (s, d) = (src as *const [u32; 3], dst as *mut [u32; 3]);
            for i in 0..n {
                core::ptr::write_unaligned(d.add(i), core::ptr::read_unaligned(s.add(idx_at(idx, kind, i))));
            }
        }
        8 => {
            let (s, d) = (src as *const u64, dst as *mut u64);
            for i in 0..n {
                core::ptr::write_unaligned(d.add(i), core::ptr::read_unaligned(s.add(idx_at(idx, kind, i))));
            }
        }
        16 => {
            let (s, d) = (src as *const [u64; 2], dst as *mut [u64; 2]);
            for i in 0..n {
                core::ptr::write_unaligned(d.add(i), core::ptr::read_unaligned(s.add(idx_at(idx, kind, i))));
            }
        }
        4 => {
            let (s, d) = (src as *const u32, dst as *mut u32);
            for i in 0..n {
                core::ptr::write_unaligned(d.add(i), core::ptr::read_unaligned(s.add(idx_at(idx, kind, i))));
            }
        }
        _ => {
            for i in 0..n {
                core::ptr::copy_nonoverlapping(src.add(idx_at(idx, kind, i) * item), dst.add(i * item), item);
            }
        }
    }
}

// ---- index builders (mergeGeometries, toTrianglesDrawMode) ----------------------------------

/// mergeGeometries: `buf` holds every geometry's indices back to back as u32; `table` = `ngeo`
/// pairs (count, offset). Adds each geometry's vertex offset in place, returns the largest value.
#[no_mangle]
pub unsafe extern "C" fn geom_merge_index(buf: *mut u32, table: *const u32, ngeo: usize) -> u32 {
    let mut m = 0u32;
    let mut q = buf;
    for g in 0..ngeo {
        let n = *table.add(g * 2) as usize;
        let off = *table.add(g * 2 + 1);
        for _ in 0..n {
            let v = (*q).wrapping_add(off);
            *q = v;
            if v > m {
                m = v;
            }
            q = q.add(1);
        }
    }
    m
}

/// toTrianglesDrawMode: `mode` 1 = fan, 2 = strip; `count` >= 3. Writes 3 * (count - 2) u32,
/// returns the largest index written.
#[no_mangle]
pub unsafe extern "C" fn geom_tri_mode(idx: *const u8, kind: u32, count: usize, mode: u32, out: *mut u32) -> u32 {
    let tris = count - 2;
    let mut m = 0u32;
    let mut o = out;
    if mode == 1 {
        let first = idx_at(idx, kind, 0) as u32;
        for i in 1..=tris {
            let (b, c) = (idx_at(idx, kind, i) as u32, idx_at(idx, kind, i + 1) as u32);
            *o = first;
            *o.add(1) = b;
            *o.add(2) = c;
            o = o.add(3);
            if b > m {
                m = b;
            }
            if c > m {
                m = c;
            }
        }
        if first > m {
            m = first;
        }
    } else {
        for i in 0..tris {
            let a = idx_at(idx, kind, i) as u32;
            let b = idx_at(idx, kind, i + 1) as u32;
            let c = idx_at(idx, kind, i + 2) as u32;
            if i % 2 == 0 {
                *o = a;
                *o.add(1) = b;
                *o.add(2) = c;
            } else {
                *o = c;
                *o.add(1) = b;
                *o.add(2) = a;
            }
            o = o.add(3);
            if a > m {
                m = a;
            }
            if b > m {
                m = b;
            }
            if c > m {
                m = c;
            }
        }
    }
    m
}

// ---- mergeVertices --------------------------------------------------------------------------

const MAX_COMPONENTS: usize = 64;

#[inline(always)]
unsafe fn read_num(p: *const u8, ty: u32, i: usize) -> f64 {
    match ty {
        0 => *(p as *const f32).add(i) as f64,
        1 => *(p as *const f64).add(i),
        2 => *(p as *const i8).add(i) as f64,
        3 => *p.add(i) as f64,
        4 => *(p as *const i16).add(i) as f64,
        5 => *(p as *const u16).add(i) as f64,
        6 => *(p as *const i32).add(i) as f64,
        _ => *(p as *const u32).add(i) as f64,
    }
}

/// The vertex's hash key: one u64 per component, equal exactly when three's string keys
/// (`${ Math.trunc( v * mult + add ) },`) are equal. String() prints every NaN as "NaN" and
/// -0 as "0", and is otherwise injective on doubles.
#[inline(always)]
unsafe fn vertex_key(desc: *const u32, nattr: usize, index: usize, mult: f64, add: f64, key: &mut [u64; MAX_COMPONENTS]) -> u32 {
    let mut k = 0;
    let mut h: u64 = 0x9E37_79B9_7F4A_7C15;
    for a in 0..nattr {
        let p = *desc.add(a * 3) as *const u8;
        let item = *desc.add(a * 3 + 1) as usize;
        let ty = *desc.add(a * 3 + 2);
        for c in 0..item {
            let t = f64_trunc(read_num(p, ty, index * item + c) * mult + add);
            let bits = if t != t {
                0x7FF8_0000_0000_0000
            } else if t == 0.0 {
                0
            } else {
                t.to_bits()
            };
            key[k] = bits;
            k += 1;
            h = (h ^ bits).wrapping_mul(0xFF51_AFD7_ED55_8CCD);
            h ^= h >> 32;
        }
    }
    h as u32
}

/// BufferGeometryUtils.mergeVertices, the hashing loop. `desc` = `nattr` triples (ptr, itemSize,
/// type) with at most 64 components in total; `kind` 0 = non-indexed. `table` has `cap` (a power
/// of two >= 2 * vcount) u32 slots, `hashes`, `new_idx` and `src_idx` have `vcount` u32 each.
/// Returns the number of unique vertices; new_idx[i] is vertex i's merged index and
/// src_idx[k] the source vertex of merged vertex k, in first-seen order like three.
#[no_mangle]
pub unsafe extern "C" fn geom_merge_vertices(
    desc: *const u32,
    nattr: usize,
    idx: *const u8,
    kind: u32,
    vcount: usize,
    mult: f64,
    add: f64,
    table: *mut u32,
    cap: usize,
    hashes: *mut u32,
    new_idx: *mut u32,
    src_idx: *mut u32,
) -> u32 {
    core::ptr::write_bytes(table, 0, cap);
    let mask = cap - 1;
    let mut key = [0u64; MAX_COMPONENTS];
    let mut other = [0u64; MAX_COMPONENTS];
    let mut ncomp = 0;
    for a in 0..nattr {
        ncomp += *desc.add(a * 3 + 1) as usize;
    }
    let mut next = 0u32;
    for i in 0..vcount {
        let index = if kind == 0 { i } else { idx_at(idx, kind, i) };
        let h = vertex_key(desc, nattr, index, mult, add, &mut key);
        let mut slot = h as usize & mask;
        loop {
            let e = *table.add(slot);
            if e == 0 {
                *table.add(slot) = next + 1;
                *hashes.add(next as usize) = h;
                *src_idx.add(next as usize) = index as u32;
                *new_idx.add(i) = next;
                next += 1;
                break;
            }
            let cand = (e - 1) as usize;
            if *hashes.add(cand) == h {
                vertex_key(desc, nattr, *src_idx.add(cand) as usize, mult, add, &mut other);
                let mut same = true;
                for k in 0..ncomp {
                    same &= key[k] == other[k];
                }
                if same {
                    *new_idx.add(i) = cand as u32;
                    break;
                }
            }
            slot = (slot + 1) & mask;
        }
    }
    next
}

// ---- generators -----------------------------------------------------------------------------
// The core geometry classes build their buffers by pushing doubles onto JS arrays and converting
// to Float32Array at the end. These write the same doubles, rounded once, straight into the
// buffers. Trigonometry stays in JS (V8's sin / cos are not Rust's to the last bit): where a
// generator needs it, the glue passes one-dimensional tables computed with Math.sin / Math.cos
// and the kernel does the two-dimensional fill.

#[inline(always)]
unsafe fn put_idx(p: *mut u8, kind: u32, i: usize, v: usize) {
    if kind == 2 {
        *(p as *mut u16).add(i) = v as u16;
    } else {
        *(p as *mut u32).add(i) = v as u32;
    }
}

/// The two triangles (a, b, d) (b, c, d) of each cell of a (gx + 1) x (gy + 1) vertex grid whose
/// first vertex is `base`. Returns the next free index slot.
#[inline(always)]
unsafe fn grid_indices(idx: *mut u8, kind: u32, mut k: usize, base: usize, gx: usize, gy: usize) -> usize {
    let gx1 = gx + 1;
    for iy in 0..gy {
        for ix in 0..gx {
            let a = base + ix + gx1 * iy;
            let b = base + ix + gx1 * (iy + 1);
            let c = base + (ix + 1) + gx1 * (iy + 1);
            let d = base + (ix + 1) + gx1 * iy;
            put_idx(idx, kind, k, a);
            put_idx(idx, kind, k + 1, b);
            put_idx(idx, kind, k + 2, d);
            put_idx(idx, kind, k + 3, b);
            put_idx(idx, kind, k + 4, c);
            put_idx(idx, kind, k + 5, d);
            k += 6;
        }
    }
    k
}

/// PlaneGeometry.
#[no_mangle]
pub unsafe extern "C" fn geom_gen_plane(
    width: f64,
    height: f64,
    gx: usize,
    gy: usize,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u8,
    kind: u32,
) {
    let width_half = width / 2.0;
    let height_half = height / 2.0;
    let (fgx, fgy) = (gx as f64, gy as f64);
    let segment_width = width / fgx;
    let segment_height = height / fgy;
    let (mut p, mut n, mut t) = (pos, nor, uv);
    for iy in 0..=gy {
        let y = iy as f64 * segment_height - height_half;
        let v = (1.0 - (iy as f64 / fgy)) as f32;
        let ny = (-y) as f32;
        for ix in 0..=gx {
            let x = ix as f64 * segment_width - width_half;
            *p = x as f32;
            *p.add(1) = ny;
            *p.add(2) = 0.0;
            *n = 0.0;
            *n.add(1) = 0.0;
            *n.add(2) = 1.0;
            *t = (ix as f64 / fgx) as f32;
            *t.add(1) = v;
            p = p.add(3);
            n = n.add(3);
            t = t.add(2);
        }
    }
    grid_indices(idx, kind, 0, 0, gx, gy);
}

/// One side of BoxGeometry (its buildPlane). `u`, `v`, `w` are component indices.
#[inline(always)]
unsafe fn box_side(
    u: usize,
    v: usize,
    w: usize,
    udir: f64,
    vdir: f64,
    width: f64,
    height: f64,
    depth: f64,
    gx: usize,
    gy: usize,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    base: usize,
) -> usize {
    let (fgx, fgy) = (gx as f64, gy as f64);
    let segment_width = width / fgx;
    let segment_height = height / fgy;
    let width_half = width / 2.0;
    let height_half = height / 2.0;
    let depth_half = (depth / 2.0) as f32;
    let nw: f32 = if depth > 0.0 { 1.0 } else { -1.0 };
    let mut k = base;
    for iy in 0..=gy {
        let y = iy as f64 * segment_height - height_half;
        let py = (y * vdir) as f32;
        let tv = (1.0 - (iy as f64 / fgy)) as f32;
        for ix in 0..=gx {
            let x = ix as f64 * segment_width - width_half;
            let p = pos.add(k * 3);
            *p.add(u) = (x * udir) as f32;
            *p.add(v) = py;
            *p.add(w) = depth_half;
            let n = nor.add(k * 3);
            *n.add(u) = 0.0;
            *n.add(v) = 0.0;
            *n.add(w) = nw;
            *uv.add(k * 2) = (ix as f64 / fgx) as f32;
            *uv.add(k * 2 + 1) = tv;
            k += 1;
        }
    }
    k
}

/// BoxGeometry: six sides in three's order (px, nx, py, ny, pz, nz).
#[no_mangle]
pub unsafe extern "C" fn geom_gen_box(
    width: f64,
    height: f64,
    depth: f64,
    ws: usize,
    hs: usize,
    ds: usize,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u8,
    kind: u32,
) {
    const X: usize = 0;
    const Y: usize = 1;
    const Z: usize = 2;
    let sides: [(usize, usize, usize, f64, f64, f64, f64, f64, usize, usize); 6] = [
        (Z, Y, X, -1.0, -1.0, depth, height, width, ds, hs),
        (Z, Y, X, 1.0, -1.0, depth, height, -width, ds, hs),
        (X, Z, Y, 1.0, 1.0, width, depth, height, ws, ds),
        (X, Z, Y, 1.0, -1.0, width, depth, -height, ws, ds),
        (X, Y, Z, 1.0, -1.0, width, height, depth, ws, hs),
        (X, Y, Z, -1.0, -1.0, width, height, -depth, ws, hs),
    ];
    let mut base = 0;
    let mut k = 0;
    for s in sides {
        let next = box_side(s.0, s.1, s.2, s.3, s.4, s.5, s.6, s.7, s.8, s.9, pos, nor, uv, base);
        k = grid_indices(idx, kind, k, base, s.8, s.9);
        base = next;
    }
}

/// SphereGeometry. `rows` ((hs + 1) quadruples: y, ringRadius, uOffset, 1 - v) and `cols`
/// ((ws + 1) triples: cos phi, sin phi, u) are scratch, filled here first: the trigonometry is the
/// host's (one call per row, two per column), written as three writes it. `theta_end` is three's
/// `Math.min( thetaStart + thetaLength, Math.PI )`; `top` / `bottom` say whether the first / last
/// row of cells keeps its first / second triangle.
#[no_mangle]
pub unsafe extern "C" fn geom_gen_sphere(
    radius: f64,
    phi_start: f64,
    phi_length: f64,
    theta_start: f64,
    theta_length: f64,
    theta_end: f64,
    rows: *mut f64,
    cols: *mut f64,
    ws: usize,
    hs: usize,
    top: u32,
    bottom: u32,
    pos: *mut f32,
    nor: *mut f32,
    uv: *mut f32,
    idx: *mut u8,
    kind: u32,
) {
    let (wsf, hsf) = (ws as f64, hs as f64);
    for iy in 0..=hs {
        let v = iy as f64 / hsf;
        let theta = theta_start + v * theta_length;
        let y = radius * js_cos(theta);
        let u_offset = if iy == 0 && theta_start == 0.0 {
            0.5 / wsf
        } else if iy == hs && theta_end == core::f64::consts::PI {
            -0.5 / wsf
        } else {
            0.0
        };
        let r = rows.add(iy * 4);
        *r = y;
        *r.add(1) = f64_sqrt(radius * radius - y * y);
        *r.add(2) = u_offset;
        *r.add(3) = 1.0 - v;
    }
    for ix in 0..=ws {
        let u = ix as f64 / wsf;
        let phi = phi_start + u * phi_length;
        let c = cols.add(ix * 3);
        *c = js_cos(phi);
        *c.add(1) = js_sin(phi);
        *c.add(2) = u;
    }
    let (mut p, mut n, mut t) = (pos, nor, uv);
    for iy in 0..=hs {
        let r = rows.add(iy * 4);
        let (y, ring, u_offset, v1) = (*r, *r.add(1), *r.add(2), *r.add(3) as f32);
        for ix in 0..=ws {
            let c = cols.add(ix * 3);
            let x = -ring * *c;
            let z = ring * *c.add(1);
            *p = x as f32;
            *p.add(1) = y as f32;
            *p.add(2) = z as f32;
            let s = inv_len(x, y, z);
            *n = (x * s) as f32;
            *n.add(1) = (y * s) as f32;
            *n.add(2) = (z * s) as f32;
            *t = (*c.add(2) + u_offset) as f32;
            *t.add(1) = v1;
            p = p.add(3);
            n = n.add(3);
            t = t.add(2);
        }
    }
    let ws1 = ws + 1;
    let mut k = 0;
    for iy in 0..hs {
        for ix in 0..ws {
            let a = iy * ws1 + ix + 1;
            let b = iy * ws1 + ix;
            let c = (iy + 1) * ws1 + ix;
            let d = (iy + 1) * ws1 + ix + 1;
            if iy != 0 || top != 0 {
                put_idx(idx, kind, k, a);
                put_idx(idx, kind, k + 1, b);
                put_idx(idx, kind, k + 2, d);
                k += 3;
            }
            if iy != hs - 1 || bottom != 0 {
                put_idx(idx, kind, k, b);
                put_idx(idx, kind, k + 1, c);
                put_idx(idx, kind, k + 2, d);
                k += 3;
            }
        }
    }
}
