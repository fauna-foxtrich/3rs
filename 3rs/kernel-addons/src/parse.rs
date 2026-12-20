//! 3rs organ "parse": load-time parsing of mesh files (STL, PLY, OBJ).
//! One call per file: JS copies the file bytes in, the kernel writes the output buffers into
//! scratch memory, JS copies them out into the typed arrays the stock loader would have made.
//!
//! Text numbers follow JS `parseFloat` / `parseInt` exactly (ASCII input only; the glue sends any
//! file with a byte >= 0x80 down the stock path). Decimal -> double is correctly rounded:
//! Clinger fast path, then Eisel-Lemire, then an exact big-integer comparison.
#![allow(clippy::missing_safety_doc)]

#[path = "parse_pow5.rs"]
mod pow5;
use pow5::POW5;

use core::slice::{from_raw_parts, from_raw_parts_mut};

// ---- scratch memory ---------------------------------------------------------------------------
// The rule for load-time organs: scratch lives in this wasm's own growable memory, never in the
// slab's shared arena (wasm memory cannot shrink, so one large file would enlarge the slab for the
// life of the page). The glue drops the whole instance, memory included, after use. All allocation
// goes through `parse_alloc` / `parse_reset`; nothing else touches memory size.

extern "C" {
    static __heap_base: u8;
}
static mut TOP: usize = 0;

/// Bump-allocates `n` bytes (16-aligned), growing memory as needed. Null when memory cannot grow.
#[no_mangle]
pub unsafe extern "C" fn parse_alloc(n: usize) -> *mut u8 {
    if TOP == 0 {
        TOP = (core::ptr::addr_of!(__heap_base) as usize + 15) & !15;
    }
    let p = TOP;
    let end = match p.checked_add(n).and_then(|e| e.checked_add(15)) {
        Some(e) => e & !15,
        None => return core::ptr::null_mut(),
    };
    let have = core::arch::wasm32::memory_size(0) * 65536;
    if end > have {
        let pages = (end - have + 65535) / 65536;
        if core::arch::wasm32::memory_grow(0, pages) == usize::MAX {
            return core::ptr::null_mut();
        }
    }
    TOP = end;
    p as *mut u8
}

/// Frees everything `parse_alloc` handed out.
#[no_mangle]
pub unsafe extern "C" fn parse_reset() {
    TOP = 0;
}

/// Result block: the parse functions leave pointers and counts here for the glue to read.
static mut RES: [u32; 64] = [0; 64];

#[no_mangle]
pub unsafe extern "C" fn parse_res() -> *const u32 {
    core::ptr::addr_of!(RES) as *const u32
}

#[inline(always)]
unsafe fn res(i: usize, v: usize) {
    *(core::ptr::addr_of_mut!(RES) as *mut u32).add(i) = v as u32;
}

// ---- JS number parsing ------------------------------------------------------------------------

#[inline(always)]
pub fn is_ws(c: u8) -> bool {
    c == 32 || (c >= 9 && c <= 13)
}

#[inline(always)]
fn is_digit(c: u8) -> bool {
    c.wrapping_sub(b'0') < 10
}

const INF_BITS: u64 = 0x7FF0_0000_0000_0000;

static POW10: [f64; 23] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16,
    1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

/// Eisel-Lemire. Returns the bits of the double nearest w * 10^q and whether that is certain.
fn lemire(q: i64, w: u64) -> (u64, bool) {
    if w == 0 || q < -342 {
        return (0, true);
    }
    if q > 308 {
        return (INF_BITS, true);
    }
    let lz = w.leading_zeros();
    let w = w << lz;
    // product approximation, 55 bits of precision wanted
    let (p_hi, p_lo) = POW5[(q + 342) as usize];
    let m = (w as u128) * (p_hi as u128);
    let mut lo = m as u64;
    let mut hi = (m >> 64) as u64;
    let mask = u64::MAX >> 55;
    if hi & mask == mask {
        let second_hi = (((w as u128) * (p_lo as u128)) >> 64) as u64;
        lo = lo.wrapping_add(second_hi);
        if second_hi > lo {
            hi += 1;
        }
    }
    let mut ok = true;
    if lo == u64::MAX && !(q >= -27 && q <= 55) {
        ok = false;
    }
    let upperbit = (hi >> 63) as i32;
    let mut mantissa = hi >> (upperbit + 64 - 52 - 3);
    let mut power2 = ((((q as i32) * (152_170 + 65536)) >> 16) + 63) + upperbit - lz as i32 + 1023;
    if power2 <= 0 {
        if -power2 + 1 >= 64 {
            return (0, ok);
        }
        mantissa >>= -power2 + 1;
        mantissa += mantissa & 1;
        mantissa >>= 1;
        return (mantissa, ok); // 2^52 here is already the bit pattern of the smallest normal
    }
    if lo <= 1
        && q >= -4
        && q <= 23
        && mantissa & 3 == 1
        && (mantissa << (upperbit + 64 - 52 - 3)) == hi
    {
        mantissa &= !1u64;
    }
    mantissa += mantissa & 1;
    mantissa >>= 1;
    if mantissa >= (2u64 << 52) {
        mantissa = 1u64 << 52;
        power2 += 1;
    }
    mantissa &= !(1u64 << 52);
    if power2 >= 0x7FF {
        return (INF_BITS, ok);
    }
    (mantissa | ((power2 as u64) << 52), ok)
}

const LIMBS: usize = 256;

struct Big {
    n: usize,
    d: [u32; LIMBS],
}

impl Big {
    fn new(v: u64) -> Big {
        let mut b = Big { n: 0, d: [0; LIMBS] };
        b.d[0] = v as u32;
        b.d[1] = (v >> 32) as u32;
        b.n = if b.d[1] != 0 { 2 } else if b.d[0] != 0 { 1 } else { 0 };
        b
    }
    fn mul_add(&mut self, m: u32, a: u32) {
        let mut carry = a as u64;
        let mut i = 0;
        while i < self.n {
            let t = (self.d[i] as u64) * (m as u64) + carry;
            self.d[i] = t as u32;
            carry = t >> 32;
            i += 1;
        }
        if carry != 0 && self.n < LIMBS {
            self.d[self.n] = carry as u32;
            self.n += 1;
        }
    }
    fn mul_pow5(&mut self, mut e: u32) {
        while e >= 13 {
            self.mul_add(1_220_703_125, 0);
            e -= 13;
        }
        let mut p = 1u32;
        while e > 0 {
            p *= 5;
            e -= 1;
        }
        self.mul_add(p, 0);
    }
    fn shl(&mut self, bits: u32) {
        if self.n == 0 || bits == 0 {
            return;
        }
        let limbs = (bits / 32) as usize;
        let b = bits % 32;
        if self.n + limbs + 1 > LIMBS {
            return; // unreachable by the size bounds in `slow`
        }
        let mut i = self.n;
        let mut top = 0u32;
        if b != 0 {
            top = self.d[self.n - 1] >> (32 - b);
        }
        while i > 0 {
            i -= 1;
            let lo = if b != 0 && i > 0 { self.d[i - 1] >> (32 - b) } else { 0 };
            self.d[i + limbs] = (self.d[i] << b) | lo;
        }
        let mut k = 0;
        while k < limbs {
            self.d[k] = 0;
            k += 1;
        }
        self.n += limbs;
        if top != 0 {
            self.d[self.n] = top;
            self.n += 1;
        }
    }
    fn cmp(&self, o: &Big) -> i32 {
        if self.n != o.n {
            return if self.n > o.n { 1 } else { -1 };
        }
        let mut i = self.n;
        while i > 0 {
            i -= 1;
            if self.d[i] != o.d[i] {
                return if self.d[i] > o.d[i] { 1 } else { -1 };
            }
        }
        0
    }
    fn copy(&self) -> Big {
        let mut b = Big { n: self.n, d: [0; LIMBS] };
        let mut i = 0;
        while i < self.n {
            b.d[i] = self.d[i];
            i += 1;
        }
        b
    }
}

const MAX_SIG: usize = 800;

