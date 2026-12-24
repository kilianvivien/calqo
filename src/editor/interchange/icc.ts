/**
 * RGB color profiles made of three primaries and a tone curve, which covers
 * sRGB, Display P3, Adobe RGB and ProPhoto. Profiles built on lookup tables are
 * recognized but not converted. Free of the DOM, so it also runs in a worker.
 */

type Curve = (value: number) => number;
export interface RgbProfile {
  name: string;
  /** Close enough to sRGB that converting would change nothing visible. */
  srgb: boolean;
  /** Absent when the profile needs a lookup table or is damaged. */
  curves?: [Curve, Curve, Curve];
  /** To linear sRGB. */
  matrix?: number[];
}

/** Profile XYZ (D50) to linear sRGB, Bradford adapted. */
const FROM_D50 = [
  3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453,
  -0.2289914, 1.4052427,
];
const SRGB_D50 = [
  0.4360747, 0.2225045, 0.0139322, 0.3850649, 0.7168786, 0.0971045, 0.1430804,
  0.0606169, 0.7141733,
];

export const srgbDecode = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const srgbEncode = (v: number) =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

function readCurve(view: DataView, at: number): Curve | null {
  const type = view.getUint32(at);
  if (type === 0x63757276 /* curv */) {
    const count = view.getUint32(at + 8);
    if (!count) return (v) => v;
    if (count === 1) {
      const gamma = view.getUint16(at + 12) / 256;
      return (v) => v ** gamma;
    }
    if (count > 65536) return null;
    const table = Array.from(
      { length: count },
      (_, i) => view.getUint16(at + 12 + i * 2) / 65535,
    );
    return (v) => {
      const x = v * (count - 1);
      const i = Math.min(count - 2, Math.floor(x));
      return table[i] + (table[i + 1] - table[i]) * (x - i);
    };
  }
  if (type !== 0x70617261 /* para */) return null;
  const kind = view.getUint16(at + 8);
  const counts = [1, 3, 4, 5, 7];
  if (kind >= counts.length) return null;
  const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from(
    { length: counts[kind] },
    (_, i) => view.getInt32(at + 12 + i * 4) / 65536,
  );
  const power = (v: number) => Math.max(0, a * v + b) ** g;
  if (kind === 0) return (v) => v ** g;
  if (kind === 1) return (v) => (v >= -b / a ? power(v) : 0);
  if (kind === 2) return (v) => (v >= -b / a ? power(v) + c : c);
  if (kind === 3) return (v) => (v >= d ? power(v) : c * v);
  return (v) => (v >= d ? power(v) + e : c * v + f);
}

function readName(view: DataView, at: number): string {
  const text = (start: number, length: number, step: 1 | 2) => {
    let out = '';
    for (let i = 0; i < Math.min(length, 200); i += step)
      out += String.fromCharCode(
        step === 2 ? view.getUint16(start + i) : view.getUint8(start + i),
      );
    return out.replace(/\0[\s\S]*$/, '').trim();
  };
  return view.getUint32(at) === 0x6d6c7563 /* mluc */
    ? text(at + view.getUint32(at + 24), view.getUint32(at + 20), 2)
    : text(at + 12, view.getUint32(at + 8), 1);
}

/** Null when the bytes are not an RGB profile. */
export function readProfile(bytes: Uint8Array): RgbProfile | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (view.getUint32(16) !== 0x52474220 /* RGB */) return null;
    const tags = new Map<number, number>();
    const count = Math.min(200, view.getUint32(128));
    for (let i = 0; i < count; i++)
      tags.set(view.getUint32(132 + i * 12), view.getUint32(136 + i * 12));
    const tag = (name: string) =>
      tags.get(
        [...name].reduce((n, char) => n * 256 + char.charCodeAt(0), 0) >>> 0,
      );
    const label = tag('desc');
    const name = (label !== undefined && readName(view, label)) || 'RGB';
    const at = [tag('rXYZ'), tag('gXYZ'), tag('bXYZ')];
    const curveAt = [tag('rTRC'), tag('gTRC'), tag('bTRC')];
    if ([...at, ...curveAt].some((offset) => offset === undefined))
      return { name, srgb: false };
    const columns = at.flatMap((offset) =>
      [8, 12, 16].map((step) => view.getInt32(offset! + step) / 65536),
    );
    const curves = curveAt.map((offset) => readCurve(view, offset!));
    if (curves.some((curve) => !curve)) return { name, srgb: false };
    const matrix = [0, 1, 2].flatMap((row) =>
      [0, 1, 2].map(
        (column) =>
          FROM_D50[row * 3] * columns[column * 3] +
          FROM_D50[row * 3 + 1] * columns[column * 3 + 1] +
          FROM_D50[row * 3 + 2] * columns[column * 3 + 2],
      ),
    );
    const same =
      columns.every((v, i) => Math.abs(v - SRGB_D50[i]) < 0.003) &&
      curves.every((curve) =>
        [0.1, 0.25, 0.5, 0.75].every(
          (v) => Math.abs(curve!(v) - srgbDecode(v)) < 0.004,
        ),
      );
    return {
      name,
      srgb: same,
      curves: curves as [Curve, Curve, Curve],
      matrix,
    };
  } catch {
    return null;
  }
}

