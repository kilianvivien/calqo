//! PackBits rows and planar channels, as Photoshop files store them.

use crate::{rgba_len, Error};

/// Expand one PackBits run into exactly `out`. Returns the bytes read.
pub fn decode(input: &[u8], out: &mut [u8]) -> Result<usize, Error> {
    let (mut read, mut written) = (0, 0);
    while written < out.len() {
        let header = *input.get(read).ok_or(Error::Truncated)?;
        read += 1;
        match header {
            128 => {}
            0..=127 => {
                let count = header as usize + 1;
                let from = input.get(read..read + count).ok_or(Error::Truncated)?;
                out.get_mut(written..written + count)
                    .ok_or(Error::Invalid)?
                    .copy_from_slice(from);
                read += count;
                written += count;
            }
            _ => {
                let count = 257 - header as usize;
                let value = *input.get(read).ok_or(Error::Truncated)?;
                out.get_mut(written..written + count)
                    .ok_or(Error::Invalid)?
                    .fill(value);
                read += 1;
                written += count;
            }
        }
    }
    Ok(read)
}

/// Decode `channels` RLE planes (big-endian row lengths first, then the rows)
/// into RGBA. Three channels leave the image opaque.
pub fn decode_planes(
    input: &[u8],
    width: usize,
    height: usize,
    channels: usize,
    out: &mut [u8],
) -> Result<(), Error> {
    if !(3..=4).contains(&channels) || out.len() != rgba_len(width, height)? {
        return Err(Error::Invalid);
    }
    let table = height * channels * 2;
    let lengths = input.get(..table).ok_or(Error::Truncated)?;
    let mut at = table;
    let mut row = vec![0u8; width];
    if channels == 3 {
        out.chunks_exact_mut(4).for_each(|p| p[3] = 255);
    }
    for channel in 0..channels {
        for y in 0..height {
            let i = (channel * height + y) * 2;
            let length = u16::from_be_bytes([lengths[i], lengths[i + 1]]) as usize;
            let packed = input.get(at..at + length).ok_or(Error::Truncated)?;
            decode(packed, &mut row)?;
            at += length;
            let line = &mut out[y * width * 4..(y + 1) * width * 4];
            for (pixel, &value) in line.chunks_exact_mut(4).zip(&row) {
                pixel[channel] = value;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_literals_and_runs() {
        let mut out = [0; 6];
        assert_eq!(decode(&[2, 1, 2, 3, 128, 254, 9], &mut out), Ok(7));
        assert_eq!(out, [1, 2, 3, 9, 9, 9]);
    }

    #[test]
    fn refuses_short_and_overlong_input() {
        assert_eq!(decode(&[5, 1], &mut [0; 6]), Err(Error::Truncated));
        assert_eq!(decode(&[129, 1], &mut [0; 6]), Err(Error::Invalid));
        assert_eq!(decode(&[], &mut [0; 1]), Err(Error::Truncated));
    }

    #[test]
    fn refuses_impossible_sizes() {
        assert_eq!(
            decode_planes(&[], usize::MAX, 2, 4, &mut []),
            Err(Error::TooLarge)
        );
        assert_eq!(decode_planes(&[], 0, 2, 4, &mut []), Err(Error::Invalid));
        assert_eq!(
            decode_planes(&[0; 4], 1, 1, 3, &mut [0; 4]),
            Err(Error::Truncated)
        );
    }
}