/// Exact rounding. `digits()` yields the significant digits (leading zeros removed), `t` of them;
/// the value is that integer times 10^qq. `n` is any candidate (bit pattern of a non-negative
/// double); it is walked to the correctly rounded neighbour by exact comparison with halfway points.
#[inline(never)]
fn slow(a: &[u8], b: &[u8], skip: usize, t: usize, qq: i64, mut n: u64) -> u64 {
    // D = first min(t, MAX_SIG) significant digits; a nonzero tail becomes one sticky digit.
    let mut d = Big::new(0);
    let mut taken = 0usize;
    let mut sticky = false;
    let mut chunk = 0u32;
    let mut chunk_n = 0u32;
    let mut seen = 0usize;
    for part in [a, b] {
        for &c in part {
            if seen < skip {
                seen += 1;
                continue;
            }
            if taken < MAX_SIG {
                chunk = chunk * 10 + (c - b'0') as u32;
                chunk_n += 1;
                taken += 1;
                if chunk_n == 9 {
                    d.mul_add(1_000_000_000, chunk);
                    chunk = 0;
                    chunk_n = 0;
                }
            } else if c != b'0' {
                sticky = true;
            }
        }
    }
    if chunk_n > 0 {
        let mut p = 1u32;
        let mut k = 0;
        while k < chunk_n {
            p *= 10;
            k += 1;
        }
        d.mul_add(p, chunk);
    }
    let mut q = qq + (t - taken) as i64;
    if sticky {
        d.mul_add(10, 1);
        q -= 1;
    }
    // value = D * 10^q. Fold the power of five of the value into whichever side it lands on.
    if q > 0 {
        d.mul_pow5(q as u32);
    }
    let mut five = Big::new(1);
    if q < 0 {
        five.mul_pow5((-q) as u32);
    }
    // compares value with h * 2^j
    let cmp_half = |n: u64| -> i32 {
        let ef = (n >> 52) as i64;
        let frac = n & ((1u64 << 52) - 1);
        let (m, k) = if ef == 0 { (frac, -1074i64) } else { (frac | (1u64 << 52), ef - 1075) };
        let h = 2 * m + 1;
        let j = k - 1;
        // lhs = D * 5^max(q,0) * 2^la ; rhs = h * 5^max(-q,0) * 2^ra
        let mut la = if q > 0 { q } else { 0 } + if j < 0 { -j } else { 0 };
        let mut ra = if q < 0 { -q } else { 0 } + if j > 0 { j } else { 0 };
        let c = if la < ra { la } else { ra };
        la -= c;
        ra -= c;
        let mut lhs = d.copy();
        lhs.shl(la as u32);
        let mut rhs = five.copy();
        rhs.mul_add(h as u32, 0);
        let hh = (h >> 32) as u32;
        if hh != 0 {
            let mut hi_part = five.copy();
            hi_part.mul_add(hh, 0);
            hi_part.shl(32);
            // rhs += hi_part
            let mut carry = 0u64;
            let mut i = 0;
            let top = if hi_part.n > rhs.n { hi_part.n } else { rhs.n };
            while i < top {
                let s = rhs.d[i] as u64 + hi_part.d[i] as u64 + carry;
                rhs.d[i] = s as u32;
                carry = s >> 32;
                i += 1;
            }
            rhs.n = top;
            if carry != 0 && rhs.n < LIMBS {
                rhs.d[rhs.n] = carry as u32;
                rhs.n += 1;
            }
        }
        rhs.shl(ra as u32);
        lhs.cmp(&rhs)
    };
    loop {
        if n < INF_BITS {
            let c = cmp_half(n);
            if c > 0 {
                n += 1;
                continue;
            }
            if c == 0 {
                n += n & 1;
                break;
            }
        }
        if n > 0 {
            let c = cmp_half(n - 1);
            if c < 0 {
                n -= 1;
                continue;
            }
            if c == 0 {
                n -= n & 1;
            }
        }
        break;
    }
    n
}

/// Magnitude of the decimal `int.frac * 10^exp` (digit slices), correctly rounded.
#[inline]
fn decimal(a: &[u8], b: &[u8], exp: i64) -> f64 {
    // fast scan: up to 19 significant digits into w
    let mut w: u64 = 0;
    let mut skip = 0usize; // leading zeros
    let mut sig = 0usize; // significant digits seen
    let mut inexact = false;
    for part in [a, b] {
        for &c in part {
            let dgt = (c - b'0') as u64;
            if sig == 0 {
                if dgt == 0 {
                    skip += 1;
                    continue;
                }
            }
            if sig < 19 {
                w = w * 10 + dgt;
            } else if dgt != 0 {
                inexact = true;
            }
            sig += 1;
        }
    }
    if sig == 0 {
        return 0.0;
    }
    let qq = exp - b.len() as i64; // value = (all significant digits as an integer) * 10^qq
    let t = sig as i64;
    if t - 1 + qq >= 309 {
        return f64::INFINITY;
    }
    if t + qq <= -324 {
        return 0.0;
    }
    let q = qq + if sig > 19 { t - 19 } else { 0 };
    if !inexact && w <= (1u64 << 53) && q >= -22 && q <= 22 {
        let f = w as f64;
        return if q < 0 { f / POW10[(-q) as usize] } else { f * POW10[q as usize] };
    }
    let (mut bits, mut ok) = lemire(q, w);
    if inexact {
        let (b2, ok2) = lemire(q, w + 1);
        ok = ok && ok2 && b2 == bits;
    }
    if !ok {
        bits = slow(a, b, skip, sig, qq, bits);
    }
    f64::from_bits(bits)
}

/// Scans `[+-]?\d*(?:\.\d*)?(?:[eE][+-]?\d+)?` at `p` (longest match) and returns its end and the
/// value JS `parseFloat` gives for exactly that text (NaN when it has no mantissa digit).
#[inline(always)]
fn scan_decimal(t: &[u8], mut p: usize) -> (usize, f64) {
    let n = t.len();
    let mut neg = false;
    if p < n {
        let c = t[p];
        if c == b'-' {
            neg = true;
            p += 1;
        } else if c == b'+' {
            p += 1;
        }
    }
    let a0 = p;
    let mut w: u64 = 0; // exact while there are at most 19 digits
    while p < n {
        let d = t[p].wrapping_sub(b'0');
        if d >= 10 {
            break;
        }
        w = w.wrapping_mul(10).wrapping_add(d as u64);
        p += 1;
    }
    let a1 = p;
    let (mut b0, mut b1) = (p, p);
    if p < n && t[p] == b'.' {
        p += 1;
        b0 = p;
        while p < n {
            let d = t[p].wrapping_sub(b'0');
            if d >= 10 {
                break;
            }
            w = w.wrapping_mul(10).wrapping_add(d as u64);
            p += 1;
        }
        b1 = p;
    }
    let mut exp: i64 = 0;
    if p < n && (t[p] | 0x20) == b'e' {
        let mut j = p + 1;
        let mut eneg = false;
        if j < n && (t[j] == b'+' || t[j] == b'-') {
            eneg = t[j] == b'-';
            j += 1;
        }
        if j < n && is_digit(t[j]) {
            let mut e: i64 = 0;
            while j < n && is_digit(t[j]) {
                if e < 1_000_000_000_000 {
                    e = e * 10 + (t[j] - b'0') as i64;
                }
                j += 1;
            }
            exp = if eneg { -e } else { e };
            p = j;
        }
    }
    let nd = (a1 - a0) + (b1 - b0);
    if nd == 0 {
        return (p, f64::NAN);
    }
    let q = exp - (b1 - b0) as i64;
    let mag = if nd <= 19 && w <= (1u64 << 53) && q >= -22 && q <= 22 {
        let f = w as f64;
        if q < 0 {
            f / POW10[(-q) as usize]
        } else {
            f * POW10[q as usize]
        }
    } else {
        decimal(&t[a0..a1], &t[b0..b1], exp)
    };
    (p, if neg { -mag } else { mag })
}

/// JS `parseFloat` of an ASCII byte string.
#[inline]
pub fn parse_float(s: &[u8]) -> f64 {
    let n = s.len();
    let mut i = 0;
    while i < n && is_ws(s[i]) {
        i += 1;
    }
    let (_, v) = scan_decimal(s, i);
    if v != v {
        // no digits: the only other literal is [+-]Infinity
        let mut k = i;
        let mut neg = false;
        if k < n && (s[k] == b'+' || s[k] == b'-') {
            neg = s[k] == b'-';
            k += 1;
        }
        if n - k >= 8 && &s[k..k + 8] == b"Infinity" {
            return if neg { f64::NEG_INFINITY } else { f64::INFINITY };
        }
    }
    v
}

/// JS `parseInt(s)` (no radix argument) of an ASCII byte string, as a double (NaN when no digits).
pub fn parse_int(s: &[u8]) -> f64 {
    let n = s.len();
    let mut i = 0;
    while i < n && is_ws(s[i]) {
        i += 1;
    }
    let mut neg = false;
    if i < n && (s[i] == b'+' || s[i] == b'-') {
        neg = s[i] == b'-';
        i += 1;
    }
    let mag;
    if i + 1 < n && s[i] == b'0' && (s[i + 1] | 0x20) == b'x' {
        // hexadecimal
        i += 2;
        let start = i;
        // exact: the first 61..64 bits, a sticky bit for the rest, then scale by 16 per digit
        let mut v: u64 = 0;
        let mut rest = 0u32;
        let mut sticky = false;
        while i < n {
            let c = s[i];
            let dgt = if is_digit(c) {
                c - b'0'
            } else if (c | 0x20).wrapping_sub(b'a') < 6 {
                (c | 0x20) - b'a' + 10
            } else {
                break;
            };
            if v >> 60 == 0 {
                v = v * 16 + dgt as u64;
            } else {
                rest += 1;
                sticky |= dgt != 0;
            }
            i += 1;
        }
        if i == start {
            return f64::NAN;
        }
        if sticky {
            v |= 1;
        }
        let mut f = v as f64;
        while rest > 0 && f < f64::INFINITY {
            f *= 16.0;
            rest -= 1;
        }
        mag = f;
    } else {
        let start = i;
        while i < n && is_digit(s[i]) {
            i += 1;
        }
        if i == start {
            return f64::NAN;
        }
        mag = decimal(&s[start..i], &[], 0);
    }
    if neg {
        -mag
    } else {
        mag
    }
}

