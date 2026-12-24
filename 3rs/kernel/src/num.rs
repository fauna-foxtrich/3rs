//! JavaScript's number rules and three's scalar conversions, for the modules `data` and `image`.

use crate::exact::{abs, sqrt};
#[cfg(feature = "image")]
use crate::host::js_pow;
use core::arch::wasm32::*;

/// Math.min / Math.max: wasm's f64.min / f64.max have exactly JavaScript's rules (NaN wins, -0 < +0).
#[inline(always)]
pub fn jmin(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_min(f64x2_splat(a), f64x2_splat(b)))
}
#[inline(always)]
pub fn jmax(a: f64, b: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_max(f64x2_splat(a), f64x2_splat(b)))
}

/// DataUtils.fromHalfFloat for a 16-bit value.
#[inline(always)]
pub fn from_half(h: u16) -> f64 {
    let sign = ((h as u32) & 0x8000) << 16;
    let e = ((h >> 10) & 31) as u32;
    let m = (h & 0x3ff) as u32;
    if e == 0 {
        let v = m as f64 * (1.0 / 16777216.0); // subnormal: m * 2^-24, exact
        return if sign != 0 { -v } else { v };
    }
    let bits = if e == 31 { 0x7f80_0000 | (m << 13) } else { ((e + 112) << 23) | (m << 13) };
    f32::from_bits(sign | bits) as f64
}

/// DataUtils.toHalfFloat, which truncates. Err for NaN (whose sign and payload three takes from the host) and for
/// values it warns about.
#[inline(always)]
pub fn to_half(x: f64) -> Result<u16, ()> {
    if !(abs(x) <= 65504.0) {
        return Err(());
    }
    let f = (x as f32).to_bits();
    let sign = ((f >> 16) & 0x8000) as u16;
    let e = ((f >> 23) & 0xff) as i32 - 127;
    let m = f & 0x7f_ffff;
    let v = if e < -27 {
        0
    } else if e < -14 {
        (0x400u32 >> (-e - 14)) + (m >> (-e - 1))
    } else {
        // the clamp above keeps e <= 15
        (((e + 15) as u32) << 10) + (m >> 13)
    };
    Ok(sign | v as u16)
}

/// `1 / ( length || 1 )`
#[inline(always)]
pub fn inv_len(x: f64, y: f64, z: f64) -> f64 {
    let l = sqrt(x * x + y * y + z * z);
    1.0 / if l > 0.0 { l } else { 1.0 }
}

#[cfg(feature = "image")]
/// ColorManagement's SRGBToLinear.
#[inline(always)]
pub unsafe fn srgb_to_linear(c: f64) -> f64 {
    if c < 0.04045 {
        c * 0.0773993808
    } else {
        js_pow(c * 0.9478672986 + 0.0521327014, 2.4)
    }
}
