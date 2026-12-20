//! 3rs organ `shape`: 2D shape and curve tessellation (earcut, curve sampling, Frenet frames,
//! Shape/Extrude/Tube buffer generation). Glue: src/wasm/shape.js.
//!
//! Everything here mirrors three.js r187 operation-for-operation (left-associated f64, no FMA,
//! JS comparison semantics) so index lists and buffers are bit-identical to stock. Nothing in
//! this module calls trig or pow: Rust's libm differs from the host's in the last bit, so the
//! glue computes those in JS and passes tables in. No allocator: every buffer is handed in by
//! the glue, which sizes it for the worst case; a buffer that would overflow traps and the glue
//! falls back to stock JS.

use core::arch::wasm32::unreachable;

// ---- earcut (mapbox/earcut 3.0.2 as vendored in src/extras/lib/earcut.js) ---------------------

/// 48 bytes. Index 0 is the null node.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Node {
    x: f64,
    y: f64,
    i: u32,
    prev: u32,
    next: u32,
    z: i32,
    prev_z: u32,
    next_z: u32,
    steiner: u32,
    _pad: u32,
}

static mut ND: *mut Node = core::ptr::null_mut();
static mut NLEN: u32 = 0;
static mut NCAP: u32 = 0;
static mut TRI: *mut u32 = core::ptr::null_mut();
static mut TLEN: usize = 0;
static mut TCAP: usize = 0;
static mut ERR: u32 = 0;
static mut MIN_X: f64 = 0.0;
static mut MIN_Y: f64 = 0.0;
static mut INV_SIZE: f64 = 0.0;
static mut HASHED: bool = false;

pub const E_NODES: u32 = 1; // node buffer too small (glue retries with the worst-case size)
pub const E_TRIS: u32 = 2;

#[inline(always)]
unsafe fn n(p: u32) -> *mut Node {
    ND.add(p as usize)
}

#[inline(always)]
unsafe fn create_node(i: u32, x: f64, y: f64) -> u32 {
    if NLEN >= NCAP {
        ERR = E_NODES;
        unreachable();
    }
    let p = NLEN;
    NLEN += 1;
    *n(p) = Node { x, y, i, prev: 0, next: 0, z: 0, prev_z: 0, next_z: 0, steiner: 0, _pad: 0 };
    p
}

#[inline(always)]
unsafe fn insert_node(i: u32, x: f64, y: f64, last: u32) -> u32 {
    let p = create_node(i, x, y);
    if last == 0 {
        (*n(p)).prev = p;
        (*n(p)).next = p;
    } else {
        let ln = (*n(last)).next;
        (*n(p)).next = ln;
        (*n(p)).prev = last;
        (*n(ln)).prev = p;
        (*n(last)).next = p;
    }
    p
}

#[inline(always)]
unsafe fn remove_node(p: u32) {
    let nd = *n(p);
    (*n(nd.next)).prev = nd.prev;
    (*n(nd.prev)).next = nd.next;
    if nd.prev_z != 0 {
        (*n(nd.prev_z)).next_z = nd.next_z;
    }
    if nd.next_z != 0 {
        (*n(nd.next_z)).prev_z = nd.prev_z;
    }
}

#[inline(always)]
unsafe fn push_tri(a: u32, b: u32, c: u32) {
    if TLEN + 3 > TCAP {
        ERR = E_TRIS;
        unreachable();
    }
    *TRI.add(TLEN) = a;
    *TRI.add(TLEN + 1) = b;
    *TRI.add(TLEN + 2) = c;
    TLEN += 3;
}

/// signed area of a triangle
#[inline(always)]
unsafe fn area(p: u32, q: u32, r: u32) -> f64 {
    let (p, q, r) = (n(p), n(q), n(r));
    ((*q).y - (*p).y) * ((*r).x - (*q).x) - ((*q).x - (*p).x) * ((*r).y - (*q).y)
}

#[inline(always)]
unsafe fn equals(a: u32, b: u32) -> bool {
    (*n(a)).x == (*n(b)).x && (*n(a)).y == (*n(b)).y
}