/// Test hook: parses `n` strings (bytes at `text`, string k spans offs[k]..offs[k+1]) with
/// parseFloat (mode 0) or parseInt (mode 1), or with the exact big-integer path forced (mode 2).
#[no_mangle]
pub unsafe extern "C" fn parse_test_numbers(text: *const u8, offs: *const u32, n: usize, out: *mut f64, mode: u32) {
    for k in 0..n {
        let a = *offs.add(k) as usize;
        let b = *offs.add(k + 1) as usize;
        let s = from_raw_parts(text.add(a), b - a);
        *out.add(k) = match mode {
            0 => parse_float(s),
            1 => parse_int(s),
            _ => parse_float_slow(s),
        };
    }
}

/// parseFloat for plain `digits[.digits][e[+-]digits]` strings through the big-integer path only
/// (test oracle for the fast paths).
fn parse_float_slow(s: &[u8]) -> f64 {
    let n = s.len();
    let mut i = 0;
    let mut neg = false;
    if i < n && (s[i] == b'+' || s[i] == b'-') {
        neg = s[i] == b'-';
        i += 1;
    }
    let a0 = i;
    while i < n && is_digit(s[i]) {
        i += 1;
    }
    let a1 = i;
    let (mut b0, mut b1) = (i, i);
    if i < n && s[i] == b'.' {
        b0 = i + 1;
        i = b0;
        while i < n && is_digit(s[i]) {
            i += 1;
        }
        b1 = i;
    }
    let mut exp = 0i64;
    if i < n && (s[i] | 0x20) == b'e' {
        i += 1;
        let mut eneg = false;
        if i < n && (s[i] == b'+' || s[i] == b'-') {
            eneg = s[i] == b'-';
            i += 1;
        }
        while i < n && is_digit(s[i]) {
            if exp < 1_000_000 {
                exp = exp * 10 + (s[i] - b'0') as i64;
            }
            i += 1;
        }
        if eneg {
            exp = -exp;
        }
    }
    let (a, b) = (&s[a0..a1], &s[b0..b1]);
    let mut lead = 0i64;
    let mut done = false;
    for part in [a, b] {
        for &c in part {
            if c != b'0' {
                done = true;
                break;
            }
            lead += 1;
        }
        if done {
            break;
        }
    }
    let total = (a.len() + b.len()) as i64;
    let sig = total - lead;
    let mag = if sig == 0 {
        0.0
    } else {
        let qq = exp - b.len() as i64;
        if sig - 1 + qq >= 309 {
            f64::INFINITY
        } else if sig + qq <= -324 {
            0.0
        } else {
            // the starting candidate only sets how far the exact walk has to go
            f64::from_bits(slow(a, b, lead as usize, sig as usize, qq, decimal(a, b, exp).to_bits()))
        }
    };
    if neg {
        -mag
    } else {
        mag
    }
}

// ---- STL --------------------------------------------------------------------------------------

/// Binary STL. `inp` points at the first 50-byte face record. `col` is null without colours;
/// `lut` holds 32 linearised 5-bit values for r, 32 for g, 32 for b, then the default r, g, b.
#[no_mangle]
pub unsafe extern "C" fn parse_stl_binary(
    inp: *const u8,
    faces: usize,
    pos: *mut u32,
    nor: *mut u32,
    col: *mut f32,
    lut: *const f32,
) {
    // a float read by DataView and stored into a Float32Array passes through a double:
    // signalling NaNs come out quiet, everything else is bit-preserved
    #[inline(always)]
    fn q(b: u32) -> u32 {
        if b & 0x7FFF_FFFF > 0x7F80_0000 {
            b | 0x0040_0000
        } else {
            b
        }
    }
    for f in 0..faces {
        let rec = inp.add(f * 50) as *const [u8; 50];
        let r = &*rec;
        let rd = |o: usize| q(u32::from_le_bytes([r[o], r[o + 1], r[o + 2], r[o + 3]]));
        let (nx, ny, nz) = (rd(0), rd(4), rd(8));
        let p = pos.add(f * 9);
        let n = nor.add(f * 9);
        for k in 0..9 {
            *p.add(k) = rd(12 + k * 4);
        }
        for v in 0..3 {
            *n.add(v * 3) = nx;
            *n.add(v * 3 + 1) = ny;
            *n.add(v * 3 + 2) = nz;
        }
        if !col.is_null() {
            let packed = (r[48] as usize) | ((r[49] as usize) << 8);
            let (cr, cg, cb) = if packed & 0x8000 == 0 {
                (*lut.add(packed & 31), *lut.add(32 + ((packed >> 5) & 31)), *lut.add(64 + ((packed >> 10) & 31)))
            } else {
                (*lut.add(96), *lut.add(97), *lut.add(98))
            };
            let c = col.add(f * 9);
            for v in 0..3 {
                *c.add(v * 3) = cr;
                *c.add(v * 3 + 1) = cg;
                *c.add(v * 3 + 2) = cb;
            }
        }
    }
}

/// First index >= from where `needle` (2..=16 bytes) occurs in `hay`, sixteen positions at a time:
/// candidates are positions where both the first and the last byte of the needle match.
/// Every byte the search passes over is OR-ed into `seen` (the caller's non-ASCII check).
#[target_feature(enable = "simd128")]
unsafe fn find_wide(hay: &[u8], from: usize, needle: &[u8], seen: &mut u8) -> Option<usize> {
    use core::arch::wasm32::*;
    let n = hay.len();
    let nl = needle.len();
    let k = nl - 1;
    let ptr = hay.as_ptr();
    let vf = u8x16_splat(needle[0]);
    let vl = u8x16_splat(needle[k]);
    let mut acc = u8x16_splat(0);
    let mut i = from;
    while i + k + 16 <= n {
        let a = v128_load(ptr.add(i) as *const v128);
        let b = v128_load(ptr.add(i + k) as *const v128);
        acc = v128_or(acc, a);
        let mut m = u8x16_bitmask(v128_and(u8x16_eq(a, vf), u8x16_eq(b, vl))) as u32;
        while m != 0 {
            let j = i + m.trailing_zeros() as usize;
            if &hay[j + 1..j + k] == &needle[1..k] {
                *seen |= (v128_any_true(v128_and(acc, u8x16_splat(0x80))) as u8) << 7;
                return Some(j);
            }
            m &= m - 1;
        }
        i += 16;
    }
    *seen |= (v128_any_true(v128_and(acc, u8x16_splat(0x80))) as u8) << 7;
    let mut found = None;
    while i < n {
        let c = hay[i];
        *seen |= c;
        if found.is_none() && c == needle[0] && n - i >= nl && &hay[i + 1..i + nl] == &needle[1..] {
            found = Some(i);
            break;
        }
        i += 1;
    }
    found
}

/// Matches `(?:\s+(F)){3-k}` at `pos`, F being STLLoader's patternFloat capture group
/// `[+-]?\d*(?:\.\d*)?(?:[eE][+-]?\d+)?`, with the regex engine's priorities: whitespace is
/// greedy and gives back one character at a time. F itself never needs backtracking: each of its
/// shorter alternatives ends on a non-space character inside the longest match, where the next
/// `\s+` cannot start. Fills val[k..3] with parseFloat of each capture and returns the match end.
#[inline(always)]
fn stl_triple(t: &[u8], pos: usize, k: usize, val: &mut [f32; 3]) -> Option<usize> {
    let n = t.len();
    let mut run = 0;
    while pos + run < n && is_ws(t[pos + run]) {
        run += 1;
    }
    if run == 0 {
        return None;
    }
    // the path a well-formed file takes: all the whitespace, then a number
    let (e, v) = scan_decimal(t, pos + run);
    val[k] = v as f32;
    if k == 2 {
        return Some(e);
    }
    if let Some(end) = stl_triple_rest(t, e, k + 1, val) {
        return Some(end);
    }
    stl_triple_back(t, pos, run, k, val)
}

#[inline(always)]
fn stl_triple_rest(t: &[u8], pos: usize, k: usize, val: &mut [f32; 3]) -> Option<usize> {
    // same as stl_triple, written out so the common path has no recursion
    let n = t.len();
    let mut run = 0;
    while pos + run < n && is_ws(t[pos + run]) {
        run += 1;
    }
    if run == 0 {
        return None;
    }
    let (e, v) = scan_decimal(t, pos + run);
    val[k] = v as f32;
    if k == 2 {
        return Some(e);
    }
    let pos2 = e;
    let mut run2 = 0;
    while pos2 + run2 < n && is_ws(t[pos2 + run2]) {
        run2 += 1;
    }
    if run2 != 0 {
        let (e2, v2) = scan_decimal(t, pos2 + run2);
        val[2] = v2 as f32;
        return Some(e2);
    }
    stl_triple_back(t, pos, run, k, val)
}

/// The backtracking alternatives of stage k after its greedy attempt (whitespace run of `run` at
/// `pos`) failed: give back whitespace one character at a time; the capture is then empty (it
/// starts on whitespace) and the next stage starts right there.
#[inline(never)]
fn stl_triple_back(t: &[u8], pos: usize, run: usize, k: usize, val: &mut [f32; 3]) -> Option<usize> {
    let mut w = run;
    while w > 1 {
        w -= 1;
        val[k] = f32::NAN;
        if let Some(end) = stl_triple_any(t, pos + w, k + 1, val) {
            return Some(end);
        }
    }
    None
}

