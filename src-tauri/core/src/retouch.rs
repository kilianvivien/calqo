//! Healing one tile of a stroke. Mirrors `heal` in `ops/retouch.ts`. The brush
//! mask is still painted by a canvas, so its antialiasing stays the same.

use crate::{rgba_len, Error};

const DIRECTIONS: [(i64, i64); 4] = [(1, 0), (0, 1), (1, 1), (1, -1)];

/// Where the tile sits in the photo, and how far the mask reaches around it.
pub struct Tile {
    pub left: usize,
    pub top: usize,
    pub width: usize,
    pub height: usize,
    pub halo: usize,
}

/// Blend healed pixels into `out`, which holds a copy of the tile itself.
/// `mask` holds one alpha byte per pixel of the tile grown by `halo`.
pub fn heal(
    source: &[u8],
    width: usize,
    height: usize,
    tile: &Tile,
    mask: &[u8],
    out: &mut [u8],
) -> Result<(), Error> {
    let stride = tile
        .width
        .checked_add(tile.halo.checked_mul(2).ok_or(Error::Invalid)?);
    let stride = stride.ok_or(Error::Invalid)?;
    let rows = tile.height + tile.halo * 2;
    if source.len() != rgba_len(width, height)?
        || out.len() != rgba_len(tile.width, tile.height)?
        || Some(mask.len()) != stride.checked_mul(rows)
        || tile.halo == 0
        || tile.left.checked_add(tile.width).is_none_or(|x| x > width)
        || tile.top.checked_add(tile.height).is_none_or(|y| y > height)
    {
        return Err(Error::Invalid);
    }
    let at = |x: i64, y: i64| (y as usize * width + x as usize) * 4;
    for j in 0..tile.height {
        for i in 0..tile.width {
            let center = (j + tile.halo) * stride + i + tile.halo;
            if mask[center] == 0 {
                continue;
            }
            let amount = mask[center] as f64 / 255.0;
            let (x, y) = ((i + tile.left) as i64, (j + tile.top) as i64);
            let mut best = f64::INFINITY;
            let mut found: Option<(usize, usize, f64)> = None;
            for (dx, dy) in DIRECTIONS {
                let mut first: Option<(usize, i64)> = None;
                for sign in [-1, 1] {
                    let mut r = 1i64;
                    loop {
                        let (sx, sy) = (x + sign * dx * r, y + sign * dy * r);
                        if sx < 0 || sy < 0 || sx >= width as i64 || sy >= height as i64 {
                            break;
                        }
                        let step = sign * (dx + dy * stride as i64) * r;
                        if mask[(center as i64 + step) as usize] == 0 {
                            let sample = at(sx, sy);
                            if found.is_none() {
                                found = Some((sample, sample, 0.0));
                            }
                            if let Some((start, distance)) = first {
                                let difference: i64 = (0..4)
                                    .map(|c| {
                                        (source[start + c] as i64 - source[sample + c] as i64).abs()
                                    })
                                    .sum();
                                let score = (r + distance + difference) as f64;
                                if score < best {
                                    best = score;
                                    let mix = distance as f64 / (distance + r) as f64;
                                    found = Some((start, sample, mix));
                                }
                            } else {
                                first = Some((sample, r));
                            }
                            break;
                        }
                        if r == tile.halo as i64 {
                            break;
                        }
                        r = (r * 2).min(tile.halo as i64);
                    }
                }
            }
            let Some((a, b, mix)) = found else { continue };
            let from = at(x, y);
            let to = (j * tile.width + i) * 4;
            for c in 0..4 {
                let target = source[a + c] as f64 * (1.0 - mix) + source[b + c] as f64 * mix;
                let value = out[to + c] as f64 + amount * (target - source[from + c] as f64);
                // Uint8ClampedArray rounds halves to even.
                out[to + c] = value.round_ties_even().clamp(0.0, 255.0) as u8;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_a_spot_from_a_flat_colour() {
        let (w, h) = (9, 9);
        let mut photo = [40u8, 80, 120, 255].repeat(w * h);
        photo[(4 * w + 4) * 4] = 250;
        let tile = Tile {
            left: 3,
            top: 3,
            width: 3,
            height: 3,
            halo: 3,
        };
        let mut mask = vec![0u8; 9 * 9];
        mask[4 * 9 + 4] = 255;
        let mut out = vec![0u8; 3 * 3 * 4];
        for row in 0..3 {
            let from = ((row + 3) * w + 3) * 4;
            out[row * 12..][..12].copy_from_slice(&photo[from..from + 12]);
        }
        heal(&photo, w, h, &tile, &mask, &mut out).unwrap();
        assert_eq!(out, [40u8, 80, 120, 255].repeat(9));
    }

    #[test]
    fn refuses_a_tile_outside_the_photo() {
        let tile = Tile {
            left: 1,
            top: 0,
            width: 2,
            height: 1,
            halo: 1,
        };
        let result = heal(&[0; 8], 2, 1, &tile, &[0; 12], &mut [0; 8]);
        assert_eq!(result, Err(Error::Invalid));
    }
}