/// JS truthiness of a number
#[inline(always)]
fn truthy(v: f64) -> bool {
    v != 0.0 && v == v
}

#[inline(always)]
fn min3(a: f64, b: f64, c: f64) -> f64 {
    let m = if b < a { b } else { a };
    if c < m {
        c
    } else {
        m
    }
}

#[inline(always)]
fn max3(a: f64, b: f64, c: f64) -> f64 {
    let m = if b > a { b } else { a };
    if c > m {
        c
    } else {
        m
    }
}

/// ECMAScript ToInt32 (what `x | 0` does): truncate, then wrap modulo 2^32.
#[inline(always)]
pub fn to_int32(v: f64) -> i32 {
    if v > -2147483649.0 && v < 2147483648.0 {
        return v as i32; // in range: plain truncation
    }
    to_int32_slow(v)
}

#[inline(never)]
fn to_int32_slow(v: f64) -> i32 {
    let bits = v.to_bits();
    let exp = ((bits >> 52) & 0x7ff) as i32;
    if exp == 0x7ff {
        return 0; // NaN, +-Infinity
    }
    let e = exp - 1075; // value = mant * 2^e
    let mant = (bits & 0x000f_ffff_ffff_ffff) | 0x0010_0000_0000_0000;
    let m: u32 = if e >= 32 {
        0
    } else if e >= 0 {
        (mant << e) as u32
    } else if e > -64 {
        (mant >> (-e)) as u32
    } else {
        0
    };
    let r = if (bits >> 63) != 0 { m.wrapping_neg() } else { m };
    r as i32
}

#[inline(always)]
unsafe fn z_order(x: f64, y: f64) -> i32 {
    // coords are transformed into non-negative 15-bit integer range
    let mut x = to_int32((x - MIN_X) * INV_SIZE) as u32;
    let mut y = to_int32((y - MIN_Y) * INV_SIZE) as u32;

    x = (x | (x << 8)) & 0x00FF00FF;
    x = (x | (x << 4)) & 0x0F0F0F0F;
    x = (x | (x << 2)) & 0x33333333;
    x = (x | (x << 1)) & 0x55555555;

    y = (y | (y << 8)) & 0x00FF00FF;
    y = (y | (y << 4)) & 0x0F0F0F0F;
    y = (y | (y << 2)) & 0x33333333;
    y = (y | (y << 1)) & 0x55555555;

    (x | (y << 1)) as i32
}

unsafe fn signed_area(data: *const f64, start: u32, end: u32) -> f64 {
    let mut sum = 0.0f64;
    if end == start {
        return sum;
    }
    let mut j = (end - 1) as usize;
    for i in start as usize..end as usize {
        sum += (*data.add(j * 2) - *data.add(i * 2)) * (*data.add(i * 2 + 1) + *data.add(j * 2 + 1));
        j = i;
    }
    sum
}

/// create a circular doubly linked list from polygon points in the specified winding order
unsafe fn linked_list(data: *const f64, start: u32, end: u32, clockwise: bool) -> u32 {
    let mut last = 0u32;
    if clockwise == (signed_area(data, start, end) > 0.0) {
        for i in start..end {
            last = insert_node(i, *data.add(i as usize * 2), *data.add(i as usize * 2 + 1), last);
        }
    } else {
        let mut i = end;
        while i > start {
            i -= 1;
            last = insert_node(i, *data.add(i as usize * 2), *data.add(i as usize * 2 + 1), last);
        }
    }
    if last != 0 && equals(last, (*n(last)).next) {
        remove_node(last);
        last = (*n(last)).next;
    }
    last
}

/// eliminate colinear or duplicate points
unsafe fn filter_points(start: u32, end: u32) -> u32 {
    if start == 0 {
        return start;
    }
    let mut end = if end == 0 { start } else { end };
    let mut p = start;
    loop {
        let mut again = false;
        let (pp, pn) = ((*n(p)).prev, (*n(p)).next);
        if (*n(p)).steiner == 0 && (equals(p, pn) || area(pp, p, pn) == 0.0) {
            remove_node(p);
            p = pp;
            end = pp;
            if p == (*n(p)).next {
                break;
            }
            again = true;
        } else {
            p = pn;
        }
        if !(again || p != end) {
            break;
        }
    }
    end
}

