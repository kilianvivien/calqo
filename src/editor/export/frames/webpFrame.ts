import {
  changedRect,
  concat,
  crop,
  frameTicks,
  type FrameInput,
  type FrameOptions,
  type Rect,
} from './frame';

/** Animated WebP. The browser encodes each frame as a still WebP, and this
 * joins them. Safari and the Mac app cannot encode WebP. */

const QUALITY = 0.86;

const uint24 = (value: number) => [
  value & 0xff,
  (value >> 8) & 0xff,
  (value >> 16) & 0xff,
];

function chunk(type: string, data: Uint8Array): Uint8Array {
  // Chunks have an even length.
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** The picture inside a still WebP, with its alpha channel if it has one. */
export function pictureChunks(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 12; at + 8 <= file.length;) {
    const type = String.fromCharCode(...file.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size & 1);
    if (type === 'ALPH' || type === 'VP8 ' || type === 'VP8L')
      parts.push(file.subarray(at, end));
    at = end;
  }
  if (!parts.length) throw new Error('This browser cannot write WebP.');
  return concat(parts);
}

/** Frames start at even positions. */
function even({ x, y, w, h }: Rect): Rect {
  const [dx, dy] = [x & 1, y & 1];
  return { x: x - dx, y: y - dy, w: w + dx, h: h + dy };
}

async function still(
  pixels: Uint8ClampedArray<ArrayBuffer>,
  w: number,
  h: number,
) {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable for WebP');
  ctx.putImageData(new ImageData(pixels, w, h), 0, 0);
  const blob = await canvas.convertToBlob({
    type: 'image/webp',
    quality: QUALITY,
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function encodeWebpFrame(
  input: FrameInput,
  options: FrameOptions,
  encode = still,
): Promise<Uint8Array> {
  const rect = even(changedRect(input, options));
  const picture = pictureChunks(
    await encode(crop(input.pixels, options.width, rect), rect.w, rect.h),
  );
  return chunk(
    'ANMF',
    concat([
      Uint8Array.from([
        ...uint24(rect.x / 2),
        ...uint24(rect.y / 2),
        ...uint24(rect.w - 1),
        ...uint24(rect.h - 1),
        ...uint24(frameTicks(input.index, options.fps, 1000)),
        // Replace what is below, and keep the frame.
        2,
      ]),
      picture,
    ]),
  );
}

export function joinWebp(
  frames: Uint8Array[],
  { width, height, transparent }: FrameOptions,
): Uint8Array<ArrayBuffer> {
  const body = concat([
    Uint8Array.from('WEBP', (c) => c.charCodeAt(0)),
    chunk(
      'VP8X',
      Uint8Array.from([
        transparent ? 0x12 : 0x02,
        0,
        0,
        0,
        ...uint24(width - 1),
        ...uint24(height - 1),
      ]),
    ),
    // No background color, and it repeats forever.
    chunk('ANIM', new Uint8Array(6)),
    ...frames,
  ]);
  const header = new Uint8Array(8);
  header.set(Uint8Array.from('RIFF', (c) => c.charCodeAt(0)));
  new DataView(header.buffer).setUint32(4, body.length, true);
  return concat([header, body]);
}
