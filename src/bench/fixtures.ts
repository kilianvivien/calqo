import type { CalqoArtboard, CalqoLayer, CalqoProject } from '@/lib/schema';

/**
 * Seeded benchmark documents (docs/performance/README.md). Everything is drawn
 * from numbers, so there is no third-party artwork to clear.
 *
 * Node runs this file directly to write the `.calqo` files, so keep imports
 * type-only. The output is part of the baseline: changing a fixture means
 * raising FIXTURE_VERSION and capturing the baseline again.
 */
export const FIXTURE_VERSION = 1;

export const FIXTURE_IDS = [
  'poster',
  'vectors',
  'photos',
  'animation',
  'campaign',
] as const;
export type FixtureId = (typeof FIXTURE_IDS)[number];

/** Layers the runner acts on. Both sit on top of the first artboard. */
export const DRAG_LAYER_ID = 'bench_drag';
export const TEXT_LAYER_ID = 'bench_text';

/** A generated picture: a seeded gradient where a `grain` share of the samples
 * is one step brighter. More grain compresses worse, which sets the file size. */
export interface FixturePhoto {
  id: string;
  width: number;
  height: number;
  seed: number;
  grain: number;
}

export interface Fixture {
  id: FixtureId;
  project: CalqoProject;
  photos: FixturePhoto[];
}

const ISO = '2026-12-21T00:00:00.000Z';
const COLORS = [
  '#0A2540',
  '#E8B339',
  '#D9480F',
  '#2B8A3E',
  '#5F3DC4',
  '#F1F3F5',
];
const WORDS =
  'launch market summer studio paper light river garden signal north open weekend'.split(
    ' ',
  );

/** mulberry32: small, fast and identical on every engine. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;
const between = (random: Random, min: number, max: number) =>
  Math.round(min + random() * (max - min));
const pick = <T>(random: Random, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)];
const words = (random: Random, count: number) =>
  Array.from({ length: count }, () => pick(random, WORDS)).join(' ');

const base = {
  x: 0,
  y: 0,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
};

function textLayer(
  id: string,
  box: { x: number; y: number; w: number; h: number },
  text: Record<string, string>,
  fontSize: number,
  color: string,
): CalqoLayer {
  return {
    ...base,
    ...box,
    id,
    name: id,
    type: 'text',
    text,
    style: {
      fontFamily: 'Inter',
      fontSize,
      fontWeight: 700,
      fontStyle: 'normal',
      textDecoration: 'none',
      color,
      align: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
    },
  };
}

function imageLayer(
  id: string,
  assetId: string,
  box: { x: number; y: number; w: number; h: number },
): CalqoLayer {
  return {
    ...base,
    ...box,
    id,
    name: id,
    type: 'image',
    assetId,
    fit: 'cover',
  };
}

function shapeLayer(
  id: string,
  random: Random,
  board: { width: number; height: number },
  size: [number, number],
): CalqoLayer {
  const w = between(random, ...size);
  const h = between(random, ...size);
  return {
    ...base,
    id,
    name: id,
    x: between(random, 0, board.width - w),
    y: between(random, 0, board.height - h),
    w,
    h,
    rotation: between(random, -20, 20),
    opacity: 0.8,
    type: 'shape',
    shape: pick(random, ['rect', 'ellipse'] as const),
    fill: { type: 'solid', color: pick(random, COLORS) },
  };
}

/** Closed four-anchor curve, so vector boards exercise real path drawing. */
function pathLayer(
  id: string,
  random: Random,
  board: { width: number; height: number },
): CalqoLayer {
  const size = between(random, 20, 70);
  const bend = between(random, 8, 30) / 100;
  return {
    ...base,
    id,
    name: id,
    x: between(random, 0, board.width - size),
    y: between(random, 0, board.height - size),
    w: size,
    h: size,
    type: 'shape',
    shape: 'path',
    fill: { type: 'solid', color: pick(random, COLORS) },
    stroke: { color: '#0A2540', width: 1 },
    // Anchors and handles are fractions of the layer box.
    pathSegments: [
      { x: 0.5, y: 0, inX: -bend, inY: 0, outX: bend, outY: 0 },
      { x: 1, y: 0.5, inX: 0, inY: -bend, outX: 0, outY: bend },
      { x: 0.5, y: 1, inX: bend, inY: 0, outX: -bend, outY: 0 },
      { x: 0, y: 0.5, inX: 0, inY: bend, outX: 0, outY: -bend, close: true },
    ],
  };
}