/// main ear slicing loop which triangulates a polygon (given as a linked list)
unsafe fn earcut_linked(mut ear: u32, pass: u32) {
    if ear == 0 {
        return;
    }
    // interlink polygon nodes in z-order
    if pass == 0 && HASHED {
        index_curve(ear);
    }
    let mut stop = ear;
    // iterate through ears, slicing them one by one
    while (*n(ear)).prev != (*n(ear)).next {
        let prev = (*n(ear)).prev;
        let next = (*n(ear)).next;
        if if HASHED { is_ear_hashed(ear) } else { is_ear(ear) } {
            push_tri((*n(prev)).i, (*n(ear)).i, (*n(next)).i); // cut off the triangle
            remove_node(ear);
            // skipping the next vertex leads to less sliver triangles
            ear = (*n(next)).next;
            stop = ear;
            continue;
        }
        ear = next;
        // if we looped through the whole remaining polygon and can't find any more ears
        if ear == stop {
            if pass == 0 {
                // try filtering points and slicing again
                earcut_linked(filter_points(ear, 0), 1);
            } else if pass == 1 {
                // if this didn't work, try curing all small self-intersections locally
                ear = cure_local_intersections(filter_points(ear, 0));
                earcut_linked(ear, 2);
            } else if pass == 2 {
                // as a last resort, try splitting the remaining polygon into two
                split_earcut(ear);
            }
            break;
        }
    }
}

#[inline(always)]
fn point_in_triangle(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, px: f64, py: f64) -> bool {
    (cx - px) * (ay - py) >= (ax - px) * (cy - py)
        && (ax - px) * (by - py) >= (bx - px) * (ay - py)
        && (bx - px) * (cy - py) >= (cx - px) * (by - py)
}

#[inline(always)]
fn point_in_triangle_except_first(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, px: f64, py: f64) -> bool {
    !(ax == px && ay == py) && point_in_triangle(ax, ay, bx, by, cx, cy, px, py)
}

/// check whether a polygon node forms a valid ear with adjacent nodes
unsafe fn is_ear(ear: u32) -> bool {
    let a = (*n(ear)).prev;
    let b = ear;
    let c = (*n(ear)).next;
    if area(a, b, c) >= 0.0 {
        return false; // reflex, can't be an ear
    }
    // now make sure we don't have other points inside the potential ear
    let (ax, bx, cx) = ((*n(a)).x, (*n(b)).x, (*n(c)).x);
    let (ay, by, cy) = ((*n(a)).y, (*n(b)).y, (*n(c)).y);
    // triangle bbox
    let (x0, y0, x1, y1) = (min3(ax, bx, cx), min3(ay, by, cy), max3(ax, bx, cx), max3(ay, by, cy));
    let mut p = (*n(c)).next;
    while p != a {
        let q = *n(p);
        if q.x >= x0
            && q.x <= x1
            && q.y >= y0
            && q.y <= y1
            && point_in_triangle_except_first(ax, ay, bx, by, cx, cy, q.x, q.y)
            && area(q.prev, p, q.next) >= 0.0
        {
            return false;
        }
        p = q.next;
    }
    true
}

