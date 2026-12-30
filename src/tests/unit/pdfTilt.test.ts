import { expect, it, vi } from 'vitest';
import { createDefaultProject, type CalqoArtboard, type CalqoLayer } from '@/lib/schema';

const raster = vi.hoisted(() => vi.fn());
vi.mock('@/editor/export/rasterExport', () => ({ exportArtboardRaster: raster }));

import { exportPdf } from '@/editor/export/pdfExport';

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

it('prints a tilted layer as a picture, and a flat one as a vector', async () => {
  const bytes = Uint8Array.from(atob(PIXEL), (char) => char.charCodeAt(0));
  raster.mockResolvedValue({ arrayBuffer: async () => bytes.buffer });
  const rect = (id: string, extra: Partial<CalqoLayer> = {}) =>
    ({
      id, name: id, type: 'shape', shape: 'rect',
      x: 0, y: 0, w: 50, h: 50, rotation: 0, opacity: 1,
      visible: true, locked: false,
      fill: { type: 'solid', color: '#ff0000' },
      ...extra,
    }) as CalqoLayer;
  const board: CalqoArtboard = {
    ...createDefaultProject('p').artboards[0],
    width: 100,
    height: 100,
    background: { type: 'solid', color: '#ffffff' },
    layers: [rect('flat'), rect('tilted', { space: { tiltY: 40 } })],
  };
  await exportPdf([board], 'en');
  expect(raster).toHaveBeenCalledTimes(1);
  expect(
    raster.mock.calls[0][0].artboard.layers.map((layer: CalqoLayer) => layer.id),
  ).toEqual(['tilted']);
});
