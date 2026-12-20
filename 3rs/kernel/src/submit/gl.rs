//! Encode: the command words, the f32 payload and the sync blocks of one plan call (see mod.rs for the format).
//! Nothing here decides; plan.rs calls these in draw order.

use super::{OP_FAST, OP_STOCK, OP_SYNC, PUB, W};


pub(super) struct Enc {
    pub cmd: *mut u32,
    pub words: usize,
    pub pay: *mut f32,
    pub pubm: *mut f64,
    pub nfast: usize,
    pub nsync: usize,
    pub nstock: usize,
}

impl Enc {
    #[inline(always)]
    pub unsafe fn stock(&mut self, pos: u32) {
        *self.cmd.add(self.words) = OP_STOCK | pos << 8;
        self.words += 1;
        self.nstock += 1;
    }

    /// A FAST draw: its words, its f32 payload (the f64 values rounded as a Float32Array store rounds them: what
    /// `mat4array.set( elements )` hands to uniformMatrix4fv in stock) and its f64 values.
    #[inline(always)]
    pub unsafe fn fast(&mut self, pos: u32, bits: u32, draw: Option<(u32, u32)>, v: &[f64; W]) {
        let c = self.cmd.add(self.words);
        *c = OP_FAST | pos << 8;
        *c.add(1) = bits;
        self.words += 2;
        if let Some((s, n)) = draw {
            *c.add(2) = s;
            *c.add(3) = n;
            self.words += 2;
        }
        let p = self.pay.add(self.nfast * W);
        for i in 0..W {
            *p.add(i) = v[i] as f32;
        }
        core::ptr::copy_nonoverlapping(v.as_ptr(), self.pubm.add(self.nfast * PUB), PUB);
        self.nfast += 1;
    }

    /// The uniform caches must now hold the last FAST draw's values (its publication block).
    #[inline(always)]
    pub unsafe fn sync(&mut self) {
        *self.cmd.add(self.words) = OP_SYNC | ((self.nfast - 1) as u32) << 8;
        self.words += 1;
        self.nsync += 1;
    }
}
