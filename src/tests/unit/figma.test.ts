import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPackage,
  pathStart,
  weightOf,
} from '../../../plugins/figma/src/build';
import { packDesign } from '../../../plugins/figma/src/pack';
import { partOf, Reader } from '../../../plugins/figma/src/read';
import { createInstance } from '@/editor/components/components';
import {
  duplicateArtboard,
  editProject,
  undoProject,
} from '@/editor/commands/projectCommands';
import {
  PackageError,
  readPackage,
  writePackage,
} from '@/editor/figma/archive';
import {
  manifestSchema,
  type FigManifest,
  type FigNode,
} from '@/editor/figma/format';
import { hashNodes, sha256 } from '@/editor/figma/hash';
import type { Change, Choice } from '@/editor/figma/reconcile';
import { writeFigma } from '@/editor/figma/toFigma';
import {
  openDesign,
  prepareDesign,
  readPages,
  type PreparedDesign,
} from '@/editor/interchange/session';
import { flattenLayers } from '@/editor/utils/layers';
import { assetStorage } from '@/lib/adapters';
import {
  createDefaultProject,
  projectSchema,
  safeImportProject,
  type CalqoLayer,
  type CalqoProject,
  type ComponentDefinition,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { fakeFigma } from '../fixtures/fakeFigma';

/** jsdom draws nothing, so pictures are only names here. */
vi.mock('@/editor/export/rasterExport', async (original) => ({
  ...(await original<object>()),
  exportArtboardCanvas: async () => document.createElement('canvas'),
}));
vi.mock('@/editor/interchange/raster', async (original) => {
  const png = (text: string) => new Blob([text], { type: 'image/png' });
  return {
    ...(await original<object>()),
    canvasBlob: async (canvas: HTMLCanvasElement) =>
      png(`png ${canvas.width}x${canvas.height}`),
    drawToBlob: async (_: Blob, width: number, height: number) => ({
      blob: png(`png ${width}x${height}`),
      width,
      height,
    }),
    cropToInk: (canvas: HTMLCanvasElement) => ({
      canvas,
      box: { x: 0, y: 0, w: canvas.width, h: canvas.height },
    }),
  };
});

const signal = new AbortController().signal;
const measure = async () => ({ width: 400, height: 300 });
beforeEach(() => {
  // The test database does not keep what is in a blob.
  const blobs = new Map<string, Blob>();
  const saveAsset = assetStorage.saveAsset.bind(assetStorage);
  vi.spyOn(assetStorage, 'saveAsset').mockImplementation(async (...args) => {
    const ref = await saveAsset(...args);
    blobs.set(ref.id, args[1]);
    return ref;
  });
  vi.spyOn(assetStorage, 'getAssetBlob').mockImplementation(
    async (id) => blobs.get(id) ?? null,
  );
  vi.stubGlobal('createImageBitmap', async () => ({
    width: 400,
    height: 300,
    close() {},
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- A design in Calqo -------------------------------------------------------

const base = {
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
};
const textLayer = (
  id: string,
  text: Record<string, string>,
  style: object,
  rest: object = {},
) => ({
  id,
  name: id,
  type: 'text',
  x: 40,
  y: 40,
  w: 600,
  h: 120,
  ...base,
  text,
  style: {
    fontFamily: 'Inter',
    fontSize: 32,
    fontWeight: 400,
    fontStyle: 'normal',
    lineHeight: 1.4,
    letterSpacing: 0,
    color: '#222222',
    align: 'left',
    ...style,
  },
  ...rest,
});

const button = {
  id: 'cmp_button',
  name: 'Button',
  w: 240,
  h: 80,
  children: [
    {
      id: 'btn_back',
      name: 'Back',
      type: 'shape',
      shape: 'rect',
      x: 0,
      y: 0,
      w: 240,
      h: 80,
      ...base,
      cornerRadius: 40,
      fill: { type: 'solid', color: '#0055ff' },
      variables: { fill: 'var_brand' },
    },
    textLayer(
      'btn_label',
      { en: 'Buy' },
      { align: 'center', color: '#ffffff', fontWeight: 700 },
      { x: 20, y: 16, w: 200, h: 48 },
    ),
  ],
} as unknown as ComponentDefinition;

async function makeProject(): Promise<CalqoProject> {
  const project = createDefaultProject({ name: 'Launch', locale: 'en' });
  const save = (name: string) =>
    assetStorage.saveAsset(
      project.id,
      new Blob([name], { type: 'image/png' }),
      { kind: 'raster', mimeType: 'image/png', name, width: 400, height: 300 },
    );
  const [photo, logo] = [await save('photo'), await save('logo')];
  const instance = createInstance(button, { x: 40, y: 520 }, { name: 'CTA' });
  instance.component.overrides = { btn_label: { text: { en: 'Order now' } } };
  (instance.children[1] as { text: object }).text = { en: 'Order now' };
  const layers = [
    {
      id: 'card',
      name: 'Card',
      type: 'group',
      x: 100,
      y: 100,
      w: 880,
      h: 700,
      ...base,
      resizeHints: {
        horizontal: 'center',
        vertical: 'start',
        keepAspect: false,
      },
      children: [
        {
          id: 'card_photo',
          name: 'Photo',
          type: 'shape',
          shape: 'rect',
          x: 0,
          y: 0,
          w: 880,
          h: 700,
          ...base,
          cornerRadius: 24,
          fill: { type: 'image', assetId: photo.id, fit: 'cover' },
        },
        textLayer(
          'title',
          { en: 'Summer sale', fr: 'Soldes d’été' },
          { fontFamily: 'Lora', fontSize: 72, fontWeight: 700, lineHeight: 1 },
          { typographyStyleId: 'ty_title' },
        ),
        textLayer(
          'body',
          { en: 'Up to half off.', fr: 'Jusqu’à moitié prix.' },
          {},
          {
            y: 200,
            runs: { en: [{ start: 6, end: 10, fontWeight: 700 }] },
          },
        ),
        instance,
      ],
    },
    {
      id: 'logo',
      name: 'Logo',
      type: 'image',
      x: 820,
      y: 860,
      w: 200,
      h: 150,
      ...base,
      assetId: logo.id,
      fit: 'cover',
      animation: {
        mode: 'preset',
        enter: { kind: 'fade', duration: 500, delay: 0 },
      },
    },
    {
      id: 'spark',
      name: 'Spark',
      type: 'shape',
      shape: 'polygon',
      x: 100,
      y: 850,
      w: 100,
      h: 100,
      ...base,
      rotation: 30,
      points: [50, 0, 100, 100, 0, 100],
      fill: {
        type: 'linear',
        angle: 45,
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 1, color: '#0000ff80' },
        ],
      },
      stroke: { color: '#00aa00', width: 4 },
    },
  ];
  const [board] = project.artboards;
  const parsed = safeImportProject({
    ...project,
    contentLocales: ['en', 'fr'],
    assets: [photo, logo],
    components: [button],
    variables: {
      colors: [{ id: 'var_brand', name: 'Brand', value: '#0055ff' }],
      spacing: [],
    },
    typographyStyles: [
      {
        id: 'ty_title',
        name: 'Title',
        style: {
          fontFamily: 'Lora',
          fontSize: 72,
          fontWeight: 700,
          fontStyle: 'normal',
          lineHeight: 1,
          letterSpacing: 0,
        },
      },
    ],
    artboards: [{ ...board, width: 1080, height: 1080, layers }],
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed));
  projectStore.getState().upsertProject(parsed.project);
  return parsed.project;
}

// --- Both ways ---------------------------------------------------------------

const current = (id: string) => projectStore.getState().projects[id];
const layerOf = (project: CalqoProject, id: string): CalqoLayer =>
  flattenLayers(project.artboards.flatMap((board) => board.layers)).find(
    (layer) => layer.id === id,
  )!;
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function send(project: CalqoProject, locale = 'en') {
  const { blob, entries } = await writeFigma(
    project,
    project.artboards,
    locale,
    signal,
  );
  return { pack: readPackage(await bytesOf(blob)), entries };
}
type Fake = ReturnType<typeof fakeFigma>;
async function build(fake: Fake, pack: ReturnType<typeof readPackage>) {
  vi.stubGlobal('figma', fake.figma);
  return buildPackage(pack.manifest, pack.images, () => {});
}
async function save(fake: Fake, frames = fake.figma.currentPage.children!) {
  vi.stubGlobal('figma', fake.figma);
  const reader = new Reader();
  const pages: FigManifest['pages'] = [];
  for (const frame of frames.filter(({ type }) => type !== 'COMPONENT'))
    pages.push(await reader.page(frame as unknown as SceneNode));
  const images: [string, Uint8Array][] = [];
  for (const [name, load] of reader.images) images.push([name, await load()]);
  return packDesign(
    {
      format: 'calqo-figma',
      version: 1,
      from: 'figma',
      created: '2026-01-01T00:00:00Z',
      file: { id: 'file1', name: 'Brand file' },
      pages,
      components: [...reader.components.values()],
      variables: [...reader.variables.values()],
      images: {},
    },
    images,
    pages.map(() => new Uint8Array([0x89, 0x50])),
    measure,
  );
}

async function prepare(
  bytes: Uint8Array<ArrayBuffer>,
  target: Parameters<typeof prepareDesign>[1]['target'],
): Promise<PreparedDesign> {
  const source = await openDesign(
    new File([bytes], 'card.calqo-figma.zip'),
    signal,
  );
  const facts = await readPages(
    source,
    source.pages.map((_, i) => i),
    { appearance: false, scale: 1 },
    signal,
  );
  return prepareDesign(facts, {
    name: source.name,
    target,
    fonts: new Map(),
    links: new Map(),
    locale: 'en',
    signal,
  });
}
const brief = (changes: Change[] = []) =>
  changes.map(({ name, what, aspects }) => [name, what, ...aspects].join(' '));

describe('hash', () => {
  it('matches the platform', async () => {
    for (const text of [
      '',
      'abc',
      'é😀'.repeat(40),
      'x'.repeat(55),
      'y'.repeat(64),
    ]) {
      const digest = await webcrypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(text),
      );
      expect(sha256(text)).toBe(Buffer.from(digest).toString('hex'));
    }
  });

  it('keeps a move out of the look', () => {
    const node = (matrix: FigNode['matrix'], color: string): FigNode => ({
      id: 'a',
      name: 'A',
      type: 'frame',
      matrix: [1, 0, 0, 1, 0, 0],
      w: 9,
      h: 9,
      fills: [],
      children: [
        {
          id: 'b',
          name: 'B',
          type: 'shape',
          matrix,
          w: 5,
          h: 5,
          geometry: { kind: 'rect' },
          fills: [{ type: 'solid', color, opacity: 1 }],
        },
      ],
    });
    const parts = (n: FigNode) => hashNodes(n).get('b')!.split('.');
    const was = parts(node([1, 0, 0, 1, 0, 0], '#000000'));
    const moved = parts(node([1, 0, 0, 1, 3, 0], '#000000'));
    const painted = parts(node([1, 0, 0, 1, 0, 0], '#ff0000'));
    expect(was.map((h, i) => h === moved[i])).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect(was.map((h, i) => h === painted[i])).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });
});

describe('package file', () => {
  const failure = (bytes: Uint8Array<ArrayBuffer>) => {
    try {
      readPackage(bytes);
      return 'ok';
    } catch (error) {
      return error instanceof PackageError ? error.code : String(error);
    }
  };

  it('survives a round trip and refuses what does not belong', async () => {
    const { pack } = await send(await makeProject());
    const bytes = writePackage(pack);
    expect(readPackage(bytes)).toEqual(pack);
    // Nothing in it reaches an account or the web.
    expect(JSON.stringify(pack.manifest)).not.toMatch(/token|https?:/i);

    const broken = bytes.slice();
    broken[Math.floor(bytes.length / 2)] ^= 0xff;
    expect(failure(broken)).toBe('damaged');
    expect(failure(bytes.slice(0, -30))).toBe('damaged');
    const { zipBytes } = await import('@/editor/export/zip');
    const zip = (files: Record<string, string>) =>
      zipBytes(
        Object.entries(files).map(([name, text]) => ({
          name,
          data: new TextEncoder().encode(text),
        })),
      ) as Uint8Array<ArrayBuffer>;
    expect(failure(zip({ 'hello.txt': 'x' }))).toBe('other');
    expect(
      failure(
        zip({
          'manifest.json': JSON.stringify({ ...pack.manifest, version: 2 }),
        }),
      ),
    ).toBe('newer');
    expect(
      failure(zip({ 'manifest.json': JSON.stringify(pack.manifest) })),
    ).toBe('damaged');
  });
});

describe('plugin helpers', () => {
  it('finds the corner of an outline', () => {
    expect(pathStart('M10 20L30 5C30 5 40 40 12 30Z')).toEqual({ x: 10, y: 5 });
    const { y } = pathStart('M 0 0 C 0 -40 100 -40 100 0 Z');
    expect(y).toBeCloseTo(-30);
  });
  it('knows weights and instance parts', () => {
    expect(
      ['Regular', 'Semi Bold', 'ExtraBold Italic', 'Bold'].map(weightOf),
    ).toEqual([400, 600, 800, 700]);
    expect(['1:2', 'I1:2;3:4', 'I1:2;3:4;5:6'].map(partOf)).toEqual([
      undefined,
      '3:4',
      'I3:4;5:6',
    ]);
  });
});

describe('Calqo to Figma', () => {
  it('writes valid nodes', async () => {
    const { pack, entries } = await send(await makeProject());
    expect(manifestSchema.safeParse(pack.manifest).success).toBe(true);
    const [page] = pack.manifest.pages;
    const card = (page.node as { children: FigNode[] }).children[0];
    // The photo that covers the card is the frame's own fill.
    expect(card).toMatchObject({
      type: 'frame',
      radii: [24, 24, 24, 24],
      fills: [{ type: 'image', fit: 'fill' }],
      constraints: ['center', 'start'],
      link: { layer: 'card', fill: { layer: 'card_photo' } },
    });
    expect(Object.keys(page.link!.layers).sort()).toEqual(
      ['body', 'card', 'card_photo', 'logo', 'spark', 'title']
        .concat((card as { children: FigNode[] }).children[2].link!.layer!)
        .sort(),
    );
    expect(pack.manifest.components).toHaveLength(1);
    expect(pack.manifest.variables).toMatchObject([
      { name: 'Brand', value: '#0055ff', link: 'var_brand' },
    ]);
    expect(entries.map(({ outcome }) => outcome)).not.toContain('rasterized');
  });

  it('builds a page with components, variables and text styles', async () => {
    const fake = fakeFigma();
    const { pack } = await send(await makeProject());
    const report = await build(fake, pack);
    expect(report).toEqual({ frames: 1, fonts: [], plain: [] });
    expect(fake.figma.root.children).toHaveLength(2);
    expect(fake.find('Card').fills[0].type).toBe('IMAGE');
    const cta = fake.find('CTA');
    expect(cta.type).toBe('INSTANCE');
    expect(cta.children[0].characters).toBe('Order now');
    expect(fake.variables.map(({ name }) => name)).toEqual(['Brand']);
    expect(fake.styles.map(({ name }) => name)).toEqual(['Title']);
    expect(fake.find('body').runs).toHaveLength(3);

    // What is already there is used again.
    await build(fake, pack);
    expect(fake.variables).toHaveLength(1);
    expect(fake.styles).toHaveLength(1);
  });

  it('leaves nothing behind when it fails or is cancelled', async () => {
    const { pack } = await send(await makeProject());
    for (const stop of [3, 6, 9]) {
      const fake = fakeFigma();
      vi.stubGlobal('figma', fake.figma);
      let steps = 0;
      await expect(
        buildPackage(pack.manifest, pack.images, () => {
          if (++steps === stop) throw new Error('cancelled');
        }),
      ).rejects.toThrow('cancelled');
      expect(fake.figma.root.children).toHaveLength(1);
      expect(fake.all()).toHaveLength(1);
      expect([...fake.variables, ...fake.collections, ...fake.styles]).toEqual(
        [],
      );
    }
  });

  it('names fonts that are missing in Figma', async () => {
    const project = await makeProject();
    const title = layerOf(structuredClone(project), 'title');
    editProject(project.id, (draft) => {
      const [card] = draft.artboards[0].layers;
      if (card.type !== 'group' || title.type !== 'text') return;
      title.style.fontFamily = 'Pacifico';
      card.children[1] = title;
    });
    const { pack } = await send(current(project.id));
    const fake = fakeFigma();
    expect((await build(fake, pack)).fonts).toEqual(['Pacifico']);
  });
});

describe('Figma to Calqo', () => {
  it('opens a new design as editable layers', async () => {
    const fake = fakeFigma();
    await build(fake, (await send(await makeProject())).pack);
    // As if it had been drawn in Figma.
    for (const node of fake.all()) node.data.clear();
    fake.variables.forEach((entry) => entry.data.clear());
    const { bytes } = await save(fake);
    const design = await prepare(bytes, { kind: 'open' });
    const { projectId } = await design.commit();
    const project = current(projectId);
    expect(projectSchema.safeParse(project).success).toBe(true);
    const names = flattenLayers(project.artboards[0].layers).map(
      ({ name, type }) => `${name} ${type}`,
    );
    for (const name of [
      'Card group',
      'title text',
      'body text',
      'CTA group',
      'Logo image',
      'Spark shape',
    ])
      expect(names).toContain(name);
    expect(project.components).toHaveLength(1);
    expect(project.variables!.colors).toMatchObject([
      { name: 'Brand', value: '#0055ff' },
    ]);
    expect(project.typographyStyles).toMatchObject([{ name: 'Title' }]);
    expect(project.assets).toHaveLength(2);
    expect(project.artboards[0].transfer?.source).toMatch(/^file1\//);

    // Bringing the same frames again changes nothing.
    const again = await prepare(bytes, { kind: 'update', projectId });
    expect(brief(again.changes)).toEqual([]);
    await again.commit();
    expect(current(projectId).artboards).toEqual(project.artboards);
    expect(current(projectId).assets).toEqual(project.assets);
  });
});

describe('changes on both sides', () => {
  async function roundTrip() {
    const project = await makeProject();
    const fake = fakeFigma();
    await build(fake, (await send(project)).pack);
    return { project, fake, id: project.id };
  }
  const target = (projectId: string) => ({
    kind: 'update' as const,
    projectId,
  });
  const choose = (design: PreparedDesign, choice: Choice) =>
    design.choose!(
      new Map(
        design
          .changes!.filter(({ choices }) => choices)
          .map(({ key }) => [key, choice]),
      ),
    );
  const setText = (id: string, locale: string, text: string) =>
    editProject(
      id,
      (draft) => {
        const [card] = draft.artboards[0].layers;
        if (card.type === 'group' && card.children[1].type === 'text')
          card.children[1].text[locale] = text;
      },
      { undoable: true },
    );

  it('sees no change when nothing was changed', async () => {
    const { project, fake, id } = await roundTrip();
    const design = await prepare((await save(fake)).bytes, target(id));
    expect(brief(design.changes)).toEqual([]);
    await design.commit();
    expect(current(id).artboards[0].layers).toEqual(
      project.artboards[0].layers,
    );
    expect(current(id).components![0].children).toEqual(
      project.components![0].children,
    );
  });

  it('joins a translation from Calqo with a logo from Figma', async () => {
    const { project, fake, id } = await roundTrip();
    setText(id, 'fr', 'Grandes soldes');
    fake.find('Logo').fills = [
      {
        type: 'IMAGE',
        scaleMode: 'FILL',
        imageHash: fake.figma.createImage(new Uint8Array([0x89, 1, 2])).hash,
      },
    ];
    const before = current(id);
    const { bytes } = await save(fake);
    const design = await prepare(bytes, target(id));
    expect(brief(design.changes)).toEqual(['Logo changed content']);
    // Looking at it changes nothing.
    expect(current(id)).toBe(before);
    await design.commit();
    const after = current(id);
    const logo = layerOf(after, 'logo') as CalqoLayer & { assetId: string };
    expect(logo.assetId).not.toBe(
      (layerOf(project, 'logo') as typeof logo).assetId,
    );
    expect(logo.animation).toEqual(layerOf(project, 'logo').animation);
    expect(layerOf(after, 'title')).toEqual(layerOf(before, 'title'));
    expect(after.assets).toHaveLength(3);

    const again = await prepare(bytes, target(id));
    expect(brief(again.changes)).toEqual([]);
    await again.commit();
    expect(current(id).assets).toHaveLength(3);
    expect(flattenLayers(current(id).artboards[0].layers)).toHaveLength(
      flattenLayers(before.artboards[0].layers).length,
    );
    // One step back for each update that changed something.
    undoProject(id);
    undoProject(id);
    expect(current(id).artboards).toEqual(before.artboards);
  });

  it('cancels without a trace', async () => {
    const { fake, id } = await roundTrip();
    const before = current(id);
    fake.find('title').characters = 'Changed';
    const design = await prepare((await save(fake)).bytes, target(id));
    expect(brief(design.changes)).toEqual(['title changed content']);
    await design.discard();
    expect(current(id)).toBe(before);
  });

  it('asks when both changed the same thing', async () => {
    const { fake, id } = await roundTrip();
    setText(id, 'en', 'Winter sale');
    fake.find('title').characters = 'Spring sale';
    const design = await prepare((await save(fake)).bytes, target(id));
    expect(design.changes).toMatchObject([
      { name: 'title', choices: ['keep', 'replace', 'duplicate'] },
    ]);
    const texts = (prepared: PreparedDesign) =>
      flattenLayers(prepared.boards[0].layers).flatMap((layer) =>
        layer.type === 'text' && layer.name.startsWith('title')
          ? [layer.text.en]
          : [],
      );
    expect(texts(design)).toEqual(['Winter sale']);
    expect(texts(choose(design, 'replace'))).toEqual(['Spring sale']);
    expect(texts(choose(design, 'duplicate')).sort()).toEqual([
      'Spring sale',
      'Winter sale',
    ]);
    const kept = choose(design, 'replace');
    await kept.commit();
    const title = layerOf(current(id), 'title');
    expect(title.type === 'text' && title.text).toEqual({
      en: 'Spring sale',
      fr: 'Soldes d’été',
    });
  });

  it('takes over layers that were added, removed and moved', async () => {
    const { fake, id } = await roundTrip();
    fake.find('Spark').remove();
    const board = fake.find('Logo').parent;
    const dot = fake.figma.createEllipse();
    dot.name = 'Dot';
    board.appendChild(dot);
    fake.find('Logo').x = 10;
    const design = await prepare((await save(fake)).bytes, target(id));
    expect(brief(design.changes).sort()).toEqual([
      'Dot added',
      'Logo changed place',
      'Spark removed',
    ]);
    await design.commit();
    expect(current(id).artboards[0].layers.map(({ name }) => name)).toEqual([
      'Card',
      'Logo',
      'Dot',
    ]);
    expect(layerOf(current(id), 'logo').x).toBeCloseTo(10);
  });

  it('keeps the link off copies', async () => {
    const { fake, id } = await roundTrip();
    await (await prepare((await save(fake)).bytes, target(id))).commit();
    expect(current(id).artboards[0].transfer).toBeDefined();
    duplicateArtboard(id, current(id).artboards[0].id);
    expect(current(id).artboards[1].transfer).toBeUndefined();
  });
});
