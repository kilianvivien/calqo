//! Portable rules shared by the Mac app and the web build.
//!
//! No Tauri, disk or network access belongs here. Every function takes
//! untrusted bytes, checks sizes before allocating, and returns an [`Error`]
//! instead of panicking.
#![forbid(unsafe_code)]

pub mod color_key;
pub mod crc32;
pub mod gif;
pub mod packbits;
pub mod retouch;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// A size or range does not describe the buffers that came with it.
    Invalid = 1,
    /// The input ends before its declared content.
    Truncated = 2,
    /// The input would expand past the allowed size.
    TooLarge = 3,
}

/// The same ceiling as `RASTER_LIMITS` in `src/lib/schema/budgets.ts`.
pub const MAX_PIXELS: usize = 100_000_000;

/// Byte length of an RGBA surface.
pub fn rgba_len(width: usize, height: usize) -> Result<usize, Error> {
    let pixels = width.checked_mul(height).ok_or(Error::TooLarge)?;
    if pixels == 0 {
        return Err(Error::Invalid);
    }
    if pixels > MAX_PIXELS {
        return Err(Error::TooLarge);
    }
    Ok(pixels * 4)
}
