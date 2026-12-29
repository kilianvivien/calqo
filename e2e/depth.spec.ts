import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();
});

test('extrudes text, plays four surface effects and inserts a board snapshot', async ({
  page,
}) => {
  await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { selectionStore } = await load('lib/state/selectionStore');
    const { createTextLayer, addLayerToActiveArtboard } = await load(
      'editor/commands/projectCommands',
    );
    const [id] = Object.keys(projectStore.getState().projects);
    const layer = createTextLayer(
      projectStore.getState().projects[id],
      140,
      180,
    );
    layer.text.en = 'Depth';
    addLayerToActiveArtboard(id, layer);
    selectionStore.getState().selectOne(layer.id);
  });
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const extrude = page.getByRole('checkbox', { name: 'Extrude text' });
  await extrude.check();
  const depth = page.getByRole('slider', { name: 'Depth', exact: true });
  await depth.press('ArrowRight');
  await expect(depth).toHaveValue('9');
  const surface = page.getByRole('combobox', { name: 'Surface' });
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  if (webgl) {
    await expect(surface).toBeVisible();
    await surface.selectOption('wave');
    await expect(page.getByRole('slider', { name: 'Intensity' })).toBeVisible();
    const results = await page.evaluate(async () => {
      const load = (path: string) => import('/src/' + path + '.ts');
      const { paintPlane } = await load('editor/canvas/planePaint');
      const { compileClip } = await load('editor/animation/compiler');
      const { evaluateLayer } = await load('editor/animation/evaluator');
      const { projectStore } = await load('lib/state/projectStore');
      const { safeImportProject } = await load('lib/schema/index');
      const [id] = Object.keys(projectStore.getState().projects);
      const read = safeImportProject(
        structuredClone(projectStore.getState().projects[id]),
      );
      if (!read.ok) throw Error(read.issues.join());
      const board = read.project.artboards[0];
      const layer = board.layers[0];
      if (
        layer.textEffects.extrusion.depth !== 9 ||
        layer.space.surface !== 'wave'
      )
        throw Error('Effects lost on import');
      const { exportArtboardHtmlLayout } = await load(
        'editor/export/htmlLayoutExport',
      );
      const { html, warnings } = await exportArtboardHtmlLayout(board, 'en', {
        project: read.project,
      });
      if (
        !html.includes('data-rasterized="effects"') ||
        !warnings.some((w: { code: string }) => w.code === 'animationDowngrade')
      )
        throw Error('Missing HTML surface fallback or warning');
      const source = document.createElement('canvas');
      source.width = source.height = 96;
      const ctx = source.getContext('2d')!;
      for (let i = 0; i < 96; i += 4) {
        ctx.fillStyle = i % 8 ? '#135' : '#f97';
        ctx.fillRect(0, i, 96, 4);
      }
      const target = source.cloneNode() as HTMLCanvasElement;
      return ['wave', 'curl', 'light', 'focus'].map((kind) => {
        layer.space.surface = kind;
        const { clip } = compileClip({
          artboard: board,
          locale: 'en',
          fps: 24,
        });
        const frame = (phase: number) => {
          const { pose } = evaluateLayer(
            clip,
            layer.id,
            clip.sceneDuration * phase,
          );
          const context = target.getContext('2d')!;
          context.clearRect(0, 0, 96, 96);
          paintPlane(
            context,
            { canvas: source, width: 96, height: 96 },
            [1, 0, 0, 0, 1, 0, 0, 0, 1],
            false,
            pose.surface,
          );
          return target.toDataURL();
        };
        return frame(0.125) !== frame(0.5);
      });
    });
    expect(results).toEqual([true, true, true, true]);
  } else {
    await expect(page.getByText(/Surface effects need WebGL/)).toBeVisible();
  }
  await page.evaluate(async () => {
    const { addArtboard } = await import(
      '/src/' + 'editor/commands/projectCommands.ts'
    );
    const { projectStore } = await import(
      '/src/' + 'lib/state/projectStore.ts'
    );
    addArtboard(Object.keys(projectStore.getState().projects)[0]);
  });
  await page.getByRole('button', { name: 'Artboard settings' }).click();
  await page.getByRole('button', { name: 'Board mockup' }).click();
  await page.getByRole('button', { name: 'Insert mockup' }).click();
  await page.getByRole('tab', { name: 'Properties' }).click();
  await expect(
    page.getByRole('slider', { name: 'Tilt', exact: true }),
  ).toBeVisible();
  const result = await page.evaluate(async () => {
    const { projectStore } = await import(
      '/src/' + 'lib/state/projectStore.ts'
    );
    const { safeImportProject } = await import('/src/' + 'lib/schema/index.ts');
    const [id] = Object.keys(projectStore.getState().projects);
    const read = safeImportProject(
      structuredClone(projectStore.getState().projects[id]),
    );
    if (!read.ok) throw Error(read.issues.join());
    return read.project.artboards[1].layers[0].children.map(
      (l: { type: string }) => l.type,
    );
  });
  expect(result).toEqual(['shape', 'image']);
});

