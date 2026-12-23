//! Colour-key background removal. Mirrors `ops/colorKey.ts`.

use crate::{rgba_len, Error};

pub struct Pass {
    pub color: [u8; 3],
    pub tolerance: f64,
    pub softness: f64,
    /// Only remove pixels connected to an edge of the picture.
    pub connected: bool,
}

fn linear(value: u8) -> f64 {
    let n = value as f64 / 255.0;
    if n <= 0.04045 {
        n / 12.92
    } else {
        ((n + 0.055) / 1.055).powf(2.4)
    }
}

fn pivot(value: f64) -> f64 {
    if value > 0.008856 {
        value.cbrt()
    } else {
        7.787 * value + 16.0 / 116.0
    }
}

fn lab(table: &[f64; 256], r: u8, g: u8, b: u8) -> [f64; 3] {
    let (r, g, b) = (table[r as usize], table[g as usize], table[b as usize]);
    let x = pivot((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
    let y = pivot((r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.0);
    let z = pivot((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
    [116.0 * y - 16.0, 500.0 * (x - y), 200.0 * (y - z)]
}

/// Lower the alpha of every pixel close to the pass colour, in place.
pub fn apply(pixels: &mut [u8], width: usize, height: usize, pass: &Pass) -> Result<(), Error> {
    if pixels.len() != rgba_len(width, height)?
        || !pass.tolerance.is_finite()
        || !pass.softness.is_finite()
    {
        return Err(Error::Invalid);
    }
    let table: [f64; 256] = std::array::from_fn(|n| linear(n as u8));
    let [r, g, b] = pass.color;
    let target = lab(&table, r, g, b);
    let threshold = pass.tolerance / 100.0 * 100.0;
    let feather = pass.softness / 100.0 * 40.0;
    let mut amounts = vec![0f32; width * height];
    // Photos repeat most colours, so remember the answer for recent ones.
    let mut known = vec![(u32::MAX, 0f32); 65536];
    for (pixel, out) in pixels.chunks_exact(4).zip(&mut amounts) {
        if pixel[3] == 0 {
            continue;
        }
        let color = u32::from_be_bytes([0, pixel[0], pixel[1], pixel[2]]);
        let slot = &mut known[(color.wrapping_mul(0x9e37_79b1) >> 16) as usize];
        if slot.0 != color {
            let c = lab(&table, pixel[0], pixel[1], pixel[2]);
            let (l, a, b) = (c[0] - target[0], c[1] - target[1], c[2] - target[2]);
            let distance = (l * l + a * a + b * b).sqrt();
            *slot = (color, amount(distance, threshold, feather));
        }
        *out = slot.1;
    }
    if pass.connected {
        keep_connected(&mut amounts, width, height);
    }
    for (pixel, &amount) in pixels.chunks_exact_mut(4).zip(&amounts) {
        if amount > 0.0 {
            // JavaScript's Math.round: halves go up.
            pixel[3] = (pixel[3] as f64 * (1.0 - amount as f64) + 0.5).floor() as u8;
        }
    }
    Ok(())
}

fn amount(distance: f64, threshold: f64, feather: f64) -> f32 {
    if distance <= threshold {
        1.0
    } else if feather <= 0.0 || distance >= threshold + feather {
        0.0
    } else {
        (1.0 - (distance - threshold) / feather) as f32
    }
}

/// Zero every amount that no path of non-zero amounts joins to an edge.
fn keep_connected(amounts: &mut [f32], width: usize, height: usize) {
    let mut connected = vec![false; amounts.len()];
    let mut queue: Vec<u32> = Vec::new();
    let mut visit = |i: usize, queue: &mut Vec<u32>| {
        if amounts[i] > 0.0 && !connected[i] {
            connected[i] = true;
            queue.push(i as u32);
        }
    };
    for x in 0..width {
        visit(x, &mut queue);
        visit((height - 1) * width + x, &mut queue);
    }
    for y in 0..height {
        visit(y * width, &mut queue);
        visit(y * width + width - 1, &mut queue);
    }
    while let Some(i) = queue.pop() {
        let i = i as usize;
        let x = i % width;
        if x > 0 {
            visit(i - 1, &mut queue);
        }
        if x + 1 < width {
            visit(i + 1, &mut queue);
        }
        if i >= width {
            visit(i - width, &mut queue);
        }
        if i + width < width * height {
            visit(i + width, &mut queue);
        }
    }
    for (amount, connected) in amounts.iter_mut().zip(connected) {
        if !connected {
            *amount = 0.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pass(connected: bool) -> Pass {
        Pass {
            color: [255, 255, 255],
            tolerance: 10.0,
            softness: 0.0,
            connected,
        }
    }

    #[test]
    fn connected_mode_keeps_an_enclosed_area() {
        // A white pixel surrounded by black, inside a white frame.
        let mut image = vec![255u8; 5 * 5 * 4];
        for (x, y) in [
            (1, 1),
            (2, 1),
            (3, 1),
            (1, 2),
            (3, 2),
            (1, 3),
            (2, 3),
            (3, 3),
        ] {
            image[(y * 5 + x) * 4..][..3].fill(0);
        }
        let mut all = image.clone();
        apply(&mut image, 5, 5, &pass(true)).unwrap();
        apply(&mut all, 5, 5, &pass(false)).unwrap();
        let center = (2 * 5 + 2) * 4 + 3;
        assert_eq!((image[3], image[center]), (0, 255));
        assert_eq!((all[3], all[center]), (0, 0));
    }

    #[test]
    fn refuses_a_buffer_of_the_wrong_size() {
        assert_eq!(apply(&mut [0; 8], 3, 1, &pass(true)), Err(Error::Invalid));
    }
}
