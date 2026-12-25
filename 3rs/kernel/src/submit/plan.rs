//! Decide: for each position of a render list's PERM segment, from `Params.from`, whether three must draw it
//! (STOCK) or whether it continues the run of the draw before it (FAST, with the bits saying what stock's
//! per-draw code would emit), and compute the continuation draw's matrices. Stops at the segment's end, when the
//! payload or the command buffer is full, and returns; the carry fields of Params let the next
//! call go on where this one stopped. A run never spans two calls' payloads: each call ends with a SYNC if FAST
//! draws are pending, and the next call's first FAST compares against the carried values (the caches' truth).
//!
//! What the plan reads, all from linear memory: the table's PERM, LF, OSLOT, GEO, MAT; the cull record of the
//! object (kind, layers mask, the "plain Mesh" bit, CF_STALE); the seam's world
//! matrix; the material space's M_STAMP / M_FLAGS; the geometry space's G_STAMP / G_FLAGS / G_DRAW.
//! What it cannot read (SCAFFOLD until S6's hook bits): an object's own onBeforeRender / onAfterRender; and
//! receiveShadow's value (the glue reads the accessor's field; objects whose accessor is shadowed are STOCK). The replay reads those per drawn item (it holds the RenderItem anyway) and turns a hooked FAST
//! item into STOCK (submit.js).
//!
//! Arithmetic mirrors three operation for operation (left-associated, no FMA):
//!   Matrix4.multiplyMatrices( camera.matrixWorldInverse, matrixWorld )      modelViewMatrix
//!   Matrix3.getNormalMatrix( modelViewMatrix )                              normalMatrix (det === 0 -> zeros)
//!   Matrix4.determinantAffine( matrixWorld ) < 0                            frontFaceCW
//! and the draw range clamp of renderBufferDirect with JS Math.max / Math.min semantics.
//! Comparisons mirror WebGLUniforms' arraysEqual (`!==` on doubles: NaN differs, -0 equals +0).

use super::gl::Enc;
use super::*;
use crate::cull::{rec, K_FAST, CF2_MESH, CF_STALE};
use crate::render::{
    space_cols, DrawItems, GROUP_END, GROUP_ODD, FL_ESC, FL_TWO_PASS, GF_COLOR4, GF_FACTS, GF_INDEX, GF_INST, GF_MORPH, GF_POS, GF_TANGENT, LF_LIST, MF_BACK,
    MF_CLASS_SHIFT, MF_FACTS, MF_HOOK, MF_TANUSE, MF_TRANSMISSIVE, MF_TWO_PASS, MF_UBO, MF_VCOLORS, MF_WIRE,
};

// material classes whose continuation draws the lemma covers: Basic, Lambert, Phong, Standard, Physical, Toon
// (ShaderMaterial re-uploads on uniformsNeedUpdate, node materials run per-object code, Sprite sets `center`)
const CLASS_OK: u32 = 1 << 1 | 1 << 2 | 1 << 3 | 1 << 4 | 1 << 5 | 1 << 6;
const CLASS_NODE: u32 = 11;
const MF_NOT: u32 = MF_HOOK | MF_WIRE | MF_UBO | MF_TWO_PASS | MF_TRANSMISSIVE;

