import { writePsdUint8Array, type Layer } from 'ag-psd';
import { describe, expect, it } from 'vitest';
import { readProfile, srgbProfile, toSrgb } from '@/editor/interchange/icc';
import { packPsd, PsdError, PsdFile } from '@/editor/interchange/psdDecode';
import {
  adjustmentCurves,
  adjustPixels,
  clippingRuns,
} from '@/editor/interchange/psdPaint';
import { outlineOf } from '@/editor/interchange/psdRead';
import {
  blendOf,
  colorReader,
  readText,
  styleOf,
} from '@/editor/interchange/psdStyle';

const flat = (width: number, height: number, rgba: number[]) => ({
  width,
  height,
  data: Uint8ClampedArray.from(
    { length: width * height * 4 },
    (_, i) => rgba[i % 4],
  ),
});
const RED = [255, 0, 0, 255];
const pack = (children: Layer[], more = {}, psb = false) => {
  const psd = {
    width: 8,
    height: 6,
    imageData: flat(8, 6, RED),
    children,
    ...more,
  };
  return psb
    ? (writePsdUint8Array(psd, { psb }) as Uint8Array<ArrayBuffer>)
    : packPsd(psd);
};
const code = (bytes: Uint8Array<ArrayBuffer>) => {
  try {
    new PsdFile(bytes);
    return 'ok';
  } catch (error) {
    return error instanceof PsdError ? error.code : String(error);
  }
};
/** One layer, written and read again. */
const reread = (layer: Layer, more = {}) =>
  new PsdFile(pack([{ name: 'a', ...layer }], more)).document.layers[0];

describe('Photoshop files', () => {
  // PSB is the same format for documents over 30,000 pixels.
  it.each([false, true])('reads structure, then pixels (PSB: %s)', (psb) => {
    const file = new PsdFile(
      pack(
        [
          { name: 'Paper', imageData: flat(8, 6, RED) },
          {
            name: 'Groupe é',
            opacity: 0.5,
            hidden: true,
            children: [
              {
                name: 'Photo',
                left: -2,
                top: 3,
                imageData: flat(4, 2, [0, 128, 255, 100]),
                mask: {
                  left: 0,
                  top: 3,
                  right: 2,
                  bottom: 5,
                  defaultColor: 0,
                  imageData: flat(2, 2, [77, 77, 77, 255]),
                },
              },
            ],
          },
        ],
        {},
        psb,
      ),
    );
    const { layers, ...document } = file.document;
    expect(document).toMatchObject({ width: 8, height: 6, mode: 3, bits: 8 });
    expect(layers.map(({ name }) => name)).toEqual(['Paper', 'Groupe é']);
    expect(layers[1]).toMatchObject({ hidden: true });
    expect(layers[1].opacity).toBeCloseTo(0.5, 2);
    const [photo] = layers[1].children!;
    expect(photo.box).toEqual({ x: -2, y: 3, w: 4, h: 2 });
    expect(photo.mask).toMatchObject({
      box: { x: 0, y: 3, w: 2, h: 2 },
      outside: 0,
    });
    expect([...file.pixels(photo.index, 'layer')!.data.slice(0, 4)]).toEqual([
      0, 128, 255, 100,
    ]);
    expect(file.pixels(photo.index, 'mask')!.data[0]).toBe(77);
    expect([...file.composite()!.data.slice(0, 4)]).toEqual(RED);
  });

  it('checks the header before unpacking anything', () => {
    const change = (edit: (view: DataView) => void) => {
      const bytes = pack([{ name: 'a' }]);
      edit(new DataView(bytes.buffer, bytes.byteOffset));
      return bytes;
    };
    expect(code(change(() => undefined))).toBe('ok');
    expect(code(change((v) => v.setUint32(14, 30000)))).toBe('ok');
    expect(code(change((v) => v.setUint32(14, 0x7fffffff)))).toBe('tooLarge');
    expect(code(change((v) => v.setUint16(22, 32)))).toBe('colorMode');
    expect(code(change((v) => v.setUint16(24, 9 /* Lab */)))).toBe('colorMode');
    expect(code(change((v) => v.setUint32(0, 1)))).toBe('damaged');
    expect(code(pack([{ name: 'a' }]).slice(0, 60))).toBe('damaged');
    let deep: Layer = { name: 'leaf' };
    for (let i = 0; i < 200; i++) deep = { name: 'g', children: [deep] };
    expect(code(pack([deep]))).toBe('tooComplex');
  });

  it('uses the angle of the document for shadows that share it', () => {
    const shadow = (useGlobalLight: boolean) => {
      const layer = reread(
        {
          imageData: flat(2, 2, RED),
          effects: {
            dropShadow: [
              {
                present: true,
                enabled: true,
                showInDialog: true,
                useGlobalLight,
                angle: 0,
                distance: { units: 'Pixels', value: 10 },
                size: { units: 'Pixels', value: 4 },
                color: { r: 0, g: 0, b: 0 },
                opacity: 0.5,
                blendMode: 'normal',
              },
            ],
          },
        },
        { imageResources: { globalAngle: 90 } },
      );
      return styleOf(layer, colorReader()).stack[0];
    };
    expect(shadow(false)).toMatchObject({
      type: 'dropShadow',
      offsetX: -10,
      opacity: 0.5,
    });
    expect(shadow(true)).toMatchObject({ offsetY: 10 });
  });
});