/** The layers every fixture is edited through. */
function probes(width: number, height: number, locales = ['en']): CalqoLayer[] {
  return [
    textLayer(
      TEXT_LAYER_ID,
      { x: 60, y: 60, w: width - 120, h: 100 },
      Object.fromEntries(locales.map((code) => [code, `Headline ${code}`])),
      64,
      '#0A2540',
    ),
    {
      ...base,
      id: DRAG_LAYER_ID,
      name: DRAG_LAYER_ID,
      x: Math.round(width / 2) - 80,
      y: Math.round(height / 2) - 80,
      w: 160,
      h: 160,
      type: 'shape',
      shape: 'rect',
      fill: { type: 'solid', color: '#1971C2' },
      cornerRadius: 24,
    },
  ];
}

function artboard(
  id: string,
  width: number,
  height: number,
  layers: CalqoLayer[],
): CalqoArtboard {
  return {
    id,
    name: id,
    preset: 'ig-portrait',
    width,
    height,
    background: { type: 'solid', color: '#F8F9FA' },
    layers,
  };
}

function fixture(
  id: FixtureId,
  artboards: CalqoArtboard[],
  photos: FixturePhoto[] = [],
  locales = ['en'],
): Fixture {
  return {
    id,
    photos,
    project: {
      schemaVersion: 3,
      id: `bench_${id}`,
      name: `Benchmark ${id}`,
      createdAt: ISO,
      updatedAt: ISO,
      contentLocales: locales,
      activeContentLocale: locales[0],
      palette: COLORS,
      artboards,
      assets: photos.map((photo) => ({
        id: photo.id,
        kind: 'raster',
        name: `${photo.id}.png`,
        mimeType: 'image/png',
        width: photo.width,
        height: photo.height,
        storageKey: photo.id,
        createdAt: ISO,
      })),
      glossary: [],
    },
  };
}

/** 1080 × 1350 poster with 150 layers: photos, shapes, shadows and text. */
function poster(): Fixture {
  const random = seededRandom(150);
  const board = { width: 1080, height: 1350 };
  const photos = [0, 1].map((i) => ({
    id: `poster_photo_${i}`,
    width: 1600,
    height: 1200,
    seed: 10 + i,
    grain: 0.2,
  }));
  const layers: CalqoLayer[] = photos.map((photo, i) =>
    imageLayer(photo.id, photo.id, { x: 0, y: i * 675, w: 1080, h: 675 }),
  );
  for (let i = 0; i < 96; i++) {
    const layer = shapeLayer(`shape_${i}`, random, board, [40, 260]);
    if (i % 8 === 0)
      layer.effects = {
        shadow: {
          color: '#000000',
          blur: 18,
          offsetX: 0,
          offsetY: 8,
          opacity: 0.3,
        },
      };
    layers.push(layer);
  }
  for (let i = 0; i < 50; i++)
    layers.push(
      textLayer(
        `text_${i}`,
        {
          x: between(random, 0, 700),
          y: between(random, 180, 1250),
          w: 360,
          h: 80,
        },
        { en: words(random, 4) },
        between(random, 18, 44),
        pick(random, COLORS),
      ),
    );
  layers.push(...probes(board.width, board.height));
  return fixture('poster', [artboard('board', 1080, 1350, layers)], photos);
}

/** 1,000 visible vector layers, a third of them Bézier paths. */
function vectors(): Fixture {
  const random = seededRandom(1000);
  const board = { width: 1920, height: 1920 };
  const layers = Array.from({ length: 998 }, (_, i) =>
    i % 3 === 0
      ? pathLayer(`path_${i}`, random, board)
      : shapeLayer(`shape_${i}`, random, board, [16, 90]),
  );
  layers.push(...probes(board.width, board.height));
  return fixture('vectors', [artboard('board', 1920, 1920, layers)]);
}