/// JS Math.max for two doubles (NaN propagates; +0 is larger than -0).
#[inline(always)]
fn js_max(a: f64, b: f64) -> f64 {
    if a != a || b != b {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && a.is_sign_negative() {
        b
    } else {
        a
    }
}

/// JS Math.min for two doubles (NaN propagates; -0 is smaller than +0).
#[inline(always)]
fn js_min(a: f64, b: f64) -> f64 {
    if a != a || b != b {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a == 0.0 && a.is_sign_positive() {
        b
    } else {
        a
    }
}

/// renderBufferDirect's draw range for a Mesh, not wireframe (rangeFactor 1); `group`: start and count, or None (group null):
/// Some( (start, count) ) when it is a draw stock makes with integral, non-negative, 32-bit start and count; None
/// otherwise (no draw, or an odd range: such an item is STOCK).
#[inline(always)]
pub(crate) unsafe fn draw_range(d: *const f64, gf: u32, group: Option<(u32, u32)>) -> Option<(u32, u32)> {
    let (mut start, mut end) = (*d * 1.0, (*d + *d.add(1)) * 1.0);
    if let Some((gs, gc)) = group {
        if gs >= GROUP_ODD || gc == GROUP_ODD {
            return None;
        }
        start = js_max(start, gs as f64);
        end = js_min(end, if gc == GROUP_END { f64::INFINITY } else { gs as f64 + gc as f64 });
    }
    let lim = if gf & GF_INDEX != 0 {
        *d.add(2)
    } else if gf & GF_POS != 0 {
        *d.add(3)
    } else {
        return None;
    };
    let s = js_max(start, 0.0);
    let e = js_min(end, lim);
    let c = e - s;
    // stock returns before drawing when `c < 0 || c === Infinity`; a NaN or fractional range is left to stock too
    if !(c >= 0.0 && c < 2147483648.0 && s >= 0.0 && s < 2147483648.0) {
        return None;
    }
    if crate::exact::trunc(s) != s || crate::exact::trunc(c) != c {
        return None;
    }
    Some((s as u32, c as u32))
}

#[inline(always)]
unsafe fn normal_matrix(t: &[f64; W]) -> [f64; 9] {
    // Matrix3.setFromMatrix4: te = [ me0, me1, me2, me4, me5, me6, me8, me9, me10 ]
    let (n11, n21, n31) = (t[0], t[1], t[2]);
    let (n12, n22, n32) = (t[4], t[5], t[6]);
    let (n13, n23, n33) = (t[8], t[9], t[10]);
    // Matrix3.invert
    let t11 = n33 * n22 - n32 * n23;
    let t12 = n32 * n13 - n33 * n12;
    let t13 = n23 * n12 - n22 * n13;
    let det = n11 * t11 + n21 * t12 + n31 * t13;
    let mut r = [0.0f64; 9];
    if det != 0.0 {
        // JS `det === 0` is false for NaN as well, so NaN takes this branch there too
        let det_inv = 1.0 / det;
        // inverse element e[k], stored transposed (Matrix3.transpose)
        r[0] = t11 * det_inv;
        r[3] = (n31 * n23 - n33 * n21) * det_inv;
        r[6] = (n32 * n21 - n31 * n22) * det_inv;
        r[1] = t12 * det_inv;
        r[4] = (n33 * n11 - n31 * n13) * det_inv;
        r[7] = (n31 * n12 - n32 * n11) * det_inv;
        r[2] = t13 * det_inv;
        r[5] = (n21 * n13 - n23 * n11) * det_inv;
        r[8] = (n22 * n11 - n21 * n12) * det_inv;
    }
    r
}

#[inline(always)]
pub(crate) fn det_affine(te: &[f64; 16]) -> f64 {
    let (n11, n12, n13) = (te[0], te[4], te[8]);
    let (n21, n22, n23) = (te[1], te[5], te[9]);
    let (n31, n32, n33) = (te[2], te[6], te[10]);
    n11 * (n22 * n33 - n23 * n32) - n12 * (n21 * n33 - n23 * n31) + n13 * (n21 * n32 - n22 * n31)
}

#[inline(always)]
fn differs(a: &[f64; W], b: &[f64; W], from: usize, n: usize) -> bool {
    let mut d = false;
    for i in from..from + n {
        d |= a[i] != b[i];
    }
    d
}

/// Plans `p.items`' PERM segment from `p.from`. Returns the number of command words written (also `p.words`).
#[no_mangle]
pub unsafe extern "C" fn submit_plan(p: *mut Params) -> u32 {
    let p = &mut *p;
    let t: &DrawItems = &*p.items;
    let sc = space_cols();
    let mut enc = Enc { cmd: p.cmd, words: 0, pay: p.pay, pubm: p.pubm, nfast: 0, nsync: 0, nstock: 0 };
    let (stamp, cam, seg) = (p.stamp, p.cam_mask, p.seg as u8);
    let view = p.view;
    let fast_cap = p.fast_cap as usize;
    let cmd_room = p.cmd_cap as usize - 8; // the largest emission is SYNC + FAST with draw parameters: 5 words
    let mut state = p.state;
    let (mut prev_mat, mut prev_geo, mut prev_pb) = (p.prev_mat, p.prev_geo, p.prev_pb);
    let mut prev: [f64; W] = p.prev;
    let mut cur = [0.0f64; W];
    let n = p.n;
    let mut i = p.from;

    while i < n {
        if enc.words >= cmd_room || enc.nfast >= fast_cap {
            break;
        }
        let row = *t.perm.add((p.base + i) as usize) as usize;
        let lf = *t.lf.add(row);

        // what stock would draw, and whether this organ can prove the draw
        let mut ok = lf & (FL_ESC | FL_TWO_PASS) == 0 && lf & LF_LIST == seg;
        let mut pb = 0u32;
        let (mut mat, mut geo) = (0u32, 0u32);
        let mut draw = None;
        let mut grouped = false; // a group of a material array
        let mut cont = false; // the class is one the continuation lemma covers
        let mut slot = 0usize;
        if ok {
            slot = *t.oslot.add(row) as usize;
            let r = &*rec(slot);
            if r.layers & cam == 0 {
                // stock's `object.layers.test( camera.layers )` fails: not drawn at all, nothing changes
                i += 1;
                continue;
            }
            mat = *t.mat.add(row);
            geo = *t.geo.add(row);
            // sf & 4 (SF_BLIND): castShadow / receiveShadow shadowed by a class or an own property; else the glue reads
            // receiveShadow from the accessor's backing field. A world matrix held by user code (meta.exposed & 2) is
            // drawn from the slab where it was found equal to the Matrix4 (CF_STALE clear: cull's compare and the
            // shadow pass's recheck); the replay compares each such draw again at stock's moment (submit.js, F1).
            ok = r.kind == K_FAST && r.cf2 & CF2_MESH != 0 && r.sf & 4 == 0 && r.cf & CF_STALE == 0 && mat != 0 && geo != 0;
            if ok {
                let mf = *(sc.m_flags.at(mat as usize) as *const u32);
                let gf = *(sc.g_flags.at(geo as usize) as *const u32);
                ok = *(sc.m_stamp.at(mat as usize) as *const u32) == stamp
                    && *(sc.g_stamp.at(geo as usize) as *const u32) == stamp
                    && mf & MF_FACTS != 0
                    && mf & MF_NOT == 0
                    && gf & GF_FACTS != 0
                    && gf & (GF_MORPH | GF_INST) == 0;
                cont = CLASS_OK >> (mf >> MF_CLASS_SHIFT & 15) & 1 != 0;
                ok = ok && (cont || (p.heads != 0 && mf >> MF_CLASS_SHIFT & 15 != CLASS_NODE));
                if ok {
                    grouped = *t.group.add(row) >= 0;
                    let group = if grouped { Some((*t.gs.add(row), *t.gc.add(row))) } else { None };
                    draw = draw_range(sc.g_draw.at(geo as usize) as *const f64, gf, group);
                    ok = draw.is_some();
                    pb = (mf & MF_VCOLORS != 0 && gf & GF_COLOR4 != 0) as u32 | ((mf & MF_TANUSE != 0 && gf & GF_TANGENT != 0) as u32) << 1;
                    if mf & MF_BACK != 0 {
                        state |= 1 << 16; // this item's material is BackSide (used for the flip below)
                    } else {
                        state &= !(1 << 16);
                    }
                }
            }
        }

        if !ok {
            if state & PS_RUN != 0 {
                enc.sync();
            }
            enc.stock(i);
            state &= !(PS_ELIG | PS_RUN);
            i += 1;
            continue;
        }

        // the item's matrices (an eligible item reads its world matrix from the slab: not handed out, or held and equal)
        let w = core::ptr::read(crate::world(slot) as *const [f64; 16]);
        let mv = crate::mul_to(view.as_ptr(), w.as_ptr());
        cur[..16].copy_from_slice(&mv);
        let nm = normal_matrix(&cur);
        cur[16..25].copy_from_slice(&nm);
        cur[25..41].copy_from_slice(&w);
        let cw = det_affine(&w) < 0.0;

        if state & PS_ELIG != 0 && mat == prev_mat && pb == prev_pb {
            // continuation draw: stock's caches hold `prev` (the previous drawn item's values)
            let mut bits = 0u32;
            if differs(&cur, &prev, 0, 16) {
                bits |= B_MV;
            }
            if differs(&cur, &prev, 16, 9) {
                bits |= B_NM;
            }
            if differs(&cur, &prev, 25, 16) {
                bits |= B_MM;
            }
            if cw != (state & PS_CW != 0) {
                bits |= B_FLIPCHG;
                // setMaterial: flipSided = ( side === BackSide ), negated when frontFaceCW
                if (state >> 16 & 1 != 0) != cw {
                    bits |= B_FLIP;
                }
            }
            let mut d = None;
            if geo != prev_geo {
                bits |= B_GEO | B_DRAW;
                d = draw;
            }
            if grouped || state & PS_GROUP != 0 {
                bits |= B_DRAW;
                d = draw;
            }
            if state & PS_STOCK != 0 {
                bits |= B_RUN0 | B_DRAW;
                d = draw;
            }
            if crate::mv::submit_write(slot, cur.as_ptr()) {
                bits |= B_PUB;
            }
            enc.fast(i, bits, d, &cur);
            state = (state & !PS_STOCK) | PS_RUN;
        } else {
            // a run starts here: three draws it (and leaves its caches holding `cur`)
            if state & PS_RUN != 0 {
                enc.sync();
            }
            if p.heads != 0 {
                // S8: only the material side is three's
                let mut bits = B_HEAD | B_GEO | B_DRAW;
                if cw {
                    bits |= B_FLIP;
                }
                if crate::mv::submit_write(slot, cur.as_ptr()) {
                    bits |= B_PUB;
                }
                enc.fast(i, bits, draw, &cur);
                state &= !(PS_RUN | PS_STOCK | PS_ELIG);
            } else {
                enc.stock(i);
                state = (state & !PS_RUN) | PS_STOCK;
            }
            if cont {
                state |= PS_ELIG;
            } else {
                state &= !PS_ELIG;
            }
        }

        if cw {
            state |= PS_CW;
        } else {
            state &= !PS_CW;
        }
        if grouped {
            state |= PS_GROUP;
        } else {
            state &= !PS_GROUP;
        }
        prev_mat = mat;
        prev_geo = geo;
        prev_pb = pb;
        core::mem::swap(&mut prev, &mut cur);
        i += 1;
    }

    // the caches must be current whenever the glue's loop leaves this plan's words (next plan, end of list)
    if state & PS_RUN != 0 {
        enc.sync();
        state &= !PS_RUN;
    }
    *enc.cmd.add(enc.words) = OP_END;
    enc.words += 1;

    p.from = i;
    p.state = state & 0xffff;
    p.prev_mat = prev_mat;
    p.prev_geo = prev_geo;
    p.prev_pb = prev_pb;
    p.prev = prev;
    p.words = enc.words as u32;
    p.nfast = enc.nfast as u32;
    p.nstock = enc.nstock as u32;
    p.nsync = enc.nsync as u32;
    enc.words as u32
}