describe('Photoshop styles', () => {
  it('maps blend modes and says which are close', () => {
    expect(blendOf('normal').blend).toBeUndefined();
    expect(blendOf('soft light')).toMatchObject({ blend: 'soft-light' });
    expect(blendOf('soft light').notes ?? []).toEqual([]);
    expect(blendOf('linear burn').blend).toBe('multiply');
  });

  it('names styles that Calqo lacks', () => {
    const { stack, notes } = styleOf(
      reread({
        imageData: flat(2, 2, RED),
        effects: {
          solidFill: [
            {
              present: true,
              enabled: true,
              showInDialog: true,
              color: { r: 16, g: 32, b: 48 },
              opacity: 1,
              blendMode: 'normal',
            },
          ],
          bevel: { present: true, enabled: true, showInDialog: true },
        },
      }),
      colorReader(),
    );
    expect(stack).toMatchObject([{ type: 'colorOverlay', color: '#102030' }]);
    expect(notes).toContainEqual({
      code: 'layerStyle',
      outcome: 'skipped',
      detail: 'Bevel & Emboss',
    });
  });

  it('reads words, spans and the frame of area text', () => {
    const color = colorReader();
    const text = reread({
      text: {
        text: 'Big news\nToday',
        transform: [1, 0, 0, 1, 10, 20],
        shapeType: 'box',
        boxBounds: [0, 0, 300, 90],
        style: { font: { name: 'Inter-Regular' }, fontSize: 30 },
        styleRuns: [
          {
            length: 3,
            style: {
              font: { name: 'Inter-Bold' },
              fontSize: 30,
              fillColor: { r: 255, g: 0, b: 0 },
            },
          },
          {
            length: 11,
            style: { font: { name: 'Inter-Regular' }, fontSize: 30 },
          },
        ],
        paragraphStyle: { justification: 'center' },
      },
    }).text!;
    const read = readText(text, color, 1)!;
    expect(
      read.lines.map((line) => line.runs.map((run) => run.text).join('')),
    ).toEqual(['Big news', 'Today']);
    expect(read.lines[0].runs[0]).toMatchObject({
      text: 'Big',
      style: { weight: 700, color: '#ff0000' },
    });
    expect(read.lines[0].runs[1].style.weight).toBe(400);
    expect(read.frame).toMatchObject({ w: 300, h: 90 });
  });
});

describe('Photoshop shapes', () => {
  const page = { x: 0, y: 0, w: 100, h: 100 };
  const square = (at: number, size: number, operation?: 'subtract') => ({
    open: false,
    ...(operation ? { operation } : {}),
    knots: [
      [at, at],
      [at + size, at],
      [at + size, at + size],
      [at, at + size],
    ].map(([x, y]) => ({ linked: false, points: [x, y, x, y, x, y] })),
  });
  const span = (nodes: { x: number; y: number }[]) => [
    Math.min(...nodes.map((n) => n.x)),
    Math.max(...nodes.map((n) => n.x)),
  ];
  it('cuts holes and starts from the full page when asked', () => {
    const hole = outlineOf(
      { paths: [square(10, 50), square(20, 10, 'subtract')] },
      page,
    )!;
    expect(hole.nodes).toHaveLength(8);
    expect(span(hole.nodes)).toEqual([10, 60]);
    const cut = outlineOf({ paths: [square(20, 10, 'subtract')] }, page)!;
    expect(span(cut.nodes)).toEqual([0, 100]);
    const inverted = outlineOf(
      { paths: [square(20, 10)], invert: true },
      page,
    )!;
    expect(inverted.nodes).toHaveLength(8);
    expect(outlineOf({ paths: [] }, page)).toBeNull();
  });

  it('keeps clipped layers with the layer below them', () => {
    const layer = (name: string, clipping: boolean) =>
      ({ name, clipping }) as never;
    expect(
      clippingRuns([
        layer('a', false),
        layer('b', true),
        layer('c', true),
        layer('d', false),
      ]).map(({ base, clipped }) => [base.name, clipped.length]),
    ).toEqual([
      ['a', 2],
      ['d', 0],
    ]);
  });
});

