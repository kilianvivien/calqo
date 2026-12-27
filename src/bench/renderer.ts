import { importProjectFile } from '@/editor/export/calqoFile';
import { compileClipCached } from '@/editor/animation/compiler';
import {
  createIdentityOverride,
  evaluateClipInto,
  evaluateFragmentsInto,
} from '@/editor/animation/evaluator';
import { createCanvasMeasurer } from '@/editor/animation/textLayout';
import type { CompiledClip, WrapperOverride } from '@/editor/animation/types';
import { applyPhotoFilter } from '@/editor/canvas/photoFilter';
import { closeProject, deleteProject } from '@/editor/commands/projectCommands';
import {
  createOffscreenScene,
  type OffscreenScene,
} from '@/editor/rendering/offscreenScene';
import { getGpu } from '@/editor/rendering/gpu/device';
import { createGpuScene, type GpuScene } from '@/editor/rendering/gpu/gpuScene';
import { drawMeshCard } from '@/editor/rendering/gpu/meshCard';
import { createPhotoAdjuster } from '@/editor/rendering/gpu/photoAdjuster';
import {
  layerHomography,
  unproject,
  type LayerTilt,
} from '@/editor/rendering/gpu/plane';
import {
  BLEND_MODES,
  type CalqoArtboard,
  type CalqoLayer,
  type ImageFilters,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { seededRandom, type FixtureId } from './fixtures';
import { summarize } from './runner';

/**
 * WebGPU prototype against Konva: same pictures, speed, memory, a lost GPU, 4K
 * photo adjustments and a tilted card. The findings and the decision are in
 * docs/spikes/gpu-renderer.md.
 */

/** Mean difference out of 255 that still counts as the same picture. */
const TOLERANCE = 0.5;
/** Lowered when WebGPU runs on the CPU, where speed says nothing. */
let frames = 60;
let software = false;
const BOARDS: FixtureId[] = ['poster', 'vectors', 'animation'];

const round = (value: number) => Math.round(value * 1000) / 1000;
const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

function pixels(scene: OffscreenScene): ImageData {
  // Copy first. Reading the scene's own canvas would move it to the CPU.
  const copy = document.createElement('canvas');
  copy.width = scene.width;
  copy.height = scene.height;
  const context = copy.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(scene.capture().source, 0, 0);
  return context.getImageData(0, 0, copy.width, copy.height);
}

/** Compares colors as they look on white, so invisible pixels do not count. */
function difference(a: ImageData, b: ImageData, inside?: (i: number) => boolean) {
  let sum = 0;
  let count = 0;
  let far = 0;
  const where = [Infinity, Infinity, 0, 0];
  for (let i = 0; i < a.data.length; i += 4) {
    if (inside && !inside(i / 4)) continue;
    const [p, q] = [a.data[i + 3], b.data[i + 3]];
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(
        (a.data[i + c] * p - b.data[i + c] * q) / 255 + (q - p),
      );
      sum += d;
      worst = Math.max(worst, d);
    }
    if (worst > 16) {
      far++;
      const x = (i / 4) % a.width;
      const y = Math.floor(i / 4 / a.width);
      where[0] = Math.min(where[0], x);
      where[1] = Math.min(where[1], y);
      where[2] = Math.max(where[2], x);
      where[3] = Math.max(where[3], y);
    }
    count++;
  }
  return {
    mean: round(sum / count / 3),
    /** Share of pixels that are off by more than 16 out of 255. */
    farPercent: round((far / count) * 100),
    /** Left, top, right and bottom of those pixels. */
    ...(far ? { where: where.join() } : {}),
  };
}

const base = { rotation: 0, opacity: 1, locked: false, visible: true };

const rect = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  more: object = {},
) =>
  ({
    ...base,
    id,
    name: id,
    type: 'shape',
    shape: 'rect',
    x,
    y,
    w,
    h,
    fill: { type: 'solid', color },
    ...more,
  }) as CalqoLayer;