test('turns a colour cutout into two editable planes and undoes in one step', async ({
  page,
}) => {
  await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { assetStorage } = await load('lib/adapters/index');
    const { addImportedAssetLayer, applyImageBackgroundRemovalPasses } =
      await load('editor/commands/projectCommands');
    const [id] = Object.keys(projectStore.getState().projects);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 300;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#224466';
    c.fillRect(0, 0, 300, 300);
    c.fillStyle = '#ff9922';
    c.fillRect(100, 50, 100, 200);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    const asset = await assetStorage.saveAsset(id, blob, {
      name: 'portrait.png',
      mimeType: 'image/png',
      kind: 'raster',
      width: 300,
      height: 300,
    });
    addImportedAssetLayer(id, asset, 100, 100);
    const layer = projectStore.getState().projects[id].artboards[0].layers[0];
    await applyImageBackgroundRemovalPasses(id, layer.id, [
      {
        id: 'key',
        color: '#224466',
        tolerance: 5,
        softness: 0,
        mode: 'global',
      },
    ]);
  });
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByRole('button', { name: 'Add photo depth' }).click();
  const read = () =>
    page.evaluate(async () => {
      const { projectStore } = await import(
        '/src/' + 'lib/state/projectStore.ts'
      );
      const { safeImportProject } = await import(
        '/src/' + 'lib/schema/index.ts'
      );
      const [id] = Object.keys(projectStore.getState().projects);
      const project = safeImportProject(
        structuredClone(projectStore.getState().projects[id]),
      );
      if (!project.ok) throw Error(project.issues.join());
      const layer = project.project.artboards[0].layers[0];
      return (
        layer.children?.map(
          (child: { animation: { mode: string } }) => child.animation.mode,
        ) ?? layer.type
      );
    });
  await expect.poll(read).toEqual(['custom', 'custom']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe('image');
});

test('decoded MP4 and GIF follow a spring through overshoot and settling', async ({
  page,
}) => {
  const results = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/index');
    const { compileClip } = await load('editor/animation/compiler');
    const { evaluateLayer } = await load('editor/animation/evaluator');
    const { exportAnimatedVideo } = await load(
      'editor/export/animatedFrameExport',
    );
    const { exportAnimatedImage } = await load(
      'editor/export/animatedImageExport',
    );
    const project = createDefaultProject();
    project.clipSettings = { fps: 30 };
    const artboard = project.artboards[0];
    Object.assign(artboard, {
      width: 240,
      height: 128,
      timing: { duration: 1000 },
      layers: [
        {
          id: 'dot',
          name: 'dot',
          type: 'shape',
          shape: 'rect',
          x: 10,
          y: 30,
          w: 40,
          h: 60,
          rotation: 0,
          visible: true,
          opacity: 1,
          locked: false,
          fill: { type: 'solid', color: '#000000' },
          animation: {
            mode: 'custom',
            windows: [
              {
                start: 0,
                duration: 1000,
                tracks: [
                  {
                    prop: 'dx',
                    keyframes: [
                      { t: 0, value: 0 },
                      {
                        t: 1,
                        value: 110,
                        easing: { type: 'spring', bounce: 0.7 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    const { clip } = compileClip({ artboard, locale: 'en', fps: 30 });
    const options = { project, artboard, locale: 'en' };
    const gif = await exportAnimatedImage({ ...options, format: 'gif' });
    const video = await exportAnimatedVideo({
      ...options,
      codec: 'h264',
      bitrate: 1e6,
    });
    const decoder = new ImageDecoder({
      data: await gif.blob.arrayBuffer(),
      type: 'image/gif',
    });
    const { decodeFrames } = await import('/e2e/' + 'helpers/video.ts');
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 128;
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    const position = (image: CanvasImageSource) => {
      c.drawImage(image, 0, 0);
      return (
        c
          .getImageData(0, 60, 240, 1)
          .data.findIndex((v, i) => i % 4 === 0 && v < 128) / 4
      );
    };
    try {
      // The GIF is capped at 15 fps. Sample every second frame of the MP4.
      const indices = Array.from({ length: 15 }, (_, i) => 2 * i);
      const frames = await decodeFrames(video.blob, video.fps, indices);
      const samples = [];
      for (let i = 0; i < 15; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        samples.push({
          mp4: position(frames[i]),
          gif: position(image),
          preview: 10 + evaluateLayer(clip, 'dot', (i * 1000) / 15).dx,
        });
        image.close();
      }
      return samples;
    } finally {
      decoder.close();
    }
  });
  expect(Math.max(...results.map((s) => s.preview))).toBeGreaterThan(125);
  for (const sample of results) {
    expect(Math.abs(sample.preview - sample.mp4)).toBeLessThanOrEqual(1);
    expect(Math.abs(sample.preview - sample.gif)).toBeLessThanOrEqual(1);
  }
});
