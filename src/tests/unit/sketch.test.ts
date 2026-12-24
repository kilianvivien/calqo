import schemas from '@sketch-hq/sketch-file-format';
import Ajv from 'ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  childrenOf,
  type FigFrame,
  type FigNode,
  type FigShape,
  type FigText,
} from '@/editor/figma/format';
import { apply } from '@/editor/interchange/model';
import { readSketch, writeSketch, type Json } from '@/editor/sketch/archive';
import { fromSketch } from '@/editor/sketch/fromSketch';
import { writeSketchFile } from '@/editor/sketch/toSketch';
import {
  NEWEST_VERSION,
  OLDEST_VERSION,
  WRITTEN_VERSION,
} from '@/editor/sketch/version';
import { createDefaultProject, safeImportProject } from '@/lib/schema';
import { zipEntries } from '@/lib/utils/unzip';

type Bytes = Uint8Array<ArrayBuffer>;
const signal = new AbortController().signal;

vi.mock('@/editor/export/rasterExport', async (original) => ({
  ...(await original<object>()),
  exportArtboardCanvas: async () => document.createElement('canvas'),
}));
vi.mock('@/editor/interchange/raster', async (original) => ({
  ...(await original<object>()),
  canvasBlob: async () => new Blob(['png'], { type: 'image/png' }),
}));

// --- Documents made by hand ---------------------------------------------------

const rect = (x: number, y: number, width: number, height: number) => ({
  _class: 'rect',
  x,
  y,
  width,
  height,
});
const color = (red: number, green: number, blue: number, more = {}) => ({
  _class: 'color',
  red,
  green,
  blue,
  alpha: 1,
  ...more,
});
const fill = (value: Json) => ({
  _class: 'fill',
  isEnabled: true,
  fillType: 0,
  color: value,
});
const RED = color(1, 0, 0);
const corner = (point: string, more = {}) => ({
  _class: 'curvePoint',
  point,
  hasCurveFrom: false,
  hasCurveTo: false,
  curveFrom: point,
  curveTo: point,
  cornerRadius: 0,
  ...more,
});
const BOX = ['{0, 0}', '{1, 0}', '{1, 1}', '{0, 1}'];
const box = (id: string, frame: Json, more: Json = {}) => ({
  _class: 'rectangle',
  do_objectID: id,
  name: id,
  frame,
  isVisible: true,
  isClosed: true,
  points: BOX.map((at) => corner(at)),
  style: { fills: [fill(RED)] },
  ...more,
});
const words = (id: string, string: string, more: Json = {}) => ({
  _class: 'text',
  do_objectID: id,
  name: id,
  frame: rect(0, 0, 100, 20),
  textBehaviour: 1,
  attributedString: {
    string,
    attributes: [
      {
        location: 0,
        length: string.length,
        attributes: {
          MSAttributedStringFontAttribute: {
            attributes: { name: 'Lora-BoldItalic', size: 18 },
          },
          MSAttributedStringColorAttribute: RED,
          paragraphStyle: { alignment: 2, maximumLineHeight: 24 },
        },
      },
    ],
  },
  ...more,
});
const artboard = (layers: Json[], more: Json = {}) => ({
  _class: 'artboard',
  do_objectID: 'board',
  name: 'Board',
  frame: rect(500, 500, 400, 300),
  layers,
  ...more,
});
const pack = (layers: Json[], more: Json = {}, version = 146) =>
  writeSketch(
    {
      meta: { version },
      document: { pages: [{ _ref: 'pages/one' }], ...more },
      pages: [{ _class: 'page', do_objectID: 'one', name: 'One', layers }],
      images: new Map(),
    },
    {},
    undefined,
  );
const read = async (bytes: Bytes) => fromSketch(await readSketch(bytes), 'x');
/** What is on the first artboard. */
const nodes = async (layers: Json[], more: Json = {}): Promise<FigNode[]> => {
  const { manifest } = await read(pack([artboard(layers)], more));
  return childrenOf(manifest.pages[0].node);
};
const at = (node: FigNode, x: number, y: number) => {
  const p = apply(node.matrix, x, y);
  return [Math.round(p.x), Math.round(p.y)];
};

