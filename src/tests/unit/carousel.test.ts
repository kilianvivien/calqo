import { afterEach, describe, expect, it, vi } from 'vitest';
import { carouselPages, carouselView } from '@/editor/carousel';
import {
  configureCarousel,
  reorderArtboard,
  undoProject,
  setArtboardBackground,
} from '@/editor/commands/projectCommands';
import { projectStore } from '@/lib/state/projectStore';
import {
  fixtureProject,
  safeImportProject,
  canDowngradeToV1,
  type TextLayer,
} from '@/lib/schema';

function setup() {
  vi.useFakeTimers();
  const p = structuredClone(fixtureProject);
  p.id = 'carousel-test';
  p.artboards = ['a', 'b', 'c'].map((id) => {
    const b = structuredClone(p.artboards[0]);
    b.id = id;
    (b.layers[1] as TextLayer).text.en = 'Page {{page}} / {{pages}}';
    if (id === 'a')
      b.background = {
        type: 'linear',
        angle: 0,
        stops: [
          { offset: 0, color: '#000000' },
          { offset: 1, color: '#ffffff' },
        ],
      };
    if (id === 'c') b.height = 200;
    return b;
  });
  projectStore.getState().upsertProject(p);
  return { id: p.id, get: () => projectStore.getState().projects[p.id] };
}
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
describe('carousel pages', () => {
  it('slices one background across reordered pages, resolves tokens only in the view and survives import', () => {
    const { id, get } = setup();
    expect(
      configureCarousel(id, ['a', 'c'], { continuous: true, safe: true }),
    ).toBe(false);
    expect(
      configureCarousel(id, ['a', 'b'], { continuous: true, safe: true }),
    ).toBe(true);
    expect(canDowngradeToV1(get())).toBe(false);
    expect(safeImportProject(get()).ok).toBe(true);
    const view = (n: number) => carouselView(get(), get().artboards[n]);
    expect(view(1).layers[0]).toMatchObject({
      x: -1080,
      w: 2160,
      fill: { type: 'linear' },
    });
    expect(view(1).layers.at(-1)).toMatchObject({ text: { en: 'Page 2 / 2' } });
    reorderArtboard(id, 1, 0);
    expect(view(0).id).toBe('b');
    expect(view(0).layers[0]).toMatchObject({ x: 0, fill: { type: 'linear' } });
    expect(view(0).layers.at(-1)).toMatchObject({ text: { en: 'Page 1 / 2' } });
    expect(get().artboards[0].layers.at(-1)).toMatchObject({
      text: { en: 'Page {{page}} / {{pages}}' },
    });
    expect(carouselPages(get(), get().artboards[2])).toEqual([]);
    setArtboardBackground(id, 'b', { type: 'solid', color: '#101010' });
    expect(view(1).background).toEqual({ type: 'solid', color: '#101010' });
    undoProject(id);
    undoProject(id);
    undoProject(id);
    expect(get().artboards[0].carousel).toBeUndefined();
  });
  it('ungroups without deleting artboards or changing the authored layers', () => {
    const { id, get } = setup();
    const before = get().artboards;
    configureCarousel(id, ['a', 'b'], { continuous: false, safe: false });
    configureCarousel(id, ['a', 'b'], null);
    expect(get().artboards).toEqual(before);
  });
});