const words = (id: string, text: string, x: number, y: number, more = {}) =>
  ({
    ...base,
    id,
    name: id,
    type: 'text',
    x,
    y,
    w: 420,
    h: 90,
    text: { en: text },
    style: {
      fontFamily: 'Inter',
      fontWeight: 700,
      fontSize: 48,
      fontStyle: 'normal',
      color: '#0A2540',
      textDecoration: 'none',
      align: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
    },
    ...more,
  }) as CalqoLayer;

const board = (
  id: string,
  layers: CalqoLayer[],
  width = 960,
  height = 960,
): CalqoArtboard => ({
  id,
  name: id,
  preset: 'custom',
  width,
  height,
  background: {
    type: 'linear',
    angle: 90,
    stops: [
      { offset: 0, color: '#FFF3BF' },
      { offset: 1, color: '#4263EB' },
    ],
  },
  layers,
}) as CalqoArtboard;

/** Every blend mode over a gradient and over other layers. */
const blends = () =>
  board(
    'blends',
    BLEND_MODES.flatMap((blendMode, i) => {
      const x = 20 + (i % 4) * 235;
      const y = 20 + Math.floor(i / 4) * 235;
      return [
        rect(`under_${i}`, x, y, 130, 200, '#D9480F', { opacity: 0.9 }),
        rect(`over_${i}`, x + 60, y + 40, 140, 120, '#2B8A3E', {
          blendMode,
          opacity: 0.8,
        }),
      ];
    }),
  );

/** Effects, rotation, opacity and a group, all at rest. */
const effects = () =>
  board('effects', [
    rect('shadow', 60, 60, 300, 200, '#F1F3F5', {
      cornerRadius: 30,
      effects: {
        shadow: { color: '#000000', blur: 24, offsetX: 8, offsetY: 16, opacity: 0.4 },
      },
    }),
    rect('blurred', 500, 80, 240, 180, '#E03131', { effects: { blur: 14 } }),
    rect('turned', 120, 380, 260, 140, '#5F3DC4', {
      rotation: 23,
      opacity: 0.6,
      stroke: { color: '#E8B339', width: 8 },
    }),
    words('title', 'Sharp letters 123', 460, 380),
    words('small', 'Small text stays the same', 460, 480, {
      rotation: -8,
      opacity: 0.8,
    }),
    {
      ...base,
      id: 'group',
      name: 'group',
      type: 'group',
      x: 120,
      y: 640,
      w: 600,
      h: 220,
      children: [
        rect('g1', 0, 0, 340, 200, '#1971C2'),
        words('g2', 'Inside a group', 40, 60),
      ],
    } as CalqoLayer,
  ]);

/** One override of every kind on the `effects` board. */
const MOVES: Record<string, Partial<WrapperOverride>> = {
  move: { dx: 12.5, dy: -7.25 },
  fade: { opacity: 0.45 },
  turn: { rotation: 17 },
  grow: { scaleX: 1.6, scaleY: 1.6 },
  shrink: { scaleX: 0.35, scaleY: 0.35 },
  wipe: { wipeProgress: 0.4, wipeDirection: 'left' },
  blur: { blur: 12 },
};

async function pair(artboard: CalqoArtboard, clip?: CompiledClip, locale = 'en') {
  const input = { artboard, locale, fragments: clip?.fragments };
  const konva = await createOffscreenScene(input);
  const gpu = await createGpuScene(input);
  return { konva, gpu };
}

async function pose(scene: OffscreenScene, clip: CompiledClip, tMs: number) {
  scene.applyOverrides(evaluateClipInto(clip, tMs, new Map()));
  if (clip.fragments)
    scene.applyFragmentOverrides(
      new Map(
        clip.fragments.map((fragment) => {
          const buffer: WrapperOverride[] = [];
          evaluateFragmentsInto(fragment, tMs, buffer);
          return [fragment.layerId, buffer];
        }),
      ),
    );
  await scene.render();
}

interface Match {
  mean: number;
  farPercent: number;
  where?: string;
  drawnBy: 'webgpu' | 'konva';
  failure: string | null;
}

async function compareScenes(
  konva: OffscreenScene,
  gpu: GpuScene,
): Promise<Match> {
  await konva.render();
  await gpu.render();
  return { ...difference(pixels(konva), pixels(gpu)), drawnBy: gpu.drawnBy, failure: gpu.failure };
}

