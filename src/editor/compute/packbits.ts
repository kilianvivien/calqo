/** Photoshop RLE planes to RGBA in TypeScript: row lengths for every channel
 * first, then the packed rows. The reference for the core's version. */
export function packbitsPlanes(
  input: Uint8Array,
  width: number,
  height: number,
  channels: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  if (channels === 3) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  let at = height * channels * 2;
  if (at > input.length) throw new Error('Truncated input.');
  for (let channel = 0; channel < channels; channel++)
    for (let y = 0; y < height; y++) {
      const entry = (channel * height + y) * 2;
      const end = at + ((input[entry] << 8) | input[entry + 1]);
      if (end > input.length) throw new Error('Truncated input.');
      let to = y * width * 4 + channel;
      const stop = to + width * 4;
      while (to < stop) {
        if (at >= end) throw new Error('Truncated input.');
        const header = input[at++];
        if (header === 128) continue;
        const count = header < 128 ? header + 1 : 257 - header;
        if (to + count * 4 > stop) throw new Error('Invalid input.');
        if (header < 128) {
          if (at + count > end) throw new Error('Truncated input.');
          for (let i = 0; i < count; i++, to += 4) out[to] = input[at++];
        } else {
          if (at >= end) throw new Error('Truncated input.');
          const value = input[at++];
          for (let i = 0; i < count; i++, to += 4) out[to] = value;
        }
      }
      at = end;
    }
  return out;
}
