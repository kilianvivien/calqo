import { describe, expect, it } from 'vitest';
import {
  cornerHandlePositions,
  innerRatioFromHandle,
  konvaCornerRadius,
  layerCornerRadii,
  parametricPolygonPoints,
  polygonAspect,
  radiusFromHandle,
  roundedRectPath,
  starDepthHandle,
} from '@/editor/utils/shapeParams';
import {
  createDefaultProject,
  safeImportProject,
  shapeLayerSchema,
} from '@/lib/schema';
import {
  polygonPoints,
  presetPolygonSpec,
} from '@/editor/commands/projectCommands';
import { applyLayerPatch } from '@/editor/utils/layers';
import { serializeLayer } from '@/editor/export/svgExport';

const rect = (extra: object = {}) =>
  shapeLayerSchema.parse({
    id: 'r',
    name: 'Card',
    type: 'shape',
    shape: 'rect',
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fill: { type: 'solid', color: '#ff0000' },
    ...extra,
  });

describe('corner radii', () => {
  it('falls back to the uniform radius and clamps overlapping corners', () => {
    expect(layerCornerRadii(rect({ cornerRadius: 12 }))).toEqual([
      12, 12, 12, 12,
    ]);
    expect(layerCornerRadii(rect({ cornerRadii: [80, 80, 0, 0] }))).toEqual([
      50, 50, 0, 0,
    ]);
    expect(konvaCornerRadius(rect({ cornerRadius: 8 }))).toBe(8);
    expect(konvaCornerRadius(rect({ cornerRadii: [0, 10, 20, 30] }))).toEqual([
      0, 10, 20, 30,
    ]);
  });

  it('exports independent corners as an SVG path and uniform ones as rx', () => {
    const mixed = serializeLayer(
      rect({ cornerRadii: [0, 10, 20, 30] }),
      new Map(),
      'en',
      [],
    );
    expect(mixed).toContain('<path d="M0 0 H190 A10 10 0 0 1 200 10');
    expect(
      serializeLayer(rect({ cornerRadius: 6 }), new Map(), 'en', []),
    ).toContain('rx="6"');
    expect(roundedRectPath(10, 10, [0, 0, 0, 0])).toBe('M0 0 H10 V10 H0 V0 Z');
  });

  it('maps handle drags to radii and keeps square corners grabbable', () => {
    const at = cornerHandlePositions(200, 100, [0, 20, 0, 0], 8);
    expect(at[0]).toEqual({ x: 8, y: 8 });
    expect(at[1]).toEqual({ x: 180, y: 20 });
    expect(radiusFromHandle(2, { x: 170, y: 70 }, 200, 100)).toBe(30);
    expect(radiusFromHandle(0, { x: 500, y: 500 }, 200, 100)).toBe(50);
  });
});

describe('parametric polygons', () => {
  it('reproduces the triangle and diamond presets exactly', () => {
    expect(
      parametricPolygonPoints({ kind: 'polygon', sides: 3 }, 90, 60),
    ).toEqual(polygonPoints('triangle', 90, 60));
    expect(
      parametricPolygonPoints({ kind: 'polygon', sides: 4 }, 90, 60),
    ).toEqual(polygonPoints('diamond', 90, 60));
  });

  it('fills the box and scales linearly, so resizing keeps the spec valid', () => {
    const spec = { kind: 'star' as const, sides: 6, innerRatio: 0.5 };
    const a = parametricPolygonPoints(spec, 100, 80);
    const b = parametricPolygonPoints(spec, 300, 40);
    const xs = a.filter((_, i) => i % 2 === 0);
    const ys = a.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(100);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(80);
    a.forEach((v, i) => {
      expect(b[i]).toBeCloseTo(i % 2 === 0 ? v * 3 : v / 2, 2);
    });
    expect(a).toHaveLength(24);
  });

  it('round-trips the depth handle and reports the natural aspect', () => {
    const spec = { kind: 'star' as const, sides: 5, innerRatio: 0.4 };
    const handle = starDepthHandle(spec, 200, 200 / polygonAspect(spec));
    expect(
      innerRatioFromHandle(spec, handle, 200, 200 / polygonAspect(spec)),
    ).toBeCloseTo(0.4, 2);
    expect(polygonAspect({ kind: 'polygon', sides: 4 })).toBeCloseTo(1, 5);
  });

  it('regenerates points when a patch only changes the spec', () => {
    const layer = shapeLayerSchema.parse({
      ...rect(),
      shape: 'polygon',
      points: polygonPoints('star', 200, 100),
      polygon: presetPolygonSpec('star'),
    });
    applyLayerPatch(layer, { polygon: { kind: 'polygon', sides: 6 } });
    expect(layer.points).toHaveLength(12);
  });
});

describe('schema compatibility', () => {
  it('keeps projects without the new fields valid and accepts them when present', () => {
    const project = createDefaultProject();
    const board = project.artboards[0];
    board.layers.push(
      rect({ id: 'a' }),
      rect({ id: 'b', cornerRadii: [1, 2, 3, 4] }),
      {
        ...rect({ id: 'c' }),
        shape: 'polygon',
        points: polygonPoints('star', 200, 100),
        polygon: { kind: 'star', sides: 7, innerRatio: 0.3 },
      },
    );
    const parsed = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.ok).toBe(true);
  });

  it('rejects out-of-range specs', () => {
    expect(() => rect({ cornerRadii: [1, 2, 3] })).toThrow();
    expect(() =>
      shapeLayerSchema.parse({
        ...rect(),
        shape: 'polygon',
        polygon: { kind: 'star', sides: 2 },
      }),
    ).toThrow();
  });
});