/** Moves layers on every display frame, with the canvas on screen. */
async function measureFrames(
  scene: OffscreenScene,
  ids: string[],
) {
  const canvas = scene.capture().source as HTMLCanvasElement;
  const home = canvas.parentElement!;
  const holder = document.createElement('div');
  holder.style.cssText =
    'position:fixed;inset:0;z-index:9998;background:#fff;pointer-events:none';
  canvas.style.display = 'block';
  holder.append(canvas);
  document.body.append(holder);
  const intervals: number[] = [];
  const work: number[] = [];
  let last = await nextFrame();
  for (let i = 0; i < frames; i++) {
    const start = performance.now();
    const turn = Math.sin(i / 8);
    scene.applyOverrides(
      new Map(
        ids.map((id) => [
          id,
          { ...createIdentityOverride(), dx: turn * 40, rotation: turn * 5 },
        ]),
      ),
    );
    await scene.render();
    work.push(performance.now() - start);
    const now = await nextFrame();
    intervals.push(now - last);
    last = now;
  }
  home.append(canvas);
  holder.remove();
  return { frame: summarize(intervals), drawAndWait: summarize(work) };
}

async function compareFixture(
  id: FixtureId,
  file: (id: FixtureId) => Promise<File>,
) {
  const projectId = await importProjectFile(await file(id));
  try {
    const project = projectStore.getState().projects[projectId];
    const artboard = project.artboards[0];
    const locale = project.activeContentLocale;
    const { clip } = compileClipCached({
      projectId,
      artboard,
      locale,
      fps: 30,
      measurerFor: (font) => createCanvasMeasurer(font),
    });
    const { konva, gpu } = await pair(artboard, clip, locale);
    const duration = artboard.timing?.duration ?? 0;
    const matches: Record<string, Match> = {};
    for (const share of duration ? [0, 0.04, 0.1, 0.35, 0.7, 1] : [0]) {
      await pose(konva, clip, duration * share);
      await pose(gpu, clip, duration * share);
      matches[`${Math.round(duration * share)} ms`] = {
        ...difference(pixels(konva), pixels(gpu)),
        drawnBy: gpu.drawnBy,
        failure: gpu.failure,
      };
    }
    konva.resetToIdentity();
    gpu.resetToIdentity();
    const all = artboard.layers.map((layer) => layer.id);
    const result = {
      layers: all.length,
      matches,
      moveOne: {
        konva: await measureFrames(konva, all.slice(-1)),
        gpu: await measureFrames(gpu, all.slice(-1)),
      },
      moveAll: {
        konva: await measureFrames(konva, all),
        gpu: await measureFrames(gpu, all),
      },
      memoryMb: {
        // One canvas to draw on and one for clicks.
        konva: round((konva.width * konva.height * 8) / 1024 ** 2),
        gpuExtra: round(gpu.gpuBytes() / 1024 ** 2),
      },
    };
    konva.dispose();
    gpu.dispose();
    return result;
  } finally {
    await closeProject(projectId);
    await deleteProject(projectId);
  }
}

/** Break the GPU connection between two frames of one scene. */
async function loseGpu() {
  const artboard = effects();
  const { konva, gpu } = await pair(artboard);
  await gpu.render();
  const before = gpu.drawnBy;
  (await getGpu())!.device.destroy();
  const after = await compareScenes(konva, gpu);
  gpu.dispose();
  const fresh = await createGpuScene({ artboard, locale: 'en' });
  const again = await compareScenes(konva, fresh);
  konva.dispose();
  fresh.dispose();
  return { before, after, again };
}

const STACK: ImageFilters = {
  exposure: 0.4,
  temperature: 25,
  curves: { rgb: [0, 20, 55, 82, 100] },
  hsl: Array.from({ length: 8 }, (_, i) =>
    i === 3 ? { hue: 10, saturation: 30, lightness: -10 } : {},
  ),
  vignette: 30,
} as ImageFilters;

