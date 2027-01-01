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
}

#[repr(C)]
pub struct Cell {
    pub stamp: u32, // moves with everything of the material that is not a plain value of the block
    pub used: u32,  // the scan that last met it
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
        if r.result == S_MOVED {
            r.version = r.rversion;
            r.result = S_SAME;
            r.flags ^= K_HALF;
            r.pad |= r.parts;
            put(r);
            p.moved += 1;
            wrote = 1;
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
