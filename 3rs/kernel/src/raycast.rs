//! 3rs organ: raycast. The triangle stage of `Mesh.raycast`.
//!
//! JS copies a geometry's index + position data into linear memory once, `raycast_build` puts a
//! BVH over the triangles stock would iterate, and `raycast_query` returns, for one local-space
//! ray, the ordinals (position in stock's iteration order) of the triangles whose
//! `Ray.intersectTriangle` succeeds. JS then runs stock's own per-hit code on exactly those.
//!
//! The per-triangle test below is three r187's `Ray.intersectTriangle` (watertight, Woop et al.)
//! operation for operation, so the decision is bit-identical. The BVH only decides which
//! triangles get tested; it is conservative by a padding argued in `3rs/reports/raycast.md`.
//!
//! No allocator: every buffer is handed in by `src/wasm/raycast.js`.

#[repr(C)]
pub struct Geom {
    idx: *const u32,     // 0: non-indexed
    pos: *const f32,     // xyz, dense
    n_verts: u32,        // vertices readable in pos
    ranges: *const u32,  // n_ranges * (start_j, tri_count, ordinal_base)
    n_ranges: u32,
    prims: *mut u32,     // [n_bvh ordinals in BVH leaf order][n_thin ordinals]
    n_bvh: u32,          // out
    n_thin: u32,         // out
    nodes: *mut Node,
    n_nodes: u32,        // out
    _pad: [u32; 2],
    max_abs: f64,        // out: largest |coordinate| of any kept triangle
    w_min: f64,          // out: smallest width of any triangle in the BVH (inf if none)
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Node {
    mn: [f32; 3],
    a: u32, // leaf: first prim; inner: left child (right = a + 1)
    mx: [f32; 3],
    b: u32, // leaf: prim count (> 0); inner: 0
}

/// Build scratch, one per triangle. Bounds are held as order-preserving integer keys of the f32
/// values (`key`), so that the millions of min/max updates in the build are integer selects
/// (conditional moves) rather than float selects, which V8 compiles to unpredictable branches.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Item {
    mn: [i32; 3],
    mx: [i32; 3],
    id: u32,
}

/// Monotonic map f32 -> i32 (also its own inverse on the bits): a < b implies key(a) <= key(b),
/// with equality only for -0 and +0 swapped into adjacent keys.
#[inline(always)]
fn key(x: f32) -> i32 {
    let b = x.to_bits() as i32;
    b ^ ((b >> 31) & 0x7fff_ffff)
}

#[inline(always)]
fn unkey(k: i32) -> f32 {
    f32::from_bits((k ^ ((k >> 31) & 0x7fff_ffff)) as u32)
}

#[inline(always)]
fn unkey3(k: &[i32; 3]) -> [f32; 3] {
    [unkey(k[0]), unkey(k[1]), unkey(k[2])]
}

const KEY_EMPTY_MN: [i32; 3] = [0x7f80_0000; 3]; // key(+inf)
const KEY_EMPTY_MX: [i32; 3] = [-0x7f80_0001; 3]; // key(-inf)

#[inline(always)]
fn kgrow(mn: &mut [i32; 3], mx: &mut [i32; 3], omn: &[i32; 3], omx: &[i32; 3]) {
    for k in 0..3 {
        mn[k] = if omn[k] < mn[k] { omn[k] } else { mn[k] };
        mx[k] = if omx[k] > mx[k] { omx[k] } else { mx[k] };
    }
}

#[inline(always)]
fn karea(mn: &[i32; 3], mx: &[i32; 3]) -> f64 {
    area(&unkey3(mn), &unkey3(mx))
}

const LEAF_MIN: u32 = 4; // never split a node this small
const LEAF_MAX: u32 = 8; // always split a node larger than this
const TRAVERSAL_COST: f64 = 2.0; // SAH: one box test, in triangle tests
const NB: usize = 16;
const SAH_MAX_DEPTH: u32 = 40;
const STACK: usize = 128;