fn stl_triple_any(t: &[u8], pos: usize, k: usize, val: &mut [f32; 3]) -> Option<usize> {
    let n = t.len();
    let mut run = 0;
    while pos + run < n && is_ws(t[pos + run]) {
        run += 1;
    }
    let mut w = run;
    while w >= 1 {
        let (e, v) = if w == run { scan_decimal(t, pos + w) } else { (pos + w, f64::NAN) };
        val[k] = v as f32;
        if k == 2 {
            return Some(e);
        }
        if let Some(end) = stl_triple_any(t, e, k + 1, val) {
            return Some(end);
        }
        w -= 1;
    }
    None
}

#[inline(always)]
fn starts(t: &[u8], i: usize, word: &[u8]) -> bool {
    t.len() - i >= word.len() && &t[i..i + word.len()] == word
}

/// ASCII STL (STLLoader.parseASCII). Returns 0 on success, 1 when the stock path must be taken
/// (non-ASCII bytes, a face stock would log an error for, or no memory).
/// RES: [0] positions f32*, [1] normals f32*, [2] vertex count, [3] groups u32* (start, count,
/// name offset, name length), [4] group count.
///
/// Stock runs four regular expressions: solids, then faces inside a solid, then all normals
/// inside a face, then all vertices inside it. Here a face is one forward pass. That is the same
/// thing because a normal/vertex match consists of whitespace and number characters only, so it
/// can neither hide another keyword nor reach the face's `endfacet`; the one order dependence
/// (vertices take the face's last normal, wherever it stands) is kept by writing the normals when
/// the face closes.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn parse_stl_ascii(inp: *const u8, len: usize) -> u32 {
    let data = from_raw_parts(inp, len);
    // a vertex match is at least "vertex" and three single spaces; a group at least "solidendsolid".
    // Pages of the bound that are never written are never committed.
    let nv_max = len / 9 + 1;
    let ng_max = len / 13 + 1;
    let posp = parse_alloc(nv_max * 12) as *mut f32;
    let norp = parse_alloc(nv_max * 12) as *mut f32;
    let grpp = parse_alloc(ng_max * 16) as *mut u32;
    if posp.is_null() || norp.is_null() || grpp.is_null() {
        return 1;
    }
    let pos = from_raw_parts_mut(posp, nv_max * 3);
    let nor = from_raw_parts_mut(norp, nv_max * 3);
    let grp = from_raw_parts_mut(grpp, ng_max * 4);

    let mut seen = 0u8;
    let mut nv = 0usize;
    let mut ng = 0usize;
    let mut normal = [0.0f32; 3];
    let mut val = [0.0f32; 3];
    let mut at = 0usize;
    loop {
        let s = match find_wide(data, at, b"solid", &mut seen) {
            Some(s) => s,
            None => break,
        };
        let e = match find_wide(data, s + 5, b"endsolid", &mut seen) {
            Some(e) => e,
            None => break,
        };
        at = e + 8;
        let solid = &data[s..e + 8];
        let lim = solid.len();
        let start_vertex = nv;

        // name: /solid\s(.+)/ on the solid's text
        let (mut name_off, mut name_len) = (0usize, 0usize);
        let mut k = 0;
        let mut unused = 0u8;
        while let Some(i) = find_wide(solid, k, b"solid", &mut unused) {
            if i + 6 < lim && is_ws(solid[i + 5]) && solid[i + 6] != b'\n' && solid[i + 6] != b'\r' {
                let mut j = i + 6;
                while j < lim && solid[j] != b'\n' && solid[j] != b'\r' {
                    j += 1;
                }
                name_off = s + i + 6;
                name_len = j - (i + 6);
                break;
            }
            k = i + 1;
        }

        let mut i = 0usize;
        'faces: loop {
            // next "facet"
            loop {
                while i < lim && solid[i] != b'f' {
                    i += 1;
                }
                if i >= lim {
                    break 'faces;
                }
                if starts(solid, i, b"facet") {
                    break;
                }
                i += 1;
            }
            i += 5;
            let (saved_nv, saved_normal) = (nv, normal);
            let mut ncount = 0;
            let mut vcount = 0;
            loop {
                while i < lim {
                    let c = solid[i];
                    if c == b'v' || c == b'n' || c == b'e' {
                        break;
                    }
                    i += 1;
                }
                if i >= lim {
                    // no endfacet: this was not a face, and no later text can be one either
                    nv = saved_nv;
                    normal = saved_normal;
                    break 'faces;
                }
                let c = solid[i];
                if c == b'v' && starts(solid, i, b"vertex") {
                    if let Some(end) = stl_triple(solid, i + 6, 0, &mut val) {
                        pos[nv * 3] = val[0];
                        pos[nv * 3 + 1] = val[1];
                        pos[nv * 3 + 2] = val[2];
                        nv += 1;
                        vcount += 1;
                        i = end;
                        continue;
                    }
                } else if c == b'n' && starts(solid, i, b"normal") {
                    if let Some(end) = stl_triple(solid, i + 6, 0, &mut val) {
                        normal = val;
                        ncount += 1;
                        i = end;
                        continue;
                    }
                } else if c == b'e' && starts(solid, i, b"endfacet") {
                    i += 8;
                    break;
                }
                i += 1;
            }
            if ncount != 1 || vcount != 3 {
                return 1; // stock logs console.error here; let stock do it
            }
            for v in nv - 3..nv {
                nor[v * 3] = normal[0];
                nor[v * 3 + 1] = normal[1];
                nor[v * 3 + 2] = normal[2];
            }
        }

        grp[ng * 4] = start_vertex as u32;
        grp[ng * 4 + 1] = (nv - start_vertex) as u32;
        grp[ng * 4 + 2] = name_off as u32;
        grp[ng * 4 + 3] = name_len as u32;
        ng += 1;
    }
    if seen & 0x80 != 0 {
        return 1;
    }
    res(0, posp as usize);
    res(1, norp as usize);
    res(2, nv);
    res(3, grpp as usize);
    res(4, ng);
    0
}

// ---- PLY --------------------------------------------------------------------------------------

/// True when any byte of `data` has its top bit set.
#[target_feature(enable = "simd128")]
unsafe fn has_non_ascii(data: &[u8]) -> bool {
    use core::arch::wasm32::*;
    let n = data.len();
    let ptr = data.as_ptr();
    let mut acc = u8x16_splat(0);
    let mut i = 0;
    while i + 16 <= n {
        acc = v128_or(acc, v128_load(ptr.add(i) as *const v128));
        i += 16;
    }
    let mut tail = 0u8;
    while i < n {
        tail |= data[i];
        i += 1;
    }
    v128_any_true(v128_and(acc, u8x16_splat(0x80))) || tail >= 0x80
}

/// JS ToUint32.
#[inline(always)]
fn js_to_u32(x: f64) -> u32 {
    if x > -9.0e18 && x < 9.0e18 {
        return (x as i64) as u32; // truncates toward zero, then wraps
    }
    let bits = x.to_bits();
    let ef = ((bits >> 52) & 0x7FF) as i32;
    if ef == 0x7FF {
        return 0; // NaN, infinities
    }
    // |x| >= 2^62: an integer m * 2^e with e >= 10
    let e = ef - 1075;
    if e >= 32 {
        return 0;
    }
    let m = (bits & ((1u64 << 52) - 1)) | (1u64 << 52);
    let v = (m << e) as u32;
    if bits >> 63 != 0 {
        v.wrapping_neg()
    } else {
        v
    }
}

// element types, as PLYLoader names them: 0 int8, 1 uint8, 2 int16, 3 uint16, 4 int32, 5 uint32,
// 6 float32, 7 float64
static TYPE_SIZE: [usize; 8] = [1, 1, 2, 2, 4, 4, 4, 8];
static TYPE_MIN: [f64; 6] = [-128.0, 0.0, -32768.0, 0.0, -2147483648.0, 0.0];
static TYPE_MAX: [f64; 6] = [127.0, 255.0, 32767.0, 65535.0, 2147483647.0, 4294967295.0];

/// An output array being filled: what the JS array-then-typed-array conversion would hold.
#[derive(Clone, Copy)]
struct Stream {
    p: *mut u8,
    n: usize,
    ty: u32,
}

impl Stream {
    /// Appends `v` with the conversion a JS typed array of this element type applies on store.
    #[inline(always)]
    unsafe fn push(&mut self, v: f64) {
        match self.ty {
            0 | 1 => *self.p.add(self.n) = js_to_u32(v) as u8,
            2 | 3 => *(self.p as *mut u16).add(self.n) = js_to_u32(v) as u16,
            4 | 5 => *(self.p as *mut u32).add(self.n) = js_to_u32(v),
            6 => *(self.p as *mut f32).add(self.n) = v as f32,
            _ => *(self.p as *mut f64).add(self.n) = v,
        }
        self.n += 1;
    }
    /// Appends element `i` of a table with this stream's element type.
    #[inline(always)]
    unsafe fn push_from(&mut self, table: *const u8, i: usize) {
        let size = TYPE_SIZE[self.ty as usize];
        core::ptr::copy_nonoverlapping(table.add(i * size), self.p.add(self.n * size), size);
        self.n += 1;
    }
}