unsafe fn is_ear_hashed(ear: u32) -> bool {
    let a = (*n(ear)).prev;
    let b = ear;
    let c = (*n(ear)).next;
    if area(a, b, c) >= 0.0 {
        return false; // reflex, can't be an ear
    }
    let (ax, bx, cx) = ((*n(a)).x, (*n(b)).x, (*n(c)).x);
    let (ay, by, cy) = ((*n(a)).y, (*n(b)).y, (*n(c)).y);
    // triangle bbox
    let (x0, y0, x1, y1) = (min3(ax, bx, cx), min3(ay, by, cy), max3(ax, bx, cx), max3(ay, by, cy));
    // z-order range for the current triangle bbox;
    let min_z = z_order(x0, y0);
    let max_z = z_order(x1, y1);

    let mut p = (*n(ear)).prev_z;
    let mut nn = (*n(ear)).next_z;

    macro_rules! hit {
        ($q:ident) => {{
            let q = *n($q);
            q.x >= x0
                && q.x <= x1
                && q.y >= y0
                && q.y <= y1
                && $q != a
                && $q != c
                && point_in_triangle_except_first(ax, ay, bx, by, cx, cy, q.x, q.y)
                && area(q.prev, $q, q.next) >= 0.0
        }};
    }

    // look for points inside the triangle in both directions
    while p != 0 && (*n(p)).z >= min_z && nn != 0 && (*n(nn)).z <= max_z {
        if hit!(p) {
            return false;
        }
        p = (*n(p)).prev_z;
        if hit!(nn) {
            return false;
        }
        nn = (*n(nn)).next_z;
    }
    // look for remaining points in decreasing z-order
    while p != 0 && (*n(p)).z >= min_z {
        if hit!(p) {
            return false;
        }
        p = (*n(p)).prev_z;
    }
    // look for remaining points in increasing z-order
    while nn != 0 && (*n(nn)).z <= max_z {
        if hit!(nn) {
            return false;
        }
        nn = (*n(nn)).next_z;
    }
    true
}

/// go through all polygon nodes and cure small local self-intersections
unsafe fn cure_local_intersections(mut start: u32) -> u32 {
    let mut p = start;
    loop {
        let a = (*n(p)).prev;
        let pn = (*n(p)).next;
        let b = (*n(pn)).next;
        if !equals(a, b) && intersects(a, p, pn, b) && locally_inside(a, b) && locally_inside(b, a) {
            push_tri((*n(a)).i, (*n(p)).i, (*n(b)).i);
            // remove two nodes involved
            remove_node(p);
            remove_node((*n(p)).next);
            p = b;
            start = b;
        }
        p = (*n(p)).next;
        if p == start {
            break;
        }
    }
    filter_points(p, 0)
}

/// try splitting polygon into two and triangulate them independently
unsafe fn split_earcut(start: u32) {
    // look for a valid diagonal that divides the polygon into two
    let mut a = start;
    loop {
        let mut b = (*n((*n(a)).next)).next;
        while b != (*n(a)).prev {
            if (*n(a)).i != (*n(b)).i && is_valid_diagonal(a, b) {
                // split the polygon in two by the diagonal
                let mut c = split_polygon(a, b);
                // filter colinear points around the cuts
                a = filter_points(a, (*n(a)).next);
                c = filter_points(c, (*n(c)).next);
                // run earcut on each half
                earcut_linked(a, 0);
                earcut_linked(c, 0);
                return;
            }
            b = (*n(b)).next;
        }
        a = (*n(a)).next;
        if a == start {
            break;
        }
    }
}

unsafe fn slope(a: u32) -> f64 {
    let an = (*n(a)).next;
    ((*n(an)).y - (*n(a)).y) / ((*n(an)).x - (*n(a)).x)
}

unsafe fn compare_xy_slope(a: u32, b: u32) -> f64 {
    let mut result = (*n(a)).x - (*n(b)).x;
    // when the left-most point of 2 holes meet at a vertex, sort the holes counterclockwise so that when we find
    // the bridge to the outer shell is always the point that they meet at.
    if result == 0.0 {
        result = (*n(a)).y - (*n(b)).y;
        if result == 0.0 {
            result = slope(a) - slope(b);
        }
    }
    result
}

