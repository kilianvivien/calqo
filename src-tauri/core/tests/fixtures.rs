//! The fixtures `src/tests/unit/core.test.ts` runs against the TypeScript and
//! WebAssembly versions, run natively, plus damaged input for the parsers.
use calqo_core::{color_key, crc32, gif, packbits, retouch};

const W: usize = 96;
const H: usize = 64;
const PHOTO: &[u8] = include_bytes!("fixtures/photo.rgba");
const PLANES: &[u8] = include_bytes!("fixtures/planes.rle");

#[test]
fn color_key_matches() {
    let mut pixels = PHOTO.to_vec();
    for (color, tolerance, softness, connected) in [
        ([0xff, 0xff, 0xff], 8.0, 30.0, true),
        ([0x5a, 0x60, 0x96], 6.0, 0.0, false),
    ] {
        let pass = color_key::Pass {
            color,
            tolerance,
            softness,
            connected,
        };
        color_key::apply(&mut pixels, W, H, &pass).unwrap();
    }
    assert!(pixels == include_bytes!("fixtures/color-key.rgba"));
}

#[test]
fn heal_matches() {
    let tile = retouch::Tile {
        left: 30,
        top: 20,
        width: 32,
        height: 24,
        halo: 9,
    };
    let mut out = Vec::new();
    for y in tile.top..tile.top + tile.height {
        out.extend(&PHOTO[(y * W + tile.left) * 4..][..tile.width * 4]);
    }
    retouch::heal(
        PHOTO,
        W,
        H,
        &tile,
        include_bytes!("fixtures/heal.mask"),
        &mut out,
    )
    .unwrap();
    assert!(out == include_bytes!("fixtures/heal.rgba"));
}

#[test]
fn packbits_match() {
    let mut out = vec![0; PHOTO.len()];
    packbits::decode_planes(PLANES, W, H, 4, &mut out).unwrap();
    assert!(out == PHOTO);
}

#[test]
fn gif_matches() {
    let mut bytes = b"GIF89a".to_vec();
    let reversed: Vec<u8> = PHOTO.iter().rev().copied().collect();
    for (frame, first) in [(PHOTO, true), (&reversed, false)] {
        let options = gif::Options {
            width: W,
            height: H,
            delay: 4,
            repeat: Some(0),
            first,
        };
        bytes.extend(gif::encode_frame(frame, &options).unwrap());
    }
    bytes.push(0x3b);
    assert!(bytes == include_bytes!("fixtures/animation.gif"));
}

/// Damaged input returns an error or an image, and never panics.
#[test]
fn damaged_planes_never_panic() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut random = |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let mut out = vec![0; PHOTO.len()];
    let mut accepted = 0;
    for _ in 0..20_000 {
        let mut input = PLANES.to_vec();
        for _ in 0..=random(8) {
            let at = random(input.len());
            input[at] = random(256) as u8;
        }
        if random(3) == 0 {
            input.truncate(random(PLANES.len()));
        }
        accepted += packbits::decode_planes(&input, W, H, 4, &mut out).is_ok() as u32;
        let _ = packbits::decode_planes(&input, random(400), random(400), random(6), &mut out);
    }
    assert!(accepted > 0, "every input was refused");
    assert_ne!(crc32::update(0, &out), 0);
}