#[inline(always)]
unsafe fn ply_read(p: *const u8, ty: u32, big: bool) -> f64 {
    match ty {
        0 => *(p as *const i8) as f64,
        1 => *p as f64,
        2 => {
            let b = [*p, *p.add(1)];
            (if big { i16::from_be_bytes(b) } else { i16::from_le_bytes(b) }) as f64
        }
        3 => {
            let b = [*p, *p.add(1)];
            (if big { u16::from_be_bytes(b) } else { u16::from_le_bytes(b) }) as f64
        }
        4 => {
            let b = core::ptr::read_unaligned(p as *const [u8; 4]);
            (if big { i32::from_be_bytes(b) } else { i32::from_le_bytes(b) }) as f64
        }
        5 => {
            let b = core::ptr::read_unaligned(p as *const [u8; 4]);
            (if big { u32::from_be_bytes(b) } else { u32::from_le_bytes(b) }) as f64
        }
        6 => {
            let b = core::ptr::read_unaligned(p as *const [u8; 4]);
            (if big { f32::from_be_bytes(b) } else { f32::from_le_bytes(b) }) as f64
        }
        _ => {
            let b = core::ptr::read_unaligned(p as *const [u8; 8]);
            if big {
                f64::from_be_bytes(b)
            } else {
                f64::from_le_bytes(b)
            }
        }
    }
}

const PLY_MAX_PROPS: usize = 256;
const PLY_MAX_STREAMS: usize = 24;
const NONE: u32 = 0xFFFF_FFFF;

struct Tokens<'a> {
    t: &'a [u8],
    i: usize,
}

impl<'a> Tokens<'a> {
    /// The next run of non-whitespace bytes (the body split on /\s+/), or None when exhausted.
    #[inline(always)]
    fn next(&mut self) -> Option<&'a [u8]> {
        let n = self.t.len();
        let mut i = self.i;
        while i < n && is_ws(self.t[i]) {
            i += 1;
        }
        if i >= n {
            self.i = i;
            return None;
        }
        let s = i;
        while i < n && !is_ws(self.t[i]) {
            i += 1;
        }
        self.i = i;
        Some(&self.t[s..i])
    }
}

#[inline(always)]
fn ply_number(tok: &[u8], ty: u32) -> f64 {
    if ty >= 6 {
        parse_float(tok)
    } else {
        parse_int(tok)
    }
}

/// PLY body (PLYLoader.parseASCII / parseBinary plus handleElement). The header stays in JS and
/// arrives compiled into `prog` (u32 words):
///   [0] format: 0 ascii, 1 binary little endian, 2 binary big endian
///   [1] header length in bytes (binary body starts there)
///   [2] element count   [3] stream count
///   per stream: element type. Stream 0 is the index (always u32 here; RES[61] says whether any
///     value needs 32 bits), 1 positions, 2 normals, 3 uvs, 4 colours, 5 face-vertex uvs,
///     6 face-vertex colours, 7.. custom attributes.
///   per element: kind (0 skipped, 1 vertex, 2 face), count, property count, then
///     per property: is list, type (item type for lists), count type
///     kind 1: push count, then (stream, property or NONE) pairs; colour flag, r, g, b properties,
///             table pointer, table size
///     kind 2: index list property, texcoord list property or NONE; colour flag, r, g, b
///             properties, table pointer, table size
/// A colour table holds 3 * size entries of the colour stream's element type (r, g, b), indexed
/// by the raw value modulo size.
/// Returns 0 on success, 1 when the stock path must be taken.
/// RES: [2k] pointer and [2k+1] element count of stream k; [60] elements reached; [61] index
/// needs 32 bits.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn parse_ply(inp: *const u8, len: usize, prog: *const u32, prog_len: usize) -> u32 {
    let data = from_raw_parts(inp, len);
    let prog = from_raw_parts(prog, prog_len);
    let format = prog[0];
    let header_len = prog[1] as usize;
    let n_elements = prog[2] as usize;
    let n_streams = prog[3] as usize;
    if n_streams > PLY_MAX_STREAMS || n_streams < 7 {
        return 1;
    }
    let big = format == 2;

    // locate the body
    let (body_start, mut tokens) = if format == 0 {
        if has_non_ascii(data) {
            return 1;
        }
        // /end_header\s+(\S[\s\S]*\S|\S)\s*$/ : the first "end_header" followed by whitespace and
        // then by anything that is not whitespace
        let mut start = len;
        let mut i = 0;
        while i + 10 <= len {
            if data[i] == b'e' && &data[i..i + 10] == b"end_header" {
                let mut j = i + 10;
                while j < len && is_ws(data[j]) {
                    j += 1;
                }
                if j > i + 10 && j < len {
                    start = j;
                    break;
                }
            }
            i += 1;
        }
        (start, Tokens { t: data, i: start })
    } else {
        if header_len > len {
            return 1; // stock: new DataView( data, headerLength ) throws
        }
        (header_len, Tokens { t: &[], i: 0 })
    };

    // pass 1 over the program: size the streams from the declared counts, capped by what the
    // input can possibly hold (pages never written are never committed)
    let mut cap = [0usize; PLY_MAX_STREAMS];
    let avail = len - body_start;
    {
        let mut pc = 4 + n_streams;
        for _ in 0..n_elements {
            let kind = prog[pc];
            let count = prog[pc + 1] as usize;
            let np = prog[pc + 2] as usize;
            if np > PLY_MAX_PROPS {
                return 1;
            }
            pc += 3;
            // least input one element can occupy
            let mut least = 0usize;
            for k in 0..np {
                let is_list = prog[pc + k * 3] != 0;
                let ty = prog[pc + k * 3 + 1] as usize;
                let cty = prog[pc + k * 3 + 2] as usize;
                least += if format == 0 { 2 } else if is_list { TYPE_SIZE[cty] } else { TYPE_SIZE[ty] };
            }
            pc += np * 3;
            let possible = if least == 0 { count } else { core::cmp::min(count, avail / least + 1) };
            if kind == 1 {
                let npush = prog[pc] as usize;
                for k in 0..npush {
                    cap[prog[pc + 1 + k * 2] as usize] += possible;
                }
                pc += 1 + npush * 2;
                if prog[pc] != 0 {
                    cap[4] += possible * 3;
                }
                pc += 6;
            } else if kind == 2 {
                cap[0] += possible * 6;
                if prog[pc + 1] != NONE {
                    cap[5] += possible * 12;
                }
                if prog[pc + 2] != 0 {
                    cap[6] += possible * 18;
                }
                pc += 8;
            }
        }
    }
    let mut streams = [Stream { p: core::ptr::null_mut(), n: 0, ty: 0 }; PLY_MAX_STREAMS];
    for k in 0..n_streams {
        let ty = prog[4 + k];
        let bytes = match cap[k].checked_mul(TYPE_SIZE[ty as usize]) {
            Some(b) => b,
            None => return 1,
        };
        let p = parse_alloc(bytes);
        if p.is_null() {
            return 1;
        }
        streams[k] = Stream { p, n: 0, ty };
    }

    let mut vals = [0.0f64; PLY_MAX_PROPS];
    let mut needs32 = false;
    let mut reached = 0usize;
    let mut at = body_start; // binary read position
    let mut pc = 4 + n_streams;

    'elements: for _ in 0..n_elements {
        reached += 1;
        let kind = prog[pc];
        let count = prog[pc + 1] as usize;
        let np = prog[pc + 2] as usize;
        let props = &prog[pc + 3..pc + 3 + np * 3];
        pc += 3 + np * 3;
        let tail = pc; // start of the kind-specific words
        let (idx_prop, tex_prop) = if kind == 2 { (prog[tail], prog[tail + 1]) } else { (NONE, NONE) };
        pc += match kind {
            1 => 1 + prog[tail] as usize * 2 + 6,
            2 => 8,
            _ => 0,
        };

        for _ in 0..count {
            let mut idx = [0.0f64; 4];
            let mut tex = [0.0f64; 8];
            let mut idx_len = usize::MAX;
            let mut tex_len = usize::MAX;

            // read one element
            for k in 0..np {
                let is_list = props[k * 3] != 0;
                let ty = props[k * 3 + 1];
                let cty = props[k * 3 + 2];
                if format == 0 {
                    let tok = match tokens.next() {
                        Some(t) => t,
                        None => break 'elements, // stock: element dropped, parsing stops
                    };
                    if !is_list {
                        vals[k] = ply_number(tok, ty);
                    } else {
                        let n = ply_number(tok, cty);
                        let mut j = 0usize;
                        while (j as f64) < n {
                            let item = match tokens.next() {
                                Some(t) => t,
                                None => break 'elements,
                            };
                            if k as u32 == idx_prop && j < 4 {
                                idx[j] = ply_number(item, ty);
                            } else if k as u32 == tex_prop && j < 8 {
                                tex[j] = ply_number(item, ty);
                            }
                            j += 1;
                        }
                        if k as u32 == idx_prop {
                            idx_len = j;
                        } else if k as u32 == tex_prop {
                            tex_len = j;
                        }
                    }
                } else {
                    let size = TYPE_SIZE[ty as usize];
                    if !is_list {
                        if len - at < size {
                            return 1; // stock throws a RangeError
                        }
                        vals[k] = ply_read(inp.add(at), ty, big);
                        at += size;
                    } else {
                        let csize = TYPE_SIZE[cty as usize];
                        if len - at < csize {
                            return 1;
                        }
                        let nf = ply_read(inp.add(at), cty, big);
                        at += csize;
                        let n = if nf > 0.0 { nf as usize } else { 0 };
                        if (len - at) / size < n {
                            return 1;
                        }
                        if k as u32 == idx_prop {
                            idx_len = n;
                            if n <= 4 {
                                for j in 0..n {
                                    idx[j] = ply_read(inp.add(at + j * size), ty, big);
                                }
                            }
                        } else if k as u32 == tex_prop {
                            tex_len = n;
                            if n <= 8 {
                                for j in 0..n {
                                    tex[j] = ply_read(inp.add(at + j * size), ty, big);
                                }
                            }
                        }
                        at += n * size;
                    }
                }
            }

            // handleElement
            if kind == 1 {
                let npush = prog[tail] as usize;
                for k in 0..npush {
                    let s = prog[tail + 1 + k * 2] as usize;
                    let p = prog[tail + 2 + k * 2];
                    streams[s].push(if p == NONE { f64::NAN } else { vals[p as usize] });
                }
                let c = tail + 1 + npush * 2;
                if prog[c] != 0 {
                    let table = prog[c + 4] as usize as *const u8;
                    let size = prog[c + 5] as usize;
                    for ch in 0..3 {
                        let p = prog[c + 1 + ch] as usize;
                        let v = vals[p];
                        let ty = props[p * 3 + 1] as usize;
                        // ASCII values are not confined to the declared type
                        if !(v >= TYPE_MIN[ty] && v <= TYPE_MAX[ty]) {
                            return 1;
                        }
                        streams[4].push_from(table, ch * size + ((v as i32 as usize) & (size - 1)));
                    }
                }
            } else if kind == 2 {
                if idx_len == 3 {
                    for &j in &[0usize, 1, 2] {
                        needs32 |= idx[j] >= 65535.0;
                        streams[0].push(idx[j]);
                    }
                    if tex_len == 6 {
                        for j in 0..6 {
                            streams[5].push(tex[j]);
                        }
                    }
                } else if idx_len == 4 {
                    for &j in &[0usize, 1, 2, 0, 2, 3] {
                        needs32 |= idx[j] >= 65535.0;
                        streams[0].push(idx[j]);
                    }
                    if tex_len == 8 {
                        for &j in &[0usize, 1, 2, 3, 4, 5, 0, 1, 4, 5, 6, 7] {
                            streams[5].push(tex[j]);
                        }
                    }
                }
                let c = tail + 2;
                if prog[c] != 0 {
                    let table = prog[c + 4] as usize as *const u8;
                    let size = prog[c + 5] as usize;
                    let mut at_table = [0usize; 3];
                    for ch in 0..3 {
                        let p = prog[c + 1 + ch] as usize;
                        let v = vals[p];
                        let ty = props[p * 3 + 1] as usize;
                        if !(v >= TYPE_MIN[ty] && v <= TYPE_MAX[ty]) {
                            return 1;
                        }
                        at_table[ch] = ch * size + ((v as i32 as usize) & (size - 1));
                    }
                    let corners = if idx_len == 4 { 6 } else { 3 };
                    for _ in 0..corners {
                        streams[6].push_from(table, at_table[0]);
                        streams[6].push_from(table, at_table[1]);
                        streams[6].push_from(table, at_table[2]);
                    }
                }
            }
        }
    }

    for k in 0..n_streams {
        res(k * 2, streams[k].p as usize);
        res(k * 2 + 1, streams[k].n);
    }
    res(60, reached);
    res(61, needs32 as usize);
    0
}