describe('Photoshop adjustments', () => {
  it('applies the channel first and then all channels', () => {
    const [red, green] = adjustmentCurves({
      type: 'levels',
      channels: [
        {
          shadowInput: 0,
          highlightInput: 255,
          shadowOutput: 0,
          highlightOutput: 100,
          midtoneInput: 1,
        },
        {
          shadowInput: 0,
          highlightInput: 128,
          shadowOutput: 0,
          highlightOutput: 255,
          midtoneInput: 1,
        },
      ],
    })!;
    expect([red[0], red[128], red[255]]).toEqual([0, 100, 100]);
    expect(green[255]).toBe(100);
    const [curve] = adjustmentCurves({
      type: 'curves',
      channels: [
        [
          { input: 0, output: 0 },
          { input: 128, output: 180 },
          { input: 255, output: 255 },
        ],
      ],
    })!;
    expect([curve[0], curve[128], curve[255]]).toEqual([0, 180, 255]);
    expect(curve[64]).toBeGreaterThan(90);
  });

  it('follows opacity and leaves empty pixels alone', () => {
    const data = Uint8ClampedArray.from([200, 100, 0, 255, 200, 100, 0, 0]);
    adjustPixels(data, { type: 'invert' }, () => 0.5);
    expect([...data.slice(0, 3)].map((v) => Math.abs(v - 128) < 2)).toEqual([
      true,
      true,
      true,
    ]);
    expect([...data.slice(4)]).toEqual([200, 100, 0, 0]);
  });
});

describe('color profiles', () => {
  /** The sRGB profile with other primaries, here those of Display P3. */
  function p3() {
    const bytes = srgbProfile();
    const view = new DataView(bytes.buffer);
    const columns: Record<string, number[]> = {
      rXYZ: [0.51512, 0.2412, -0.00105],
      gXYZ: [0.29198, 0.69225, 0.04189],
      bXYZ: [0.1571, 0.06657, 0.78407],
    };
    for (let i = 0; i < view.getUint32(128); i++) {
      const at = 132 + i * 12;
      const name = String.fromCharCode(...bytes.slice(at, at + 4));
      columns[name]?.forEach((v, n) =>
        view.setInt32(view.getUint32(at + 4) + 8 + n * 4, v * 65536),
      );
    }
    return bytes;
  }
  it('recognizes its own sRGB profile and leaves the pixels alone', () => {
    const profile = readProfile(srgbProfile())!;
    expect(profile).toMatchObject({ name: 'sRGB IEC61966-2.1', srgb: true });
    expect([...toSrgb(profile, Uint8Array.of(1, 99, 200, 255))]).toEqual([
      1, 99, 200, 255,
    ]);
  });
  it('converts wide colors, in 8 and 16 bits', () => {
    const profile = readProfile(p3())!;
    expect(profile.srgb).toBe(false);
    // Grays stay gray, and P3 red is beyond sRGB red.
    const [r, g, b] = toSrgb(profile, Uint8Array.of(128, 128, 128, 255));
    expect(Math.max(...[r, g, b].map((v) => Math.abs(v - 128)))).toBeLessThan(
      2,
    );
    expect([...toSrgb(profile, Uint8Array.of(255, 0, 0, 255))]).toEqual([
      255, 0, 0, 255,
    ]);
    // A saturated color needs stronger numbers in the smaller space.
    const eight = toSrgb(profile, Uint8Array.of(200, 100, 50, 255));
    const deep = toSrgb(
      profile,
      Uint16Array.of(200 * 257, 100 * 257, 50 * 257, 65535),
    );
    expect(eight[0]).toBeGreaterThan(205);
    expect(eight[2]).toBeLessThan(50);
    expect(
      Math.max(...[0, 1, 2].map((i) => Math.abs(eight[i] - deep[i]))),
    ).toBeLessThan(2);
  });
  it('says no to what is not an RGB profile', () => {
    expect(readProfile(new Uint8Array(10))).toBeNull();
    expect(readProfile(new Uint8Array(200))).toBeNull();
  });
});
