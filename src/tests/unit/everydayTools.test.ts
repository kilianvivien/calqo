import { beforeEach, describe, expect, it } from 'vitest';
import {
  rank,
  search,
  shortcutLabel,
  type PaletteItem,
} from '@/app/shell/palette/search';
import {
  brushPack,
  BRUSH_SETTINGS_KEY,
  importBrushPack,
  listBrushes,
  saveBrush,
  updateBrush,
  type BrushSettings,
} from '@/editor/brushes/savedBrushes';
import {
  copyLayerStyle,
  createTextLayer,
  pastableStyleParts,
  pasteLayerStyle,
  undoProject,
} from '@/editor/commands/projectCommands';
import { substituteFonts } from '@/editor/commands/mediaCommands';
import { listFontUse, previewFontSwap } from '@/editor/media/fontSwap';
import { matchFiles } from '@/editor/media/relinkFiles';
import { runPreflight } from '@/editor/preflight/preflight';
import { appSettings } from '@/lib/adapters';
import {
  createDefaultProject,
  type SvgLayer,
  type TextLayer,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { hashBlob } from '@/lib/utils/hashBlob';

const item = (label: string, also = '', blocked?: string): PaletteItem => ({
  id: label,
  group: 'commands',
  label,
  also,
  blocked,
  run: () => {},
});

describe('command palette search', () => {
  it('finds a command by its name in either language, without accents', () => {
    const items = [
      item('Export…', 'Exporter…'),
      item('Undo', 'Annuler'),
      item('Duplicate', 'Dupliquer'),
      item('Preview animation', 'Aperçu de l’animation'),
    ];
    expect(search(items, 'annu')[0].label).toBe('Undo');
    expect(search(items, 'apercu anim')[0].label).toBe('Preview animation');
    expect(search(items, 'exp')[0].label).toBe('Export…');
    expect(search(items, 'zzz')).toEqual([]);
  });

  it('puts the best and the usable matches first', () => {
    expect(rank('group', 'Group')!).toBeLessThan(rank('group', 'Ungroup')!);
    expect(
      search([item('Paste', '', 'Nothing copied'), item('Pasta')], 'past').map(
        ({ label }) => label,
      ),
    ).toEqual(['Pasta', 'Paste']);
  });

  it('writes shortcuts the way each system does', () => {
    expect(shortcutLabel('CmdOrCtrl+Alt+V', true)).toBe('⌘⌥V');
    expect(shortcutLabel('CmdOrCtrl+Shift+Z', false)).toBe('Ctrl+Shift+Z');
  });
});

describe('saved brushes', () => {
  const ink: BrushSettings = {
    brushStyle: 'marker',
    brushSize: 12,
    brushOpacity: 80,
    brushDynamics: 40,
    brushStabilizer: 3,
  };
  beforeEach(() => appSettings.set(BRUSH_SETTINGS_KEY, []));

  it('keeps names apart and favorites first', async () => {
    await saveBrush('Ink', ink);
    await saveBrush('ink', { ...ink, brushSize: 4 });
    const [, second] = await listBrushes();
    await updateBrush(second.id, { favorite: true });
    expect((await listBrushes()).map(({ name }) => name)).toEqual([
      'ink (2)',
      'Ink',
    ]);
  });

  it('shares settings only, and adds each brush once', async () => {
    const [saved] = await saveBrush('Ink', ink);
    await updateBrush(saved.id, { favorite: true });
    const pack = brushPack(await listBrushes());
    expect(JSON.parse(pack).brushes).toEqual([{ name: 'Ink', settings: ink }]);
    expect(await importBrushPack(pack)).toMatchObject({ added: 0, skipped: 1 });
    await appSettings.set(BRUSH_SETTINGS_KEY, []);
    expect(await importBrushPack(pack)).toMatchObject({ added: 1, skipped: 0 });
  });

  it('refuses other files and packs of a later version', async () => {
    expect(await importBrushPack('{')).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(
      await importBrushPack('{"kind":"calqo.brushes","version":9}'),
    ).toEqual({ ok: false, reason: 'newer' });
    expect(
      await importBrushPack(
        '{"kind":"calqo.brushes","version":1,"brushes":[{"name":"x","settings":{"brushSize":900}}]}',
      ),
    ).toEqual({ ok: false, reason: 'invalid' });
  });
});

function twoTexts() {
  const project = createDefaultProject({ preset: 'ig-square' });
  const text = (id: string): TextLayer => ({
    ...createTextLayer(project, 0, 0),
    id,
    name: id,
    w: 200,
    h: 80,
    text: { en: 'One two three four' },
  });
  const [a, b] = [text('a'), text('b')];
  a.style = { ...a.style, color: '#ff0000', fontSize: 90 };
  project.artboards[0].layers = [a, b];
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  return project.id;
}
const layer = <T = TextLayer>(id: string, index = 1) =>
  projectStore.getState().projects[id].artboards[0].layers[index] as T;

describe('pasting parts of a style', () => {
  it('pastes only the chosen parts, as one step', () => {
    const id = twoTexts();
    selectionStore.getState().setSelection(['a']);
    copyLayerStyle(id);
    selectionStore.getState().setSelection(['b']);
    expect(pastableStyleParts(id)).toEqual([
      'fill',
      'stroke',
      'effects',
      'type',
    ]);
    const before = layer(id).style.fontSize;
    pasteLayerStyle(id, ['fill']);
    expect(layer(id).style).toMatchObject({
      color: '#ff0000',
      fontSize: before,
    });
    pasteLayerStyle(id, ['type']);
    expect(layer(id).style.fontSize).toBe(90);
    undoProject(id);
    expect(layer(id).style).toMatchObject({
      color: '#ff0000',
      fontSize: before,
    });
  });
});

describe('media and font manager', () => {
  it('matches by content first, then by a name only one file has', async () => {
    const file = (name: string, body: string) =>
      new File([body], name, { type: 'image/png' });
    const lost = [
      {
        id: '1',
        kind: 'raster' as const,
        name: 'a.png',
        hash: await hashBlob(new Blob(['A'])),
      },
      { id: '2', kind: 'raster' as const, name: 'B.png' },
      { id: '3', kind: 'raster' as const, name: 'twice.png' },
    ];
    const found = await matchFiles(lost, [
      file('renamed.png', 'A'),
      file('b.PNG', 'other'),
      file('twice.png', 'x'),
      file('twice.png', 'y'),
      new File(['A'], 'notes.txt', { type: 'text/plain' }),
    ]);
    expect(
      found.map(({ assetId, by, file: f }) => [assetId, by, f.name]),
    ).toEqual([
      ['1', 'content', 'renamed.png'],
      ['2', 'name', 'b.PNG'],
    ]);
  });

  it('previews without changing, then replaces a font as one step', async () => {
    const id = twoTexts();
    const project = projectStore.getState().projects[id];
    const family = layer(id).style.fontFamily;
    const swaps = new Map([[family, 'Georgia']]);
    await previewFontSwap(project, swaps);
    expect(projectStore.getState().projects[id]).toBe(project);
    expect((await listFontUse(project))[0].boards).toHaveLength(1);
    substituteFonts(id, swaps);
    expect([layer(id, 0), layer(id)].map((l) => l.style.fontFamily)).toEqual([
      'Georgia',
      'Georgia',
    ]);
    undoProject(id);
    expect(layer(id).style.fontFamily).toBe(family);
  });
});

describe('QR checks before export', () => {
  it('warns about a small, pale or covered code', () => {
    const project = createDefaultProject({ preset: 'ig-square' });
    const code: SvgLayer = {
      id: 'qr',
      name: 'QR',
      type: 'svg',
      assetId: 'qr',
      x: 0,
      y: 0,
      w: 60,
      h: 60,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      qr: {
        content: { kind: 'link', url: 'example.com' },
        level: 'M',
        dark: '#bbbbbb',
        light: '#ffffff',
      },
    };
    const cover = { ...createTextLayer(project, 0, 0), w: 60, h: 60 };
    project.artboards[0].layers = [code, cover];
    const kinds = runPreflight(project).map(({ kind }) => kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['qrColors', 'qrCovered', 'qrSmall']),
    );
  });
});
