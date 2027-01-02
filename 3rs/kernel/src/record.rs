//! 3rs organ "record": the draw records of WebGPURenderer (3rs/WEBGPU-SEAM.md). Glue: src/wasm/record.js.
//!
//! A record belongs to one render object of three's. Here: has its world matrix changed since three last refreshed it, and
//! if so, the two matrices of its uniform block, operation for operation as three computes them:
//!   object.matrixWorld                       (ModelNode.WORLD_MATRIX)
//!   Matrix3.getNormalMatrix( matrixWorld )   (modelNormalMatrix)
//! compared as UniformsGroup.updateMatrix3 / updateMatrix4 and NodeMaterialObserver compare (`===`: -0 is 0, NaN never the same).
//! The next numbers go into the record's other half; the glue swaps the halves at the object's turn.
//! The same call compares the plain values of the object's material (`Values`), read once into a row for all its objects.

const W: usize = 16; // world matrix
const N: usize = 9; // normal matrix

/// Layout shared with src/wasm/record.js (R_*).
#[repr(C)]
pub struct Record {
    pub slot: u32,
    pub version: u32,  // the slot's world version whose numbers the current half has
    pub flags: u32,    // K_*
    pub result: u32,   // S_*, for world version `rversion`
    pub rversion: u32,
    pub parts: u32,    // P_*: what of the next half differs from the current one
    pub dst: [u32; 2], // byte addresses of the world / normal matrix in the uniform pool's page (0: none)
    pub half: [[f64; W + N]; 2],
    pub bytes: [f32; W + 12], // the next world matrix, and the normal matrix as three columns of vec4 (the fourth is never written)
    pub values: u32,          // address of its Values (0: none)
    pub behind: u32,          // P_*: shown since the kernel published it by itself (bundle_turn, batch.rs), and not yet in `binding.values` (the glue's)
    pub serial: u32,          // another one each time it is entered in a plan; 0: in none (batch.rs)
    pub shown: u32,           // 1: values of its material have been written by batch.rs, of which three's notes do not know
}

/// The plain values of a material as one builder state reads them (src/wasm/recordValues.js, V_*). Followed by two halves of `Layout::size` f64: what
/// the block shows, and what it would show with the row's values.
#[repr(C)]
pub struct Values {
    pub row: u32,    // address of the material's row: its number (u32, then 4 bytes unused), then the values
    pub layout: u32, // address of the Layout
    pub seen: u32,   // the row's number that `changed` and the next half are about
    pub base: u32,   // byte address of the block in the uniform pool's page (0: none)
    pub changed: [u32; 2], // a bit for each uniform that differs
    pub due: [u32; 2],     // shown, and not yet in the page
    pub behind: [u32; 2],  // shown, and not yet in `binding.values` (the glue's)
    pub half: u32,         // which half is current
    pub pad: u32,
}

/// Followed by `count` uniforms, in the order of the block: how many numbers | offset in the block (words) << 8.
#[repr(C)]
pub struct Layout {
    pub count: u32,
    pub size: u32,
}

pub const K_HALF: u32 = 1; // which half is current
pub const K_KNOWN: u32 = 2; // learned, and three has not refreshed the object since
const K_NORMAL: u32 = 4; // the block has a normal matrix
pub const K_CW: u32 = 8; // the next world matrix mirrors (determinantAffine() < 0)
pub const K_USED: u32 = 32; // a draw has been answered for without JavaScript since it was learned ( record.js, recordForget )
const K_DUE: u32 = 16; // published, and not yet copied to `dst`

const S_NONE: u32 = 0;
pub const S_SAME: u32 = 1;
pub const S_MOVED: u32 = 2;
const S_ASK: u32 = 3; // three has to look: there is a NaN. ( A matrix that user code holds: worldIsSlabs() in slab.js, at the object's turn )

const P_WORLD: u32 = 1;
const P_NORMAL: u32 = 2;

pub const X_W: u8 = 2; // Meta.exposed: user code holds the world Matrix4

#[inline(never)]
unsafe fn put_due(r: &mut Record) {
    if r.flags & K_DUE != 0 {
        r.flags &= !K_DUE;
        put(r);
    }
}

