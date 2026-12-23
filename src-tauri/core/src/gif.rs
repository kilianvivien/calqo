//! One GIF frame: palette, nearest colours and LZW. Produces the same bytes as
//! `gifenc` 1.0.3 (MIT, Matt DesLauriers), whose quantizer follows PnnQuant.js
//! by Miller Cy Chan, Mark Tyler and Dmitry Groshev.

use crate::{rgba_len, Error};

#[derive(Clone, Copy, Default)]
struct Bin {
    r: f64,
    g: f64,
    b: f64,
    count: f64,
    error: f64,
    nearest: usize,
    next: usize,
    previous: usize,
    checked: usize,
    merged: usize,
}

const KEYS: usize = 65536;
const DELETED: usize = KEYS - 1;

fn key(r: u8, g: u8, b: u8) -> usize {
    ((r as usize) << 8 & 0xf800) | ((g as usize) << 2 & 0x03e0) | (b as usize >> 3)
}

fn find_nearest(bins: &mut [Bin], index: usize) {
    let own = bins[index];
    let (mut nearest, mut error) = (0, 1e100);
    let mut i = own.next;
    while i != 0 {
        let bin = &bins[i];
        let weight = own.count * bin.count / (own.count + bin.count);
        let current = i;
        i = bin.next;
        if weight >= error {
            continue;
        }
        let mut sum = weight * (bin.r - own.r) * (bin.r - own.r);
        if sum >= error {
            continue;
        }
        sum += weight * ((bin.g - own.g) * (bin.g - own.g));
        if sum >= error {
            continue;
        }
        sum += weight * ((bin.b - own.b) * (bin.b - own.b));
        if sum >= error {
            continue;
        }
        error = sum;
        nearest = current;
    }
    bins[index].error = error;
    bins[index].nearest = nearest;
}

/// At most 256 colours that represent the frame.
pub fn quantize(rgba: &[u8]) -> Vec<[u8; 3]> {
    const COLORS: usize = 256;
    let mut histogram = vec![Bin::default(); KEYS];
    for p in rgba.chunks_exact(4) {
        let bin = &mut histogram[key(p[0], p[1], p[2])];
        bin.r += p[0] as f64;
        bin.g += p[1] as f64;
        bin.b += p[2] as f64;
        bin.count += 1.0;
    }
    let mut bins: Vec<Bin> = histogram.into_iter().filter(|b| b.count > 0.0).collect();
    if bins.is_empty() {
        return Vec::new();
    }
    let total = bins.len();
    let use_sqrt = (COLORS * COLORS) as f64 / total as f64 >= 0.022;
    for (i, bin) in bins.iter_mut().enumerate() {
        let d = 1.0 / bin.count;
        bin.r *= d;
        bin.g *= d;
        bin.b *= d;
        if use_sqrt {
            bin.count = bin.count.sqrt();
        }
        bin.next = if i + 1 < total { i + 1 } else { 0 };
        bin.previous = i.saturating_sub(1);
    }
    // Binary heap by error, one-based, exactly as in the original.
    let mut heap = vec![0usize; total + 1];
    let mut size = 0;
    for i in 0..total {
        find_nearest(&mut bins, i);
        let error = bins[i].error;
        size += 1;
        let mut l = size;
        while l > 1 {
            let parent = l >> 1;
            if bins[heap[parent]].error <= error {
                break;
            }
            heap[l] = heap[parent];
            l = parent;
        }
        heap[l] = i;
    }
    let mut merged = 0;
    while merged + COLORS < total {
        let index = loop {
            let mut top = heap[1];
            let bin = bins[top];
            if bin.checked >= bin.merged && bins[bin.nearest].merged <= bin.checked {
                break top;
            }
            if bin.merged == DELETED {
                top = heap[size];
                heap[1] = top;
                size -= 1;
            } else {
                find_nearest(&mut bins, top);
                bins[top].checked = merged;
            }
            let error = bins[top].error;
            let mut l = 1;
            while l * 2 <= size {
                let mut child = l * 2;
                if child < size && bins[heap[child]].error > bins[heap[child + 1]].error {
                    child += 1;
                }
                if error <= bins[heap[child]].error {
                    break;
                }
                heap[l] = heap[child];
                l = child;
            }
            heap[l] = top;
        };
        let other_index = bins[index].nearest;
        let other = bins[other_index];
        merged += 1;
        let bin = &mut bins[index];
        let d = 1.0 / (bin.count + other.count);
        bin.r = d * (bin.count * bin.r + other.count * other.r);
        bin.g = d * (bin.count * bin.g + other.count * other.g);
        bin.b = d * (bin.count * bin.b + other.count * other.b);
        bin.count += other.count;
        bin.merged = merged;
        bins[other.previous].next = other.next;
        bins[other.next].previous = other.previous;
        bins[other_index].merged = DELETED;
    }
    let mut palette: Vec<[u8; 3]> = Vec::with_capacity(COLORS);
    let mut i = 0;
    let round = |v: f64| (v + 0.5).floor().clamp(0.0, 255.0) as u8;
    loop {
        let color = [round(bins[i].r), round(bins[i].g), round(bins[i].b)];
        if !palette.contains(&color) {
            palette.push(color);
        }
        i = bins[i].next;
        if i == 0 {
            return palette;
        }
    }
}

