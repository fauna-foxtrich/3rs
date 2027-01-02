//! 3rs organ "batch": which rows of a sorted render list are drawn together (3rs/WEBGPU-SEAM.md, "Batches"). Glue: src/wasm/batch.js.
//!
//! An entry says what was true of an object when it was last drawn with others: its draw record, its group (same pipeline, geometry, textures,
//! lights), and a number for each thing that could have changed since. An entry holds only while every number is the current one.
//! Anything else is not decided here: the row goes three's way.

use crate::record::{compare, put, put_values, run, Record, Values, K_CW, K_HALF, K_KNOWN, S_MOVED, S_SAME};

/// src/wasm/batch.js, E_*
#[repr(C)]
pub struct Entry {
    pub record: u32, // address (0: none)
    pub id: u32,     // object.id: a slot is given to another object some day
    pub touch: u32,  // the object's count of changes to what is not in the record
    pub material: u32, // address of a Cell
    pub stamp: u32,  // the cell's then
    pub group: u32,  // index
    pub since: u32,  // the group's stamp then
    pub item: u32,   // the block's place in the store
    pub dirty: u32,  // address of the page's dirty byte for the block
    pub serial: u32, // the record's then: it may belong to another object by now, or show another block
    pub free: u32,   // 1: an ordinary surface inside its bounding sphere, which may change places with others that do not touch it
    pub pad: u32,
}

#[repr(C)]
pub struct Cell {
    pub stamp: u32, // moves with everything of the material that is not a plain value of the block
    pub used: u32,  // the scan that last met it
    pub taken: u32, // the list ( Plan.drawn ) in which objects with it that had not moved were last drawn without JavaScript
    pub pad: u32,
}

#[repr(C)]
pub struct Group {
    pub stamp: u32, // 0: not in use
    pub cw: u32,    // K_CW or 0: the winding its pipeline is for
}

/// src/wasm/batch.js, P_*
#[repr(C)]
pub struct Params {
    pub perm: *const u32,
    pub slots: *const u32,
    pub ids: *const u32,
    pub entries: *mut Entry,
    pub room: u32, // entries
    pub groups: *const Group,
    pub column: u32, // the column of `touch`
    pub scan: u32,
    pub few: u32,
    pub items: *mut u32, // out: the places of the members, row for row
    pub runs: *mut u32,  // out: group | first row | rows, for each run ( group NONE: single rows )
    pub count: u32,      // out: runs
    pub moved: u32,      // out, of batch_take
    pub valued: u32,
    pub drawn: u32,
}

const NONE: u32 = u32::MAX;

#[inline(always)]
unsafe fn entry(p: &Params, j: usize) -> Option<&'static mut Entry> {
    let r = *p.perm.add(j) as usize;
    let s = *p.slots.add(r);
    if s >= p.room {
        return None;
    }
    let e = &mut *p.entries.add(s as usize);
    if e.record == 0 || e.id != *p.ids.add(r) || e.touch != *(crate::col(p.column as usize, s as usize) as *const u32) {
        return None;
    }
    Some(e)
}

/// The group row `j` can be drawn with, its record run and compared; or NONE.
#[inline(always)]
unsafe fn group(p: &Params, j: usize) -> (u32, u32) {
    if let Some(e) = entry(p, j) {
        let g = &*p.groups.add(e.group as usize);
        let m = &mut *(e.material as usize as *mut Cell);
        let r = &mut *(e.record as usize as *mut Record);
        if r.serial == e.serial && g.stamp != 0 && g.stamp == e.since && m.stamp == e.stamp && r.flags & K_KNOWN != 0 {
            m.used = p.scan;
            // ( the second look at a list, just before the draw: the numbers are there )
            if r.result != S_MOVED || r.rversion != (*crate::meta(r.slot as usize)).wv || crate::handed_out(r.slot as usize) & crate::record::X_W != 0 {
                run(r);
            }
            if (r.result == S_SAME || r.result == S_MOVED) && r.flags & K_CW == g.cw {
                compare(r);
                return (e.group, e.item);
            }
        }
    }
    (NONE, 0)
}