describe('Sketch to Calqo', () => {
  it('refuses versions it does not know and damaged files', async () => {
    const code = (bytes: Bytes) =>
      readSketch(bytes).then(
        () => null,
        (error) => error.code,
      );
    const board = [artboard([])];
    expect(await code(pack(board, {}, OLDEST_VERSION))).toBeNull();
    expect(await code(pack(board, {}, NEWEST_VERSION))).toBeNull();
    expect(await code(pack(board, {}, OLDEST_VERSION - 1))).toBe(
      'sketchVersion',
    );
    expect(await code(pack(board, {}, NEWEST_VERSION + 1))).toBe(
      'sketchVersion',
    );
    expect(await code(pack(board, { pages: [{ _ref: '../x' }] }))).toBe(
      'damaged',
    );
    expect(await code(pack(board).slice(0, -30) as Bytes)).toBe('damaged');
    const broken = pack(board);
    broken[60] ^= 1;
    expect(await code(broken)).toBe('damaged');
  });

  it('turns against the clock and mirrors after that', async () => {
    const frame = rect(100, 100, 40, 20);
    const [turned, flipped, both] = await nodes([
      box('a', frame, { rotation: 90 }),
      box('b', frame, { isFlippedHorizontal: true }),
      box('c', frame, { rotation: 90, isFlippedHorizontal: true }),
    ]);
    // The box turns around its center, which is at 120, 110.
    expect(at(turned, 0, 0)).toEqual([110, 130]);
    expect(at(turned, 40, 0)).toEqual([110, 90]);
    expect(at(flipped, 0, 0)).toEqual([140, 100]);
    expect(at(both, 0, 0)).toEqual([130, 130]);
    expect(at(both, 40, 0)).toEqual([130, 90]);
  });

  it('finds corners by where they are', async () => {
    const mixed = ['{0, 1}', '{0, 0}', '{1, 0}', '{1, 1}'];
    const [old, shared] = await nodes([
      box('a', rect(0, 0, 100, 100), {
        points: mixed.map((p, i) => corner(p, { cornerRadius: i })),
      }),
      box('b', rect(0, 0, 100, 100), {
        style: { fills: [], corners: { radii: [30] } },
      }),
    ]);
    expect((old as FigShape).geometry).toEqual({
      kind: 'rect',
      radii: [1, 2, 3, 0],
    });
    expect((shared as FigShape).geometry).toEqual({
      kind: 'rect',
      radii: [30, 30, 30, 30],
    });
  });

  it('joins and cuts shapes, also open ones', async () => {
    const part = (id: string, frame: Json, booleanOperation: number) => ({
      ...box(id, frame),
      _class: 'shapePath',
      booleanOperation,
      isClosed: false,
      points: [...BOX, '{0, 0}'].map((p) => corner(p)),
    });
    const [cut, plain] = (await nodes(
      [1, -1].map((operation) => ({
        _class: 'shapeGroup',
        do_objectID: `group${operation}`,
        name: 'Logo',
        frame: rect(0, 0, 100, 100),
        windingRule: 1,
        style: { fills: [fill(RED)] },
        layers: [
          part('a', rect(0, 0, 100, 100), -1),
          part('b', rect(0, 0, 50, 100), operation),
        ],
      })),
    )) as FigShape[];
    expect(cut.notes).toEqual([{ code: 'combined' }]);
    expect(cut.geometry).toMatchObject({ kind: 'path' });
    const { data } = (cut.geometry as { paths: { data: string }[] }).paths[0];
    // The left half is gone.
    const xs = [...data.matchAll(/[ML](\S+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...xs)).toBeCloseTo(50);
    expect(Math.max(...xs)).toBeCloseTo(100);
    expect(plain.notes).toBeUndefined();
    expect(plain.geometry).toMatchObject({ paths: [{ rule: 'evenodd' }] });
  });

  it('cuts with a mask until a layer breaks the chain', async () => {
    const frame = rect(10, 10, 50, 50);
    const found = await nodes([
      box('under', frame),
      box('mask', frame, { hasClippingMask: true, clippingMaskMode: 0 }),
      box('cut', frame),
      box('free', frame, { shouldBreakMaskChain: true }),
    ]);
    // An outline mask is drawn itself too.
    expect(found.map(({ name, type }) => [name, type])).toEqual([
      ['under', 'shape'],
      ['mask', 'shape'],
      ['mask', 'group'],
      ['free', 'shape'],
    ]);
    const [mask, cut] = childrenOf(found[2]);
    expect(mask).toMatchObject({ mask: 'vector', id: 'mask#mask' });
    expect(cut.name).toBe('cut');
    expect(at(cut, 0, 0)).toEqual([0, 0]);
  });

  it('reads text with its font, lines and shared style', async () => {
    const shared = {
      do_objectID: 'style',
      name: 'Heading',
      value: { textStyle: { encodedAttributes: {} } },
    };
    const [node] = (await nodes(
      [words('title', 'Été', { sharedStyleID: 'style' })],
      { layerTextStyles: { objects: [shared] } },
    )) as FigText[];
    expect(node).toMatchObject({ align: 'center', resize: 'height' });
    expect(node.segments).toMatchObject([
      {
        text: 'Été',
        family: 'Lora',
        weight: 700,
        italic: true,
        size: 18,
        leading: 24,
        fills: [{ color: '#ff0000' }],
        style: { id: 'style', name: 'Heading' },
      },
    ]);
  });

  it('follows changes to symbols, also inside other symbols', async () => {
    const master = (id: string, layers: Json[]) => ({
      ...artboard(layers),
      _class: 'symbolMaster',
      do_objectID: `${id}-master`,
      name: id,
      symbolID: id,
      frame: rect(0, 0, 100, 40),
    });
    const use = (id: string, symbolID: string, more: Json = {}) => ({
      _class: 'symbolInstance',
      do_objectID: id,
      name: id,
      symbolID,
      frame: rect(20, 20, 200, 40),
      overrideValues: [],
      ...more,
    });
    const { manifest } = await read(
      pack([
        artboard([
          use('card', 'outer', {
            overrideValues: [
              { overrideName: 'inner_label/none_color', value: 1 },
              { overrideName: 'inner/label_stringValue', value: 'Go' },
            ],
          }),
          use('gone', 'nowhere'),
        ]),
        master('outer', [
          use('inner', 'button', { frame: rect(0, 0, 100, 40) }),
          // Fixed to the right edge, with a fixed width.
          box('pin', rect(90, 0, 10, 10), { resizingConstraint: 63 - 1 - 2 }),
        ]),
        master('button', [words('label', 'Buy')]),
      ]),
    );
    const [{ node }] = manifest.pages;
    expect(node.notes).toContainEqual({
      code: 'symbolMissing',
      detail: 'gone',
    });
    const [card] = childrenOf(node) as FigFrame[];
    expect(card).toMatchObject({ component: { id: 'outer' }, w: 200 });
    const [inner, pin] = childrenOf(card);
    expect(at(pin, 0, 0)).toEqual([190, 0]);
    expect(pin.w).toBe(10);
    const [label] = childrenOf(inner) as FigText[];
    expect(label.segments[0].text).toBe('Go');
    expect(label.part).toBe('inner/label');
    expect(manifest.components.map(({ id }) => id).sort()).toEqual([
      'button',
      'outer',
    ]);
  });

  it('keeps color variables and frames of new versions', async () => {
    const { manifest } = await read(
      pack(
        [
          {
            ...artboard([], { _class: 'group', groupBehavior: 1 }),
            style: { fills: [fill(color(0, 0, 1, { swatchID: 'brand' }))] },
          },
        ],
        {
          sharedSwatches: {
            objects: [
              { do_objectID: 'brand', name: 'Brand', value: color(0, 0, 1) },
            ],
          },
        },
        NEWEST_VERSION,
      ),
    );
    expect(manifest.variables).toEqual([
      { id: 'brand', name: 'Brand', value: '#0000ff' },
    ]);
    expect(manifest.pages[0].node).toMatchObject({
      clip: true,
      fills: [{ variable: 'brand' }],
    });
  });

  it('stops at symbols that use themselves', async () => {
    const loop = {
      ...artboard([
        {
          _class: 'symbolInstance',
          do_objectID: 'again',
          symbolID: 'loop',
          frame: rect(0, 0, 10, 10),
        },
      ]),
      _class: 'symbolMaster',
      symbolID: 'loop',
    };
    await expect(read(pack([loop]))).rejects.toMatchObject({
      code: 'tooComplex',
    });
  });
});

// --- Writing ------------------------------------------------------------------

const base = { rotation: 0, opacity: 1, visible: true, locked: false };
const shape = (id: string, more: Json) => ({
  id,
  name: id,
  type: 'shape',
  shape: 'rect',
  x: 100,
  y: 60,
  w: 200,
  h: 80,
  ...base,
  fill: { type: 'solid', color: '#112233' },
  ...more,
});

function make(layers: Json[]) {
  const project = createDefaultProject({ name: 'Kit', locale: 'en' });
  const made = safeImportProject({
    ...project,
    artboards: [{ ...project.artboards[0], layers }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.project;
}
const parse = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer()) as Bytes;
  const files = new Map<string, Json>();
  for (const { name, data } of zipEntries(bytes))
    if (name.endsWith('.json'))
      files.set(name, JSON.parse(new TextDecoder().decode(data)));
  return { bytes, files };
};

describe('Calqo to Sketch', () => {
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', async () => ({
      width: 4,
      height: 4,
      close() {},
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const ajv = new Ajv({ strict: false, unicodeRegExp: false });
  const checks = {
    'meta.json': ajv.compile(schemas.meta),
    'user.json': ajv.compile(schemas.user),
    'document.json': ajv.compile(schemas.document),
    page: ajv.compile(schemas.page),
  };

  it('follows the public schema and puts turned layers back', async () => {
    const project = make([
      shape('turned', { rotation: 30 }),
      shape('group', {
        type: 'group',
        rotation: -40,
        children: [shape('in', { x: 5, y: 5, w: 50, h: 40, rotation: 200 })],
      }),
      shape('dashed', {
        shape: 'ellipse',
        stroke: { color: '#445566', width: 6, dash: [12, 6] },
      }),
    ]);
    const write = () =>
      writeSketchFile(project, project.artboards, 'en', signal);
    const { files, bytes } = await parse((await write()).blob);
    expect(schemas.versions).toContain(WRITTEN_VERSION);
    for (const [name, value] of files) {
      const check = checks[name as keyof typeof checks] ?? checks.page;
      check(value);
      expect(check.errors ?? [], name).toEqual([]);
    }
    // The check does notice what is wrong.
    expect(checks.page({ ...files.get('meta.json') })).toBe(false);

    const { manifest } = await read(bytes);
    const [turned, group, dashed] = childrenOf(manifest.pages[0].node);
    const angle = ({ matrix: [a, b] }: FigNode) =>
      Math.round((Math.atan2(b, a) * 180) / Math.PI);
    expect(angle(turned)).toBe(30);
    // Calqo turns around the top left corner.
    expect(at(turned, 0, 0)).toEqual([100, 60]);
    expect(angle(group)).toBe(-40);
    expect(angle(childrenOf(group)[0])).toBe(-160);
    expect((dashed as FigShape).stroke).toMatchObject({
      weight: 6,
      paints: [{ color: '#445566' }],
    });
    expect((dashed as FigShape).stroke!.dash).toHaveLength(2);

    // A second export has the same IDs.
    const again = await parse((await write()).blob);
    expect([...again.files.keys()]).toEqual([...files.keys()]);
  });

  it('stops when it is cancelled', async () => {
    const project = make([shape('a', {})]);
    await expect(
      writeSketchFile(project, project.artboards, 'en', AbortSignal.abort()),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('until someone has checked it in Sketch', () => {
  afterEach(() => {
    vi.doUnmock('@/editor/sketch/version');
    vi.resetModules();
  });

  it('is not offered, and says what to do with a file', async () => {
    vi.resetModules();
    vi.doMock('@/editor/sketch/version', () => ({ SKETCH_READY: false }));
    const { DESIGN_ACCEPT, isDesignFile } =
      await import('@/editor/interchange/accept');
    const { detectDesign } = await import('@/editor/interchange/detect');
    expect(DESIGN_ACCEPT).not.toContain('sketch');
    // A dropped file still gets an answer.
    expect(isDesignFile('logo.sketch', '')).toBe(true);
    await expect(
      detectDesign(new File([pack([artboard([])])], 'logo.sketch')),
    ).rejects.toMatchObject({ code: 'sketchFile' });
    // Also under another name.
    await expect(
      detectDesign(new File([pack([artboard([])])], 'logo.zip')),
    ).rejects.toMatchObject({ code: 'sketchFile' });
  });
});