/// link every hole into the outer loop, producing a single-ring polygon without holes.
/// Returns 0 with ERR_SORT set when the hole order would depend on the host's sort algorithm.
unsafe fn eliminate_holes(data: *const f64, total: u32, holes: *const u32, nh: u32, mut outer: u32, queue: *mut u32) -> u32 {
    for i in 0..nh as usize {
        let start = *holes.add(i);
        let end = if i + 1 < nh as usize { *holes.add(i + 1) } else { total };
        let list = linked_list(data, start, end, false);
        if list == (*n(list)).next {
            (*n(list)).steiner = 1;
        }
        *queue.add(i) = get_leftmost(list);
    }

    // queue.sort(compareXYSlope): Array.prototype.sort is stable and maps a NaN comparison to 0.
    // Bottom-up stable merge sort; identical to any other stable sort while the comparator is a
    // consistent ordering.
    let len = nh as usize;
    let mut src = queue;
    let mut dst = queue.add(len);
    let mut width = 1usize;
    while width < len {
        let mut lo = 0usize;
        while lo < len {
            let mid = if lo + width < len { lo + width } else { len };
            let hi = if lo + 2 * width < len { lo + 2 * width } else { len };
            let (mut i, mut j, mut k) = (lo, mid, lo);
            while i < mid && j < hi {
                if compare_xy_slope(*src.add(i), *src.add(j)) > 0.0 {
                    *dst.add(k) = *src.add(j);
                    j += 1;
                } else {
                    *dst.add(k) = *src.add(i);
                    i += 1;
                }
                k += 1;
            }
            while i < mid {
                *dst.add(k) = *src.add(i);
                i += 1;
                k += 1;
            }
            while j < hi {
                *dst.add(k) = *src.add(j);
                j += 1;
                k += 1;
            }
            lo = hi;
        }
        core::mem::swap(&mut src, &mut dst);
        width *= 2;
    }
    // A NaN slope (a hole whose leftmost point is followed by a coincident point, or a
    // single-point hole) compares "equal" to every hole starting at the same point while those
    // are ordered among themselves: not an ordering, so the result is whatever the host's
    // sort happens to do. Leave that input to stock.
    for i in 1..len {
        let (a, b) = (*src.add(i - 1), *src.add(i));
        if equals(a, b) {
            let (sa, sb) = (slope(a), slope(b));
            if sa != sa || sb != sb {
                return 0;
            }
        }
    }

    // process holes from left to right
    for i in 0..len {
        outer = eliminate_hole(*src.add(i), outer);
    }
    outer
}

/// find a bridge between vertices that connects hole with an outer ring and link it
unsafe fn eliminate_hole(hole: u32, outer: u32) -> u32 {
    let bridge = find_hole_bridge(hole, outer);
    if bridge == 0 {
        return outer;
    }
    let bridge_reverse = split_polygon(bridge, hole);
    // filter collinear points around the cuts
    filter_points(bridge_reverse, (*n(bridge_reverse)).next);
    filter_points(bridge, (*n(bridge)).next)
}

/// David Eberly's algorithm for finding a bridge between hole and outer polygon
unsafe fn find_hole_bridge(hole: u32, outer: u32) -> u32 {
    let mut p = outer;
    let hx = (*n(hole)).x;
    let hy = (*n(hole)).y;
    let mut qx = f64::NEG_INFINITY;
    let mut m = 0u32;

    // find a segment intersected by a ray from the hole's leftmost point to the left;
    // segment's endpoint with lesser x will be potential connection point
    // unless they intersect at a vertex, then choose the vertex
    if equals(hole, p) {
        return p;
    }
    loop {
        let pn = (*n(p)).next;
        let (px, py, nx, ny) = ((*n(p)).x, (*n(p)).y, (*n(pn)).x, (*n(pn)).y);
        if equals(hole, pn) {
            return pn;
        } else if hy <= py && hy >= ny && ny != py {
            let x = px + (hy - py) * (nx - px) / (ny - py);
            if x <= hx && x > qx {
                qx = x;
                m = if px < nx { p } else { pn };
                if x == hx {
                    return m; // hole touches outer segment; pick leftmost endpoint
                }
            }
        }
        p = pn;
        if p == outer {
            break;
        }
    }

    if m == 0 {
        return 0;
    }

    // look for points inside the triangle of hole point, segment intersection and endpoint;
    // if there are no points found, we have a valid connection;
    // otherwise choose the point of the minimum angle with the ray as connection point
    let stop = m;
    let mx = (*n(m)).x;
    let my = (*n(m)).y;
    let mut tan_min = f64::INFINITY;

    p = m;
    loop {
        let (px, py) = ((*n(p)).x, (*n(p)).y);
        if hx >= px
            && px >= mx
            && hx != px
            && point_in_triangle(if hy < my { hx } else { qx }, hy, mx, my, if hy < my { qx } else { hx }, hy, px, py)
        {
            let tan = (hy - py).abs() / (hx - px); // tangential
            if locally_inside(p, hole)
                && (tan < tan_min || (tan == tan_min && (px > (*n(m)).x || (px == (*n(m)).x && sector_contains_sector(m, p)))))
            {
                m = p;
                tan_min = tan;
            }
        }
        p = (*n(p)).next;
        if p == stop {
            break;
        }
    }
    m
}

