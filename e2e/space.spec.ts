import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.4, slice 5: a price card that flips, a tilted photo stack and a
 * camera that goes through three depths look the same in the frames of an MP4 and
 * on a web page. Boards turn over in a GIF. A tilted layer is clicked where
 * it is seen.
 */

async function open(page: Page, language = 'en') {
  await page.addInitScript(
    (lng) => localStorage.setItem('calqo-language', lng),
    language,
  );
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square|Carré Instagram/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();
}

/** Mean and largest-area difference of two pictures, blind to thin edges. */
const compare = (page: Page, a: string, b: string) =>
  page.evaluate(
    async ([one, two]) => {
      const read = async (url: string) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        // Small pixels average the edges, which two renderers smooth differently.
        canvas.width = 150;
        canvas.height = 150;
        const context = canvas.getContext('2d')!;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, 150, 150);
        return context.getImageData(0, 0, 150, 150).data;
      };
      const [x, y] = await Promise.all([read(one), read(two)]);
      let sum = 0;
      let off = 0;
      for (let i = 0; i < x.length; i += 4) {
        const d = Math.max(
          ...[0, 1, 2].map((c) => Math.abs(x[i + c] - y[i + c])),
        );
        sum += d;
        if (d > 70) off++;
      }
      return { mean: sum / (x.length / 4), off };
    },
    [a, b],
  );

test('looks the same in video and HTML, in English and French', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page);
  // Start, 45°, edge-on, 135°, the back, and the end of the loop.
  const times = [0, 250, 480, 750, 1000, 1975];
  const made = await page.evaluate(async (moments) => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject, safeImportProject } = await load('lib/schema/index');
    const { exportAnimatedVideo } = await load('editor/export/animatedFrameExport');
    const { exportArtboardHtmlLayout } = await load('editor/export/htmlLayoutExport');
    const base = { rotation: 0, opacity: 1, visible: true, locked: false };
    const rect = (id: string, x: number, y: number, w: number, h: number, color: string, more = {}) => ({
      ...base, id, name: id, type: 'shape', shape: 'rect', x, y, w, h,
      fill: { type: 'solid', color }, ...more,
    });
    const text = (id: string, en: string, fr: string, more = {}) => ({
      ...base, id, name: id, type: 'text', x: 10, y: 100, w: 180, h: 60,
      text: { en, fr },
      style: { fontFamily: 'Arial', fontSize: 40, fontWeight: 700, color: '#ffffff', align: 'center', lineHeight: 1.2, letterSpacing: 0 },
      ...more,
    });
    const track = (prop: string, from: number, to: number) => ({
      prop,
      keyframes: [
        { t: 0, value: from, easing: 'linear' },
        { t: 1, value: to, easing: 'linear' },
      ],
    });
    const pose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };
    const project = createDefaultProject({ name: 'Space' });
    project.contentLocales = ['en', 'fr'];
    project.clipSettings = { fps: 24 };
    Object.assign(project.artboards[0], {
      width: 600,
      height: 600,
      background: { type: 'solid', color: '#ffffff' },
      timing: { duration: 2000 },
      camera: { from: pose, to: { ...pose, x: 30, z: 160, tiltY: 12 }, easing: 'linear', back: true },
      layers: [
        rect('sky', 0, 0, 600, 600, '#fbe9d7', { animation: { mode: 'preset', distance: -400 } }),
        rect('photo-1', 330, 80, 180, 220, '#22aa66', { space: { tiltX: 10, tiltY: -35 } }),
        rect('photo-2', 360, 260, 180, 220, '#aa2266', { rotation: 12, space: { tiltY: 40, pivotX: 0 } }),
        rect('near', 40, 460, 260, 70, '#223344', { animation: { mode: 'preset', distance: 200 } }),
        {
          ...base, id: 'price', name: 'price', type: 'group', x: 60, y: 90, w: 200, h: 280,
          animation: { mode: 'preset', paint: [track('tiltY', 0, 360)] },
          children: [
            rect('back', 0, 0, 200, 280, '#2255ff', { back: true }),
            text('price-text', '9 €', '9 €', { back: true }),
            rect('front', 0, 0, 200, 280, '#ff7744'),
            text('front-text', 'Sale', 'Promo'),
          ],
        },
      ],
    });
    const read = safeImportProject(JSON.parse(JSON.stringify(project)));
    if (!read.ok) throw new Error(read.issues.join());
    const board = read.project.artboards[0];
    const out: { locale: string; html: string; frames: string[]; decoded: string[] }[] = [];
    for (const locale of ['en', 'fr']) {
      // Keep the lossless reference for HTML and check the actual H.264 file too.
      const { videoExport } = await load('lib/adapters/index');
      const frames: string[] = [];
      const wanted = new Set(moments.map((ms: number) => Math.round((ms / 1000) * 24)));
      let canvas: HTMLCanvasElement;
      let index = 0;
      const video = await exportAnimatedVideo({
        project: read.project,
        artboard: board,
        locale,
        codec: 'h264',
        bitrate: 1e6,
        adapter: {
          begin: async (options: { canvas: HTMLCanvasElement }) => {
            canvas = options.canvas;
            const session = await videoExport.begin(options);
            return {
              addFrame: async (time: number, duration: number) => {
                if (wanted.has(index++)) frames.push(canvas.toDataURL());
                await session.addFrame(time, duration);
              },
              finalize: () => session.finalize(),
              cancel: () => session.cancel(),
            };
          },
        },
      });
      const { decodeFrames } = await import('/e2e/' + 'helpers/video.ts');
      const samples: HTMLCanvasElement[] = await decodeFrames(video.blob, video.fps, [...wanted]);
      const decoded = samples.map(frame => frame.toDataURL());
      const { html } = await exportArtboardHtmlLayout(board, locale, {
        project: read.project,
      });
      out.push({ locale, html, frames, decoded });
    }
    return out;
  }, times);

  for (const { html, frames, decoded, locale } of made) {
    const web = await page.context().newPage();
    await web.setViewportSize({ width: 600, height: 600 });
    await web.setContent(html);
    await expect(web.getByText(locale === 'en' ? 'Sale' : 'Promo')).toHaveCount(1);
    const seek = (time: number) =>
      web.evaluate(async (now) => {
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = now;
        }
        await Promise.all(document.getAnimations().map((own) => own.ready));
        for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      }, time);
    // Chromium can still paint the running animation right after the first pause.
    await seek(500);
    for (const [i, ms] of times.entries()) {
      const mp4 = await compare(page, frames[i], decoded[i]);
      expect(mp4.mean, `MP4 ${locale} at ${ms} ms`).toBeLessThan(5);
      expect(mp4.off, `MP4 ${locale} at ${ms} ms`).toBeLessThan(120);
      // Frames are whole numbers, so ask for the time of the frame.
      const at = (Math.round((ms / 1000) * 24) / 24) * 1000;
      await seek(at);
      const shot = await web.locator('.calqo-artboard').screenshot();
      const { mean, off } = await compare(
        page,
        frames[i],
        'data:image/png;base64,' + shot.toString('base64'),
      );
      expect(mean, `${locale} at ${ms} ms`).toBeLessThan(1);
      expect(off, `${locale} at ${ms} ms`).toBeLessThan(120);
    }
    // With less motion the page shows the design.
    await web.emulateMedia({ reducedMotion: 'reduce' });
    expect(await web.evaluate(() => document.getAnimations().length)).toBe(0);
    await web.close();
  }
});

