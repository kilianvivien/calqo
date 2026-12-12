import type { ImageFilters } from '@/lib/schema';

export const neutralCurve = [0, 25, 50, 75, 100];
export const bandCenters = [0, 30, 60, 120, 180, 240, 270, 315];
export interface Cube {
  size: number;
  data: Uint8Array;
}
const clamp = (x: number) => Math.min(1, Math.max(0, x));

// .cube rows are red-fastest. Store the table as an opaque PNG atlas so all
// existing portable file, backup and native image adapters can carry it.
export function parseCube(text: string): Cube {
  let size = 0,
    cursor = 0;
  let data: Uint8Array = new Uint8Array();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line || /^TITLE\s/.test(line)) continue;
    const tokens = line.split(/\s+/);
    if (tokens[0] === 'LUT_3D_SIZE' && !size && tokens.length === 2) {
      size = Number(tokens[1]);
      if (!Number.isInteger(size) || size < 2 || size > 65)
        throw Error('Invalid LUT size');
      data = new Uint8Array(size ** 3 * 3);
      continue;
    }
    if (
      ['DOMAIN_MIN', 'DOMAIN_MAX'].includes(tokens[0]) &&
      tokens.length === 4 &&
      tokens
        .slice(1)
        .every((v) => Number(v) === (tokens[0] === 'DOMAIN_MIN' ? 0 : 1))
    )
      continue;
    if (tokens.length !== 3 || cursor >= data.length)
      throw Error('Invalid LUT row');
    for (const token of tokens) {
      const value = Number(token);
      if (!Number.isFinite(value)) throw Error('Invalid LUT value');
      data[cursor++] = Math.round(255 * clamp(value));
    }
  }
  if (!size || cursor !== data.length) throw Error('Incomplete LUT');
  return { size, data };
}

export async function cubePng(file: File) {
  if (file.size > 16 * 1024 * 1024) throw Error('LUT too large');
  const { size, data } = parseCube(await file.text());
  const canvas = document.createElement('canvas');
  canvas.width = size * size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(canvas.width, size);
  for (let i = 0; i < size ** 3; i++) {
    pixels.data.set(data.subarray(i * 3, i * 3 + 3), i * 4);
    pixels.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(Error('PNG encoding failed')),
    ),
  );
}

const decoded = new WeakMap<HTMLImageElement, Cube>();
export function decodeCube(image: HTMLImageElement): Cube | undefined {
  const cached = decoded.get(image);
  if (cached) return cached;
  const size = image.naturalHeight;
  if (size < 2 || size > 65 || image.naturalWidth !== size * size) return;
  const canvas = document.createElement('canvas');
  canvas.width = size * size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  const rgba = ctx.getImageData(0, 0, canvas.width, size).data;
  const data = new Uint8Array(size ** 3 * 3);
  for (let i = 0; i < data.length; i++) data[i] = rgba[i + Math.floor(i / 3)];
  const cube = { size, data };
  decoded.set(image, cube);
  return cube;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export function sample(
  cube: Cube,
  r: number,
  g: number,
  b: number,
  out: Uint8Array | Uint8ClampedArray,
  index: number,
) {
  const { size: n, data } = cube;
  const x = clamp(r) * (n - 1),
    y = clamp(g) * (n - 1),
    z = clamp(b) * (n - 1);
  const i = Math.min(n - 2, Math.floor(x)),
    j = Math.min(n - 2, Math.floor(y)),
    k = Math.min(n - 2, Math.floor(z));
  const row = 3 * n,
    plane = row * n;
  for (let c = 0; c < 3; c++) {
    const p = (i + n * (j + n * k)) * 3 + c;
    const a = mix(data[p], data[p + 3], x - i),
      d = mix(data[p + row], data[p + row + 3], x - i);
    const q = p + plane;
    const e = mix(data[q], data[q + 3], x - i),
      f = mix(data[q + row], data[q + row + 3], x - i);
    out[index + c] = Math.round(mix(mix(a, d, y - j), mix(e, f, y - j), z - k));
  }
}

function curve(v: number, points?: number[]) {
  if (!points) return clamp(v);
  const x = clamp(v) * 4,
    i = Math.min(3, Math.floor(x));
  return mix(points[i], points[i + 1], x - i) / 100;
}

function hueChannel(h: number, l: number, s: number) {
  const k = (h / 30 + 24) % 12;
  return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
}

// Compile point operations once per edit, independent of photo resolution.
// Both the shader and software renderer interpolate this same RGB lattice.
export function compileColor(f: ImageFilters, lut?: Cube): Cube {
  const size = 33,
    data = new Uint8Array(size ** 3 * 3);
  const gain = 2 ** (f.exposure ?? 0),
    temp = (f.temperature ?? 0) / 400,
    tint = (f.tint ?? 0) / 500;
  for (let p = 0; p < size ** 3; p++) {
    let r = ((p % size) / 32) * gain + temp + tint / 2,
      g = ((Math.floor(p / size) % size) / 32) * gain - tint,
      b = (Math.floor(p / size ** 2) / 32) * gain - temp + tint / 2;
    const y = clamp(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const delta =
      ((f.blacks ?? 0) * (1 - y) ** 6 +
        (f.whites ?? 0) * y ** 6 +
        (f.shadows ?? 0) * 6 * y * (1 - y) ** 3 +
        (f.highlights ?? 0) * 6 * (1 - y) * y ** 3) /
      250;
    r = clamp(r + delta);
    g = clamp(g + delta);
    b = clamp(b + delta);
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      d = max - min;
    if (d && (f.hsl || f.vibrance)) {
      let h =
        ((max === r
          ? (g - b) / d
          : max === g
            ? 2 + (b - r) / d
            : 4 + (r - g) / d) *
          60 +
          360) %
        360;
      let l = (max + min) / 2,
        s = d / (1 - Math.abs(2 * l - 1));
      s = clamp(s + ((f.vibrance ?? 0) / 100) * s * (1 - s) * 2);
      if (f.hsl) {
        let i = 7;
        while (i > 0 && h < bandCenters[i]) i--;
        const t =
          (h - bandCenters[i]) / ((bandCenters[i + 1] ?? 360) - bandCenters[i]);
        const band = (key: 'hue' | 'saturation' | 'lightness') =>
          mix(f.hsl![i][key] ?? 0, f.hsl![(i + 1) % 8][key] ?? 0, t) / 100;
        h += band('hue') * 45;
        l = clamp(l + band('lightness') * d * 0.5);
        s = clamp(s * (1 + band('saturation')));
      }
      r = hueChannel(h, l, s);
      g = hueChannel(h - 120, l, s);
      b = hueChannel(h + 120, l, s);
    }
    r = curve(curve(r, f.curves?.rgb), f.curves?.r);
    g = curve(curve(g, f.curves?.rgb), f.curves?.g);
    b = curve(curve(b, f.curves?.rgb), f.curves?.b);
    if (lut) sample(lut, r, g, b, data, p * 3);
    else {
      data[p * 3] = Math.round(255 * r);
      data[p * 3 + 1] = Math.round(255 * g);
      data[p * 3 + 2] = Math.round(255 * b);
    }
  }
  return { size, data };
}