/// whether sector in vertex m contains sector in vertex p in the same coordinates
unsafe fn sector_contains_sector(m: u32, p: u32) -> bool {
    area((*n(m)).prev, m, (*n(p)).prev) < 0.0 && area((*n(p)).next, m, (*n(m)).next) < 0.0
}

/// interlink polygon nodes in z-order
unsafe fn index_curve(start: u32) {
    let mut p = start;
    loop {
        let q = n(p);
        if (*q).z == 0 {
            (*q).z = z_order((*q).x, (*q).y);
        }
        (*q).prev_z = (*q).prev;
        (*q).next_z = (*q).next;
        p = (*q).next;
        if p == start {
            break;
        }
    }
    (*n((*n(p)).prev_z)).next_z = 0;
    (*n(p)).prev_z = 0;
    sort_linked(p);
}

/// Simon Tatham's linked list merge sort algorithm
unsafe fn sort_linked(mut list: u32) -> u32 {
    let mut in_size = 1u32;
    loop {
        let mut p = list;
        list = 0;
        let mut tail = 0u32;
        let mut num_merges = 0u32;

        while p != 0 {
            num_merges += 1;
            let mut q = p;
            let mut p_size = 0u32;
            for _ in 0..in_size {
                p_size += 1;
                q = (*n(q)).next_z;
                if q == 0 {
                    break;
                }
            }
            let mut q_size = in_size;

            while p_size > 0 || (q_size > 0 && q != 0) {
                let e;
                if p_size != 0 && (q_size == 0 || q == 0 || (*n(p)).z <= (*n(q)).z) {
                    e = p;
                    p = (*n(p)).next_z;
                    p_size -= 1;
                } else {
                    e = q;
                    q = (*n(q)).next_z;
                    q_size -= 1;
                }
                if tail != 0 {
                    (*n(tail)).next_z = e;
                } else {
                    list = e;
                }
                (*n(e)).prev_z = tail;
                tail = e;
            }
            p = q;
        }

        (*n(tail)).next_z = 0;
        in_size = in_size.wrapping_mul(2);
        if num_merges <= 1 {
            break;
        }
    }
    list
}

/// find the leftmost node of a polygon ring
unsafe fn get_leftmost(start: u32) -> u32 {
    let mut p = start;
    let mut leftmost = start;
    loop {
        if (*n(p)).x < (*n(leftmost)).x || ((*n(p)).x == (*n(leftmost)).x && (*n(p)).y < (*n(leftmost)).y) {
            leftmost = p;
        }
        p = (*n(p)).next;
        if p == start {
            break;
        }
    }
    leftmost
}

/// check if a diagonal between two polygon nodes is valid (lies in polygon interior)
unsafe fn is_valid_diagonal(a: u32, b: u32) -> bool {
    let (ap, an, bp, bn) = ((*n(a)).prev, (*n(a)).next, (*n(b)).prev, (*n(b)).next);
    (*n(an)).i != (*n(b)).i
        && (*n(ap)).i != (*n(b)).i
        && !intersects_polygon(a, b) // doesn't intersect other edges
        && ((locally_inside(a, b)
            && locally_inside(b, a)
            && middle_inside(a, b) // locally visible
            && (truthy(area(ap, a, bp)) || truthy(area(a, bp, b)))) // does not create opposite-facing sectors
            || (equals(a, b) && area(ap, a, an) > 0.0 && area(bp, b, bn) > 0.0)) // special zero-length case
}

