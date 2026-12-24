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

use crate::exact::sqrt;
use crate::host::{js_acos, js_cos, js_sin};

// ---- earcut (mapbox/earcut 3.0.2 as vendored in src/extras/lib/earcut.js) ---------------------

/// 48 bytes. Id 0 is the null node.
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
static mut DEPTH: u32 = 0;
static mut ABORT: bool = false;

/// Nested earcut_linked calls allowed. The kernel shares one instance with every other organ, so
/// it must not run the engine's stack out: past this depth the call unwinds and answers R_DEPTH,
/// and the polygon goes to stock JS (which recurses the same way on its own stack).
const MAX_DEPTH: u32 = 3000;

pub const E_NODES: u32 = 1; // node buffer too small (glue retries with the worst-case size)
pub const E_TRIS: u32 = 2;

/// A node id is the node's address in this organ's memory (wasm32), 0 = null, so following a
/// link is one load with no base to reload and no multiply by 48.
#[inline(always)]
unsafe fn n(p: u32) -> *mut Node {
    p as usize as *mut Node
}

#[inline(always)]
unsafe fn create_node(i: u32, x: f64, y: f64) -> u32 {
    if NLEN >= NCAP {
        ERR = E_NODES;
        unreachable();
    }
    let p = NLEN;
    NLEN += 48;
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
unsafe fn earcut_linked(ear: u32, pass: u32) {
    if ear == 0 || ABORT {
        return;
    }
    if DEPTH >= MAX_DEPTH {
        ABORT = true;
        return;
    }
    DEPTH += 1;
    earcut_linked_body(ear, pass);
    DEPTH -= 1;
}

#[inline(always)]
unsafe fn earcut_linked_body(mut ear: u32, pass: u32) {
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
pub const R_DEPTH: i32 = -5;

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
    // NLEN / NCAP are addresses: next free node, end of the node buffer (slot 0 stays unused)
    NLEN = nodes as usize as u32 + 48;
    NCAP = nodes as usize as u32 + ncap * 48;
    TRI = tris;
    TLEN = 0;
    DEPTH = 0;
    ABORT = false;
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
    if ABORT {
        return R_DEPTH;
    }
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

// ---- small JS-semantics helpers ------------------------------------------------------------------

/// Math.min for two numbers (NaN-propagating, -0 < +0)
#[inline(always)]
fn js_min(a: f64, b: f64) -> f64 {
    if a < b {
        a
    } else if b < a {
        b
    } else if a == b {
        if a.is_sign_negative() {
            a
        } else {
            b
        }
    } else {
        f64::NAN
    }
}

/// Math.max for two numbers
#[inline(always)]
fn js_max(a: f64, b: f64) -> f64 {
    if a > b {
        a
    } else if b > a {
        b
    } else if a == b {
        if a.is_sign_negative() {
            b
        } else {
            a
        }
    } else {
        f64::NAN
    }
}

#[inline(always)]
fn finite(v: f64) -> bool {
    v - v == 0.0
}

/// Stable bottom-up merge sort of `len` u32 keys in `buf` (which has room for 2*len). `gt(a, b)`
/// is "comparator( a, b ) > 0". Returns the half of `buf` holding the result.
unsafe fn merge_sort<F: Fn(u32, u32) -> bool>(buf: *mut u32, len: usize, gt: F) -> *mut u32 {
    let mut src = buf;
    let mut dst = buf.add(len);
    let mut width = 1usize;
    while width < len {
        let mut lo = 0usize;
        while lo < len {
            let mid = if lo + width < len { lo + width } else { len };
            let hi = if lo + 2 * width < len { lo + 2 * width } else { len };
            let (mut i, mut j, mut k) = (lo, mid, lo);
            while i < mid && j < hi {
                if gt(*src.add(i), *src.add(j)) {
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
    src
}

// ---- curve evaluation (src/extras/core/Interpolations.js, src/extras/curves/*.js) -----------------

pub const K_LINE2: u32 = 1;
pub const K_QUAD2: u32 = 2;
pub const K_CUBIC2: u32 = 3;
pub const K_SPLINE2: u32 = 4; // [ n, x0, y0, ... ]
pub const K_LITERAL2: u32 = 5; // path programs only: points sampled by JS
pub const K_ELLIPSE2: u32 = 6; // [ aX, aY, xRadius, yRadius, aStartAngle, deltaAngle (as getPoint derives it), aRotation, cos, sin of it ]
pub const K_LINE3: u32 = 11;
pub const K_QUAD3: u32 = 12;
pub const K_CUBIC3: u32 = 13;
pub const K_CATMULL3: u32 = 14; // [ closed, uniform, tension, l, points..., dt table... ] (see shape.js)

#[inline(always)]
fn catmull_rom(t: f64, p0: f64, p1: f64, p2: f64, p3: f64) -> f64 {
    let v0 = (p2 - p0) * 0.5;
    let v1 = (p3 - p1) * 0.5;
    let t2 = t * t;
    let t3 = t * t2;
    (2.0 * p1 - 2.0 * p2 + v0 + v1) * t3 + (-3.0 * p1 + 3.0 * p2 - 2.0 * v0 - v1) * t2 + v0 * t + p1
}

#[inline(always)]
fn quadratic_bezier(t: f64, p0: f64, p1: f64, p2: f64) -> f64 {
    let k = 1.0 - t;
    k * k * p0 + 2.0 * (1.0 - t) * t * p1 + t * t * p2
}

#[inline(always)]
fn cubic_bezier(t: f64, p0: f64, p1: f64, p2: f64, p3: f64) -> f64 {
    let k = 1.0 - t;
    k * k * k * p0 + 3.0 * k * k * t * p1 + 3.0 * (1.0 - t) * t * t * p2 + t * t * t * p3
}

#[inline(always)]
fn line(t: f64, v1: f64, v2: f64) -> f64 {
    if t == 1.0 {
        v2
    } else {
        (v2 - v1) * t + v1
    }
}

/// CubicPoly.initNonuniformCatmullRom + calc
#[inline(always)]
fn nonuniform(x0: f64, x1: f64, x2: f64, x3: f64, dt0: f64, dt1: f64, dt2: f64, t: f64) -> f64 {
    // compute tangents when parameterized in [t1,t2]
    let mut t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
    let mut t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
    // rescale tangents for parametrization in [0,1]
    t1 *= dt1;
    t2 *= dt1;
    cubic_poly(x1, x2, t1, t2, t)
}

/// CubicPoly.init + calc
#[inline(always)]
fn cubic_poly(x0: f64, x1: f64, t0: f64, t1: f64, t: f64) -> f64 {
    let c0 = x0;
    let c1 = t0;
    let c2 = -3.0 * x0 + 3.0 * x1 - 2.0 * t0 - t1;
    let c3 = 2.0 * x0 - 2.0 * x1 + t0 + t1;
    let t2 = t * t;
    let t3 = t2 * t;
    c0 + c1 * t + c2 * t2 + c3 * t3
}

/// curve.getPoint( t ) for 0 <= t <= 1. `p` points at the parameters after the kind word.
#[inline(always)]
unsafe fn eval(kind: u32, p: *const f64, t: f64) -> (f64, f64, f64) {
    let a = |i: usize| *p.add(i);
    match kind {
        K_LINE2 => (line(t, a(0), a(2)), line(t, a(1), a(3)), 0.0),
        K_QUAD2 => (quadratic_bezier(t, a(0), a(2), a(4)), quadratic_bezier(t, a(1), a(3), a(5)), 0.0),
        K_CUBIC2 => (cubic_bezier(t, a(0), a(2), a(4), a(6)), cubic_bezier(t, a(1), a(3), a(5), a(7)), 0.0),
        K_SPLINE2 => {
            let len = a(0) as usize;
            let pt = p.add(1);
            let pp = (len - 1) as f64 * t;
            let ip = pp as usize; // Math.floor of a non-negative number
            let w = pp - ip as f64;
            let i0 = if ip == 0 { ip } else { ip - 1 };
            let i2 = if ip + 2 > len { len - 1 } else { ip + 1 }; // intPoint > len - 2
            let i3 = if ip + 3 > len { len - 1 } else { ip + 2 }; // intPoint > len - 3
            let q = |i: usize, c: usize| *pt.add(i * 2 + c);
            (catmull_rom(w, q(i0, 0), q(ip, 0), q(i2, 0), q(i3, 0)), catmull_rom(w, q(i0, 1), q(ip, 1), q(i2, 1), q(i3, 1)), 0.0)
        }
        K_ELLIPSE2 => {
            // EllipseCurve.getPoint after its deltaAngle bookkeeping (done once by the glue); trig is the host's
            let angle = a(4) + t * a(5);
            let mut x = a(0) + a(2) * js_cos(angle);
            let mut y = a(1) + a(3) * js_sin(angle);
            if a(6) != 0.0 {
                // Math.cos / Math.sin of aRotation: the same value for every t, taken once by the glue
                let cos = a(7);
                let sin = a(8);
                let tx = x - a(0);
                let ty = y - a(1);
                // Rotate the point about the center of the ellipse.
                x = tx * cos - ty * sin + a(0);
                y = tx * sin + ty * cos + a(1);
            }
            (x, y, 0.0)
        }
        K_LINE3 => (line(t, a(0), a(3)), line(t, a(1), a(4)), line(t, a(2), a(5))),
        K_QUAD3 => (
            quadratic_bezier(t, a(0), a(3), a(6)),
            quadratic_bezier(t, a(1), a(4), a(7)),
            quadratic_bezier(t, a(2), a(5), a(8)),
        ),
        K_CUBIC3 => (
            cubic_bezier(t, a(0), a(3), a(6), a(9)),
            cubic_bezier(t, a(1), a(4), a(7), a(10)),
            cubic_bezier(t, a(2), a(5), a(8), a(11)),
        ),
        K_CATMULL3 => {
            let closed = a(0) != 0.0;
            let uniform = a(1) != 0.0;
            let tension = a(2);
            let l = a(3) as usize;
            let pt = p.add(4);
            let (i0, i1, i2, i3, d0, d1, d2, w);
            if closed {
                // stored: the l points, then dt[k] between point k and point (k+1) % l
                let pp = l as f64 * t;
                let mut ip = pp as usize;
                w = pp - ip as f64;
                if ip == 0 {
                    ip = l; // intPoint += ( Math.floor( Math.abs( intPoint ) / l ) + 1 ) * l
                }
                i0 = (ip - 1) % l;
                i1 = ip % l;
                i2 = (ip + 1) % l;
                i3 = (ip + 2) % l;
                d0 = i0;
                d1 = i1;
                d2 = i2;
            } else {
                // stored: extrapolated first point, the l points, extrapolated last point (l + 2),
                // then dt[k] between stored point k and k + 1
                let pp = (l - 1) as f64 * t;
                let mut ip = pp as usize;
                let mut ww = pp - ip as f64;
                if ww == 0.0 && ip == l - 1 {
                    ip = l - 2;
                    ww = 1.0;
                }
                w = ww;
                i0 = ip;
                i1 = ip + 1;
                i2 = ip + 2;
                i3 = ip + 3;
                d0 = ip;
                d1 = ip + 1;
                d2 = ip + 2;
            }
            let q = |i: usize, c: usize| *pt.add(i * 3 + c);
            if uniform {
                let f = |c: usize| cubic_poly(q(i1, c), q(i2, c), tension * (q(i2, c) - q(i0, c)), tension * (q(i3, c) - q(i1, c)), w);
                (f(0), f(1), f(2))
            } else {
                let dt = pt.add(3 * if closed { l } else { l + 2 });
                let mut dt0 = *dt.add(d0);
                let mut dt1 = *dt.add(d1);
                let mut dt2 = *dt.add(d2);
                // safety check for repeated points
                if dt1 < 1e-4 {
                    dt1 = 1.0;
                }
                if dt0 < 1e-4 {
                    dt0 = dt1;
                }
                if dt2 < 1e-4 {
                    dt2 = dt1;
                }
                let f = |c: usize| nonuniform(q(i0, c), q(i1, c), q(i2, c), q(i3, c), dt0, dt1, dt2, w);
                (f(0), f(1), f(2))
            }
        }
        _ => (f64::NAN, f64::NAN, f64::NAN),
    }
}

/// Curve.getPoints( divisions ): out[ d ] = getPoint( d / divisions ), 3 f64 per point.
#[no_mangle]
pub unsafe extern "C" fn shape_curve_points(desc: *const f64, divisions: u32, out: *mut f64) {
    let kind = *desc as u32;
    let p = desc.add(1);
    for d in 0..=divisions {
        let (x, y, z) = eval(kind, p, d as f64 / divisions as f64);
        let o = out.add(d as usize * 3);
        *o = x;
        *o.add(1) = y;
        *o.add(2) = z;
    }
}

/// Curve.getLengths( divisions ): cumulative chord lengths, divisions + 1 values.
#[no_mangle]
pub unsafe extern "C" fn shape_curve_lengths(desc: *const f64, divisions: u32, out: *mut f64) {
    let kind = *desc as u32;
    let p = desc.add(1);
    let mut last = eval(kind, p, 0.0);
    let mut sum = 0.0f64;
    *out = 0.0;
    for d in 1..=divisions {
        let cur = eval(kind, p, d as f64 / divisions as f64);
        let (dx, dy, dz) = (cur.0 - last.0, cur.1 - last.1, cur.2 - last.2);
        sum += sqrt(dx * dx + dy * dy + dz * dz);
        *out.add(d as usize) = sum;
        last = cur;
    }
}

/// Curve.getUtoTmapping( u ) over a cached arc-length table of `il` entries.
#[inline(always)]
unsafe fn u_to_t(lengths: *const f64, il: usize, u: f64) -> f64 {
    let get = |i: i32| if i >= 0 && (i as usize) < il { *lengths.add(i as usize) } else { f64::NAN }; // undefined in arithmetic
    let target = u * *lengths.add(il - 1);
    // binary search for the index with largest value smaller than target u distance
    let (mut low, mut high) = (0i32, il as i32 - 1);
    while low <= high {
        let i = low + (high - low) / 2;
        let comparison = *lengths.add(i as usize) - target;
        if comparison < 0.0 {
            low = i + 1;
        } else if comparison > 0.0 {
            high = i - 1;
        } else {
            high = i;
            break;
        }
    }
    let i = high;
    if get(i) == target {
        return i as f64 / (il - 1) as f64;
    }
    // we could get finer grain at lengths, or use simple interpolation between two points
    let length_before = get(i);
    let length_after = get(i + 1);
    let segment_length = length_after - length_before;
    // determine where we are between the 'before' and 'after' points
    let segment_fraction = (target - length_before) / segment_length;
    // add that fractional amount to t
    (i as f64 + segment_fraction) / (il - 1) as f64
}

#[inline(always)]
fn is_line(kind: u32) -> bool {
    kind == K_LINE2 || kind == K_LINE3
}

/// Curve.getSpacedPoints( divisions ): out[ d ] = getPointAt( d / divisions ).
/// LineCurve / LineCurve3 override getPointAt to getPoint (no arc-length mapping).
#[no_mangle]
pub unsafe extern "C" fn shape_curve_spaced(desc: *const f64, lengths: *const f64, il: u32, divisions: u32, out: *mut f64) {
    let kind = *desc as u32;
    let p = desc.add(1);
    for d in 0..=divisions {
        let u = d as f64 / divisions as f64;
        let t = if is_line(kind) { u } else { u_to_t(lengths, il as usize, u) };
        let (x, y, z) = eval(kind, p, t);
        let o = out.add(d as usize * 3);
        *o = x;
        *o.add(1) = y;
        *o.add(2) = z;
    }
}

/// CurvePath.getSpacedPoints( divisions ): out[ d ] = CurvePath.getPoint( d / divisions ). `curves`: per curve the
/// addresses of its descriptor and of its arc-length table, and the table's length. `ends`: the path's cumulative
/// curve lengths, `nc` finite values, the last not negative. Returns 0 when some point has no curve (stock gives null) or no t.
#[no_mangle]
pub unsafe extern "C" fn shape_path_spaced(curves: *const u32, nc: u32, ends: *const f64, divisions: u32, out: *mut f64) -> u32 {
    let nc = nc as usize;
    let total = *ends.add(nc - 1);
    let mut i = 0; // the first curve that ends at or after d: never one before the last point's
    for k in 0..=divisions {
        let d = k as f64 / divisions as f64 * total;
        while i < nc && !(*ends.add(i) >= d) {
            i += 1;
        }
        if i == nc {
            return 0;
        }
        let c = curves.add(i * 3);
        let desc = *c as *const f64;
        let lengths = *c.add(1) as *const f64;
        let il = *c.add(2) as usize;
        let segment_length = *lengths.add(il - 1);
        let u = if segment_length == 0.0 { 0.0 } else { 1.0 - (*ends.add(i) - d) / segment_length };
        let kind = *desc as u32;
        let t = if is_line(kind) { u } else { u_to_t(lengths, il, u) };
        if t != t {
            return 0; // the lengths are out of date: stock works on undefined entries, and may throw
        }
        let (x, y, z) = eval(kind, desc.add(1), t);
        let o = out.add(k as usize * 3);
        *o = x;
        *o.add(1) = y;
        *o.add(2) = z;
    }
    1
}

// ---- Frenet frames (Curve.computeFrenetFrames) ----------------------------------------------------

#[inline(always)]
fn cross(a: (f64, f64, f64), b: (f64, f64, f64)) -> (f64, f64, f64) {
    (a.1 * b.2 - a.2 * b.1, a.2 * b.0 - a.0 * b.2, a.0 * b.1 - a.1 * b.0)
}

#[inline(always)]
fn dot(a: (f64, f64, f64), b: (f64, f64, f64)) -> f64 {
    a.0 * b.0 + a.1 * b.1 + a.2 * b.2
}

#[inline(always)]
fn length(a: (f64, f64, f64)) -> f64 {
    sqrt(a.0 * a.0 + a.1 * a.1 + a.2 * a.2)
}

/// Vector3.normalize: divideScalar( length() || 1 ) = multiplyScalar( 1 / ... )
#[inline(always)]
fn normalize(a: (f64, f64, f64)) -> (f64, f64, f64) {
    let len = length(a);
    let s = 1.0 / if truthy(len) { len } else { 1.0 };
    (a.0 * s, a.1 * s, a.2 * s)
}

#[inline(always)]
unsafe fn rd3(p: *const f64, i: usize) -> (f64, f64, f64) {
    (*p.add(i * 3), *p.add(i * 3 + 1), *p.add(i * 3 + 2))
}

#[inline(always)]
unsafe fn wr3(p: *mut f64, i: usize, v: (f64, f64, f64)) {
    *p.add(i * 3) = v.0;
    *p.add(i * 3 + 1) = v.1;
    *p.add(i * 3 + 2) = v.2;
}

/// v.applyMatrix4( mat.makeRotationAxis( axis, angle ) ) given c = cos( angle ), s = sin( angle )
#[inline(always)]
fn rotate(v: (f64, f64, f64), axis: (f64, f64, f64), c: f64, s: f64) -> (f64, f64, f64) {
    let t = 1.0 - c;
    let (x, y, z) = axis;
    let (tx, ty) = (t * x, t * y);
    let (e0, e4, e8) = (tx * x + c, tx * y - s * z, tx * z + s * y);
    let (e1, e5, e9) = (tx * y + s * z, ty * y + c, ty * z - s * x);
    let (e2, e6, e10) = (tx * z - s * y, ty * z + s * x, t * z * z + c);
    let (vx, vy, vz) = v;
    let w = 1.0 / (0.0 * vx + 0.0 * vy + 0.0 * vz + 1.0);
    ((e0 * vx + e4 * vy + e8 * vz + 0.0) * w, (e1 * vx + e5 * vy + e9 * vz + 0.0) * w, (e2 * vx + e6 * vy + e10 * vz + 0.0) * w)
}

/// Pass A. tangents[ i ] = getTangentAt( i / segments ) for i in 0..=segments (3 f64 each), and for
/// i in 1..=segments aux[ i ] = [ axis.x, axis.y, axis.z, clamp( t[i-1] . t[i] ), rotates?, -, - ]
/// (7 f64 each; the glue fills the last two with cos and sin of acos( aux[3] ) when aux[4] != 0).
#[no_mangle]
pub unsafe extern "C" fn shape_frames_a(desc: *const f64, lengths: *const f64, il: u32, segments: u32, tangents: *mut f64, aux: *mut f64) {
    let kind = *desc as u32;
    let p = desc.add(1);
    for i in 0..=segments as usize {
        let tan = if kind == K_LINE3 {
            // LineCurve3.getTangent: subVectors( v2, v1 ).normalize()
            normalize((*p.add(3) - *p, *p.add(4) - *p.add(1), *p.add(5) - *p.add(2)))
        } else {
            let t = u_to_t(lengths, il as usize, i as f64 / segments as f64);
            let delta = 0.0001;
            let mut t1 = t - delta;
            let mut t2 = t + delta;
            // Capping in case of danger
            if t1 < 0.0 {
                t1 = 0.0;
            }
            if t2 > 1.0 {
                t2 = 1.0;
            }
            let pt1 = eval(kind, p, t1);
            let pt2 = eval(kind, p, t2);
            normalize((pt2.0 - pt1.0, pt2.1 - pt1.1, pt2.2 - pt1.2))
        };
        wr3(tangents, i, tan);
    }
    for i in 1..=segments as usize {
        let (a, b) = (rd3(tangents, i - 1), rd3(tangents, i));
        let mut vec = cross(a, b);
        let o = aux.add(i * 7);
        let rotates = length(vec) > f64::EPSILON;
        let mut d = 0.0;
        if rotates {
            vec = normalize(vec);
            d = dot(a, b);
            // clamp( d, - 1, 1 ) = Math.max( - 1, Math.min( 1, d ) )
            d = js_max(-1.0, js_min(1.0, d));
        }
        *o = vec.0;
        *o.add(1) = vec.1;
        *o.add(2) = vec.2;
        *o.add(3) = d;
        *o.add(4) = if rotates { 1.0 } else { 0.0 };
    }
}

/// Pass B: normals and binormals from the tangents and the per-segment rotations.
#[no_mangle]
pub unsafe extern "C" fn shape_frames_b(segments: u32, tangents: *const f64, aux: *const f64, normals: *mut f64, binormals: *mut f64) {
    // select an initial normal vector perpendicular to the first tangent vector,
    // and in the direction of the minimum tangent xyz component
    let t0 = rd3(tangents, 0);
    let mut normal = (0.0, 0.0, 0.0);
    let mut min = f64::MAX;
    let (tx, ty, tz) = (t0.0.abs(), t0.1.abs(), t0.2.abs());
    if tx <= min {
        min = tx;
        normal = (1.0, 0.0, 0.0);
    }
    if ty <= min {
        min = ty;
        normal = (0.0, 1.0, 0.0);
    }
    if tz <= min {
        normal = (0.0, 0.0, 1.0);
    }
    let vec = normalize(cross(t0, normal));
    let n0 = cross(t0, vec);
    wr3(normals, 0, n0);
    wr3(binormals, 0, cross(t0, n0));

    // compute the slowly-varying normal and binormal vectors for each segment on the curve
    for i in 1..=segments as usize {
        let mut nrm = rd3(normals, i - 1);
        let o = aux.add(i * 7);
        if *o.add(4) != 0.0 {
            nrm = rotate(nrm, (*o, *o.add(1), *o.add(2)), *o.add(5), *o.add(6));
        }
        wr3(normals, i, nrm);
        wr3(binormals, i, cross(rd3(tangents, i), nrm));
    }
}

/// Pass C (closed curves): twist normals[ i ] about tangents[ i ] by theta * i; cs = [ cos, sin ] per i.
#[no_mangle]
pub unsafe extern "C" fn shape_frames_c(segments: u32, tangents: *const f64, cs: *const f64, normals: *mut f64, binormals: *mut f64) {
    for i in 1..=segments as usize {
        let t = rd3(tangents, i);
        let nrm = rotate(rd3(normals, i), t, *cs.add(i * 2), *cs.add(i * 2 + 1));
        wr3(normals, i, nrm);
        wr3(binormals, i, cross(t, nrm));
    }
}

/// TubeGeometry buffers. `pts`, `normals`, `binormals`: tubular + 1 rows of 3 f64 (path.getPointAt
/// and the frames); `sin`, `cos`: radial + 1 values of Math.sin( v ) and - Math.cos( v ).
/// Curve.computeFrenetFrames in one call: passes a, b (and c when `closed`) with the angles between
/// them taken from the host's acos / cos / sin, as stock does.
#[no_mangle]
pub unsafe extern "C" fn shape_frames(
    desc: *const f64,
    lengths: *const f64,
    il: u32,
    segments: u32,
    closed: u32,
    tangents: *mut f64,
    aux: *mut f64,
    normals: *mut f64,
    binormals: *mut f64,
) {
    shape_frames_a(desc, lengths, il, segments, tangents, aux);
    let seg = segments as usize;
    for i in 1..=seg {
        let o = aux.add(i * 7);
        if *o.add(4) != 0.0 {
            let theta = js_acos(*o.add(3));
            *o.add(5) = js_cos(theta);
            *o.add(6) = js_sin(theta);
        }
    }
    shape_frames_b(segments, tangents, aux, normals, binormals);
    // if the curve is closed, postprocess the vectors so the first and last normal vectors are the same
    if closed != 0 {
        let a = rd3(normals, 0);
        let b = rd3(normals, seg);
        let mut theta = js_acos(js_max(-1.0, js_min(1.0, a.0 * b.0 + a.1 * b.1 + a.2 * b.2)));
        theta /= segments as f64;
        // tangents[ 0 ].dot( vec.crossVectors( normals[ 0 ], normals[ segments ] ) ) > 0
        let c = (a.1 * b.2 - a.2 * b.1, a.2 * b.0 - a.0 * b.2, a.0 * b.1 - a.1 * b.0);
        let t = rd3(tangents, 0);
        if t.0 * c.0 + t.1 * c.1 + t.2 * c.2 > 0.0 {
            theta = -theta;
        }
        for i in 1..=seg {
            let angle = theta * i as f64;
            *aux.add(i * 2) = js_cos(angle);
            *aux.add(i * 2 + 1) = js_sin(angle);
        }
        shape_frames_c(segments, tangents, aux, normals, binormals);
    }
}

#[no_mangle]
pub unsafe extern "C" fn shape_tube(
    pts: *const f64,
    normals: *const f64,
    binormals: *const f64,
    sin: *const f64,
    cos: *const f64,
    radius: f64,
    tubular: u32,
    radial: u32,
    closed: u32,
    out_pos: *mut f32,
    out_nrm: *mut f32,
    out_uv: *mut f32,
    out_idx: *mut u32,
) {
    // the ring's sines and cosines, from the host as in stock
    {
        let (sin, cos) = (sin as *mut f64, cos as *mut f64);
        for j in 0..=radial as usize {
            let v = j as f64 / radial as f64 * core::f64::consts::PI * 2.0;
            *sin.add(j) = js_sin(v);
            *cos.add(j) = -js_cos(v);
        }
    }
    let (ts, rs) = (tubular as usize, radial as usize);
    let mut o = 0usize;
    for row in 0..=ts {
        // the last row repeats segment 0 on a closed tube
        let i = if row == ts && closed != 0 { 0 } else { row };
        let pp = rd3(pts, i);
        let nn = rd3(normals, i);
        let bb = rd3(binormals, i);
        for j in 0..=rs {
            let (s, c) = (*sin.add(j), *cos.add(j));
            let nrm = normalize((c * nn.0 + s * bb.0, c * nn.1 + s * bb.1, c * nn.2 + s * bb.2));
            *out_nrm.add(o) = nrm.0 as f32;
            *out_nrm.add(o + 1) = nrm.1 as f32;
            *out_nrm.add(o + 2) = nrm.2 as f32;
            *out_pos.add(o) = (pp.0 + radius * nrm.0) as f32;
            *out_pos.add(o + 1) = (pp.1 + radius * nrm.1) as f32;
            *out_pos.add(o + 2) = (pp.2 + radius * nrm.2) as f32;
            o += 3;
        }
    }
    let mut u = 0usize;
    for i in 0..=ts {
        for j in 0..=rs {
            *out_uv.add(u) = (i as f64 / ts as f64) as f32;
            *out_uv.add(u + 1) = (j as f64 / rs as f64) as f32;
            u += 2;
        }
    }
    let mut k = 0usize;
    let r1 = radial + 1;
    for j in 1..=tubular {
        for i in 1..=radial {
            let a = r1 * (j - 1) + (i - 1);
            let b = r1 * j + (i - 1);
            let c = r1 * j + i;
            let d = r1 * (j - 1) + i;
            *out_idx.add(k) = a;
            *out_idx.add(k + 1) = b;
            *out_idx.add(k + 2) = d;
            *out_idx.add(k + 3) = b;
            *out_idx.add(k + 4) = c;
            *out_idx.add(k + 5) = d;
            k += 6;
        }
    }
}

// ---- path programs: CurvePath.getPoints for every ring of a shape ---------------------------------
// prog = [ nrings, ring* ]; ring = [ ncurves, autoClose, curve* ];
// curve = [ kind, resolution, params... ] (K_LITERAL2: resolution is the point count).

#[inline(always)]
unsafe fn curve_params(kind: u32, res: u32, p: *const f64) -> usize {
    match kind {
        K_LINE2 => 4,
        K_QUAD2 => 6,
        K_CUBIC2 => 8,
        K_SPLINE2 => 1 + 2 * (*p as usize),
        K_ELLIPSE2 => 9,
        _ => 2 * res as usize,
    }
}

static mut LAST_AUTO_CLOSED: bool = false;

/// CurvePath.getPoints for one ring into `out` (x,y pairs). Returns the next ring; `len` gets the
/// point count.
unsafe fn sample_ring(mut d: *const f64, out: *mut f64, len: &mut usize) -> *const f64 {
    let ncurves = *d as usize;
    let auto_close = *d.add(1) != 0.0;
    d = d.add(2);
    let mut n = 0usize;
    let (mut lx, mut ly) = (0.0f64, 0.0f64);
    for _ in 0..ncurves {
        let kind = *d as u32;
        let res = *d.add(1) as u32;
        let p = d.add(2);
        let count = if kind == K_LITERAL2 { res } else { res + 1 };
        for j in 0..count {
            let (x, y) = if kind == K_LITERAL2 {
                (*p.add(j as usize * 2), *p.add(j as usize * 2 + 1))
            } else {
                let (x, y, _) = eval(kind, p, j as f64 / res as f64);
                (x, y)
            };
            if n > 0 && lx == x && ly == y {
                continue; // ensures no consecutive points are duplicates
            }
            *out.add(n * 2) = x;
            *out.add(n * 2 + 1) = y;
            lx = x;
            ly = y;
            n += 1;
        }
        d = p.add(curve_params(kind, res, p));
    }
    LAST_AUTO_CLOSED = false;
    if auto_close && n > 1 && !(lx == *out && ly == *out.add(1)) {
        *out.add(n * 2) = *out;
        *out.add(n * 2 + 1) = *out.add(1);
        n += 1;
        LAST_AUTO_CLOSED = true;
    }
    *len = n;
    d
}

unsafe fn all_finite(p: *const f64, words: usize) -> bool {
    for k in 0..words {
        if !finite(*p.add(k)) {
            return false;
        }
    }
    true
}

/// ShapeUtils.area
unsafe fn ring_area(pts: *const f64, n: usize) -> f64 {
    let mut a = 0.0f64;
    if n == 0 {
        return a * 0.5;
    }
    let mut p = n - 1;
    for q in 0..n {
        a += *pts.add(p * 2) * *pts.add(q * 2 + 1) - *pts.add(q * 2) * *pts.add(p * 2 + 1);
        p = q;
    }
    a * 0.5
}

/// ShapeUtils.area over x,y pairs already in scratch memory.
#[no_mangle]
pub unsafe extern "C" fn shape_area(pts: *const f64, n: u32) -> f64 {
    ring_area(pts, n as usize)
}

unsafe fn ring_reverse(pts: *mut f64, n: usize) {
    if n < 2 {
        return;
    }
    let (mut i, mut j) = (0usize, n - 1);
    while i < j {
        let (ax, ay) = (*pts.add(i * 2), *pts.add(i * 2 + 1));
        *pts.add(i * 2) = *pts.add(j * 2);
        *pts.add(i * 2 + 1) = *pts.add(j * 2 + 1);
        *pts.add(j * 2) = ax;
        *pts.add(j * 2 + 1) = ay;
        i += 1;
        j -= 1;
    }
}

pub const R_DEGENERATE: i32 = -3; // a ring too short for the port to mirror stock's corner cases
pub const R_NAN: i32 = -4;

/// Samples every ring of `prog` into `pts`; ring r occupies rings[2r] (first point) .. + rings[2r+1].
unsafe fn sample_rings(prog: *const f64, pts: *mut f64, rings: *mut u32) -> usize {
    let nrings = *prog as usize;
    let mut d = prog.add(1);
    let mut at = 0usize;
    for r in 0..nrings {
        let mut len = 0usize;
        d = sample_ring(d, pts.add(at * 2), &mut len);
        *rings.add(r * 2) = at as u32;
        *rings.add(r * 2 + 1) = len as u32;
        at += len;
    }
    at
}

/// ShapeUtils.triangulateShape( rings[0], rings[1..] ) on x,y pairs at `src`: removeDupEndPts on
/// each ring, then earcut. Indices are positions in the de-duplicated concatenation, as in stock.
unsafe fn triangulate_rings(src: *const f64, rings: *const u32, nrings: usize, p: *const f64) -> i32 {
    let ed = *p.add(3) as u32 as *mut f64;
    let hidx = *p.add(4) as u32 as *mut u32;
    let mut n = 0usize;
    for r in 0..nrings {
        let start = *rings.add(r * 2) as usize;
        let mut len = *rings.add(r * 2 + 1) as usize;
        let s = src.add(start * 2);
        if len > 2 && *s.add((len - 1) * 2) == *s && *s.add((len - 1) * 2 + 1) == *s.add(1) {
            len -= 1; // removeDupEndPts
        }
        if r > 0 {
            *hidx.add(r - 1) = n as u32;
        }
        core::ptr::copy_nonoverlapping(s, ed.add(n * 2), len * 2);
        n += len;
    }
    earcut(
        ed,
        n as u32,
        hidx,
        (nrings - 1) as u32,
        *p.add(8) as u32 as *mut Node,
        *p.add(9) as u32,
        *p.add(6) as u32 as *mut u32,
        *p.add(7) as u32,
        *p.add(5) as u32 as *mut u32,
    )
}

// ---- ShapePath.toShapes classification ------------------------------------------------------------

#[repr(C)]
pub struct Entry {
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
    ix: f64,
    iy: f64,
    abs_area: f64,
    start: u32,
    len: u32,
    sub: u32,
    winding: i32,
    container: i32,
    exclude: u32,
    role: u32,
    _pad: u32,
}

unsafe fn point_in_polygon(px: f64, py: f64, poly: *const f64, n: usize) -> bool {
    let mut inside = false;
    if n == 0 {
        return inside;
    }
    let mut j = n - 1;
    for i in 0..n {
        let (ax, ay) = (*poly.add(i * 2), *poly.add(i * 2 + 1));
        let (bx, by) = (*poly.add(j * 2), *poly.add(j * 2 + 1));
        if (ay > py) != (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// The subpath analysis of ShapePath.toShapes. `prog` holds one ring per subpath. Writes, per
/// retained entry in area-descending order, out = [ subpath index, role (0 excluded, 1 outer,
/// 2 hole), container (position in this list, - 1 none) ] and returns the entry count, or a
/// negative R_* code for stock. `entries`: one per subpath; `order`: 2 u32 per subpath.
#[no_mangle]
pub unsafe extern "C" fn shape_classify(prog: *const f64, evenodd: u32, pts: *mut f64, entries: *mut Entry, order: *mut u32, out: *mut i32) -> i32 {
    let nsub = *prog as usize;
    let mut d = prog.add(1);
    let mut at = 0usize;
    let mut ne = 0usize;

    for sub in 0..nsub {
        let mut len = 0usize;
        let ring = pts.add(at * 2);
        d = sample_ring(d, ring, &mut len);
        if !all_finite(ring, len * 2) {
            return R_NAN;
        }
        if len < 3 {
            continue;
        }
        let area = ring_area(ring, len);
        if !finite(area) {
            return R_NAN;
        }
        if area == 0.0 {
            continue;
        }
        // Box2.expandByPoint over the points, then getCenter
        let (mut min_x, mut min_y) = (f64::INFINITY, f64::INFINITY);
        let (mut max_x, mut max_y) = (f64::NEG_INFINITY, f64::NEG_INFINITY);
        for i in 0..len {
            let (x, y) = (*ring.add(i * 2), *ring.add(i * 2 + 1));
            min_x = js_min(min_x, x);
            min_y = js_min(min_y, y);
            max_x = js_max(max_x, x);
            max_y = js_max(max_y, y);
        }
        // getInteriorPoint
        let mut ix = (min_x + max_x) * 0.5;
        let iy = (min_y + max_y) * 0.5;
        if !point_in_polygon(ix, iy, ring, len) {
            // intercepts.sort( ( a, b ) => a - b ) then the first two: a stable two-smallest scan
            let (mut m0, mut m1) = (0.0f64, 0.0f64);
            let mut count = 0usize;
            for i in 0..len {
                let k = (i + 1) % len;
                let (ax, ay) = (*ring.add(i * 2), *ring.add(i * 2 + 1));
                let (bx, by) = (*ring.add(k * 2), *ring.add(k * 2 + 1));
                // Half-open crossing rule
                if (ay > iy) != (by > iy) {
                    let x = ax + (iy - ay) * (bx - ax) / (by - ay);
                    if x != x {
                        return R_NAN; // a NaN in the sort: host-dependent order
                    }
                    if count == 0 {
                        m0 = x;
                    } else if x < m0 {
                        m1 = m0;
                        m0 = x;
                    } else if count == 1 || x < m1 {
                        m1 = x;
                    }
                    count += 1;
                }
            }
            if count > 1 {
                ix = (m0 + m1) / 2.0;
            }
        }
        *entries.add(ne) = Entry {
            min_x,
            min_y,
            max_x,
            max_y,
            ix,
            iy,
            abs_area: area.abs(),
            start: at as u32,
            len: len as u32,
            sub: sub as u32,
            winding: if area < 0.0 { -1 } else { 1 },
            container: -1,
            exclude: 0,
            role: 0,
            _pad: 0,
        };
        *order.add(ne) = ne as u32;
        ne += 1;
        at += len;
    }

    // entries.sort( ( a, b ) => b.absArea - a.absArea ), stable
    let ord = merge_sort(order, ne, |a, b| (*entries.add(b as usize)).abs_area - (*entries.add(a as usize)).abs_area > 0.0);

    let inside = |w: i32| if evenodd != 0 { (w & 1) != 0 } else { w != 0 };

    for i in 0..ne {
        let e = entries.add(*ord.add(i) as usize);
        let mut container_winding = 0i32;
        let mut j = i;
        while j > 0 {
            j -= 1;
            let c = entries.add(*ord.add(j) as usize);
            // candidate.boundingBox.containsBox( entry.boundingBox )
            if !((*c).min_x <= (*e).min_x && (*e).max_x <= (*c).max_x && (*c).min_y <= (*e).min_y && (*e).max_y <= (*c).max_y) {
                continue;
            }
            if !point_in_polygon((*e).ix, (*e).iy, pts.add((*c).start as usize * 2), (*c).len as usize) {
                continue;
            }
            (*e).container = if (*c).exclude != 0 { (*c).container } else { j as i32 };
            container_winding = (*c).winding;
            (*e).winding += container_winding;
            break;
        }
        if inside((*e).winding) == inside(container_winding) {
            (*e).exclude = 1;
        }
    }

    for i in 0..ne {
        let e = entries.add(*ord.add(i) as usize);
        if (*e).exclude == 0 {
            let c = (*e).container;
            (*e).role = if c < 0 || (*entries.add(*ord.add(c as usize) as usize)).role == 2 { 1 } else { 2 };
        }
        *out.add(i * 3) = (*e).sub as i32;
        *out.add(i * 3 + 1) = (*e).role as i32;
        *out.add(i * 3 + 2) = (*e).container;
    }
    ne as i32
}

// ---- ShapeGeometry ---------------------------------------------------------------------------------
// Parameter block: f64 words (pointers are byte offsets).
//  0 prog   1 pts (x,y f64)   2 rings (u32 start,len)   3 earcut data   4 hole starts (u32)
//  5 queue (2 u32 per hole)   6 tris (u32)   7 tris capacity   8 nodes   9 node capacity
// 10 out position (f32)   11 out uv (f32)

const P_VLEN: usize = 30;

/// One shape of ShapeGeometry.addShape. In: 12 out normal (f32), 13 out index (u32), 14 index
/// offset. Out: 30 vertex count, 31 index count. Returns 0, or a negative R_* code for stock.
#[no_mangle]
pub unsafe extern "C" fn shape_flat(p: *mut f64) -> i32 {
    let a = |i: usize| *p.add(i);
    let prog = a(0) as u32 as *const f64;
    let pts = a(1) as u32 as *mut f64;
    let rings = a(2) as u32 as *mut u32;
    let nrings = *prog as usize;

    let total = sample_rings(prog, pts, rings);
    if !all_finite(pts, total * 2) {
        return R_NAN;
    }
    for r in 0..nrings {
        let ring = pts.add(*rings.add(r * 2) as usize * 2);
        let len = *rings.add(r * 2 + 1) as usize;
        if len < if r == 0 { 3 } else { 1 } {
            return R_DEGENERATE;
        }
        // check direction of vertices: the contour is made clockwise, holes counter-clockwise
        let cw = ring_area(ring, len) < 0.0;
        if (r == 0 && !cw) || (r > 0 && cw) {
            ring_reverse(ring, len);
        }
    }

    let count = triangulate_rings(pts, rings, nrings, p);
    if count < 0 {
        return count;
    }

    // vertices, normals, uvs: the de-duplicated concatenation triangulate_rings left in `ed`
    let ed = a(3) as u32 as *const f64;
    let vlen = {
        let mut n = 0usize;
        for r in 0..nrings {
            let start = *rings.add(r * 2) as usize;
            let mut len = *rings.add(r * 2 + 1) as usize;
            let s = pts.add(start * 2);
            if len > 2 && *s.add((len - 1) * 2) == *s && *s.add((len - 1) * 2 + 1) == *s.add(1) {
                len -= 1;
            }
            n += len;
        }
        n
    };
    let pos = a(10) as u32 as *mut f32;
    let uv = a(11) as u32 as *mut f32;
    let nrm = a(12) as u32 as *mut f32;
    for i in 0..vlen {
        let (x, y) = (*ed.add(i * 2) as f32, *ed.add(i * 2 + 1) as f32);
        *pos.add(i * 3) = x;
        *pos.add(i * 3 + 1) = y;
        *pos.add(i * 3 + 2) = 0.0;
        *nrm.add(i * 3) = 0.0;
        *nrm.add(i * 3 + 1) = 0.0;
        *nrm.add(i * 3 + 2) = 1.0;
        *uv.add(i * 2) = x;
        *uv.add(i * 2 + 1) = y;
    }
    let idx = a(13) as u32 as *mut u32;
    let off = a(14) as u32;
    let tris = a(6) as u32 as *const u32;
    for i in 0..count as usize {
        *idx.add(i) = *tris.add(i) + off;
    }
    *p.add(P_VLEN) = vlen as f64;
    *p.add(P_VLEN + 1) = count as f64;
    0
}

// ---- ExtrudeGeometry -------------------------------------------------------------------------------

/// mergeOverlappingPoints: drops points within a relative 1e-10 of their predecessor, the first
/// point(s) included when they close onto the last. Returns the new (start, len) inside `pts`.
unsafe fn merge_overlapping(pts: *mut f64, len: usize) -> (usize, usize) {
    if len == 0 {
        return (0, 0);
    }
    const THRESHOLD: f64 = 1e-10;
    const THRESHOLD_SQ: f64 = THRESHOLD * THRESHOLD;
    #[inline(always)]
    fn close(cx: f64, cy: f64, px: f64, py: f64) -> bool {
        let dx = cx - px;
        let dy = cy - py;
        let dist_sq = dx * dx + dy * dy;
        let scale = js_max(js_max(js_max(cx.abs(), cy.abs()), px.abs()), py.abs());
        let threshold_sq_scaled = THRESHOLD_SQ * scale * scale;
        dist_sq <= threshold_sq_scaled
    }
    let (mut px, mut py) = (*pts, *pts.add(1));
    let mut w = 1usize;
    for r in 1..len {
        let (cx, cy) = (*pts.add(r * 2), *pts.add(r * 2 + 1));
        if close(cx, cy, px, py) {
            continue;
        }
        *pts.add(w * 2) = cx;
        *pts.add(w * 2 + 1) = cy;
        w += 1;
        px = cx;
        py = cy;
    }
    // the wrap-around step: index 0 against the last kept point, repeatedly
    let mut head = 0usize;
    while head < w {
        if close(*pts.add(head * 2), *pts.add(head * 2 + 1), px, py) {
            head += 1;
        } else {
            break;
        }
    }
    (head, w - head)
}

#[inline(always)]
fn sign_eq(a: f64, b: f64) -> bool {
    // Math.sign( a ) === Math.sign( b )
    (a > 0.0 && b > 0.0) || (a < 0.0 && b < 0.0) || (a == 0.0 && b == 0.0)
}

/// getBevelVec
#[inline(always)]
fn bevel_vec(pt: (f64, f64), prev: (f64, f64), next: (f64, f64)) -> (f64, f64) {
    let (v_trans_x, v_trans_y, shrink_by);
    let (v_prev_x, v_prev_y) = (pt.0 - prev.0, pt.1 - prev.1);
    let (v_next_x, v_next_y) = (next.0 - pt.0, next.1 - pt.1);
    let v_prev_lensq = v_prev_x * v_prev_x + v_prev_y * v_prev_y;
    // check for collinear edges
    let collinear0 = v_prev_x * v_next_y - v_prev_y * v_next_x;
    if collinear0.abs() > f64::EPSILON {
        // not collinear: length of vectors for normalizing
        let v_prev_len = sqrt(v_prev_lensq);
        let v_next_len = sqrt(v_next_x * v_next_x + v_next_y * v_next_y);
        // shift adjacent points by unit vectors to the left
        let pt_prev_shift_x = prev.0 - v_prev_y / v_prev_len;
        let pt_prev_shift_y = prev.1 + v_prev_x / v_prev_len;
        let pt_next_shift_x = next.0 - v_next_y / v_next_len;
        let pt_next_shift_y = next.1 + v_next_x / v_next_len;
        // scaling factor for v_prev to intersection point
        let sf = ((pt_next_shift_x - pt_prev_shift_x) * v_next_y - (pt_next_shift_y - pt_prev_shift_y) * v_next_x)
            / (v_prev_x * v_next_y - v_prev_y * v_next_x);
        // vector from inPt to intersection point
        v_trans_x = pt_prev_shift_x + v_prev_x * sf - pt.0;
        v_trans_y = pt_prev_shift_y + v_prev_y * sf - pt.1;
        // Don't normalize!, otherwise sharp corners become ugly but prevent crazy spikes
        let v_trans_lensq = v_trans_x * v_trans_x + v_trans_y * v_trans_y;
        if v_trans_lensq <= 2.0 {
            return (v_trans_x, v_trans_y);
        } else {
            shrink_by = sqrt(v_trans_lensq / 2.0);
        }
    } else {
        // handle special case of collinear edges
        let mut direction_eq = false; // assumes: opposite
        if v_prev_x > f64::EPSILON {
            if v_next_x > f64::EPSILON {
                direction_eq = true;
            }
        } else if v_prev_x < -f64::EPSILON {
            if v_next_x < -f64::EPSILON {
                direction_eq = true;
            }
        } else if sign_eq(v_prev_y, v_next_y) {
            direction_eq = true;
        }
        if direction_eq {
            v_trans_x = -v_prev_y;
            v_trans_y = v_prev_x;
            shrink_by = sqrt(v_prev_lensq);
        } else {
            v_trans_x = v_prev_x;
            v_trans_y = v_prev_y;
            shrink_by = sqrt(v_prev_lensq / 2.0);
        }
    }
    (v_trans_x / shrink_by, v_trans_y / shrink_by)
}

/// One shape of ExtrudeGeometry.addShape with the default (world) UV generator.
/// In (beyond the common block): 12 movements (2 f64 per vertex), 13 placeholder (3 f64 per layer
/// vertex), 14 steps, 15 depth, 16 bevelEnabled, 17 bevelSize, 18 bevelOffset, 19 bevelSegments,
/// 20 z table, 21 bs table (bevelSegments f64 each: bevelThickness * cos( t pi/2 ),
/// bevelSize * sin( t pi/2 ) + bevelOffset), 22 extrudeByPath, 23 path points, 24 path normals,
/// 25 path binormals (steps + 1 rows of 3 f64), 26 tmp (2 f64 per vertex).
/// Out: 30 vertices per layer, 31 lid vertex count, 32 side vertex count.
/// Returns 0, or a negative R_* code for stock.
#[no_mangle]
pub unsafe extern "C" fn shape_extrude(p: *mut f64) -> i32 {
    let a = |i: usize| *p.add(i);
    let prog = a(0) as u32 as *const f64;
    let pts = a(1) as u32 as *mut f64;
    let rings = a(2) as u32 as *mut u32;
    let mov = a(12) as u32 as *mut f64;
    let ph = a(13) as u32 as *mut f64;
    let steps = a(14) as usize;
    let depth = a(15);
    let bevel_enabled = a(16) != 0.0;
    let bevel_size = a(17);
    let bevel_offset = a(18);
    let bevel_segments = a(19) as usize;
    let ztab = a(20) as u32 as *const f64;
    let bstab = a(21) as u32 as *const f64;
    let by_path = a(22) != 0.0;
    let path_pts = a(23) as u32 as *const f64;
    let path_nrm = a(24) as u32 as *const f64;
    let path_bin = a(25) as u32 as *const f64;
    let nrings = *prog as usize;

    let total = sample_rings(prog, pts, rings);
    if !all_finite(pts, total * 2) {
        return R_NAN;
    }

    // orientation
    let ring_ptr = |r: usize| pts.add(*rings.add(r * 2) as usize * 2);
    let ring_len = |r: usize| *rings.add(r * 2 + 1) as usize;
    let reverse = !(ring_area(ring_ptr(0), ring_len(0)) < 0.0);
    if reverse {
        ring_reverse(ring_ptr(0), ring_len(0));
        // Maybe we should also check if holes are in the opposite direction, just to be safe ...
        for h in 1..nrings {
            if ring_area(ring_ptr(h), ring_len(h)) < 0.0 {
                ring_reverse(ring_ptr(h), ring_len(h));
            }
        }
    }

    // mergeOverlappingPoints, then pack the rings: `pts` becomes `vertices` (contour, then holes)
    let mut vlen = 0usize;
    for r in 0..nrings {
        let src = ring_ptr(r);
        let (head, len) = merge_overlapping(src, ring_len(r));
        if len < 3 {
            return R_DEGENERATE;
        }
        core::ptr::copy(src.add(head * 2), pts.add(vlen * 2), len * 2);
        *rings.add(r * 2) = vlen as u32;
        *rings.add(r * 2 + 1) = len as u32;
        vlen += len;
    }
    let pt = |i: usize| (*pts.add(i * 2), *pts.add(i * 2 + 1));

    // Find directions for point movement
    for r in 0..nrings {
        let (start, il) = (*rings.add(r * 2) as usize, *rings.add(r * 2 + 1) as usize);
        for i in 0..il {
            let j = if i == 0 { il - 1 } else { i - 1 };
            let k = if i + 1 == il { 0 } else { i + 1 };
            let m = bevel_vec(pt(start + i), pt(start + j), pt(start + k));
            *mov.add((start + i) * 2) = m.0;
            *mov.add((start + i) * 2 + 1) = m.1;
        }
    }
    // scalePt2
    let scaled = |i: usize, size: f64| {
        let (x, y) = pt(i);
        (x + *mov.add(i * 2) * size, y + *mov.add(i * 2 + 1) * size)
    };

    let mut nph = 0usize; // placeholder vertices written
    macro_rules! v {
        ($x:expr, $y:expr, $z:expr) => {{
            *ph.add(nph * 3) = $x;
            *ph.add(nph * 3 + 1) = $y;
            *ph.add(nph * 3 + 2) = $z;
            nph += 1;
        }};
    }

    let flen;
    if bevel_segments == 0 {
        let count = triangulate_rings(pts, rings, nrings, p);
        if count < 0 {
            return count;
        }
        flen = count as usize / 3;
    } else {
        // Loop bevelSegments, 1 for the front, 1 for the back
        for b in 0..bevel_segments {
            let z = *ztab.add(b);
            let bs = *bstab.add(b);
            // contract shape, expand holes: the same walk over `vertices`
            for i in 0..vlen {
                let vert = scaled(i, bs);
                v!(vert.0, vert.1, -z);
            }
        }
        // t === 0: the contracted contour and expanded holes are the first layer just written.
        // Gather their x,y into `tmp` (param 26, 2 f64 per vertex) and triangulate.
        let tmp = a(26) as u32 as *mut f64;
        for i in 0..vlen {
            *tmp.add(i * 2) = *ph.add(i * 3);
            *tmp.add(i * 2 + 1) = *ph.add(i * 3 + 1);
        }
        let count = triangulate_rings(tmp, rings, nrings, p);
        if count < 0 {
            return count;
        }
        flen = count as usize / 3;
    }

    let bs = bevel_size + bevel_offset;

    // Back facing vertices, then the stepped vertices including the front facing ones
    for s in 0..=steps {
        for i in 0..vlen {
            let vert = if bevel_enabled { scaled(i, bs) } else { pt(i) };
            if !by_path {
                v!(vert.0, vert.1, if s == 0 { 0.0 } else { depth / steps as f64 * s as f64 });
            } else {
                let (n, bn, pp) = (rd3(path_nrm, s), rd3(path_bin, s), rd3(path_pts, s));
                let normal = (n.0 * vert.0, n.1 * vert.0, n.2 * vert.0);
                let binormal = (bn.0 * vert.1, bn.1 * vert.1, bn.2 * vert.1);
                v!(pp.0 + normal.0 + binormal.0, pp.1 + normal.1 + binormal.1, pp.2 + normal.2 + binormal.2);
            }
        }
    }

    // Add bevel segments planes
    let mut b = bevel_segments;
    while b > 0 {
        b -= 1;
        let z = *ztab.add(b);
        let bs = *bstab.add(b);
        for i in 0..vlen {
            let vert = scaled(i, bs);
            v!(vert.0, vert.1, depth + z);
        }
    }

    /* Faces */
    let pos = a(10) as u32 as *mut f32;
    let uv = a(11) as u32 as *mut f32;
    let tris = a(6) as u32 as *const u32;
    let mut nv = 0usize;
    // placeholder[ index * 3 + c ]; undefined (NaN once in a Float32Array) past the end
    let get = |index: usize| {
        if index < nph {
            (*ph.add(index * 3), *ph.add(index * 3 + 1), *ph.add(index * 3 + 2))
        } else {
            (f64::NAN, f64::NAN, f64::NAN)
        }
    };
    macro_rules! out {
        ($v:expr, $u:expr, $w:expr) => {{
            *pos.add(nv * 3) = $v.0 as f32;
            *pos.add(nv * 3 + 1) = $v.1 as f32;
            *pos.add(nv * 3 + 2) = $v.2 as f32;
            *uv.add(nv * 2) = $u as f32;
            *uv.add(nv * 2 + 1) = $w as f32;
            nv += 1;
        }};
    }
    macro_rules! f3 {
        ($a:expr, $b:expr, $c:expr) => {{
            let (va, vb, vc) = (get($a), get($b), get($c));
            // generateTopUV
            out!(va, va.0, va.1);
            out!(vb, vb.0, vb.1);
            out!(vc, vc.0, vc.1);
        }};
    }

    // Top and bottom faces
    let offset = vlen * (steps + bevel_segments * 2);
    for i in 0..flen {
        let f = (*tris.add(i * 3) as usize, *tris.add(i * 3 + 1) as usize, *tris.add(i * 3 + 2) as usize);
        f3!(f.2, f.1, f.0);
    }
    for i in 0..flen {
        let f = (*tris.add(i * 3) as usize, *tris.add(i * 3 + 1) as usize, *tris.add(i * 3 + 2) as usize);
        f3!(f.0 + offset, f.1 + offset, f.2 + offset);
    }
    let lid = nv;

    // Sides faces
    let sl = steps + bevel_segments * 2;
    for r in 0..nrings {
        let (layeroffset, len) = (*rings.add(r * 2) as usize, *rings.add(r * 2 + 1) as usize);
        let mut i = len;
        while i > 0 {
            i -= 1;
            let j = i;
            let k = if i == 0 { len - 1 } else { i - 1 };
            for s in 0..sl {
                let slen1 = vlen * s;
                let slen2 = vlen * (s + 1);
                let (va, vb, vc, vd) = (get(layeroffset + j + slen1), get(layeroffset + k + slen1), get(layeroffset + k + slen2), get(layeroffset + j + slen2));
                // generateSideWallUV
                if (va.1 - vb.1).abs() < (va.0 - vb.0).abs() {
                    out!(va, va.0, 1.0 - va.2);
                    out!(vb, vb.0, 1.0 - vb.2);
                    out!(vd, vd.0, 1.0 - vd.2);
                    out!(vb, vb.0, 1.0 - vb.2);
                    out!(vc, vc.0, 1.0 - vc.2);
                    out!(vd, vd.0, 1.0 - vd.2);
                } else {
                    out!(va, va.1, 1.0 - va.2);
                    out!(vb, vb.1, 1.0 - vb.2);
                    out!(vd, vd.1, 1.0 - vd.2);
                    out!(vb, vb.1, 1.0 - vb.2);
                    out!(vc, vc.1, 1.0 - vc.2);
                    out!(vd, vd.1, 1.0 - vd.2);
                }
            }
        }
    }

    *p.add(P_VLEN) = vlen as f64;
    *p.add(P_VLEN + 1) = lid as f64;
    *p.add(P_VLEN + 2) = (nv - lid) as f64;
    0
}

/// ExtrudeGeometry for a list of shapes: `progs` = byte offsets of their path programs. Outputs are
/// appended (param 10 / 11 are the start of the position / uv buffers). `results` gets
/// [ vertices per layer, lid vertices, side vertices ] per shape. Returns the total vertex count or a
/// negative R_* code (then nothing is usable and the whole geometry goes to stock).
#[no_mangle]
pub unsafe extern "C" fn shape_extrude_all(p: *mut f64, progs: *const u32, nshapes: u32, results: *mut u32) -> i32 {
    let (pos0, uv0) = (*p.add(10), *p.add(11));
    // the bevel profile, from the host's cos / sin as in stock: p[27] = bevelThickness
    {
        let (bevel_size, bevel_offset, segs, thickness) = (*p.add(17), *p.add(18), *p.add(19), *p.add(27));
        let (ztab, bstab) = (*p.add(20) as u32 as *mut f64, *p.add(21) as u32 as *mut f64);
        for b in 0..segs as usize {
            let t = b as f64 / segs;
            *ztab.add(b) = thickness * js_cos(t * core::f64::consts::PI / 2.0);
            *bstab.add(b) = bevel_size * js_sin(t * core::f64::consts::PI / 2.0) + bevel_offset;
        }
    }
    let mut nv = 0usize;
    for s in 0..nshapes as usize {
        *p = *progs.add(s) as f64;
        *p.add(10) = pos0 + (nv * 12) as f64;
        *p.add(11) = uv0 + (nv * 8) as f64;
        let r = shape_extrude(p);
        if r < 0 {
            return r;
        }
        let (lid, side) = (*p.add(P_VLEN + 1) as usize, *p.add(P_VLEN + 2) as usize);
        *results.add(s * 3) = *p.add(P_VLEN) as u32;
        *results.add(s * 3 + 1) = lid as u32;
        *results.add(s * 3 + 2) = side as u32;
        nv += lid + side;
    }
    nv as i32
}

/// ShapeGeometry for a list of shapes. `results` gets [ vertices, indices ] per shape; params 30 /
/// 31 get the totals. Returns 0 or a negative R_* code.
#[no_mangle]
pub unsafe extern "C" fn shape_flat_all(p: *mut f64, progs: *const u32, nshapes: u32, results: *mut u32) -> i32 {
    let (pos0, uv0, nrm0, idx0) = (*p.add(10), *p.add(11), *p.add(12), *p.add(13));
    let (mut nv, mut ni) = (0usize, 0usize);
    for s in 0..nshapes as usize {
        *p = *progs.add(s) as f64;
        *p.add(10) = pos0 + (nv * 12) as f64;
        *p.add(11) = uv0 + (nv * 8) as f64;
        *p.add(12) = nrm0 + (nv * 12) as f64;
        *p.add(13) = idx0 + (ni * 4) as f64;
        *p.add(14) = nv as f64;
        let r = shape_flat(p);
        if r < 0 {
            return r;
        }
        let (v, c) = (*p.add(P_VLEN) as usize, *p.add(P_VLEN + 1) as usize);
        *results.add(s * 2) = v as u32;
        *results.add(s * 2 + 1) = c as u32;
        nv += v;
        ni += c;
    }
    *p.add(P_VLEN) = nv as f64;
    *p.add(P_VLEN + 1) = ni as f64;
    0
}

/// CurvePath.getPoints for a one-ring program. Returns the point count, with bit 30 set when the
/// last point is the auto-close repeat of the first (stock pushes the same object again).
#[no_mangle]
pub unsafe extern "C" fn shape_path_points(prog: *const f64, pts: *mut f64) -> u32 {
    let mut len = 0usize;
    sample_ring(prog.add(1), pts, &mut len);
    (len as u32) | if LAST_AUTO_CLOSED { 1 << 30 } else { 0 }
}
