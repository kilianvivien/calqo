import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accentTokens } from '@/app/appearance';
import { subjectAt } from '@/editor/images/subjects';
import { getAppCommandState } from '@/app/commands/appCommands';
import { copyLayers, pasteContent } from '@/editor/clipboard/paste';
import { parseStyledText } from '@/editor/clipboard/styledText';
import { selectionBoard } from '@/editor/export/dragOut';
import {
  artboardPointAt,
  registerStagePoint,
} from '@/editor/canvas/stagePoint';
import {
  addLayerToActiveArtboard,
  copyLayerStyle,
  createAssetLayer,
  createProject,
  createShapeLayer,
  pasteLayerStyle,
  undoProject,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import { clipboard, type RichClipboard } from '@/lib/adapters';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import type { CalqoAssetRef, TextLayer } from '@/lib/schema';

const nothing: RichClipboard = { image: null, svg: null, html: null, text: null };

const addRect = (id: string, x: number, y: number) =>
  addLayerToActiveArtboard(id, createShapeLayer('rect', x, y, 100, 100));

async function open() {
  const id = await createProject({ name: 'Paste' });
  const board = () =>
    projectStore.getState().projects[id].artboards[0];
  return { id, board };
}

describe('styled text', () => {
  it('keeps the formatting a text layer can show', () => {
    const value = parseStyledText(
      `<meta charset="utf-8"><style>p{color:red}</style><p style="color:rgb(255,0,0);text-align:center">Hello <b>big</b>  <i style="font-family:'Lora',serif">world</i></p><p>Next<br>line</p><script>alert(1)</script>`,
    )!;
    expect(value.text).toBe('Hello big world\nNext\nline');
    expect(value.align).toBe('center');
    expect(value.base).toEqual({ color: '#FF0000' });
    expect(value.runs).toContainEqual({ start: 6, end: 9, fontWeight: 700 });
    expect(value.runs).toContainEqual({
      start: 10,
      end: 15,
      fontStyle: 'italic',
      fontFamily: 'Lora',
    });
    expect(value.runs.every((run) => run.end <= value.text.length)).toBe(true);
  });
  it('returns nothing for empty markup', () => {
    expect(parseStyledText('<p> </p><img src="x">')).toBeNull();
  });
});

describe('paste', () => {
  beforeEach(() => {
    vi.spyOn(clipboard, 'writeText').mockResolvedValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('places styled text as one undoable layer', async () => {
    const { id, board } = await open();
    await pasteContent(id, {
      ...nothing,
      html: '<b>Bold</b> and plain',
      text: 'Bold and plain',
    });
    const layer = board().layers[0] as TextLayer;
    expect(layer.type).toBe('text');
    expect(layer.style.fontWeight).toBe(700);
    expect(Object.values(layer.runs!)[0]).toEqual([
      { start: 4, end: 14, fontWeight: 400 },
    ]);
    undoProject(id);
    expect(board().layers).toHaveLength(0);
  });

  it('prefers copied layers only while their text is still on the clipboard', async () => {
    const { id, board } = await open();
    addRect(id, 10, 10);
    selectionStore.getState().selectOne(board().layers[0].id);
    await copyLayers(id);
    const copied = vi.mocked(clipboard.writeText).mock.calls[0][0];
    await pasteContent(id, { ...nothing, text: copied });
    expect(board().layers.map((l) => l.type)).toEqual(['shape', 'shape']);
    await pasteContent(id, { ...nothing, text: 'From another app' });
    expect(board().layers.at(-1)?.type).toBe('text');
  });
});

describe('copied style', () => {
  it('changes the look and leaves content, place and locked layers alone', async () => {
    const { id, board } = await open();
    addRect(id, 0, 0);
    addRect(id, 300, 300);
    addRect(id, 600, 600);
    const [a, b, c] = board().layers.map((l) => l.id);
    updateLayerInActiveArtboard(id, a, { opacity: 0.4 });
    updateLayerInActiveArtboard(id, c, { locked: true });
    selectionStore.getState().selectOne(a);
    expect(copyLayerStyle(id)).toBe(true);
    selectionStore.getState().setSelection([b, c]);
    pasteLayerStyle(id);
    expect(board().layers.map((l) => l.opacity)).toEqual([0.4, 0.4, 1]);
    expect(board().layers[1].x).toBe(300);
    undoProject(id);
    expect(board().layers[1].opacity).toBe(1);
  });
});

describe('Edit commands while typing', () => {
  afterEach(() => document.body.replaceChildren());
  it('act on the text field, and stay off behind a dialog', async () => {
    await open();
    selectionStore.getState().clearSelection();
    expect(getAppCommandState('edit.cut').enabled).toBe(false);
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    for (const id of ['edit.undo', 'edit.cut', 'edit.delete'] as const)
      expect(getAppCommandState(id).enabled).toBe(true);
    field.type = 'checkbox';
    expect(getAppCommandState('edit.cut').enabled).toBe(false);
  });
});

describe('window helpers', () => {
  it('resolves drops only over the canvas', () => {
    const stop = registerStagePoint((x, y) => (x > 100 ? { x, y } : null));
    expect(artboardPointAt(50, 50)).toBeNull();
    expect(artboardPointAt(150, 50)).toEqual({ x: 150, y: 50 });
    stop();
    expect(artboardPointAt(150, 50)).toBeNull();
  });

  it('crops a dragged selection to its rotated bounds', async () => {
    const { id, board } = await open();
    addRect(id, 100, 100);
    const layer = board().layers[0];
    updateLayerInActiveArtboard(id, layer.id, { w: 200, h: 100, rotation: 90 });
    const crop = selectionBoard(board(), [layer.id])!;
    const pad = crop.width - 100;
    expect(crop.height - 200).toBe(pad);
    expect(selectionBoard(board(), ['nested'])).toBeNull();
  });

  it('starts new photos from the detected subject', () => {
    const asset = {
      id: 'a',
      kind: 'raster',
      name: 'p',
      mimeType: 'image/png',
      storageKey: 'a',
      createdAt: '',
      focalPoint: { x: 0.2, y: 0.3 },
    } satisfies CalqoAssetRef;
    expect(createAssetLayer(asset, 0, 0)).toMatchObject({
      focalPoint: { x: 0.2, y: 0.3 },
    });
  });

  it('finds the clicked subject, or one just beside the pointer', () => {
    const labels = Array<number>(100 * 100).fill(0);
    labels[50 * 100 + 50] = 2;
    const map = { count: 2, width: 100, height: 100, labels };
    expect(subjectAt(map, 0.505, 0.505)).toBe(2);
    expect(subjectAt(map, 0.52, 0.52)).toBe(2);
    expect(subjectAt(map, 0.9, 0.9)).toBe(0);
  });

  it('keeps every system accent readable', () => {
    for (const dark of [true, false])
      for (const accent of ['#ffc600', '#007aff', '#8c8c8c', '#000000']) {
        const [color, , , , text] = accentTokens(accent, dark);
        expect(color).toMatch(/^#[0-9a-f]{6}$/);
        expect(text).not.toBe(color);
      }
    // Yellow on white would be unreadable.
    expect(accentTokens('#ffc600', false)[0]).not.toBe('#ffc600');
  });

  it('follows the system only on Automatic', () => {
    const ui = useUiStore.getState();
    ui.setTheme('auto');
    ui.followSystemTheme(true);
    expect(useUiStore.getState().theme).toBe('dark');
    ui.setTheme('light');
    ui.followSystemTheme(true);
    expect(useUiStore.getState().theme).toBe('light');
  });
});