const STEPS = 4096;
let encoded: Uint8Array | undefined;

/** Pixels in a profile, as 8-bit sRGB. Colors outside sRGB move to its edge. */
export function toSrgb(
  profile: RgbProfile,
  source: Uint8Array | Uint8ClampedArray | Uint16Array,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(source.length);
  const deep = source instanceof Uint16Array;
  const { curves, matrix: m } = profile;
  const top = deep ? 65535 : 255;
  if (!curves || !m || profile.srgb) {
    for (let i = 0; i < source.length; i++)
      out[i] = deep ? (source[i] * 255) / top : source[i];
    return out;
  }
  encoded ??= Uint8Array.from({ length: STEPS + 1 }, (_, i) =>
    Math.round(srgbEncode(i / STEPS) * 255),
  );
  const size = deep ? 16384 : 256;
  const shift = deep ? 2 : 0;
  const tables = curves.map((curve) =>
    Float32Array.from({ length: size }, (_, i) =>
      curve(Math.min(1, i / (size - 1))),
    ),
  );
  const level = (v: number) =>
    encoded![v <= 0 ? 0 : v >= 1 ? STEPS : Math.round(v * STEPS)];
  for (let i = 0; i < source.length; i += 4) {
    const r = tables[0][source[i] >> shift];
    const g = tables[1][source[i + 1] >> shift];
    const b = tables[2][source[i + 2] >> shift];
    out[i] = level(m[0] * r + m[1] * g + m[2] * b);
    out[i + 1] = level(m[3] * r + m[4] * g + m[5] * b);
    out[i + 2] = level(m[6] * r + m[7] * g + m[8] * b);
    out[i + 3] = (source[i + 3] * 255) / top;
  }
  return out;
}

/** A small sRGB profile, to label files that Calqo writes. */
export function srgbProfile(): Uint8Array<ArrayBuffer> {
  const label = 'sRGB IEC61966-2.1';
  const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
  const u32 = (n: number) => [
    n >>> 24,
    (n >> 16) & 255,
    (n >> 8) & 255,
    n & 255,
  ];
  const xyz = (values: number[]) => [
    ...ascii('XYZ '),
    ...u32(0),
    ...values.flatMap((v) => u32(Math.round(v * 65536))),
  ];
  const table = Array.from({ length: 1024 }, (_, i) =>
    Math.round(srgbDecode(i / 1023) * 65535),
  );
  const curve = [
    ...ascii('curv'),
    ...u32(0),
    ...u32(table.length),
    ...table.flatMap((v) => [v >> 8, v & 255]),
  ];
  const parts: [string[], number[]][] = [
    [
      ['desc'],
      [
        ...ascii('desc'),
        ...u32(0),
        ...u32(label.length + 1),
        ...ascii(label),
        0,
        ...Array(78).fill(0),
      ],
    ],
    [['cprt'], [...ascii('text'), ...u32(0), ...ascii('Public domain'), 0]],
    [['wtpt'], xyz([0.9642, 1, 0.8249])],
    [['rXYZ'], xyz(SRGB_D50.slice(0, 3))],
    [['gXYZ'], xyz(SRGB_D50.slice(3, 6))],
    [['bXYZ'], xyz(SRGB_D50.slice(6, 9))],
    [['rTRC', 'gTRC', 'bTRC'], curve],
  ];
  const count = parts.reduce((n, [names]) => n + names.length, 0);
  const index: number[] = [];
  const body: number[] = [];
  for (const [names, data] of parts) {
    const at = 132 + count * 12 + body.length;
    for (const name of names)
      index.push(...ascii(name), ...u32(at), ...u32(data.length));
    body.push(...data);
    while (body.length % 4) body.push(0);
  }
  const header = [
    ...u32(132 + count * 12 + body.length),
    ...u32(0),
    ...u32(0x02100000),
    ...ascii('mntrRGB XYZ '),
    // 2024-01-01, so the same design always gives the same file.
    ...[2024, 1, 1, 0, 0, 0].flatMap((n) => [n >> 8, n & 255]),
    ...ascii('acsp'),
    ...Array(28).fill(0),
    ...[0.9642, 1, 0.8249].flatMap((v) => u32(Math.round(v * 65536))),
    ...Array(48).fill(0),
    ...u32(count),
  ];
  return Uint8Array.from([...header, ...index, ...body]);
}