// ---- OBJ --------------------------------------------------------------------------------------

/// Index of the first `\n` at or after `from`, or `hay.len()`.
#[target_feature(enable = "simd128")]
unsafe fn find_newline(hay: &[u8], from: usize) -> usize {
    use core::arch::wasm32::*;
    let n = hay.len();
    let ptr = hay.as_ptr();
    let nl = u8x16_splat(b'\n');
    let mut i = from;
    while i + 16 <= n {
        let m = u8x16_bitmask(u8x16_eq(v128_load(ptr.add(i) as *const v128), nl)) as u32;
        if m != 0 {
            return i + m.trailing_zeros() as usize;
        }
        i += 16;
    }
    while i < n && hay[i] != b'\n' {
        i += 1;
    }
    i
}

/// IEEE square root (the scalar instruction's intrinsic is not stable Rust; the vector one is).
#[target_feature(enable = "simd128")]
unsafe fn sqrt(x: f64) -> f64 {
    use core::arch::wasm32::*;
    f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(x)))
}

/// JS `parseInt(s, 10)` of an ASCII byte string without leading whitespace.
#[inline(always)]
fn parse_int10(s: &[u8]) -> f64 {
    let n = s.len();
    let mut i = 0;
    let mut neg = false;
    if i < n && (s[i] == b'+' || s[i] == b'-') {
        neg = s[i] == b'-';
        i += 1;
    }
    let st = i;
    let mut v: u64 = 0;
    while i < n && is_digit(s[i]) && i - st < 18 {
        v = v * 10 + (s[i] - b'0') as u64;
        i += 1;
    }
    if i == st {
        return f64::NAN;
    }
    let mag = if i < n && is_digit(s[i]) {
        let mut j = i;
        while j < n && is_digit(s[j]) {
            j += 1;
        }
        decimal(&s[st..j], &[], 0)
    } else {
        v as f64
    };
    if neg {
        -mag
    } else {
        mag
    }
}

/// OBJLoader's parseVertexIndex / parseNormalIndex / parseUVIndex: 1-based, negative counts back
/// from the `n` elements defined so far. usize::MAX when it names nothing (stock then reads
/// undefined, and the bits that become in a Float32Array are the engine's: such files go to stock).
#[inline(always)]
fn obj_resolve(idx: f64, n: usize) -> usize {
    let k = if idx >= 0.0 { idx - 1.0 } else { idx + n as f64 };
    if k >= 0.0 && k < n as f64 {
        k as usize
    } else {
        usize::MAX
    }
}

#[inline(always)]
fn skip_ws(l: &[u8], mut p: usize) -> usize {
    while p < l.len() && is_ws(l[p]) {
        p += 1;
    }
    p
}

#[inline(always)]
fn skip_token(l: &[u8], mut p: usize) -> usize {
    while p < l.len() && !is_ws(l[p]) {
        p += 1;
    }
    p
}

/// parseFloat of the whitespace-delimited token at `p` (NaN when there is none); returns the
/// token's end.
#[inline(always)]
fn obj_float(l: &[u8], p: usize) -> (usize, f64) {
    if p >= l.len() {
        return (p, f64::NAN);
    }
    let (_, v) = scan_decimal(l, p);
    let e = skip_token(l, p);
    if v != v {
        return (e, parse_float(&l[p..e])); // Infinity, or really NaN
    }
    (e, v)
}

fn trim_range(l: &[u8], mut a: usize, mut b: usize) -> (usize, usize) {
    while a < b && is_ws(l[a]) {
        a += 1;
    }
    while b > a && is_ws(l[b - 1]) {
        b -= 1;
    }
    (a, b)
}

struct ObjCounts {
    nv: usize,
    nn: usize,
    nt: usize,
    tris: usize,
    line_tokens: usize,
    points: usize,
    objects: usize,
    events: usize,
    continued: bool,
}

/// Line ends: `nl` is the index of the terminating `\n` (or the text length). When `strip` (the
/// text still has its `\r\n` pairs), one `\r` directly before the `\n` is not part of the line.
#[inline(always)]
fn obj_line_end(data: &[u8], start: usize, nl: usize, strip: bool) -> usize {
    if strip && nl < data.len() && nl > start && data[nl - 1] == b'\r' {
        nl - 1
    } else {
        nl
    }
}

/// Counts what the text can produce at most, so the output arrays can be allocated once.
#[target_feature(enable = "simd128")]
unsafe fn obj_count(data: &[u8], strip: bool) -> ObjCounts {
    let mut c = ObjCounts { nv: 0, nn: 0, nt: 0, tris: 0, line_tokens: 0, points: 0, objects: 1, events: 0, continued: false };
    let len = data.len();
    let mut at = 0;
    while at <= len {
        let nl = find_newline(data, at);
        let end = obj_line_end(data, at, nl, strip);
        if nl < len && end > at && data[end - 1] == b'\\' {
            c.continued = true;
        }
        let p = skip_ws(data, at);
        if p < end {
            let first = data[p];
            match first {
                b'#' => {}
                b'v' => {
                    let second = if p + 1 < end { data[p + 1] } else { b' ' };
                    match second {
                        b'n' => c.nn += 1,
                        b't' => c.nt += 1,
                        _ => c.nv += 1,
                    }
                }
                b'f' | b'l' | b'p' => {
                    let l = &data[..end];
                    let mut q = p + 1;
                    let mut tokens = 0usize;
                    loop {
                        q = skip_ws(l, q);
                        if q >= end {
                            break;
                        }
                        tokens += 1;
                        q = skip_token(l, q);
                    }
                    match first {
                        b'f' => c.tris += if tokens > 2 { tokens - 2 } else { 0 },
                        b'l' => c.line_tokens += tokens,
                        _ => c.points += tokens,
                    }
                }
                b'o' | b'g' => {
                    c.objects += 1;
                    c.events += 1;
                }
                _ => c.events += 1,
            }
        }
        at = nl + 1;
    }
    c
}

