//! Plain C entry points, so no binding generator has to match a version.
//! `src/lib/core/` is the only caller. Each function takes offsets into the
//! module's memory and returns 0, or the code of a [`calqo_core::Error`].

use calqo_core::{color_key, crc32, gif, packbits, retouch, Error};
use std::slice;

/// Raise when an exported function changes. `src/lib/core/` checks it.
const ABI: u32 = 1;

#[no_mangle]
pub extern "C" fn abi() -> u32 {
    ABI
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::new();
    if len == 0 || buffer.try_reserve_exact(len).is_err() {
        return std::ptr::null_mut();
    }
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` and `len` must come from one call to [`alloc`].
#[no_mangle]
pub unsafe extern "C" fn dealloc(pointer: *mut u8, len: usize) {
    if !pointer.is_null() {
        drop(Vec::from_raw_parts(pointer, 0, len));
    }
}

fn code(result: Result<(), Error>) -> u32 {
    result.map_or_else(|error| error as u32, |()| 0)
}

/// # Safety
/// `data` must hold `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn crc32_update(crc: u32, data: *const u8, len: usize) -> u32 {
    crc32::update(crc, slice::from_raw_parts(data, len))
}

/// # Safety
/// `pixels` must hold `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn color_key(
    pixels: *mut u8,
    len: usize,
    width: usize,
    height: usize,
    rgb: u32,
    tolerance: f64,
    softness: f64,
    connected: u32,
) -> u32 {
    let [_, r, g, b] = rgb.to_be_bytes();
    code(color_key::apply(
        slice::from_raw_parts_mut(pixels, len),
        width,
        height,
        &color_key::Pass {
            color: [r, g, b],
            tolerance,
            softness,
            connected: connected != 0,
        },
    ))
}

/// # Safety
/// `source`, `mask` and `out` must hold the lengths given.
#[no_mangle]
pub unsafe extern "C" fn heal(
    source: *const u8,
    source_len: usize,
    width: usize,
    height: usize,
    left: usize,
    top: usize,
    tile_width: usize,
    tile_height: usize,
    halo: usize,
    mask: *const u8,
    mask_len: usize,
    out: *mut u8,
    out_len: usize,
) -> u32 {
    code(retouch::heal(
        slice::from_raw_parts(source, source_len),
        width,
        height,
        &retouch::Tile {
            left,
            top,
            width: tile_width,
            height: tile_height,
            halo,
        },
        slice::from_raw_parts(mask, mask_len),
        slice::from_raw_parts_mut(out, out_len),
    ))
}

/// # Safety
/// `input` and `out` must hold the lengths given.
#[no_mangle]
pub unsafe extern "C" fn packbits_planes(
    input: *const u8,
    input_len: usize,
    width: usize,
    height: usize,
    channels: usize,
    out: *mut u8,
    out_len: usize,
) -> u32 {
    code(packbits::decode_planes(
        slice::from_raw_parts(input, input_len),
        width,
        height,
        channels,
        slice::from_raw_parts_mut(out, out_len),
    ))
}

/// Encode a frame. `result` receives the address and length of a buffer that
/// the caller frees with [`dealloc`].
///
/// # Safety
/// `rgba` must hold `len` bytes and `result` two aligned words.
#[no_mangle]
pub unsafe extern "C" fn gif_frame(
    rgba: *const u8,
    len: usize,
    width: usize,
    height: usize,
    delay: u32,
    repeat: i32,
    first: u32,
    result: *mut usize,
) -> u32 {
    let options = gif::Options {
        width,
        height,
        delay: delay as u16,
        repeat: u16::try_from(repeat).ok(),
        first: first != 0,
    };
    code(
        gif::encode_frame(slice::from_raw_parts(rgba, len), &options).map(|bytes| {
            let mut bytes = bytes.into_boxed_slice();
            *result = bytes.as_mut_ptr() as usize;
            *result.add(1) = bytes.len();
            std::mem::forget(bytes);
        }),
    )
}