test('turns boards over in a GIF', async ({ page }) => {
  await open(page);
  const colors = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { createDefaultProject } = await load('lib/schema/index');
    const { exportAnimatedSceneImage } = await load('editor/export/animatedImageExport');
    const project = createDefaultProject({ name: 'Cube' });
    const [first] = project.artboards;
    const board = (id: string, color: string) => ({
      ...first, id, width: 200, height: 200, layers: [],
      background: { type: 'solid', color }, timing: { duration: 400 },
    });
    project.artboards = [board('a', '#ff0000'), board('b', '#0000ff')];
    const out: Record<string, number[][]> = {};
    for (const transition of ['flip', 'cube', 'stack']) {
      project.clipSettings = {
        fps: 24,
        scenes: [{ artboardId: 'a' }, { artboardId: 'b', transition, transitionDurationMs: 600 }],
      };
      const { blob } = await exportAnimatedSceneImage({ project, locale: 'en' });
      const decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type: 'image/gif' });
      await decoder.tracks.ready;
      const canvas = new OffscreenCanvas(200, 200);
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const count = decoder.tracks.selectedTrack!.frameCount;
      const seen: number[][] = [];
      for (let frameIndex = 0; frameIndex < count; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex });
        context.drawImage(image, 0, 0, 200, 200);
        const { data } = context.getImageData(0, 0, 200, 200);
        let red = 0;
        let blue = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 150 && data[i + 2] < 90) red++;
          if (data[i + 2] > 150 && data[i] < 90) blue++;
        }
        seen.push([red / 40_000, blue / 40_000]);
      }
      out[transition] = seen;
    }
    return out;
  });
  for (const [kind, frames] of Object.entries(colors)) {
    expect(frames[0][0], kind).toBeGreaterThan(0.98);
    expect(frames.at(-1)![1], kind).toBeGreaterThan(0.98);
    const together = frames.some(([red, blue]) => red > 0.1 && blue > 0.1);
    // A flip shows one side at a time.
    expect(together, kind).toBe(kind !== 'flip');
  }
});