/// text.replace( /\r\n/g, '\n' ) then text.replace( /\\\n/g, '' ), in place. Returns the new length.
unsafe fn obj_normalise(buf: &mut [u8]) -> usize {
    let n = buf.len();
    let mut w = 0;
    let mut i = 0;
    while i < n {
        if buf[i] == b'\r' && i + 1 < n && buf[i + 1] == b'\n' {
            i += 1;
        }
        buf[w] = buf[i];
        w += 1;
        i += 1;
    }
    let n = w;
    w = 0;
    i = 0;
    while i < n {
        if buf[i] == b'\\' && i + 1 < n && buf[i + 1] == b'\n' {
            i += 2;
            continue;
        }
        buf[w] = buf[i];
        w += 1;
        i += 1;
    }
    w
}

/// One `v[/vt[/vn]]` reference of a face, resolved against what is defined so far.
#[derive(Clone, Copy)]
struct ObjRef {
    v: usize,
    t: usize,
    n: usize,
    has_t: bool, // the uv part is present and not empty
    has_n: bool,
}

#[inline(always)]
fn obj_ref(tok: &[u8], nv: usize, nt: usize, nn: usize) -> ObjRef {
    let n = tok.len();
    let mut a = 0;
    while a < n && tok[a] != b'/' {
        a += 1;
    }
    let mut r = ObjRef { v: obj_resolve(parse_int10(&tok[..a]), nv), t: usize::MAX, n: usize::MAX, has_t: false, has_n: false };
    if a < n {
        let mut b = a + 1;
        while b < n && tok[b] != b'/' {
            b += 1;
        }
        if b > a + 1 {
            r.has_t = true;
            r.t = obj_resolve(parse_int10(&tok[a + 1..b]), nt);
        }
        if b < n {
            let mut c = b + 1;
            while c < n && tok[c] != b'/' {
                c += 1;
            }
            if c > b + 1 {
                r.has_n = true;
                r.n = obj_resolve(parse_int10(&tok[b + 1..c]), nn);
            }
        }
    }
    r
}