#[inline(always)]
fn sign(v: f64) -> i32 {
    if v > 0.0 {
        1
    } else if v < 0.0 {
        -1
    } else {
        0
    }
}

/// for collinear points p, q, r, check if point q lies on segment pr
#[inline(always)]
unsafe fn on_segment(p: u32, q: u32, r: u32) -> bool {
    let (p, q, r) = (*n(p), *n(q), *n(r));
    q.x <= (if p.x > r.x { p.x } else { r.x })
        && q.x >= (if p.x < r.x { p.x } else { r.x })
        && q.y <= (if p.y > r.y { p.y } else { r.y })
        && q.y >= (if p.y < r.y { p.y } else { r.y })
}

/// check if two segments intersect
unsafe fn intersects(p1: u32, q1: u32, p2: u32, q2: u32) -> bool {
    let o1 = sign(area(p1, q1, p2));
    let o2 = sign(area(p1, q1, q2));
    let o3 = sign(area(p2, q2, p1));
    let o4 = sign(area(p2, q2, q1));

    if o1 != o2 && o3 != o4 {
        return true; // general case
    }
    if o1 == 0 && on_segment(p1, p2, q1) {
        return true; // p1, q1 and p2 are collinear and p2 lies on p1q1
    }
    if o2 == 0 && on_segment(p1, q2, q1) {
        return true; // p1, q1 and q2 are collinear and q2 lies on p1q1
    }
    if o3 == 0 && on_segment(p2, p1, q2) {
        return true; // p2, q2 and p1 are collinear and p1 lies on p2q2
    }
    if o4 == 0 && on_segment(p2, q1, q2) {
        return true; // p2, q2 and q1 are collinear and q1 lies on p2q2
    }
    false
}

/// check if a polygon diagonal intersects any polygon segments
unsafe fn intersects_polygon(a: u32, b: u32) -> bool {
    let mut p = a;
    let (ai, bi) = ((*n(a)).i, (*n(b)).i);
    loop {
        let pn = (*n(p)).next;
        if (*n(p)).i != ai && (*n(pn)).i != ai && (*n(p)).i != bi && (*n(pn)).i != bi && intersects(p, pn, a, b) {
            return true;
        }
        p = pn;
        if p == a {
            break;
        }
    }
    false
}

/// check if a polygon diagonal is locally inside the polygon
#[inline(always)]
unsafe fn locally_inside(a: u32, b: u32) -> bool {
    let (ap, an) = ((*n(a)).prev, (*n(a)).next);
    if area(ap, a, an) < 0.0 {
        area(a, b, an) >= 0.0 && area(a, ap, b) >= 0.0
    } else {
        area(a, b, ap) < 0.0 || area(a, an, b) < 0.0
    }
}

/// check if the middle point of a polygon diagonal is inside the polygon
unsafe fn middle_inside(a: u32, b: u32) -> bool {
    let mut p = a;
    let mut inside = false;
    let px = ((*n(a)).x + (*n(b)).x) / 2.0;
    let py = ((*n(a)).y + (*n(b)).y) / 2.0;
    loop {
        let pn = (*n(p)).next;
        let (x, y, nx, ny) = ((*n(p)).x, (*n(p)).y, (*n(pn)).x, (*n(pn)).y);
        if ((y > py) != (ny > py)) && ny != y && (px < (nx - x) * (py - y) / (ny - y) + x) {
            inside = !inside;
        }
        p = pn;
        if p == a {
            break;
        }
    }
    inside
}

