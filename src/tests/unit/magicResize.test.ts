import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ARTBOARD_PRESETS as presets,
  fixtureProject,
  imageLayerSchema,
  canDowngradeToV1,
  safeImportProject,
  type TextLayer,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import {
  magicResize,
  undoProject,
  updateLayerInActiveArtboard,
  replaceLayerAsset,
} from '@/editor/commands/projectCommands';
import { resizeCopy } from '@/editor/resize/magicResize';
import { suggestAnchors } from '@/editor/resize/resizeAssist';
import { mockProvider } from '@/editor/ai/mockProvider';

const image = imageLayerSchema.parse({
  id: 'photo',
  type: 'image',
  name: 'photo',
  assetId: 'original',
  x: 0,
  y: 0,
  w: 1080,
  h: 1080,
  crop: { x: 0, y: 10, w: 120, h: 90 },
  focalPoint: { x: 0.8, y: 0.2 },
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
describe('Magic resize', () => {
  it('pins edges, respects manual hints, recenters cover crops and keeps original geometry', () => {
    const source = structuredClone(fixtureProject.artboards[0]);
    source.layers.push(image);
    source.layers[0].resizeHints = {
      horizontal: 'center',
      vertical: 'end',
      keepAspect: true,
    };
    source.layers[0].y = 1000;
    const copy = resizeCopy(source, presets.story, []);
    expect(copy.layers[0]).toMatchObject({ x: 440, y: 1840, w: 200, h: 12 });
    expect(copy.layers[2]).toMatchObject({
      w: 1080,
      h: 1920,
      focalPoint: image.focalPoint,
    });
    expect(copy.layers[2]).not.toHaveProperty('crop');
    expect(image.crop).toBeDefined();
    expect(source.layers[0].y).toBe(1000);
  });
  it('links only content, round-trips, undoes and rejects stale or excessive input', () => {
    vi.useFakeTimers();
    const p = structuredClone(fixtureProject);
    p.artboards[0].layers.push(image);
    projectStore.getState().upsertProject(p);
    const current = () => projectStore.getState().projects[p.id];
    const source = current().artboards[0];
    expect(
      magicResize(p.id, source, [{ ...presets.story, width: 20000 }]),
    ).toEqual([]);
    expect(
      magicResize(p.id, source, [presets.story, presets['x-post']], true),
    ).toHaveLength(2);
    expect(magicResize(p.id, source, [presets.story])).toEqual([]);
    expect(canDowngradeToV1(current())).toBe(false);
    expect(safeImportProject(current()).ok).toBe(true);
    const layer = current().artboards[1].layers[1];
    updateLayerInActiveArtboard(p.id, layer.id, {
      text: { fr: 'Salut' },
      x: 42,
    });
    for (const b of current().artboards)
      expect((b.layers[1] as TextLayer).text.fr).toBe('Salut');
    expect(current().artboards[0].layers[1].x).toBe(80);
    replaceLayerAsset(p.id, current().artboards[1].layers[2].id, {
      id: 'new',
      kind: 'raster',
      name: 'new',
      storageKey: 'new',
      mimeType: 'image/png',
      createdAt: p.createdAt,
    });
    for (const b of current().artboards)
      expect(b.layers[2]).toMatchObject({ assetId: 'new' });
    undoProject(p.id);
    undoProject(p.id);
    undoProject(p.id);
    expect(current().artboards).toEqual(p.artboards);
  });
  it('validates provider hints and discloses geometry only', async () => {
    const source = fixtureProject.artboards[0];
    const hints = source.layers.map(() => ({
      horizontal: 'center',
      vertical: 'scale',
      keepAspect: true,
    }));
    const complete = vi
      .fn()
      .mockResolvedValueOnce({ text: JSON.stringify({ hints }) })
      .mockResolvedValueOnce({ text: '{"hints":[]}' })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          hints: hints.map((h) => ({ ...h, id: 'bad' })),
        }),
      });
    const provider = { ...mockProvider, complete };
    expect(await suggestAnchors(provider, source)).toEqual(hints);
    expect(complete.mock.calls[0][0].user).not.toContain('Bonjour');
    await expect(suggestAnchors(provider, source)).rejects.toThrow();
    await expect(suggestAnchors(provider, source)).rejects.toThrow();
  });
});