/** Four 24-megapixel photos with text and shapes: about 100 MB on disk. */
function photoDocument(): Fixture {
  const random = seededRandom(100);
  const board = { width: 2160, height: 2700 };
  const photos = Array.from({ length: 4 }, (_, i) => ({
    id: `photo_${i}`,
    width: 6000,
    height: 4000,
    seed: 100 + i,
    grain: 0.19,
  }));
  const layers: CalqoLayer[] = photos.map((photo, i) =>
    imageLayer(photo.id, photo.id, { x: 0, y: i * 675, w: 2160, h: 675 }),
  );
  for (let i = 0; i < 20; i++)
    layers.push(shapeLayer(`shape_${i}`, random, board, [80, 400]));
  layers.push(...probes(board.width, board.height));
  return fixture('photos', [artboard('board', 2160, 2700, layers)], photos);
}

/** Ten-second scene at 30 fps: presets plus a custom keyframed layer. */
function animation(): Fixture {
  const random = seededRandom(10);
  const board = { width: 1080, height: 1920 };
  const layers: CalqoLayer[] = Array.from({ length: 28 }, (_, i) => {
    const layer = shapeLayer(`shape_${i}`, random, board, [80, 360]);
    layer.animation =
      i % 4 === 0
        ? {
            mode: 'custom',
            windows: [
              {
                start: 0,
                duration: 10_000,
                tracks: [
                  {
                    prop: 'dx',
                    keyframes: [
                      { t: 0, value: -200 },
                      { t: 0.5, value: 200, easing: 'ease-in-out' },
                      { t: 1, value: -200, easing: 'ease-in-out' },
                    ],
                  },
                  {
                    prop: 'rotation',
                    keyframes: [
                      { t: 0, value: 0 },
                      { t: 1, value: 180, easing: 'linear' },
                    ],
                  },
                ],
              },
            ],
          }
        : {
            mode: 'preset',
            enter: {
              kind: pick(random, ['fade', 'pop', 'rise'] as const),
              duration: 800,
              delay: i * 200,
            },
            emphasis: { kind: 'float', duration: 2000, delay: 0 },
          };
    return layer;
  });
  for (let i = 0; i < 6; i++) {
    const line = textLayer(
      `line_${i}`,
      { x: 80, y: 300 + i * 220, w: 920, h: 160 },
      { en: words(random, 4) },
      64,
      '#0A2540',
    );
    line.animation = {
      mode: 'preset',
      enter: { kind: 'word-rise', duration: 1200, delay: i * 900 },
    };
    layers.push(line);
  }
  layers.push(...probes(board.width, board.height));
  const scene = artboard('board', 1080, 1920, layers);
  scene.preset = 'story';
  scene.timing = { duration: 10_000 };
  const result = fixture('animation', [scene]);
  result.project.clipSettings = { fps: 30 };
  return result;
}

/** 30 boards in four locales: 120 PNG files when fully exported. */
function campaign(): Fixture {
  const random = seededRandom(30);
  const locales = ['en', 'fr', 'es', 'de'];
  const photos = Array.from({ length: 5 }, (_, i) => ({
    id: `campaign_photo_${i}`,
    width: 1600,
    height: 1200,
    seed: 300 + i,
    grain: 0.2,
  }));
  const boards = Array.from({ length: 30 }, (_, n) => {
    const layers: CalqoLayer[] = [
      imageLayer(`b${n}_photo`, photos[n % photos.length].id, {
        x: 0,
        y: 0,
        w: 1080,
        h: 700,
      }),
    ];
    for (let i = 0; i < 6; i++)
      layers.push(
        shapeLayer(
          `b${n}_shape_${i}`,
          random,
          { width: 1080, height: 1350 },
          [60, 300],
        ),
      );
    for (let i = 0; i < 4; i++)
      layers.push(
        textLayer(
          `b${n}_text_${i}`,
          { x: 60, y: 760 + i * 130, w: 960, h: 110 },
          Object.fromEntries(
            locales.map((code) => [code, `${words(random, 6)} ${code}`]),
          ),
          42,
          '#0A2540',
        ),
      );
    if (n === 0) layers.push(...probes(1080, 1350, locales));
    return artboard(`board_${n}`, 1080, 1350, layers);
  });
  return fixture('campaign', boards, photos, locales);
}

const BUILDERS: Record<FixtureId, () => Fixture> = {
  poster,
  vectors,
  photos: photoDocument,
  animation,
  campaign,
};

export function buildFixture(id: FixtureId): Fixture {
  return BUILDERS[id]();
}