async function photoAdjustments() {
  const [width, height] = [3840, 2160];
  const random = seededRandom(7);
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const noise = random() * 24;
    image.data[i * 4] = ((i % width) / width) * 220 + noise;
    image.data[i * 4 + 1] = (i / width / height) * 220 + noise;
    image.data[i * 4 + 2] = 130 + noise;
    image.data[i * 4 + 3] = 255;
  }
  const photo = document.createElement('canvas');
  photo.width = width;
  photo.height = height;
  photo.getContext('2d')!.putImageData(image, 0, 0);

  const shown = document.createElement('canvas');
  shown.width = width;
  shown.height = height;
  const context = shown.getContext('2d')!;
  // Konva's filter path: read the cached photo, filter it, write it back.
  const konvaPath = (onCpu: boolean) => (filters: ImageFilters) => {
    context.drawImage(photo, 0, 0);
    const data = context.getImageData(0, 0, width, height);
    applyPhotoFilter(data, filters, null, onCpu);
    context.putImageData(data, 0, 0);
  };
  const drag = async (
    canvas: HTMLCanvasElement,
    render: (filters: ImageFilters) => unknown,
    count: number,
  ) => {
    canvas.style.cssText =
      'position:fixed;left:0;top:0;width:960px;z-index:9998';
    // Chrome's CPU stand-in for WebGPU crashes when its canvas is on screen.
    if (canvas === shown || !software) document.body.append(canvas);
    await nextFrame();
    const start = performance.now();
    await render(STACK);
    const first = performance.now() - start;
    const intervals: number[] = [];
    let last = await nextFrame();
    for (let i = 0; i < count; i++) {
      await render({ ...STACK, exposure: 0.4 + i / 200 });
      const now = await nextFrame();
      intervals.push(now - last);
      last = now;
    }
    canvas.remove();
    return { firstMs: round(first), drag: summarize(intervals) };
  };

  const { device } = (await getGpu())!;
  const adjuster = createPhotoAdjuster(device, photo, width, height);
  const webgpu = async (filters: ImageFilters) => {
    adjuster.render(filters);
    await device.queue.onSubmittedWorkDone();
  };
  const result = {
    cpu: await drag(shown, konvaPath(true), 5),
    webgl: await drag(shown, konvaPath(false), frames),
    webgpu: await drag(adjuster.canvas, webgpu, frames),
  };

  // The same picture from all three.
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const reader = copy.getContext('2d', { willReadFrequently: true })!;
  const full: ImageFilters = { ...STACK, sharpen: 40, clarity: 30, grain: 20 };
  const outputs = [true, false].map((onCpu) => {
    const data = new ImageData(image.data.slice(), width, height);
    applyPhotoFilter(data, full, null, onCpu);
    return data;
  });
  adjuster.render(full);
  // Through a PNG, which also works where a 2D canvas cannot copy this one.
  const png = await new Promise<Blob | null>((done) =>
    adjuster.canvas.toBlob(done),
  );
  reader.drawImage(await createImageBitmap(png!), 0, 0);
  const third = reader.getImageData(0, 0, width, height);
  adjuster.dispose();
  return {
    ...result,
    matches: {
      webglAndCpu: difference(outputs[0], outputs[1]),
      webgpuAndCpu: difference(outputs[0], third),
    },
  };
}