/// Divides rows `from .. to` of the sorted list into runs of one group, and single rows between them. Returns how many rows are in groups.
#[no_mangle]
pub unsafe extern "C" fn batch_scan(p: *mut Params, from: usize, to: usize) -> u32 {
    let p = &mut *p;
    let mut n = 0usize;
    let mut members = 0u32;
    let mut j = from;
    let mut next = if from < to { group(p, from) } else { (NONE, 0) };
    while j < to {
        let start = j;
        let g = next.0;
        loop {
            *p.items.add(j) = next.1;
            j += 1;
            if j == to {
                break;
            }
            next = group(p, j);
            if next.0 != g {
                break;
            }
        }
        let rows = (j - start) as u32;
        let kind = if rows < p.few { NONE } else { g };
        if kind != NONE {
            members += rows;
        }
        // single rows side by side are one run
        if kind == NONE && n > 0 && *p.runs.add((n - 1) * 3) == NONE {
            *p.runs.add((n - 1) * 3 + 2) += rows;
            continue;
        }
        let o = p.runs.add(n * 3);
        *o = kind;
        *o.add(1) = start as u32;
        *o.add(2) = rows;
        n += 1;
    }
    p.count = n as u32;
    members
}

/// The rows `from .. to`, members all, are drawn now: their blocks show the next numbers, which go into the pages.
#[no_mangle]
pub unsafe extern "C" fn batch_take(p: *mut Params, from: usize, to: usize) {
    let p = &mut *p;
    p.moved = 0;
    p.valued = 0;
    let mut j = from;
    while j < to {
        let e = &*p.entries.add(*p.slots.add(*p.perm.add(j) as usize) as usize);
        let r = &mut *(e.record as usize as *mut Record);
        let mut wrote = 0u8;
        if r.result != S_MOVED {
            // three would have looked at the material now, and noted that the object shows it ( of one that has moved it looks at nothing else )
            (*(e.material as usize as *mut Cell)).taken = p.drawn;
            if r.values != 0 {
                let v = &*(r.values as usize as *const Values);
                r.shown = v.seen;
                r.looks += (v.changed[0] | v.changed[1] | r.owed == 0) as u32;
                r.owed = 0;
            }
        } else {
            r.version = r.rversion;
            r.result = S_SAME;
            r.flags ^= K_HALF;
            r.pad |= r.parts;
            put(r);
            p.moved += 1;
            wrote = 1;
            if r.values != 0 {
                let c = (*(r.values as usize as *const Values)).changed;
                r.owed |= (c[0] | c[1] != 0) as u32;
            }
        }
        if r.values != 0 {
            let v = r.values as usize as *mut Values;
            let c = (*v).changed;
            if c[0] | c[1] != 0 {
                (*v).changed = [0; 2];
                (*v).behind[0] |= c[0];
                (*v).behind[1] |= c[1];
                (*v).due[0] |= c[0];
                (*v).due[1] |= c[1];
                (*v).half ^= 1;
                put_values(v);
                p.valued += 1;
                wrote = 1;
            }
        }
        if wrote != 0 {
            *(e.dirty as usize as *mut u8) = 1;
        }
        j += 1;
    }
}

// ---- order across other objects -------------------------------------------------------------------
//
// Opaque surfaces that test and write depth in the ordinary way may be drawn in any order, except where two of them have the same depth in a pixel: there the
// order decides. Two objects whose bounding spheres are further apart than the depth buffer's resolution at their distance have no such pixel.
// So: objects that touch each other, directly or by others between them, are a cluster. A cluster of one group goes to the group's batch. Clusters of
// several groups keep stock's order among themselves. Rows of which too little is known are barriers: nothing changes sides.

/// src/wasm/batch.js, O_*
#[repr(C)]
pub struct Order {
    pub camera: [f32; 3],
    pub square: f32, // resolution of the depth buffer at distance d: square * d * d + flat
    pub flat: f32,
    pub groups: u32, // room in `counts`
    pub key: [u32; 2], // of what `saved` was made from
    pub rows: u32,
    pub counts: *mut u32,
    pub spheres: *mut [f32; 4],
    pub parent: *mut u32,
    pub group: *mut u32,
    pub next: *mut u32,
    pub saved: *mut u32,
    pub heads: *mut u32, // a power of two, at least as many as rows
    pub mask: u32,
}