/// link two polygon vertices with a bridge; if the vertices belong to the same ring, it splits polygon into two;
/// if one belongs to the outer ring and another to a hole, it merges it into a single ring
unsafe fn split_polygon(a: u32, b: u32) -> u32 {
    let a2 = create_node((*n(a)).i, (*n(a)).x, (*n(a)).y);
    let b2 = create_node((*n(b)).i, (*n(b)).x, (*n(b)).y);
    let an = (*n(a)).next;
    let bp = (*n(b)).prev;

    (*n(a)).next = b;
    (*n(b)).prev = a;

    (*n(a2)).next = an;
    (*n(an)).prev = a2;

    (*n(b2)).next = a2;
    (*n(a2)).prev = b2;

    (*n(bp)).next = b2;
    (*n(b2)).prev = bp;

    b2
}

pub const R_NONFINITE: i32 = -1;
pub const R_SORT: i32 = -2;

/// earcut(data, holeIndices, 2). `n_pts` vertices (x,y pairs) at `data`; `holes` = `nh` ascending
/// vertex indices, 0 < h[0] < h[1] < ... < n_pts (the glue checks). `nodes` has room for `ncap`
/// nodes, `tris` for `tcap` u32, `queue` for 2*nh u32. Returns the number of indices written, or
/// a negative R_* code meaning "this input goes to stock". A trap means a buffer was too small
/// (see `shape_err`) or the recursion overflowed the stack; the glue catches both.
pub unsafe fn earcut(
    data: *const f64,
    n_pts: u32,
    holes: *const u32,
    nh: u32,
    nodes: *mut Node,
    ncap: u32,
    tris: *mut u32,
    tcap: u32,
    queue: *mut u32,
) -> i32 {
    ND = nodes;
    NLEN = 1;
    NCAP = ncap;
    TRI = tris;
    TLEN = 0;
    TCAP = tcap as usize;
    ERR = 0;
    HASHED = false;

    // Non-finite coordinates make comparator and predicate results depend on evaluation details
    // (NaN sort order): stock handles those.
    for k in 0..(n_pts as usize) * 2 {
        let v = *data.add(k);
        if v - v != 0.0 {
            return R_NONFINITE;
        }
    }

    let outer_len = if nh > 0 { *holes } else { n_pts };
    let mut outer = linked_list(data, 0, outer_len, true);
    if outer == 0 || (*n(outer)).next == (*n(outer)).prev {
        return 0;
    }

    if nh > 0 {
        outer = eliminate_holes(data, n_pts, holes, nh, outer, queue);
        if outer == 0 {
            return R_SORT;
        }
    }

    // if the shape is not too simple, we'll use z-order curve hash later; calculate polygon bbox
    if n_pts > 80 {
        let (mut min_x, mut min_y) = (*data, *data.add(1));
        let (mut max_x, mut max_y) = (min_x, min_y);
        for i in 1..outer_len as usize {
            let x = *data.add(i * 2);
            let y = *data.add(i * 2 + 1);
            if x < min_x {
                min_x = x;
            }
            if y < min_y {
                min_y = y;
            }
            if x > max_x {
                max_x = x;
            }
            if y > max_y {
                max_y = y;
            }
        }
        // minX, minY and invSize are later used to transform coords into integers for z-order calculation
        let (dx, dy) = (max_x - min_x, max_y - min_y);
        let mut inv = if dx > dy { dx } else { dy }; // Math.max of two finite-or-infinite, non-NaN numbers
        inv = if inv != 0.0 { 32767.0 / inv } else { 0.0 };
        MIN_X = min_x;
        MIN_Y = min_y;
        INV_SIZE = inv;
        HASHED = truthy(inv);
    }

    earcut_linked(outer, 0);
    TLEN as i32
}

#[no_mangle]
pub unsafe extern "C" fn shape_earcut(
    data: *const f64,
    n_pts: u32,
    holes: *const u32,
    nh: u32,
    nodes: *mut Node,
    ncap: u32,
    tris: *mut u32,
    tcap: u32,
    queue: *mut u32,
) -> i32 {
    earcut(data, n_pts, holes, nh, nodes, ncap, tris, tcap, queue)
}

/// Why the last call trapped (E_*), 0 if it did not set a reason (stack overflow).
#[no_mangle]
pub unsafe extern "C" fn shape_err() -> u32 {
    ERR
}