/// The next numbers into the page: `parts` and `bytes` are about them.
#[inline(always)]
pub unsafe fn put(r: &Record) {
    if r.parts & P_WORLD != 0 {
        core::ptr::copy_nonoverlapping(r.bytes.as_ptr(), r.dst[0] as usize as *mut f32, W);
    }
    if r.parts & P_NORMAL != 0 {
        let (from, to) = (r.bytes.as_ptr().add(W), r.dst[1] as usize as *mut f32);
        let mut c = 0;
        while c < 3 {
            core::ptr::copy_nonoverlapping(from.add(c * 4), to.add(c * 4), 3);
            c += 1;
        }
    }
}

/// Matrix3.setFromMatrix4( t ).invert().transpose()
#[inline(always)]
fn normal_matrix(t: &[f64; W]) -> [f64; N] {
    let (n11, n21, n31) = (t[0], t[1], t[2]);
    let (n12, n22, n32) = (t[4], t[5], t[6]);
    let (n13, n23, n33) = (t[8], t[9], t[10]);
    let t11 = n33 * n22 - n32 * n23;
    let t12 = n32 * n13 - n33 * n12;
    let t13 = n23 * n12 - n22 * n13;
    let det = n11 * t11 + n21 * t12 + n31 * t13;
    if det == 0.0 {
        return [0.0; N];
    }
    let d = 1.0 / det;
    [
        t11 * d,
        t12 * d,
        t13 * d,
        (n31 * n23 - n33 * n21) * d,
        (n33 * n11 - n31 * n13) * d,
        (n21 * n13 - n23 * n11) * d,
        (n32 * n21 - n31 * n22) * d,
        (n31 * n12 - n32 * n11) * d,
        (n22 * n11 - n21 * n12) * d,
    ]
}

#[inline(never)] // ( twice the size otherwise )
pub unsafe fn run(r: &mut Record) {
    if r.flags & K_KNOWN == 0 {
        r.result = S_NONE;
        return;
    }
    let i = r.slot as usize;
    let v = (*crate::meta(i)).wv;
    r.rversion = v;
    if v == r.version {
        r.result = S_SAME;
        return;
    }
    put_due(r); // `parts` and `bytes` are about to be used again
    let w = &*(crate::world(i) as *const [f64; W]);
    let h = (r.flags & K_HALF) as usize;
    let mut same = true;
    let mut k = 0;
    while k < W {
        same &= w[k] == r.half[h][k];
        k += 1;
    }
    r.flags = if crate::det_affine(w) < 0.0 { r.flags | K_CW } else { r.flags & !K_CW }; // ( for `same` too: a matrix in between, never drawn, may have left its own )
    if same {
        r.version = v;
        r.result = S_SAME;
        return;
    }
    let n = if r.flags & K_NORMAL != 0 { normal_matrix(w) } else { [0.0; N] };
    let mut good = true;
    k = 0;
    while k < W {
        good &= w[k] == w[k];
        k += 1;
    }
    k = 0;
    while k < N {
        good &= n[k] == n[k];
        k += 1;
    }
    if !good {
        r.result = S_ASK;
        return;
    }
    let mut turned = false;
    k = 0;
    while k < N {
        turned |= n[k] != r.half[h][W + k];
        k += 1;
    }
    let turned = turned && r.flags & K_NORMAL != 0;
    k = 0;
    while k < W {
        r.half[h ^ 1][k] = w[k];
        r.bytes[k] = w[k] as f32;
        k += 1;
    }
    k = 0;
    while k < N {
        // an unchanged matrix keeps the numbers it has ( a 0 may stand for a -0 )
        r.half[h ^ 1][W + k] = if turned { n[k] } else { r.half[h][W + k] };
        r.bytes[W + k / 3 * 4 + k % 3] = r.half[h ^ 1][W + k] as f32;
        k += 1;
    }
    r.parts = if turned { P_WORLD | P_NORMAL } else { P_WORLD };
    r.result = S_MOVED;
}