const MIXED: u32 = u32::MAX - 1;
const BIG: usize = 32;

unsafe fn root(parent: *mut u32, mut i: u32) -> u32 {
    while *parent.add(i as usize) != i {
        let up = *parent.add(*parent.add(i as usize) as usize);
        *parent.add(i as usize) = up;
        i = up;
    }
    i
}

/// Rows 0 .. n of the sorted list, rearranged where the picture stays the same. Returns how many rows now stand with their group.
#[no_mangle]
pub unsafe extern "C" fn batch_order(p: *mut Params, o: *mut Order, n: usize) -> u32 {
    let p = &mut *p;
    let o = &mut *o;
    let perm = p.perm as *mut u32;
    let (mut a, mut b) = (0x811c9dc5u32, n as u32);
    let mut mix = |v: u32| {
        a = (a ^ v).wrapping_mul(0x01000193);
        b = (b.rotate_left(5) ^ v).wrapping_mul(0x9e3779b1);
    };
    for v in o.camera {
        mix(v.to_bits());
    }
    mix(o.square.to_bits());
    mix(o.flat.to_bits());
    let mut j = 0;
    while j < n {
        let (mut g, _) = group(p, j);
        let mut moved = 0;
        if g != NONE {
            let s = *p.slots.add(*perm.add(j) as usize) as usize;
            let e = &*p.entries.add(s);
            let c = (*crate::G).col_sphere as usize;
            let sphere = crate::col(c, s) as *const crate::SphereRec;
            moved = (*crate::meta(s)).wv;
            if e.free == 0 || c == 0 || (*sphere).state != 2 || (*sphere).stamp != moved {
                g = NONE;
            } else {
                let w = (*sphere).world;
                let (x, y, z, r) = (w[0] as f32, w[1] as f32, w[2] as f32, w[3] as f32);
                let (dx, dy, dz) = (x - o.camera[0], y - o.camera[1], z - o.camera[2]);
                let d = crate::exact::sqrt((dx * dx + dy * dy + dz * dz) as f64) as f32 + r;
                // the last term: coordinates have 24 bits in the shader
                let r = r * 1.00001 + o.square * d * d + o.flat + (x.abs() + y.abs() + z.abs() + r) * 1e-6;
                if r >= 0.0 && r < 1e18 && x.abs() < 1e18 && y.abs() < 1e18 && z.abs() < 1e18 {
                    *o.spheres.add(j) = [x, y, z, r];
                } else {
                    g = NONE;
                }
            }
        }
        *o.group.add(j) = g;
        mix(*perm.add(j));
        mix(*p.slots.add(*perm.add(j) as usize));
        mix(moved);
        mix(g);
        j += 1;
    }
    if o.key == [a, b] && o.rows == n as u32 {
        core::ptr::copy_nonoverlapping(o.saved, perm, n);
        return o.groups;
    }
    let mut placed = 0;
    let mut from = 0;
    while from < n {
        if *o.group.add(from) == NONE {
            from += 1;
            continue;
        }
        let mut to = from + 1;
        while to < n && *o.group.add(to) != NONE {
            to += 1;
        }
        if to - from >= 2 * p.few as usize {
            placed += segment(p, o, from, to);
        }
        from = to;
    }
    core::ptr::copy_nonoverlapping(perm, o.saved, n);
    o.key = [a, b];
    o.rows = n as u32;
    o.groups = placed;
    placed
}

#[inline(always)]
unsafe fn cell(o: &Order, x: i32, y: i32, z: i32) -> *mut u32 {
    let h = (x as u32).wrapping_mul(0x8da6b343) ^ (y as u32).wrapping_mul(0xd8163841) ^ (z as u32).wrapping_mul(0xcb1ab31f);
    o.heads.add(((h ^ h >> 15) & o.mask) as usize)
}

#[inline(always)]
unsafe fn touch(o: &Order, i: usize, k: usize) -> bool {
    let (a, b) = (&*o.spheres.add(i), &*o.spheres.add(k));
    let (x, y, z, r) = (a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] + b[3]);
    x * x + y * y + z * z <= r * r * 1.00001
}