/// OBJ text (the line loop of OBJLoader.parse). The buffers are filled here; the object/material
/// state machine is replayed in JS from the event list.
/// Returns 0 on success, 1 when the stock path must be taken.
/// RES: [0] positions f32* [1] normals f32* [2] colours* [3] uvs f32*
///      [4] object table u32* (per object: cumulative float counts of positions, normals,
///          colours, uvs; type 0 none / 1 Points / 2 Line; hasUVIndices)   [5] object count
///      [6] events u32* (kind, a, b, floats in the current object's positions)   [7] event count
///          kinds: 1 o/g (name at a, length b)  2 usemtl (name)  3 mtllib (name)  4 usemap
///                 5 s (a: smooth)  6 unexpected line (text at a, length b)
///      [8] vertex table f64* (x, y, z as parsed)   [9] vertex count
///      [10] raw vertex colours f64* (3 per vertex)   [11] colour flags u8* (1: vertex has one)
///      [12] converted vertex colours f32* (3 per vertex; JS fills it)   [13] coloured vertices
///      [14] colour slots written to [2] (each 3 words, word 0 = vertex number until
///           parse_obj_colors() replaces it with the converted colour)   [15] text length
///      [16] first vertex has a colour
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn parse_obj(inp: *mut u8, len: usize) -> u32 {
    if has_non_ascii(from_raw_parts(inp, len)) {
        return 1;
    }
    let mut len = len;
    let mut strip = true;
    let mut counts = obj_count(from_raw_parts(inp, len), true);
    if counts.continued {
        len = obj_normalise(from_raw_parts_mut(inp, len));
        strip = false;
        counts = obj_count(from_raw_parts(inp, len), false);
    }
    let data = from_raw_parts(inp, len);

    let corners = counts.tris * 3 + counts.line_tokens * 2 + counts.points;
    let cap_pos = corners * 3;
    let cap_nor = counts.tris * 9;
    let cap_col = (counts.tris * 3 + counts.points) * 3;
    let cap_uv = counts.tris * 6 + counts.line_tokens * 4;

    macro_rules! alloc {
        ($bytes:expr, $t:ty) => {{
            let p = parse_alloc($bytes) as *mut $t;
            if p.is_null() {
                return 1;
            }
            p
        }};
    }
    let vtab = alloc!(counts.nv * 24, f64);
    let ntab = alloc!(counts.nn * 12, f32);
    let ttab = alloc!(counts.nt * 8, f32);
    let craw = alloc!(counts.nv * 24, f64);
    let cflag = alloc!(counts.nv, u8);
    let clin = alloc!(counts.nv * 12, f32);
    let pos = alloc!(cap_pos * 4, f32);
    let nor = alloc!(cap_nor * 4, f32);
    let col = alloc!(cap_col * 4, u32);
    let uv = alloc!(cap_uv * 4, f32);
    let objs = alloc!(counts.objects * 24, u32);
    let evs = alloc!((counts.events + 1) * 16, u32);
    core::ptr::write_bytes(cflag, 0, counts.nv);

    let (mut nv, mut nn, mut nt) = (0usize, 0usize, 0usize);
    let (mut npos, mut nnor, mut ncol, mut nuv) = (0usize, 0usize, 0usize, 0usize);
    let mut ncoloured = 0usize;
    let mut nobj = 0usize;
    let mut nev = 0usize;
    let mut declared = false;
    let mut obj_pos_start = 0usize;
    let mut obj_type = 0u32;
    let mut obj_has_uv = 0u32;

    macro_rules! event {
        ($kind:expr, $a:expr, $b:expr) => {{
            if nev > counts.events {
                return 1;
            }
            let e = evs.add(nev * 4);
            *e = $kind;
            *e.add(1) = $a as u32;
            *e.add(2) = $b as u32;
            *e.add(3) = (npos - obj_pos_start) as u32;
            nev += 1;
        }};
    }
    macro_rules! close_object {
        () => {{
            if nobj >= counts.objects {
                return 1;
            }
            let o = objs.add(nobj * 6);
            *o = npos as u32;
            *o.add(1) = nnor as u32;
            *o.add(2) = ncol as u32;
            *o.add(3) = nuv as u32;
            *o.add(4) = obj_type;
            *o.add(5) = obj_has_uv;
            nobj += 1;
        }};
    }
    // a position (and its colour, if the vertex has one) for corner `k`
    macro_rules! push_vertex {
        ($k:expr, $with_colour:expr) => {{
            let k = $k;
            if npos + 3 > cap_pos {
                return 1;
            }
            let s = vtab.add(k * 3);
            *pos.add(npos) = *s as f32;
            *pos.add(npos + 1) = *s.add(1) as f32;
            *pos.add(npos + 2) = *s.add(2) as f32;
            npos += 3;
            if $with_colour && *cflag.add(k) != 0 {
                if ncol + 3 > cap_col {
                    return 1;
                }
                *col.add(ncol) = k as u32;
                ncol += 3;
            }
        }};
    }

    let mut at = 0usize;
    while at <= len {
        let nl = find_newline(data, at);
        let end = obj_line_end(data, at, nl, strip);
        let p0 = skip_ws(&data[..end], at);
        at = nl + 1;
        if p0 >= end {
            continue;
        }
        let l = &data[p0..end]; // the line, trimStart()ed
        let n = l.len();
        let first = l[0];
        if first == b'#' {
            continue;
        }
        if first == b'v' {
            // data = line.split( /\s+/ ); a trailing separator leaves one empty string at the end
            let e0 = skip_token(l, 0);
            let which = if e0 == 1 {
                0
            } else if e0 == 2 && l[1] == b'n' {
                1
            } else if e0 == 2 && l[1] == b't' {
                2
            } else {
                continue;
            };
            let mut vals = [f64::NAN; 6];
            let want = if which == 0 { 6 } else if which == 1 { 3 } else { 2 };
            let mut pieces = 1usize; // data.length so far
            let mut p = e0;
            let mut got = 0;
            while got < want {
                let q = skip_ws(l, p);
                if q == p {
                    break; // end of line
                }
                pieces += 1; // a token, or the empty string after trailing whitespace
                if q >= n {
                    break;
                }
                let (e, v) = obj_float(l, q);
                vals[got] = v;
                got += 1;
                p = e;
            }
            match which {
                0 => {
                    if nv >= counts.nv {
                        return 1;
                    }
                    let d = vtab.add(nv * 3);
                    *d = vals[0];
                    *d.add(1) = vals[1];
                    *d.add(2) = vals[2];
                    // if ( data.length >= 7 ): 'v' plus six more pieces
                    if got == 6 || (pieces >= 7) {
                        let c = craw.add(nv * 3);
                        *c = vals[3];
                        *c.add(1) = vals[4];
                        *c.add(2) = vals[5];
                        *cflag.add(nv) = 1;
                        ncoloured += 1;
                    }
                    nv += 1;
                }
                1 => {
                    if nn >= counts.nn {
                        return 1;
                    }
                    let d = ntab.add(nn * 3);
                    *d = vals[0] as f32;
                    *d.add(1) = vals[1] as f32;
                    *d.add(2) = vals[2] as f32;
                    nn += 1;
                }
                _ => {
                    if nt >= counts.nt {
                        return 1;
                    }
                    let d = ttab.add(nt * 2);
                    *d = vals[0] as f32;
                    *d.add(1) = vals[1] as f32;
                    nt += 1;
                }
            }
            continue;
        }
        if first == b'f' {
            // a fan over the whitespace-separated references after the 'f'
            let mut p = 1usize;
            let mut count = 0usize;
            let mut r0 = ObjRef { v: 0, t: 0, n: 0, has_t: false, has_n: false };
            let mut prev = r0;
            loop {
                p = skip_ws(l, p);
                if p >= n {
                    break;
                }
                let e = skip_token(l, p);
                let r = obj_ref(&l[p..e], nv, nt, nn);
                p = e;
                if count == 0 {
                    r0 = r;
                } else if count >= 2 {
                    let tri = [r0, prev, r];
                    if tri[0].v == usize::MAX || tri[1].v == usize::MAX || tri[2].v == usize::MAX {
                        return 1;
                    }
                    for c in &tri {
                        push_vertex!(c.v, true);
                    }
                    if nnor + 9 > cap_nor || nuv + 6 > cap_uv {
                        return 1;
                    }
                    if r0.has_n {
                        for c in &tri {
                            if !c.has_n || c.n == usize::MAX {
                                return 1;
                            }
                            let s = ntab.add(c.n * 3);
                            *nor.add(nnor) = *s;
                            *nor.add(nnor + 1) = *s.add(1);
                            *nor.add(nnor + 2) = *s.add(2);
                            nnor += 3;
                        }
                    } else {
                        // addFaceNormal: ( C - B ) x ( A - B ), normalised as Vector3 does it
                        let a = vtab.add(tri[0].v * 3);
                        let b = vtab.add(tri[1].v * 3);
                        let c = vtab.add(tri[2].v * 3);
                        let (cbx, cby, cbz) = (*c - *b, *c.add(1) - *b.add(1), *c.add(2) - *b.add(2));
                        let (abx, aby, abz) = (*a - *b, *a.add(1) - *b.add(1), *a.add(2) - *b.add(2));
                        let x = cby * abz - cbz * aby;
                        let y = cbz * abx - cbx * abz;
                        let z = cbx * aby - cby * abx;
                        let length = sqrt(x * x + y * y + z * z);
                        let s = 1.0 / (if length == 0.0 || length != length { 1.0 } else { length });
                        let (x, y, z) = ((x * s) as f32, (y * s) as f32, (z * s) as f32);
                        for _ in 0..3 {
                            *nor.add(nnor) = x;
                            *nor.add(nnor + 1) = y;
                            *nor.add(nnor + 2) = z;
                            nnor += 3;
                        }
                    }
                    if r0.has_t {
                        for c in &tri {
                            if !c.has_t || c.t == usize::MAX {
                                return 1;
                            }
                            let s = ttab.add(c.t * 2);
                            *uv.add(nuv) = *s;
                            *uv.add(nuv + 1) = *s.add(1);
                            nuv += 2;
                        }
                        obj_has_uv = 1;
                    } else {
                        for _ in 0..6 {
                            *uv.add(nuv) = 0.0;
                            nuv += 1;
                        }
                    }
                }
                prev = r;
                count += 1;
            }
            continue;
        }
        if first == b'l' {
            obj_type = 2;
            let mut has_slash = false;
            for &c in l {
                has_slash |= c == b'/';
            }
            // vertices: consecutive pairs of the references' first parts
            let mut p = 1usize;
            let mut count = 0usize;
            let mut prev = usize::MAX;
            let mut ucount = 0usize;
            let mut uprev = usize::MAX;
            loop {
                p = skip_ws(l, p);
                if p >= n {
                    break;
                }
                let e = skip_token(l, p);
                let tok = &l[p..e];
                p = e;
                let mut a = 0;
                while a < tok.len() && tok[a] != b'/' {
                    a += 1;
                }
                // without any '/' on the line every token is a vertex; with one, empty first
                // parts are dropped and second parts (even missing ones) form the uv list
                if !has_slash || a > 0 {
                    let k = obj_resolve(parse_int10(&tok[..a]), nv);
                    if count >= 1 {
                        if prev == usize::MAX || k == usize::MAX {
                            return 1;
                        }
                        push_vertex!(prev, false);
                        push_vertex!(k, false);
                    }
                    prev = k;
                    count += 1;
                }
                if has_slash {
                    let mut b = if a < tok.len() { a + 1 } else { a };
                    let b0 = b;
                    while b < tok.len() && tok[b] != b'/' {
                        b += 1;
                    }
                    // parts[ 1 ] !== '': a missing part is undefined and still listed
                    if a >= tok.len() || b > b0 {
                        let k = if a >= tok.len() { usize::MAX } else { obj_resolve(parse_int10(&tok[b0..b]), nt) };
                        if ucount >= 1 {
                            if uprev == usize::MAX || k == usize::MAX {
                                return 1;
                            }
                            if nuv + 4 > cap_uv {
                                return 1;
                            }
                            for &u in &[uprev, k] {
                                let s = ttab.add(u * 2);
                                *uv.add(nuv) = *s;
                                *uv.add(nuv + 1) = *s.add(1);
                                nuv += 2;
                            }
                        }
                        uprev = k;
                        ucount += 1;
                    }
                }
            }
            continue;
        }
        if first == b'p' {
            obj_type = 1;
            let mut p = skip_ws(l, 1);
            if p >= n {
                return 1; // stock pushes one undefined vertex for a bare "p"
            }
            loop {
                p = skip_ws(l, p);
                if p >= n {
                    break;
                }
                let e = skip_token(l, p);
                let k = obj_resolve(parse_int10(&l[p..e]), nv);
                p = e;
                if k == usize::MAX {
                    return 1;
                }
                push_vertex!(k, true);
            }
            continue;
        }
        let base = p0; // offset of the line in the text
        if first == b'o' || first == b'g' {
            // /^[og]\s*(.+)?/ then .slice( 1 ).trim(): from the first non-space after the letter to
            // the last non-space before a carriage return or the end of the line
            let a = skip_ws(l, 1);
            let mut b = a;
            while b < n && l[b] != b'\r' && l[b] != b'\n' {
                b += 1;
            }
            let (a, b) = trim_range(l, a, b);
            event!(1, base + a, b - a);
            if !declared {
                declared = true; // the first declaration names the object the file started in
            } else {
                close_object!();
                obj_pos_start = npos;
                obj_type = 0;
                obj_has_uv = 0;
            }
            continue;
        }
        if n >= 7 && &l[..7] == b"usemtl " {
            let (a, b) = trim_range(l, 7, n);
            event!(2, base + a, b - a);
            continue;
        }
        if n >= 7 && &l[..7] == b"mtllib " {
            let (a, b) = trim_range(l, 7, n);
            event!(3, base + a, b - a);
            continue;
        }
        if n >= 7 && &l[..7] == b"usemap " {
            event!(4, 0, 0);
            continue;
        }
        if first == b's' {
            // result = line.split( ' ' ); value = result[ 1 ].trim().toLowerCase()
            let mut a = 0;
            while a < n && l[a] != b' ' {
                a += 1;
            }
            let mut smooth = 1u32;
            if a < n {
                let mut b = a + 1;
                while b < n && l[b] != b' ' {
                    b += 1;
                }
                let (x, y) = trim_range(l, a + 1, b);
                let v = &l[x..y];
                let is_zero = v.len() == 1 && v[0] == b'0';
                let is_off = v.len() == 3 && (v[0] | 0x20) == b'o' && (v[1] | 0x20) == b'f' && (v[2] | 0x20) == b'f';
                if is_zero || is_off {
                    smooth = 0;
                }
            }
            event!(5, smooth, 0);
            continue;
        }
        if n == 1 && first == 0 {
            continue; // line === '\0'
        }
        event!(6, base, n);
    }
    close_object!();

    res(0, pos as usize);
    res(1, nor as usize);
    res(2, col as usize);
    res(3, uv as usize);
    res(4, objs as usize);
    res(5, nobj);
    res(6, evs as usize);
    res(7, nev);
    res(8, vtab as usize);
    res(9, nv);
    res(10, craw as usize);
    res(11, cflag as usize);
    res(12, clin as usize);
    res(13, ncoloured);
    res(14, ncol / 3);
    res(15, len);
    res(16, if nv > 0 { *cflag as usize } else { 0 });
    0
}

/// Replaces the vertex numbers `parse_obj` left in the colour stream by the converted colours
/// (RES[12], filled by JS with Color.setRGB of each raw colour).
#[no_mangle]
pub unsafe extern "C" fn parse_obj_colors() {
    let r = core::ptr::addr_of!(RES) as *const u32;
    let col = *r.add(2) as usize as *mut u32;
    let clin = *r.add(12) as usize as *const u32;
    let slots = *r.add(14) as usize;
    for i in 0..slots {
        let c = col.add(i * 3);
        let s = clin.add(*c as usize * 3);
        *c = *s;
        *c.add(1) = *s.add(1);
        *c.add(2) = *s.add(2);
    }
}

/// The vertex table as a Float32Array's worth of positions (a file with vertices and nothing
/// else becomes a point cloud of all of them). Returns the pointer.
#[no_mangle]
pub unsafe extern "C" fn parse_obj_points() -> *const f32 {
    let r = core::ptr::addr_of!(RES) as *const u32;
    let vtab = *r.add(8) as usize as *const f64;
    let n = *r.add(9) as usize * 3;
    let out = parse_alloc(n * 4) as *mut f32;
    if out.is_null() {
        return out;
    }
    for i in 0..n {
        *out.add(i) = *vtab.add(i) as f32;
    }
    out
}