/// Which uniforms of the block differ from the material's row (`!==`: -0 is 0)? If any number of one does, all of it is taken over, as in UniformsGroup.update*.
#[inline(never)]
pub unsafe fn compare(r: &Record) {
    if r.values == 0 || r.flags & K_KNOWN == 0 {
        return;
    }
    let v = r.values as usize as *mut Values;
    let row = (*v).row as usize as *const u32;
    if (*v).seen == *row {
        return;
    }
    (*v).seen = *row;
    (*v).changed = [0; 2];
    let l = (*v).layout as usize as *const Layout;
    let size = (*l).size as usize;
    let halves = v.add(1) as *mut f64;
    let mut from = row.add(2) as *const f64;
    let mut now = halves.add((*v).half as usize * size) as *const f64;
    let mut next = halves.add(((*v).half ^ 1) as usize * size);
    let entries = l.add(1) as *const u32;
    let mut i = 0;
    while i < (*l).count as usize {
        let n = (*entries.add(i) & 255) as usize;
        let mut other = false;
        let mut k = 0;
        while k < n {
            other |= *from.add(k) != *now.add(k);
            k = core::hint::black_box(k + 1); // ( not written out: most have one number )
        }
        if other {
            (*v).changed[i >> 5] |= 1 << (i & 31);
        }
        let take = if other { from } else { now };
        k = 0;
        while k < n {
            *next.add(k) = *take.add(k);
            k = core::hint::black_box(k + 1);
        }
        from = from.add(n);
        now = now.add(n);
        next = next.add(n);
        i += 1;
    }
}

/// What is due of a material's values goes into the page.
#[inline(never)]
pub unsafe fn put_values(v: *mut Values) {
    let due = (*v).due;
    if due[0] | due[1] == 0 {
        return;
    }
    (*v).due = [0; 2];
    let l = (*v).layout as usize as *const Layout;
    let mut now = (v.add(1) as *const f64).add((*v).half as usize * (*l).size as usize);
    let entries = l.add(1) as *const u32;
    let mut i = 0;
    while i < (*l).count as usize {
        let e = *entries.add(i);
        let n = (e & 255) as usize;
        if due[i >> 5] >> (i & 31) & 1 != 0 {
            let to = ((*v).base as usize as *mut f32).add((e >> 8) as usize);
            let mut k = 0;
            while k < n {
                // a mat3 is three columns of vec4
                *to.add(if n == 9 { k / 3 * 4 + k % 3 } else { k }) = *now.add(k) as f32;
                k = core::hint::black_box(k + 1);
            }
        }
        now = now.add(n);
        i += 1;
    }
}

/// Runs `n` records, whose addresses are at `list`.
#[no_mangle]
pub unsafe extern "C" fn record_run(list: *const u32, n: usize) {
    let mut i = 0;
    while i < n {
        let r = &mut *(*list.add(i) as usize as *mut Record);
        run(r);
        compare(r);
        i += 1;
    }
}

/// Runs one record at its object's turn: its matrix was written since the list was run.
#[no_mangle]
pub unsafe extern "C" fn record_one(r: *mut Record) {
    run(&mut *r);
}

/// Compares one record's block with its material's row, which was read again since the list was run.
#[no_mangle]
pub unsafe extern "C" fn record_values(r: *const Record) {
    compare(&*r);
}

/// Copies what was published into the pages of the uniform pool.
#[no_mangle]
pub unsafe extern "C" fn record_put(list: *const u32, n: usize) {
    let mut i = 0;
    while i < n {
        let r = &mut *(*list.add(i) as usize as *mut Record);
        put_due(r);
        if r.values != 0 {
            put_values(r.values as usize as *mut Values);
        }
        i += 1;
    }
}

/// Organ "bundles" (src/wasm/bundles.js): what the kernel needs of an object that is drawn from a list whose draws are known. I_* there.
#[repr(C)]
pub struct Item {
    pub record: u32,
    pub block: u32, // address of its uniform block in the pool's page (0: it is not copied to a position)
    pub size: u32,  // bytes of it, a multiple of 16
    pub dirty: u32, // address of the page's bytes for the chunks the block lies in
    pub chunks: u32,
    pub face: u32, // the front face its pipeline has: 1 clockwise, 0 not, 2 it has none
}