/// A triangle narrower than THIN * (largest |coordinate|) is kept out of the BVH and tested on
/// every ray: for such a sliver stock's verdict can be rounding noise at any distance along its
/// long axis, which no bounding box can anticipate.
const THIN: f64 = 9.313225746154785e-10; // 2^-30
/// Boxes are widened by PAD * (|origin|_inf + max_abs) before the slab test.
const PAD: f64 = 9.094947017729282e-13; // 2^-40

#[inline(always)]
unsafe fn range_of(g: &Geom, ordinal: u32) -> usize {
    let n = g.n_ranges as usize;
    if n == 1 {
        return 0;
    }
    // last range whose ordinal_base <= ordinal
    let (mut lo, mut hi) = (0usize, n);
    while hi - lo > 1 {
        let mid = (lo + hi) >> 1;
        if *g.ranges.add(mid * 3 + 2) <= ordinal {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

#[inline(always)]
unsafe fn tri_of(g: &Geom, ordinal: u32) -> (usize, [u32; 3]) {
    let r = range_of(g, ordinal);
    let rp = g.ranges.add(r * 3);
    let j = (*rp + 3 * (ordinal - *rp.add(2))) as usize;
    if g.idx.is_null() {
        (r, [j as u32, j as u32 + 1, j as u32 + 2])
    } else {
        (r, [*g.idx.add(j), *g.idx.add(j + 1), *g.idx.add(j + 2)])
    }
}

#[inline(always)]
unsafe fn vert(g: &Geom, i: u32) -> [f32; 3] {
    let p = g.pos.add(i as usize * 3);
    [*p, *p.add(1), *p.add(2)]
}

#[inline(always)]
fn area(mn: &[f32; 3], mx: &[f32; 3]) -> f64 {
    let dx = mx[0] as f64 - mn[0] as f64;
    let dy = mx[1] as f64 - mn[1] as f64;
    let dz = mx[2] as f64 - mn[2] as f64;
    dx * dy + dy * dz + dz * dx
}

#[inline(always)]
fn grow(mn: &mut [f32; 3], mx: &mut [f32; 3], omn: &[f32; 3], omx: &[f32; 3]) {
    for k in 0..3 {
        if omn[k] < mn[k] {
            mn[k] = omn[k];
        }
        if omx[k] > mx[k] {
            mx[k] = omx[k];
        }
    }
}

#[derive(Clone, Copy)]
struct Work {
    node: u32,
    start: u32,
    count: u32,
    depth: u32,
}

/// Returns the node count (>= 0), or -1: a triangle reads a vertex outside the position data,
/// -2: a triangle has a non-finite coordinate. Either way JS leaves the geometry on the stock path.
/// `items` is scratch for one Item per triangle.
#[no_mangle]
pub unsafe extern "C" fn raycast_build(gp: *mut Geom, items: *mut Item) -> i32 {
    let g = &mut *gp;

    // pass 1: bounds of every triangle stock would test, in stock's order
    let mut m = 0usize;
    let mut max_abs = 0.0f64;
    for r in 0..g.n_ranges as usize {
        let rp = g.ranges.add(r * 3);
        let (start, count, base) = (*rp as usize, *rp.add(1), *rp.add(2));
        for t in 0..count {
            let j = start + 3 * t as usize;
            let tri = if g.idx.is_null() {
                [j as u32, j as u32 + 1, j as u32 + 2]
            } else {
                [*g.idx.add(j), *g.idx.add(j + 1), *g.idx.add(j + 2)]
            };
            if tri[0] >= g.n_verts || tri[1] >= g.n_verts || tri[2] >= g.n_verts {
                return -1;
            }
            let (a, b, c) = (vert(g, tri[0]), vert(g, tri[1]), vert(g, tri[2]));
            let mut mn = a;
            let mut mx = a;
            grow(&mut mn, &mut mx, &b, &b);
            grow(&mut mn, &mut mx, &c, &c);
            for k in 0..3 {
                // NaN fails both comparisons in grow() only if it is not first; test all nine
                if !(a[k].is_finite() && b[k].is_finite() && c[k].is_finite()) {
                    return -2;
                }
            }
            // Two coincident vertices: intersectTriangle gives one edge function exactly 0 and
            // the other two exactly opposite, so it returns null for every ray. Drop it.
            let eq = |p: &[f32; 3], q: &[f32; 3]| p[0] == q[0] && p[1] == q[1] && p[2] == q[2];
            if eq(&a, &b) || eq(&b, &c) || eq(&a, &c) {
                continue;
            }
            for k in 0..3 {
                let lo = (mn[k] as f64).abs();
                let hi = (mx[k] as f64).abs();
                if lo > max_abs {
                    max_abs = lo;
                }
                if hi > max_abs {
                    max_abs = hi;
                }
            }
            *items.add(m) = Item { mn: [key(mn[0]), key(mn[1]), key(mn[2])], mx: [key(mx[0]), key(mx[1]), key(mx[2])], id: base + t };
            m += 1;
        }
    }
    g.max_abs = max_abs;

    // pass 2: slivers go to the always-tested tail
    let thr = THIN * max_abs;
    let mut w_min = f64::INFINITY;
    let mut nb = m;
    let mut i = 0usize;
    while i < nb {
        let (_, tri) = tri_of(g, (*items.add(i)).id);
        let (a, b, c) = (vert(g, tri[0]), vert(g, tri[1]), vert(g, tri[2]));
        let d = |p: &[f32; 3], q: &[f32; 3]| [p[0] as f64 - q[0] as f64, p[1] as f64 - q[1] as f64, p[2] as f64 - q[2] as f64];
        let (e0, e1, e2) = (d(&b, &a), d(&c, &a), d(&c, &b));
        let l2 = |v: &[f64; 3]| v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
        let n = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]];
        let mut longest = l2(&e0);
        if l2(&e1) > longest {
            longest = l2(&e1);
        }
        if l2(&e2) > longest {
            longest = l2(&e2);
        }
        let w = l2(&n) / longest; // (twice the area over the longest edge)^2; no sqrt in core
        if !(w > thr * thr) {
            nb -= 1;
            let tmp = *items.add(i);
            *items.add(i) = *items.add(nb);
            *items.add(nb) = tmp;
        } else {
            if w < w_min {
                w_min = w;
            }
            i += 1;
        }
    }
    g.w_min = crate::exact::sqrt(w_min);
    g.n_bvh = nb as u32;
    g.n_thin = (m - nb) as u32;

    let n_nodes = if nb > 0 { build_tree(g.nodes, items, nb as u32) } else { 0 };
    g.n_nodes = n_nodes;

    for k in 0..m {
        *g.prims.add(k) = (*items.add(k)).id;
    }
    // each leaf's ordinals ascending, so a leaf is walked in memory order
    for k in 0..n_nodes as usize {
        let nd = &*g.nodes.add(k);
        if nd.b > 0 {
            core::slice::from_raw_parts_mut(g.prims.add(nd.a as usize), nd.b as usize).sort_unstable();
        }
    }
    n_nodes as i32
}

unsafe fn build_tree(nodes: *mut Node, items: *mut Item, n: u32) -> u32 {
    let mut stack = [Work { node: 0, start: 0, count: 0, depth: 0 }; STACK];
    let mut sp = 1usize;
    stack[0] = Work { node: 0, start: 0, count: n, depth: 0 };
    let mut n_nodes = 1u32;

    while sp > 0 {
        sp -= 1;
        let w = stack[sp];
        let its = core::slice::from_raw_parts_mut(items.add(w.start as usize), w.count as usize);

        // bounds of the node, and of its triangles' centroids (as 2 * centroid, in f32)
        let (mut mn, mut mx) = (KEY_EMPTY_MN, KEY_EMPTY_MX);
        let (mut kcmn, mut kcmx) = (KEY_EMPTY_MN, KEY_EMPTY_MX);
        for it in its.iter() {
            kgrow(&mut mn, &mut mx, &it.mn, &it.mx);
            let c = [key(unkey(it.mn[0]) + unkey(it.mx[0])), key(unkey(it.mn[1]) + unkey(it.mx[1])), key(unkey(it.mn[2]) + unkey(it.mx[2]))];
            kgrow(&mut kcmn, &mut kcmx, &c, &c);
        }
        let node = &mut *nodes.add(w.node as usize);
        node.mn = unkey3(&mn);
        node.mx = unkey3(&mx);
        let (cmn, cmx) = (unkey3(&kcmn), unkey3(&kcmx));

        let mut mid = 0usize; // 0: make a leaf
        if w.count > LEAF_MIN {
            if w.depth < SAH_MAX_DEPTH {
                // binned SAH on all three axes, one pass over the items
                let nb = if (w.count as usize) < NB { w.count as usize } else { NB };
                let mut scale = [0.0f32; 3];
                for axis in 0..3 {
                    let ext = cmx[axis] - cmn[axis];
                    if ext > 0.0 && ext < f32::INFINITY {
                        scale[axis] = nb as f32 / ext;
                    }
                }
                let mut bmn = [[KEY_EMPTY_MN; NB]; 3];
                let mut bmx = [[KEY_EMPTY_MX; NB]; 3];
                let mut bn = [[0u32; NB]; 3];
                for it in its.iter() {
                    for axis in 0..3 {
                        let c = unkey(it.mn[axis]) + unkey(it.mx[axis]);
                        let mut b = ((c - cmn[axis]) * scale[axis]) as usize;
                        b = if b > nb - 1 { nb - 1 } else { b };
                        bn[axis][b] += 1;
                        kgrow(&mut bmn[axis][b], &mut bmx[axis][b], &it.mn, &it.mx);
                    }
                }
                let parent_area = karea(&mn, &mx);
                let mut best = f64::INFINITY;
                let (mut best_axis, mut best_split) = (0usize, 0usize);
                for axis in 0..3 {
                    if !(scale[axis] > 0.0) {
                        continue;
                    }
                    let (bmn, bmx, bn) = (&bmn[axis], &bmx[axis], &bn[axis]);
                    let mut right = [0.0f64; NB];
                    let (mut rmn, mut rmx, mut rn) = (KEY_EMPTY_MN, KEY_EMPTY_MX, 0u32);
                    for b in (1..nb).rev() {
                        if bn[b] > 0 {
                            kgrow(&mut rmn, &mut rmx, &bmn[b], &bmx[b]);
                            rn += bn[b];
                        }
                        right[b] = if rn > 0 { karea(&rmn, &rmx) * rn as f64 } else { f64::INFINITY };
                    }
                    let (mut lmn, mut lmx, mut ln) = (KEY_EMPTY_MN, KEY_EMPTY_MX, 0u32);
                    for b in 0..nb - 1 {
                        if bn[b] > 0 {
                            kgrow(&mut lmn, &mut lmx, &bmn[b], &bmx[b]);
                            ln += bn[b];
                        }
                        if ln == 0 {
                            continue;
                        }
                        let cost = karea(&lmn, &lmx) * ln as f64 + right[b + 1];
                        if cost < best {
                            best = cost;
                            best_axis = axis;
                            best_split = b + 1;
                        }
                    }
                }
                let leaf_ok = w.count <= LEAF_MAX;
                if best < f64::INFINITY && !(leaf_ok && best + TRAVERSAL_COST * parent_area >= parent_area * w.count as f64) {
                    // partition: bin < best_split goes left (same bin function as above)
                    let (mut i, mut j) = (0usize, its.len());
                    while i < j {
                        let c = unkey(its[i].mn[best_axis]) + unkey(its[i].mx[best_axis]);
                        let mut b = ((c - cmn[best_axis]) * scale[best_axis]) as usize;
                        b = if b > nb - 1 { nb - 1 } else { b };
                        if b < best_split {
                            i += 1;
                        } else {
                            j -= 1;
                            its.swap(i, j);
                        }
                    }
                    mid = i;
                    if mid == its.len() {
                        mid = 0;
                    }
                }
            }
            if mid == 0 && w.count > LEAF_MAX {
                mid = its.len() / 2; // coincident centroids, or too deep: halve by position
            }
        }

        if mid == 0 {
            node.a = w.start;
            node.b = w.count;
        } else {
            let left = n_nodes;
            n_nodes += 2;
            node.a = left;
            node.b = 0;
            stack[sp] = Work { node: left + 1, start: w.start + mid as u32, count: w.count - mid as u32, depth: w.depth + 1 };
            stack[sp + 1] = Work { node: left, start: w.start, count: mid as u32, depth: w.depth + 1 };
            sp += 2;
        }
    }
    n_nodes
}

/// The ray, with everything `Ray.intersectTriangle` derives from it alone hoisted out of the
/// per-triangle code. Hoisting selects and reuses values; it performs no different arithmetic.
struct RayK {
    o: [f64; 3],
    kx: usize,
    ky: usize,
    kz: usize,
    sx: f64,
    sy: f64,
    sz: f64,
}

#[inline(always)]
fn ray_k(o: [f64; 3], d: [f64; 3]) -> Option<RayK> {
    let (dx, dy, dz) = (d[0], d[1], d[2]);
    let (adx, ady, adz) = (dx.abs(), dy.abs(), dz.abs());
    let (kx, ky, kz);
    if adx >= ady && adx >= adz {
        kz = 0;
        if dx >= 0.0 {
            kx = 1;
            ky = 2;
        } else {
            kx = 2;
            ky = 1;
        }
    } else if ady >= adz {
        kz = 1;
        if dy >= 0.0 {
            kx = 2;
            ky = 0;
        } else {
            kx = 0;
            ky = 2;
        }
    } else {
        kz = 2;
        if dz >= 0.0 {
            kx = 0;
            ky = 1;
        } else {
            kx = 1;
            ky = 0;
        }
    }
    let (dkx, dky, dkz) = (d[kx], d[ky], d[kz]);
    if dkz == 0.0 {
        return None;
    }
    Some(RayK { o, kx, ky, kz, sx: dkx / dkz, sy: dky / dkz, sz: 1.0 / dkz })
}

/// `Ray.intersectTriangle( a, b, c, cull ) !== null`
#[inline(always)]
fn hit(r: &RayK, a: &[f32; 3], b: &[f32; 3], c: &[f32; 3], cull: bool) -> bool {
    let (kx, ky, kz) = (r.kx, r.ky, r.kz);
    let (akx, aky, akz) = (a[kx] as f64 - r.o[kx], a[ky] as f64 - r.o[ky], a[kz] as f64 - r.o[kz]);
    let (bkx, bky, bkz) = (b[kx] as f64 - r.o[kx], b[ky] as f64 - r.o[ky], b[kz] as f64 - r.o[kz]);
    let (ckx, cky, ckz) = (c[kx] as f64 - r.o[kx], c[ky] as f64 - r.o[ky], c[kz] as f64 - r.o[kz]);

    let (ax, ay) = (akx - r.sx * akz, aky - r.sy * akz);
    let (bx, by) = (bkx - r.sx * bkz, bky - r.sy * bkz);
    let (cx, cy) = (ckx - r.sx * ckz, cky - r.sy * ckz);

    let u = cx * by - cy * bx;
    let v = ax * cy - ay * cx;
    let w = bx * ay - by * ax;

    if cull {
        if u < 0.0 || v < 0.0 || w < 0.0 {
            return false;
        }
    } else if (u < 0.0 || v < 0.0 || w < 0.0) && (u > 0.0 || v > 0.0 || w > 0.0) {
        return false;
    }

    let det = u + v + w;
    if det == 0.0 {
        return false;
    }
    let t_scaled = r.sz * (u * akz + v * bkz + w * ckz);
    if if det > 0.0 { t_scaled < 0.0 } else { t_scaled > 0.0 } {
        return false;
    }
    true
}

#[inline(always)]
unsafe fn test(g: &Geom, r: &RayK, modes: *const u8, ordinal: u32) -> bool {
    let (range, tri) = tri_of(g, ordinal);
    let (a, b, c) = (vert(g, tri[0]), vert(g, tri[1]), vert(g, tri[2]));
    match *modes.add(range) {
        0 => hit(r, &a, &b, &c, true),  // FrontSide
        1 => hit(r, &c, &b, &a, true),  // BackSide: stock passes ( pC, pB, pA, true )
        _ => hit(r, &a, &b, &c, false), // anything else
    }
}

/// ray: origin xyz, direction xyz (local space, finite, magnitudes vetted by JS).
/// modes: one byte per range (0 front, 1 back, 2 double).
/// Writes up to `cap` hit ordinals, ascending (= stock's push order), and returns the number of
/// hits found; if that exceeds `cap` JS enlarges `out` and calls again.
#[no_mangle]
pub unsafe extern "C" fn raycast_query(gp: *const Geom, ray: *const f64, modes: *const u8, out: *mut u32, cap: u32) -> u32 {
    let g = &*gp;
    let o = [*ray, *ray.add(1), *ray.add(2)];
    let d = [*ray.add(3), *ray.add(4), *ray.add(5)];
    let r = match ray_k(o, d) {
        Some(r) => r,
        None => return 0, // zero direction: stock returns null for every triangle
    };

    let mut n = 0u32;
    let mut emit = |ordinal: u32| {
        if n < cap {
            *out.add(n as usize) = ordinal;
        }
        n += 1;
    };

    if g.n_nodes > 0 {
        let mut oa = o[0].abs();
        if o[1].abs() > oa {
            oa = o[1].abs();
        }
        if o[2].abs() > oa {
            oa = o[2].abs();
        }
        let pad = PAD * (oa + g.max_abs);
        let t_lo = -pad / d[r.kz].abs(); // slack behind the origin

        // Slab test, set up so the per-node work has no data-dependent branch but the last:
        // near_k = (bound - (o_k +- pad)) * inv_k with the bound chosen by the sign of d_k, and
        // "max(nears, t_lo) <= min(fars)" spelled as twelve comparisons ANDed together.
        // An axis the ray does not move along (d_k == 0) gets inv 0 and biases -inf/+inf, so it
        // drops out of the comparisons, and is checked by containment instead. A denormal d_k
        // (1/d_k infinite) is left unconstrained: conservative.
        let mut ni = [0usize; 3];
        let mut fi = [0usize; 3];
        let (mut on, mut of, mut inv) = ([0.0f64; 3], [0.0f64; 3], [0.0f64; 3]);
        let (mut nbias, mut fbias) = ([0.0f64; 3], [0.0f64; 3]);
        let mut contain = [false; 3];
        let mut flat = false;
        for k in 0..3 {
            let iv = 1.0 / d[k];
            ni[k] = k;
            fi[k] = 4 + k;
            if d[k] == 0.0 || iv - iv != 0.0 {
                nbias[k] = f64::NEG_INFINITY;
                fbias[k] = f64::INFINITY;
                contain[k] = d[k] == 0.0;
                flat = true;
            } else if iv >= 0.0 {
                inv[k] = iv;
                on[k] = o[k] + pad;
                of[k] = o[k] - pad;
            } else {
                inv[k] = iv;
                ni[k] = 4 + k;
                fi[k] = k;
                on[k] = o[k] - pad;
                of[k] = o[k] + pad;
            }
        }

        let mut stack = [0u32; STACK];
        let mut sp = 1usize;
        while sp > 0 {
            sp -= 1;
            let nd = &*g.nodes.add(stack[sp] as usize);
            let f = nd as *const Node as *const f32;

            let mut n0 = (*f.add(ni[0]) as f64 - on[0]) * inv[0];
            let mut n1 = (*f.add(ni[1]) as f64 - on[1]) * inv[1];
            let mut n2 = (*f.add(ni[2]) as f64 - on[2]) * inv[2];
            let mut f0 = (*f.add(fi[0]) as f64 - of[0]) * inv[0];
            let mut f1 = (*f.add(fi[1]) as f64 - of[1]) * inv[1];
            let mut f2 = (*f.add(fi[2]) as f64 - of[2]) * inv[2];
            let mut ok = 1u32;
            if flat {
                n0 += nbias[0];
                n1 += nbias[1];
                n2 += nbias[2];
                f0 += fbias[0];
                f1 += fbias[1];
                f2 += fbias[2];
                for k in 0..3 {
                    if contain[k] {
                        ok &= (nd.mn[k] as f64 - pad <= o[k]) as u32 & (o[k] <= nd.mx[k] as f64 + pad) as u32;
                    }
                }
            }
            ok &= (n0 <= f0) as u32 & (n0 <= f1) as u32 & (n0 <= f2) as u32;
            ok &= (n1 <= f0) as u32 & (n1 <= f1) as u32 & (n1 <= f2) as u32;
            ok &= (n2 <= f0) as u32 & (n2 <= f1) as u32 & (n2 <= f2) as u32;
            ok &= (t_lo <= f0) as u32 & (t_lo <= f1) as u32 & (t_lo <= f2) as u32;
            if ok == 0 {
                continue;
            }

            if nd.b > 0 {
                for k in nd.a..nd.a + nd.b {
                    let ordinal = *g.prims.add(k as usize);
                    if test(g, &r, modes, ordinal) {
                        emit(ordinal);
                    }
                }
            } else {
                stack[sp] = nd.a + 1;
                stack[sp + 1] = nd.a;
                sp += 2;
            }
        }
    }

    for k in g.n_bvh..g.n_bvh + g.n_thin {
        let ordinal = *g.prims.add(k as usize);
        if test(g, &r, modes, ordinal) {
            emit(ordinal);
        }
    }

    if n > 1 && n <= cap {
        core::slice::from_raw_parts_mut(out, n as usize).sort_unstable();
    }
    n
}

/// 1 when the two byte ranges are equal (the staleness check: live buffer against the copy).
#[no_mangle]
pub unsafe extern "C" fn raycast_same(a: *const u8, b: *const u8, bytes: u32) -> u32 {
    use core::arch::wasm32::*;
    let n = bytes as usize;
    let mut i = 0usize;
    while i + 64 <= n {
        let pa = a.add(i) as *const v128;
        let pb = b.add(i) as *const v128;
        let d = v128_or(
            v128_or(
                v128_xor(v128_load(pa), v128_load(pb)),
                v128_xor(v128_load(pa.add(1)), v128_load(pb.add(1))),
            ),
            v128_or(
                v128_xor(v128_load(pa.add(2)), v128_load(pb.add(2))),
                v128_xor(v128_load(pa.add(3)), v128_load(pb.add(3))),
            ),
        );
        if v128_any_true(d) {
            return 0;
        }
        i += 64;
    }
    while i < n {
        if *a.add(i) != *b.add(i) {
            return 0;
        }
        i += 1;
    }
    1
}

/// 1 when n u16 values equal n u32 values (a Uint16Array index against its widened copy).
#[no_mangle]
pub unsafe extern "C" fn raycast_same16(a: *const u16, b: *const u32, n: u32) -> u32 {
    let n = n as usize;
    let mut i = 0usize;
    while i + 16 <= n {
        let mut d = 0u32;
        let mut k = 0usize;
        while k < 16 {
            d |= (*a.add(i + k) as u32) ^ *b.add(i + k);
            k += 1;
        }
        if d != 0 {
            return 0;
        }
        i += 16;
    }
    while i < n {
        if *a.add(i) as u32 != *b.add(i) {
            return 0;
        }
        i += 1;
    }
    1
}