/** A tilted price card, three ways, against a slow and exact reference. */
async function tiltedCard() {
  const card = {
    ...base,
    id: 'card',
    name: 'card',
    type: 'group',
    x: 180,
    y: 280,
    w: 600,
    h: 400,
    children: [
      rect('paper', 0, 0, 600, 400, '#FFFFFF', { cornerRadius: 32 }),
      words('price', '€ 24.90', 48, 48),
      words('note', 'Small print that has to stay readable', 48, 200, {
        style: {
          ...(words('', '', 0, 0) as { style: object }).style,
          fontSize: 22,
          fontWeight: 400,
        },
      }),
    ],
  } as CalqoLayer;
  const artboard = board('card', [card]);
  artboard.background = { type: 'solid', color: '#4263EB' };
  const { konva, gpu } = await pair(artboard);
  const { width, height } = konva;

  const enlarged = async (detail: number) => {
    const big = structuredClone(card) as CalqoLayer & { children: CalqoLayer[] };
    big.x = big.y = 0;
    // Draw the card alone, larger, so its text is drawn and not stretched.
    const scene = await createOffscreenScene({
      artboard: {
        ...artboard,
        width: card.w * detail,
        height: card.h * detail,
        layers: [big],
      },
      locale: 'en',
      opaqueBackground: false,
    });
    const middle = { x: (card.w * (detail - 1)) / 2, y: (card.h * (detail - 1)) / 2 };
    scene.applyOverrides(
      new Map([
        [
          card.id,
          {
            ...createIdentityOverride(),
            dx: middle.x,
            dy: middle.y,
            scaleX: detail,
            scaleY: detail,
          },
        ],
      ]),
    );
    await scene.render();
    const canvas = document.createElement('canvas');
    canvas.width = scene.width;
    canvas.height = scene.height;
    canvas.getContext('2d')!.drawImage(scene.capture().source, 0, 0);
    scene.dispose();
    return canvas;
  };
  const source = await enlarged(2);
  const fine = await enlarged(4);
  const finePixels = fine
    .getContext('2d')!
    .getImageData(0, 0, fine.width, fine.height);

  const flat = createIdentityOverride();
  const poses: Record<string, LayerTilt> = {
    '20°': { tiltX: 10, tiltY: 20, depth: 0, perspective: 1200 },
    '45°': { tiltX: 0, tiltY: 45, depth: 0, perspective: 1200 },
    '80°': { tiltX: 0, tiltY: 80, depth: 0, perspective: 1200 },
    '135°': { tiltX: 0, tiltY: 135, depth: 0, perspective: 1200 },
  };
  const results: Record<string, object> = {};
  for (const [name, tilt] of Object.entries(poses)) {
    const matrix = layerHomography(card, flat, tilt);
    const truth = new ImageData(width, height);
    const inside = new Uint8Array(width * height);
    const grid = 6;
    const blue = [66, 99, 235];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const sum = [0, 0, 0];
        for (let s = 0; s < grid * grid; s++) {
          const at = unproject(
            matrix,
            x + ((s % grid) + 0.5) / grid,
            y + (Math.floor(s / grid) + 0.5) / grid,
          );
          const u = at ? Math.floor((at.x - card.x) * 4) : -1;
          const v = at ? Math.floor((at.y - card.y) * 4) : -1;
          let alpha = 0;
          let i = 0;
          if (u >= 0 && v >= 0 && u < fine.width && v < fine.height) {
            i = (v * fine.width + u) * 4;
            alpha = finePixels.data[i + 3] / 255;
            inside[y * width + x] = 1;
          }
          for (let c = 0; c < 3; c++)
            sum[c] +=
              (alpha ? finePixels.data[i + c] * alpha : 0) + blue[c] * (1 - alpha);
        }
        const o = (y * width + x) * 4;
        for (let c = 0; c < 3; c++)
          truth.data[o + c] = Math.round(sum[c] / grid / grid);
        truth.data[o + 3] = 255;
      }
    const only = (i: number) => inside[i] === 1;

    gpu.applyTilts(new Map([[card.id, tilt]]));
    await gpu.render();
    const drawn = { gpu: difference(truth, pixels(gpu), only) } as Record<
      string,
      object
    >;
    for (const cells of [8, 16, 32]) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const start = performance.now();
      context.fillStyle = '#4263EB';
      context.fillRect(0, 0, width, height);
      drawMeshCard(
        context,
        source,
        source,
        { x: card.x, y: card.y, width: card.w, height: card.h },
        matrix,
        cells,
      );
      const data = context.getImageData(0, 0, width, height);
      drawn[`mesh${cells}`] = {
        ...difference(truth, data, only),
        cpuMs: round(performance.now() - start),
      };
    }
    // The middle of the card keeps its place, whatever the angle.
    const [cx, cy] = [card.x + card.w / 2, card.y + card.h / 2];
    results[name] = {
      ...drawn,
      click: {
        middle: gpu.hitTest(cx, cy),
        // Inside the flat card, but beside the tilted one.
        beside: gpu.hitTest(card.x + 4, cy),
      },
    };
  }
  konva.dispose();
  gpu.dispose();
  return results;
}

/** Name the part that failed. GPU errors do not say where they come from. */
async function part<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    console.info(name, JSON.stringify(result));
    return result;
  } catch (error) {
    throw new Error(`${name}: ${String(error)}`, { cause: error });
  }
}