test('makes a card, tilts it and clicks it where it is seen', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { selectionStore } = await load('lib/state/selectionStore');
    const [id] = Object.keys(projectStore.getState().projects);
    const project = JSON.parse(JSON.stringify(projectStore.getState().projects[id]));
    const rect = (name: string, color: string) => ({
      id: name, name, type: 'shape', shape: 'rect', x: 240, y: 240, w: 600, h: 600,
      rotation: 0, opacity: 1, visible: true, locked: false,
      fill: { type: 'solid', color },
    });
    project.artboards[0].layers = [rect('blue', '#2255ff'), rect('orange', '#ff7744')];
    projectStore.setState({ projects: { [id]: project } });
    selectionStore.getState().setSelection(['blue', 'orange']);
  });
  await page.getByRole('button', { name: 'Make a card' }).click();
  const pad = page.getByRole('slider', { name: 'Tilt', exact: true });
  await pad.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect(pad).toHaveAttribute('aria-valuetext', 'Turned 60°, leaning 0°');

  // The handle on the canvas follows two fingers, and one gesture is one undo.
  const handle = page.getByRole('button', { name: 'Tilt the layer' });
  await handle.hover();
  await page.mouse.wheel(-40, 0);
  await expect(pad).toHaveAttribute('aria-valuetext', 'Turned 70°, leaning 0°');
  await page.waitForTimeout(350);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(pad).toHaveAttribute('aria-valuetext', 'Turned 60°, leaning 0°');

  const selected = () =>
    page.evaluate(async () => {
      const { selectionStore } = await import(
        '/src/' + 'lib/state/selectionStore.ts'
      );
      return selectionStore.getState().selectedLayerIds.length;
    });
  /** A point of the board on the screen. */
  const at = (x: number, y: number) =>
    page.evaluate(
      async ([bx, by]) => {
        const { useUiStore } = await import('/src/' + 'lib/state/uiStore.ts');
        const { zoom, pan } = useUiStore.getState();
        const box = document
          .querySelector('.konvajs-content')!
          .getBoundingClientRect();
        return {
          x: box.x + (box.width - 1080 * zoom) / 2 + (pan?.x ?? 0) + bx * zoom,
          y: box.y + (box.height - 1080 * zoom) / 2 + (pan?.y ?? 0) + by * zoom,
        };
      },
      [x, y] as const,
    );
  const click = async (x: number, y: number) => {
    const point = await at(x, y);
    await page.mouse.click(point.x, point.y);
  };
  await click(100, 100);
  expect(await selected()).toBe(0);
  // Inside the flat box, but the card has turned away from there.
  await click(290, 540);
  expect(await selected()).toBe(0);
  await click(420, 300);
  expect(await selected()).toBe(1);
  await page.getByRole('button', { name: 'Turn over' }).click();
  await expect(pad).toHaveAttribute('aria-valuetext', 'Turned -120°, leaning 0°');
  await page.getByRole('button', { name: 'Lay flat' }).click();
  await expect(handle).toBeHidden();
});

test('moves the camera in French', async ({ page }) => {
  await open(page, 'fr');
  await page.getByRole('radio', { name: 'Animation', exact: true }).click();
  await page.getByRole('button', { name: /^Caméra/ }).click();
  await page.getByRole('radio', { name: 'Orbite' }).click();
  await expect(page.getByRole('radio', { name: 'Orbite' })).toBeChecked();
  const camera = () =>
    page.evaluate(async () => {
      const { projectStore } = await import('/src/' + 'lib/state/projectStore.ts');
      const [project] = Object.values(projectStore.getState().projects) as {
        artboards: { camera?: unknown }[];
      }[];
      return project.artboards[0].camera;
    });
  expect(await camera()).toMatchObject({ from: { tiltY: -14 }, to: { tiltY: 14 } });
  await page.getByRole('radio', { name: 'Fixe' }).click();
  expect(await camera()).toBeUndefined();
});