/// The turns of `n` objects of which nothing but the matrix can have changed. `list`: addresses of Items.
/// Moved ones are published, into the page. `out`: how many moved, the last of them, then the refused ones. Returns how many those are.
#[no_mangle]
pub unsafe extern "C" fn bundle_turn(list: *const u32, n: usize, out: *mut u32) -> usize {
    let (mut moved, mut last, mut refused) = (0, 0, 0);
    let mut i = 0;
    while i < n {
        let it = &*(*list.add(i) as usize as *const Item);
        let r = &mut *(it.record as usize as *mut Record);
        let was = r.version;
        run(r);
        let other = r.rversion != was && it.face != 2 && (r.flags & K_CW != 0) != (it.face == 1);
        if (r.result != S_SAME && r.result != S_MOVED) || other || r.shown != 0 {
            // ( `shown`: in a batch it has shown values that the note of its material may not have seen )
            *out.add(2 + refused) = i as u32;
            refused += 1;
            i += 1;
            continue;
        }
        r.flags |= K_USED;
        if r.result == S_MOVED {
            r.version = r.rversion;
            r.result = S_SAME;
            r.flags ^= K_HALF | K_DUE;
            r.behind |= r.parts;
            put(r);
            core::ptr::write_bytes(it.dirty as usize as *mut u8, 1, it.chunks as usize);
            moved += 1;
            last = i as u32;
        }
        i += 1;
    }
    *out = moved;
    *out.add(1) = last;
    refused
}

/// Copies the blocks of `n` Items to the positions from `to` on, `stride` bytes each; `dirty` has a byte for each position. 1: one of them is not what it was.
#[no_mangle]
pub unsafe extern "C" fn bundle_put(list: *const u32, n: usize, mut to: *mut u32, stride: usize, dirty: *mut u8) -> u32 {
    use core::arch::wasm32::*;
    let mut any = 0;
    let mut i = 0;
    while i < n {
        let it = &*(*list.add(i) as usize as *const Item);
        if it.block != 0 {
            let (mut a, mut b) = (it.block as usize as *const v128, to as *mut v128);
            let end = a.byte_add(it.size as usize);
            let mut d = u32x4_splat(0);
            while a != end {
                let v = v128_load(a);
                d = v128_or(d, v128_xor(v, v128_load(b)));
                v128_store(b, v);
                a = core::hint::black_box(a.add(1));
                b = b.add(1);
            }
            if v128_any_true(d) {
                *dirty.add(i) = 1;
                any = 1;
            }
        }
        to = to.byte_add(stride);
        i += 1;
    }
    any
}

/// Organ "pipestate" (src/wasm/pipestate.js): what of a material its pipelines depend on. `kinds`: two bits a value, for what is not a number.
#[repr(C)]
pub struct State {
    pub number: u32, // of the content; 0: never read
    pub pad: u32,
    pub kinds: [u32; 2],
    pub was: [u32; 2],
    pub next: [f64; STATE],
    pub now: [f64; STATE],
}
const STATE: usize = 27;
static mut STATES: u32 = 0;

/// The glue has written `next` and `kinds`. A content that is not the last one (`!==`: -0 is 0, NaN never the same) gets a new number, unlike any other row's.
#[no_mangle]
pub unsafe extern "C" fn state_put(s: *mut State, n: usize) -> u32 {
    let s = &mut *s; // `n`: STATE, from the glue, or the loop is written out 27 times
    let mut other = (s.number == 0) as u32 | (s.kinds[0] ^ s.was[0]) | (s.kinds[1] ^ s.was[1]);
    let mut p = s.next.as_ptr();
    let end = p.add(n);
    while p != end {
        let now = p.add(STATE) as *mut f64;
        other |= (*p != *now) as u32;
        *now = *p;
        p = core::hint::black_box(p.add(1)); // ( unrolled it is 200 bytes more )
    }
    if other != 0 {
        s.was = s.kinds;
        STATES = STATES.wrapping_add(1).max(1);
        s.number = STATES;
    }
    s.number
}