async function environment() {
  const start = await nextFrame();
  const steps: number[] = [];
  for (let last = start; steps.length < 120; ) {
    const now = await nextFrame();
    steps.push(now - last);
    last = now;
  }
  const { gpu } = navigator;
  const info = (await gpu.requestAdapter())?.info;
  const worker = new Worker(new URL('./gpuWorker.ts', import.meta.url), {
    type: 'module',
  });
  const inWorker = await Promise.race([
    new Promise<boolean>((done) => {
      worker.onmessage = ({ data }) => done(data as boolean);
      worker.onerror = () => done(false);
    }),
    new Promise<boolean>((done) => setTimeout(done, 5000, false)),
  ]);
  worker.terminate();
  return {
    userAgent: navigator.userAgent,
    adapter: [info?.vendor, info?.architecture].filter(Boolean).join(' '),
    worker: inWorker,
    canvasCopies: (await getGpu())!.canvasCopies,
    devicePixelRatio: window.devicePixelRatio,
    /** 120 on a ProMotion display when the web view may use it. */
    framesPerSecond: Math.round(1000 / summarize(steps).median),
  };
}

export async function benchmarkRenderer(
  file: (id: FixtureId) => Promise<File>,
) {
  if (!(await getGpu()))
    return { passed: false, reason: 'This browser has no usable WebGPU.' };
  const env = await environment();
  // The GPU keeps the pictures of the first frame, so letters must be ready.
  await Promise.all(
    [400, 700].map((weight) => document.fonts.load(`${weight} 48px Inter`)),
  );
  software = env.adapter.includes('swiftshader');
  frames = software ? 5 : 60;

  const rest: Record<string, Match> = {};
  const moves: typeof rest = {};
  const causes: typeof rest = {};
  for (const artboard of [blends(), effects()]) {
    const { konva, gpu } = await pair(artboard);
    rest[artboard.id] = await part(artboard.id, () => compareScenes(konva, gpu));
    if (artboard.id === 'effects')
      for (const [name, move] of Object.entries(MOVES)) {
        const overrides = new Map(
          artboard.layers.map((layer) => [
            layer.id,
            { ...createIdentityOverride(), ...move },
          ]),
        );
        konva.applyOverrides(overrides);
        gpu.applyOverrides(overrides);
        moves[name] = await part(name, () => compareScenes(konva, gpu));
        // One layer at a time, to see which kind of layer differs.
        if (name === 'fade' || name === 'turn')
          for (const { id } of artboard.layers) {
            const one = new Map(overrides);
            for (const other of one.keys())
              if (other !== id) one.set(other, createIdentityOverride());
            konva.applyOverrides(one);
            gpu.applyOverrides(one);
            causes[`${name} ${id}`] = await compareScenes(konva, gpu);
          }
      }
    konva.dispose();
    gpu.dispose();
  }

  console.info('causes', JSON.stringify(causes));
  const fixtures: Record<
    string,
    Awaited<ReturnType<typeof compareFixture>>
  > = {};
  for (const id of BOARDS)
    fixtures[id] = await part(id, () => compareFixture(id, file));
  const lost = await part('lost GPU', loseGpu);
  const photo = await part('photo', photoAdjustments);
  const card = await part('card', tiltedCard);

  const same = ({ mean }: { mean: number }) => mean <= TOLERANCE;
  // Konva stands in for a failed GPU, and always matches itself.
  const byGpu = ({ drawnBy }: Match) => drawnBy === 'webgpu';
  return {
    /** Still boards match, and a lost GPU costs no frame. Speed, memory and
     * moving layers are judged by a person. */
    passed:
      Object.values(rest).every(same) &&
      [
        ...Object.values(rest),
        ...Object.values(moves),
        ...Object.values(fixtures).flatMap(({ matches }) =>
          Object.values(matches),
        ),
        lost.again,
      ].every(byGpu) &&
      same(lost.after) &&
      lost.after.drawnBy === 'konva' &&
      same(lost.again) &&
      same(photo.matches.webgpuAndCpu),
    environment: env,
    rest,
    moves,
    causes,
    fixtures,
    lost,
    photo,
    card,
  };
}