#[inline(always)]
fn floor(x: f32) -> i32 {
    let i = x as i32;
    if (i as f32) > x { i.wrapping_sub(1) } else { i }
}

unsafe fn segment(p: &mut Params, o: &mut Order, from: usize, to: usize) -> u32 {
    let perm = p.perm as *mut u32;
    let n = to - from;
    let mut mean = 0f32;
    for i in from..to {
        mean += (*o.spheres.add(i))[3];
        *o.parent.add(i) = i as u32;
    }
    mean /= n as f32;
    // the few that are much larger than the others are compared with all
    let mut big = [0usize; BIG];
    let mut bigs = 0;
    let mut most = 0f32;
    for i in from..to {
        let r = (*o.spheres.add(i))[3];
        if r > 4.0 * mean {
            if bigs == BIG {
                return 0;
            }
            big[bigs] = i;
            bigs += 1;
        } else if r > most {
            most = r;
        }
    }
    let unite = |i: usize, k: usize| {
        let (x, y) = (root(o.parent, i as u32), root(o.parent, k as u32));
        if x != y {
            *o.parent.add(x.max(y) as usize) = x.min(y);
        }
    };
    for &i in &big[..bigs] {
        for k in from..to {
            if touch(o, i, k) {
                unite(i, k);
            }
        }
    }
    // the others: in a grid, where two that touch are in cells side by side
    let size = 1.0 / (2.0 * most * 1.0001 + 1e-30);
    core::ptr::write_bytes(o.heads, 0xff, o.mask as usize + 1);
    let mut work = 64 * n;
    for i in from..to {
        let s = *o.spheres.add(i);
        if s[3] > 4.0 * mean {
            continue;
        }
        let (x, y, z) = (s[0] * size, s[1] * size, s[2] * size);
        if !(x.abs() < 1e9 && y.abs() < 1e9 && z.abs() < 1e9) {
            return 0;
        }
        let (cx, cy, cz) = (floor(x), floor(y), floor(z));
        for dz in -1..=1 {
            for dy in -1..=1 {
                for dx in -1..=1 {
                    let mut k = *cell(o, cx + dx, cy + dy, cz + dz);
                    while k != NONE {
                        if work == 0 {
                            return 0; // a heap: everything touches everything
                        }
                        work -= 1;
                        if touch(o, i, k as usize) {
                            unite(i, k as usize);
                        }
                        k = *o.next.add(k as usize);
                    }
                }
            }
        }
        let head = cell(o, cx, cy, cz);
        *o.next.add(i) = *head;
        *head = i as u32;
    }
    // clusters of one group ( `next` of the root: which; the grid is done with )
    for i in from..to {
        *o.next.add(i) = NONE;
    }
    for i in from..to {
        let r = root(o.parent, i as u32) as usize;
        let g = *o.group.add(i);
        let c = o.next.add(r);
        *c = if *c == NONE || *c == g { g } else { MIXED };
    }
    let counts = o.counts;
    for i in from..to {
        *counts.add(*o.group.add(i) as usize) = 0;
    }
    for i in from..to {
        if *o.next.add(root(o.parent, i as u32) as usize) != MIXED {
            *counts.add(*o.group.add(i) as usize) += 1;
        }
    }
    // groups in the order in which they appear, then what is left, in stock's. `saved` holds the rows meanwhile; `counts` turns from how many into where, with PLACE
    const PLACE: u32 = 1 << 31;
    core::ptr::copy_nonoverlapping(perm.add(from), o.saved.add(from), n);
    let mut at = from as u32;
    let mut rest = 0usize;
    for i in from..to {
        let g = *o.group.add(i) as usize;
        let alone = *o.next.add(root(o.parent, i as u32) as usize) == MIXED;
        let c = counts.add(g);
        if !alone && *c & PLACE == 0 && *c >= p.few {
            let many = *c;
            *c = at | PLACE;
            at += many;
        }
        if !alone && *c & PLACE != 0 {
            *perm.add((*c & !PLACE) as usize) = *o.saved.add(i);
            *c += 1;
        } else {
            *o.heads.add(rest) = *o.saved.add(i);
            rest += 1;
        }
    }
    core::ptr::copy_nonoverlapping(o.heads, perm.add(at as usize), rest);
    at - from as u32
}
