//! 3rs organ `image`: load-time loops over pixels in the addons (examples/jsm): HDRLoader's RGBE conversion,
//! UltraHDRLoader's gain map and LightProbeGenerator's projection onto spherical harmonics. A module and a memory of its
//! own, as `parse` has; examples/jsm/wasm/image.js feeds it chunk by chunk. three.js r187's arithmetic, in its order.

use crate::exact::sqrt;
use crate::host::js_pow;
use crate::num::*;

const STOCK: u32 = 1; // three's JS must run
const OK: u32 = 0;

/// HDRLoader: `2 ^ ( e - 128 ) / 255` for the 256 exponents.
#[no_mangle]
pub unsafe extern "C" fn image_rgbe_table(out: *mut f64) {
    for e in 0..256 {
        *out.add(e) = js_pow(2.0, e as f64 - 128.0) / 255.0;
    }
}
/// HDRLoader: RGBE bytes to RGBA half floats (half 1) or floats.
#[no_mangle]
pub unsafe extern "C" fn image_rgbe(table: *const f64, src: *const u8, n: usize, half: u32, out: *mut u8) {
    for i in 0..n {
        let s = src.add(i * 4);
        let scale = *table.add(*s.add(3) as usize);
        if half != 0 {
            let o = (out as *mut u16).add(i * 4);
            for c in 0..3 {
                // finite and never above 65504: to_half cannot refuse
                *o.add(c) = to_half(jmin(*s.add(c) as f64 * scale, 65504.0)).unwrap_or(0);
            }
            *o.add(3) = 0x3c00;
        } else {
            let o = (out as *mut f32).add(i * 4);
            for c in 0..3 {
                *o.add(c) = (*s.add(c) as f64 * scale) as f32;
            }
            *o.add(3) = 1.0;
        }
    }
}

/// UltraHDRLoader, tables. p: gainMapMin, gainMapMax, invGamma, weightFactor. out[ 0 .. 256 ]: the boost for each
/// gain-map byte; out[ 256 .. 1280 ]: the loader's SRGB_TO_LINEAR.
#[no_mangle]
pub unsafe extern "C" fn image_gain_table(p: *const f64, gamma_one: u32, out: *mut f64) {
    let (lo, hi, inv, weight) = (*p, *p.add(1), *p.add(2), *p.add(3));
    for i in 0..256 {
        let g = i as f64 * 0.00392156862745098;
        let rec = if gamma_one != 0 { g } else { js_pow(g, inv) };
        let boost = lo + (hi - lo) * rec;
        *out.add(i) = if boost * weight == 0.0 { 1.0 } else { js_pow(2.0, boost * weight) };
    }
    for i in 0..1024 {
        *out.add(256 + i) = js_pow(i as f64 * 0.003717127 + 0.0521327014, 2.4);
    }
}
/// UltraHDRLoader: `n` RGBA pixels of SDR image and gain map to linear HDR; the output's alpha is left alone. STOCK on NaN.
#[no_mangle]
pub unsafe extern "C" fn image_gain(table: *const f64, sdr: *const u8, gain: *const u8, n: usize, off_sdr: f64, off_hdr: f64, half: u32, out: *mut u8) -> u32 {
    for i in 0..n * 4 {
        if i & 3 == 3 {
            continue;
        }
        let v = (*sdr.add(i) as f64 + off_sdr) * *table.add(*gain.add(i) as usize) - off_hdr;
        let lin = if v < 10.31475 {
            v * 0.000303527
        } else if v < 1024.0 {
            *table.add(256 + v as usize)
        } else {
            js_pow(v * 0.003717127 + 0.0521327014, 2.4)
        };
        let lin = jmin(jmax(lin, 0.0), 65504.0);
        if half != 0 {
            match to_half(lin) {
                Ok(h) => *(out as *mut u16).add(i) = h,
                Err(()) => return STOCK,
            }
        } else {
            *(out as *mut f32).add(i) = lin as f32;
        }
    }
    OK
}

/// LightProbeGenerator: the 256 linear values of an 8-bit channel.
#[no_mangle]
pub unsafe extern "C" fn image_probe_table(srgb: u32, out: *mut f64) {
    for i in 0..256 {
        let c = i as f64 / 255.0;
        *out.add(i) = if srgb != 0 { srgb_to_linear(c) } else { c };
    }
}
/// LightProbeGenerator: projects `n` RGBA pixels of cube face `face`, beginning with pixel `first` of a face `width`
/// wide, onto the nine spherical harmonics. ty: 3 bytes (through `table`), 0 floats, 9 half floats. flip 0: fromCubeTexture;
/// 1 or -1: fromCubeRenderTarget's sign. acc: total weight, then 9 x RGB.
#[no_mangle]
pub unsafe extern "C" fn image_probe(p: *const u8, ty: u32, first: usize, n: usize, width: usize, face: u32, flip: f64, table: *const f64, acc: *mut f64) {
    let pixel = 2.0 / width as f64;
    let mut total = *acc;
    let mut sh = [0f64; 27];
    for i in 0..27 {
        sh[i] = *acc.add(1 + i);
    }
    for i in 0..n {
        let mut rgb = [0f64; 3];
        for c in 0..3 {
            let k = i * 4 + c;
            rgb[c] = if ty == 3 {
                *table.add(*p.add(k) as usize)
            } else {
                // linear only: a Math.pow per value, called out of the kernel, is slower than three's loop
                if ty == 0 {
                    *(p as *const f32).add(k) as f64
                } else {
                    from_half(*(p as *const u16).add(k))
                }
            };
        }
        let at = first + i;
        let u = ((at % width) as f64 + 0.5) * pixel;
        let row = 1.0 - ((at / width) as f64 + 0.5) * pixel;
        let (x, y, z);
        if flip == 0.0 {
            let col = -1.0 + u;
            (x, y, z) = match face {
                0 => (-1.0, row, -col),
                1 => (1.0, row, col),
                2 => (-col, 1.0, -row),
                3 => (-col, -1.0, row),
                4 => (-col, row, 1.0),
                _ => (col, row, -1.0),
            };
        } else {
            let col = (1.0 - u) * flip;
            (x, y, z) = match face {
                0 => (-1.0 * flip, row, col * flip),
                1 => (1.0 * flip, row, -col * flip),
                2 => (col, 1.0, -row),
                3 => (col, -1.0, row),
                4 => (col, row, 1.0),
                _ => (-col, row, -1.0),
            };
        }
        let len2 = x * x + y * y + z * z;
        let weight = 4.0 / (sqrt(len2) * len2);
        total += weight;
        let s = inv_len(x, y, z);
        let (x, y, z) = (x * s, y * s, z * s);
        let basis = [
            0.282095,
            0.488603 * y,
            0.488603 * z,
            0.488603 * x,
            1.092548 * x * y,
            1.092548 * y * z,
            0.315392 * (3.0 * z * z - 1.0),
            1.092548 * x * z,
            0.546274 * (x * x - y * y),
        ];
        for j in 0..9 {
            for c in 0..3 {
                sh[j * 3 + c] += basis[j] * rgb[c] * weight;
            }
        }
    }
    *acc = total;
    for i in 0..27 {
        *acc.add(1 + i) = sh[i];
    }
}