fn apply_palette(rgba: &[u8], palette: &[[u8; 3]]) -> Vec<u8> {
    let mut cache = vec![u16::MAX; KEYS];
    rgba.chunks_exact(4)
        .map(|p| {
            let slot = &mut cache[key(p[0], p[1], p[2])];
            if *slot == u16::MAX {
                let distance = |c: &[u8; 3]| -> i32 {
                    (0..3).map(|i| (c[i] as i32 - p[i] as i32).pow(2)).sum()
                };
                // The original keeps the last of equally close colours.
                let mut best = (i32::MAX, 0);
                for (i, color) in palette.iter().enumerate() {
                    let d = distance(color);
                    if d <= best.0 {
                        best = (d, i);
                    }
                }
                *slot = best.1 as u16;
            }
            *slot as u8
        })
        .collect()
}

struct Codes {
    out: Vec<u8>,
    block: Vec<u8>,
    accumulator: u32,
    bits: u32,
}

impl Codes {
    fn byte(&mut self, value: u8) {
        self.block.push(value);
        if self.block.len() >= 254 {
            self.flush();
        }
    }
    fn flush(&mut self) {
        if !self.block.is_empty() {
            self.out.push(self.block.len() as u8);
            self.out.append(&mut self.block);
        }
    }
    fn write(&mut self, code: u32, width: u32) {
        self.accumulator |= code << self.bits;
        self.bits += width;
        while self.bits >= 8 {
            self.byte(self.accumulator as u8);
            self.accumulator >>= 8;
            self.bits -= 8;
        }
    }
}

fn lzw(pixels: &[u8], depth: u32) -> Vec<u8> {
    const SIZE: usize = 5003;
    const SHIFT: u32 = 4;
    let code_size = depth.max(2);
    let clear = 1u32 << code_size;
    let mut codes = Codes {
        out: vec![code_size as u8],
        block: Vec::with_capacity(256),
        accumulator: 0,
        bits: 0,
    };
    let mut keys = vec![-1i32; SIZE];
    let mut values = vec![0u32; SIZE];
    let mut width = code_size + 1;
    let mut limit = (1u32 << width) - 1;
    let mut free = clear + 2;
    let mut clearing = false;
    let mut emit = |code: u32, free: u32, clearing: &mut bool| {
        codes.write(code, width);
        if free > limit || *clearing {
            if *clearing {
                width = code_size + 1;
                limit = (1 << width) - 1;
                *clearing = false;
            } else {
                width += 1;
                limit = if width == 12 {
                    1 << width
                } else {
                    (1 << width) - 1
                };
            }
        }
    };
    emit(clear, free, &mut clearing);
    let mut entry = pixels[0] as u32;
    'next: for &c in &pixels[1..] {
        let wanted = ((c as i32) << 12) + entry as i32;
        let mut i = ((c as usize) << SHIFT) ^ entry as usize;
        if keys[i] == wanted {
            entry = values[i];
            continue;
        }
        let step = if i == 0 { 1 } else { SIZE - i };
        while keys[i] >= 0 {
            i = if i < step { i + SIZE - step } else { i - step };
            if keys[i] == wanted {
                entry = values[i];
                continue 'next;
            }
        }
        emit(entry, free, &mut clearing);
        entry = c as u32;
        if free < 1 << 12 {
            values[i] = free;
            free += 1;
            keys[i] = wanted;
        } else {
            keys.fill(-1);
            free = clear + 2;
            clearing = true;
            emit(clear, free, &mut clearing);
        }
    }
    emit(entry, free, &mut clearing);
    emit(clear + 1, free, &mut clearing);
    while codes.bits > 0 {
        let value = codes.accumulator as u8;
        codes.byte(value);
        codes.accumulator >>= 8;
        codes.bits = codes.bits.saturating_sub(8);
    }
    codes.flush();
    codes.out.push(0);
    codes.out
}

pub struct Options {
    pub width: usize,
    pub height: usize,
    /// Hundredths of a second.
    pub delay: u16,
    /// Loop count, written with the first frame.
    pub repeat: Option<u16>,
    pub first: bool,
}

/// The bytes of one frame, after the six-byte signature.
pub fn encode_frame(rgba: &[u8], options: &Options) -> Result<Vec<u8>, Error> {
    let &Options { width, height, .. } = options;
    if rgba.len() != rgba_len(width, height)? || width > 0xffff || height > 0xffff {
        return Err(Error::Invalid);
    }
    let palette = quantize(rgba);
    let index = apply_palette(rgba, &palette);
    let bits = (palette.len().max(2)).next_power_of_two().trailing_zeros();
    let table = |out: &mut Vec<u8>| {
        for i in 0..1usize << bits {
            out.extend(palette.get(i).copied().unwrap_or([0; 3]));
        }
    };
    let size = |out: &mut Vec<u8>| {
        out.extend((width as u16).to_le_bytes());
        out.extend((height as u16).to_le_bytes());
    };
    let mut out = Vec::new();
    if options.first {
        size(&mut out);
        out.extend([0x80 | 7 << 4 | (bits as u8 - 1), 0, 0]);
        table(&mut out);
        if let Some(repeat) = options.repeat {
            out.extend(b"\x21\xff\x0bNETSCAPE2.0\x03\x01");
            out.extend(repeat.to_le_bytes());
            out.push(0);
        }
    }
    out.extend([0x21, 0xf9, 4, 0]);
    out.extend(options.delay.to_le_bytes());
    out.extend([0, 0, 0x2c, 0, 0, 0, 0]);
    size(&mut out);
    if options.first {
        out.push(0);
    } else {
        out.push(0x80 | (bits as u8 - 1));
        table(&mut out);
    }
    out.extend(lzw(&index, 8));
    Ok(out)
}
