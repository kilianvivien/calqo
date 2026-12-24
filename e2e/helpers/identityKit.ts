import { expect, type Page } from '@playwright/test';

/** Roadmap 1.3, phase 10: the design that every new exchange format has to
 * carry both ways. A compound logo, a clipping path, live text and gradients. */
export type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const dialog = (page: Page) => page.getByRole('dialog');

export const run = (page: Page, name: string) =>
  page.evaluate(async (command) => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { invokeAppCommand } = await load('/src/app/commands/appCommands.ts');
    await invokeAppCommand(command);
  }, name);

export async function openKit(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('calqo-welcome-seen', '1');
    localStorage.setItem('calqo-language', 'en');
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { createDefaultProject, safeImportProject } = await load(
      '/src/lib/schema/index.ts',
    );
    const { assetStorage } = await load('/src/lib/adapters/index.ts');
    const { adoptProject } = await load(
      '/src/editor/commands/projectCommands.ts',
    );
    const { createInstance } = await load(
      '/src/editor/components/components.ts',
    );
    const project = createDefaultProject({ name: 'Identity', locale: 'fr' });
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 400;
    const context = canvas.getContext('2d')!;
    ['#264653', '#2a9d8f', '#e9c46a', '#e76f51'].forEach((color, i) => {
      context.fillStyle = color;
      context.fillRect(150 * i, 0, 150, 200 + 60 * i);
    });
    const blob = await new Promise<Blob>((done) =>
      canvas.toBlob((made) => done(made!)),
    );
    const photo = await assetStorage.saveAsset(project.id, blob, {
      kind: 'raster',
      mimeType: 'image/png',
      name: 'photo',
      width: 600,
      height: 400,
    });
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    const shape = (id: string, kind: string, box: number[], more: Any) => ({
      id,
      name: id,
      type: 'shape',
      shape: kind,
      ...base,
      x: box[0],
      y: box[1],
      w: box[2],
      h: box[3],
      ...more,
    });
    const text = (
      id: string,
      box: number[],
      words: string,
      style: Any,
      more = {},
    ) => ({
      id,
      name: id,
      type: 'text',
      ...base,
      x: box[0],
      y: box[1],
      w: box[2],
      h: box[3],
      text: { fr: words },
      style: {
        fontFamily: 'Inter',
        fontSize: 40,
        fontWeight: 400,
        fontStyle: 'normal',
        lineHeight: 1.3,
        letterSpacing: 0,
        color: '#1d3557',
        align: 'left',
        ...style,
      },
      ...more,
    });
    const box = (x: number, y: number, w: number, h: number) => [
      { x, y, move: true },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h, close: true },
    ];
    /** Paths are kept as parts of their box, which is 300 wide here. */
    const unit = (node: Any) =>
      Object.fromEntries(
        Object.entries(node).map(([key, value]) => [
          key,
          typeof value === 'number' ? value / 300 : value,
        ]),
      );
    const stops = (...colors: string[]) =>
      colors.map((color, i) => ({ offset: i / (colors.length - 1), color }));
    const button = {
      id: 'cmp_button',
      name: 'Button',
      w: 280,
      h: 88,
      children: [
        shape('btn_back', 'rect', [0, 0, 280, 88], {
          cornerRadius: 44,
          fill: { type: 'solid', color: '#e63946' },
          variables: { fill: 'var_brand' },
        }),
        text('btn_label', [20, 20, 240, 48], 'Bonjour', {
          align: 'center',
          color: '#ffffff',
          fontWeight: 700,
          fontSize: 32,
        }),
      ],
    };
    const first = createInstance(button, { x: 80, y: 920 }, { name: 'First' });
    const second = createInstance(
      button,
      { x: 400, y: 920 },
      { name: 'Second' },
    );
    second.component.overrides = { btn_label: { text: { fr: 'Découvrir' } } };
    second.children[1].text = { fr: 'Découvrir' };
    const made = safeImportProject({
      ...project,
      contentLocales: ['fr'],
      assets: [photo],
      components: [button],
      variables: {
        colors: [{ id: 'var_brand', name: 'Brand', value: '#e63946' }],
        spacing: [],
      },
      artboards: [
        {
          ...project.artboards[0],
          name: 'Kit',
          width: 1080,
          height: 1080,
          background: { type: 'solid', color: '#f1faee' },
          layers: [
            shape('Logo', 'path', [80, 80, 300, 300], {
              // A ring of two squares, and a dot in the middle of the hole.
              pathSegments: [
                ...box(0, 0, 300, 300),
                ...box(60, 60, 180, 180),
                {
                  x: 150,
                  y: 110,
                  move: true,
                  inX: -22,
                  inY: 0,
                  outX: 22,
                  outY: 0,
                },
                { x: 190, y: 150, inX: 0, inY: -22, outX: 0, outY: 22 },
                { x: 150, y: 190, inX: 22, inY: 0, outX: -22, outY: 0 },
                {
                  x: 110,
                  y: 150,
                  inX: 0,
                  inY: 22,
                  outX: 0,
                  outY: -22,
                  close: true,
                },
              ].map(unit),
              fillRule: 'evenodd',
              fill: {
                type: 'linear',
                angle: 45,
                stops: stops('#e63946', '#457b9d'),
              },
            }),
            shape('Cut', 'polygon', [460, 80, 540, 300], {
              points: [270, 0, 540, 150, 270, 300, 0, 150],
              fill: { type: 'solid', color: '#000000' },
            }),
            shape('Photo', 'rect', [440, 60, 580, 340], {
              fill: { type: 'image', assetId: photo.id, fit: 'cover' },
              layerMask: { kind: 'clip', sourceId: 'Cut' },
            }),
            text('Title', [80, 430, 920, 130], 'Été à la mer', {
              fontFamily: 'Lora',
              fontSize: 96,
              fontWeight: 700,
              lineHeight: 1.2,
            }),
            text(
              'Body',
              [80, 580, 920, 120],
              'Une identité claire, en deux langues.',
              {},
              {
                runs: {
                  fr: [
                    { start: 4, end: 12, fontWeight: 700, color: '#e63946' },
                  ],
                },
              },
            ),
            shape('Sun', 'ellipse', [80, 700, 180, 180], {
              fill: { type: 'radial', stops: stops('#ffd166', '#ef476f') },
            }),
            shape('Badge', 'rect', [340, 730, 260, 120], {
              rotation: 15,
              opacity: 0.8,
              cornerRadius: 24,
              fill: { type: 'solid', color: '#a8dadc' },
              stroke: { color: '#1d3557', width: 8 },
            }),
            shape('Shade', 'rect', [700, 720, 280, 130], {
              fill: { type: 'solid', color: '#ffffff' },
              effects: {
                shadow: {
                  color: '#000000',
                  blur: 24,
                  offsetX: 0,
                  offsetY: 12,
                  opacity: 0.3,
                },
              },
            }),
            first,
            second,
          ],
        },
      ],
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    await adoptProject(made.project);
  });
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
}

/** The first artboard of the open project, with its layers in one list. */
export const board = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Any> =>
      import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { exportArtboardRaster } = await load(
      '/src/editor/export/rasterExport.ts',
    );
    const id = workspaceStore.getState().activeProjectId;
    const project = projectStore.getState().projects[id] as Any;
    const all = (layers: Any[]): Any[] =>
      layers.flatMap((layer) => [layer, ...all(layer.children ?? [])]);
    const [artboard] = project.artboards;
    const blob: Blob = await exportArtboardRaster({
      artboard,
      locale: project.contentLocales[0],
      format: 'png',
      pixelRatio: 0.5,
    });
    const url = await new Promise<string>((done) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result as string);
      reader.readAsDataURL(blob);
    });
    return { project, layers: all(artboard.layers), picture: url };
  });

/** How far two pictures are apart, from 0 to 255. */
export const apart = (page: Page, pictures: [string, string]) =>
  page.evaluate(async (urls) => {
    const pixels = async (url: string) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 540;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 540, 540);
      context.drawImage(image, 0, 0, 540, 540);
      return context.getImageData(0, 0, 540, 540).data;
    };
    const [a, b] = [await pixels(urls[0]), await pixels(urls[1])];
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
  }, pictures);
