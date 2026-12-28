import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoArtboard,
  type CalqoLayer,
  type LayerAnimation,
} from '@/lib/schema';
import {
  createShapeLayer,
  createTextLayer,
} from '@/editor/commands/projectCommands';
import { createChartLayer } from '@/editor/charts/chartData';
import { validatePresetAnimation } from '@/editor/animation/validate';
import { compileClip } from '@/editor/animation/compiler';
import { evaluateLayer } from '@/editor/animation/evaluator';
import { planFormatMotion } from '@/editor/animation/formatMotion';
import { loopFadeAt, planLoop } from '@/editor/animation/loopMotion';
import { matchBoard, matchLayers } from '@/editor/animation/matchMove';
import { resolveSequence } from '@/editor/animation/sceneSequence';
import { wrapperAttrs } from '@/editor/animation/wrapperNode';
import {
  closeLoop,
  copyMotionToBoards,
  setLoopFade,
} from '@/editor/commands/loopCommands';
import { resizeCopy } from '@/editor/resize/magicResize';
import { ARTBOARD_PRESETS } from '@/lib/schema/presets';
import { projectStore } from '@/lib/state/projectStore';

const project = createDefaultProject();
const board = (id: string, layers: CalqoLayer[], more = {}): CalqoArtboard => ({
  ...project.artboards[0],
  id,
  width: 1000,
  height: 1000,
  background: { type: 'solid', color: '#ffffff' },
  timing: { duration: 2000 },
  layers,
  ...more,
});
const rect = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  more = {},
) =>
  ({
    ...createShapeLayer('rect', x, y, w, h),
    id,
    name: id,
    cornerRadius: 0,
    fill: { type: 'solid', color: '#ff0000' },
    ...more,
  }) as CalqoLayer;
const words = (id: string, text: string, more = {}) =>
  ({
    ...createTextLayer(project, 0, 0),
    id,
    name: id,
    text: { en: text },
    ...more,
  }) as CalqoLayer;

const stateAt = (scene: CalqoArtboard, id: string, tMs: number) => {
  const { clip } = compileClip({
    projectId: 'p',
    artboard: scene,
    locale: 'en',
    fps: 30,
  });
  return evaluateLayer(clip, id, tMs);
};

/** Where the corners of a layer are drawn. */
function corners(scene: CalqoArtboard, id: string, tMs: number) {
  const layer = scene.layers.find((own) => own.id === id)!;
  const at = wrapperAttrs(stateAt(scene, id, tMs), layer);
  const turn = (x: number, y: number, degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return [
      x * Math.cos(a) - y * Math.sin(a),
      x * Math.sin(a) + y * Math.cos(a),
    ];
  };
  return [
    [0, 0],
    [layer.w, 0],
    [layer.w, layer.h],
  ].map(([px, py]) => {
    const [ix, iy] = turn(px, py, layer.rotation);
    const [x, y] = turn(
      (layer.x + ix - at.offsetX) * at.scaleX,
      (layer.y + iy - at.offsetY) * at.scaleY,
      at.rotation,
    );
    return [at.x + x, at.y + y].map((v) => Math.round(v * 10) / 10);
  });
}

describe('match move', () => {
  it('pairs layers by link, then content, then name', () => {
    const from = [
      words('Title', 'Sale'),
      rect('Box', 0, 0, 10, 10),
      rect('Link', 0, 0, 5, 5, { resizeLink: 'x' }),
    ];
    const to = [
      rect('Other', 0, 0, 5, 5, { resizeLink: 'x' }),
      words('Heading', 'Sale'),
      rect('Box', 9, 9, 10, 10),
    ];
    expect(matchLayers(from, to).map((p) => [p.from.name, p.to.name])).toEqual([
      ['Link', 'Other'],
      ['Title', 'Heading'],
      ['Box', 'Box'],
    ]);
  });

  it('does not guess between copies when the numbers differ', () => {
    const dot = (x: number) => ({ ...rect('Dot', x, 0, 9, 9), id: `d${x}` });
    expect(matchLayers([dot(1), dot(2)], [dot(3)])).toEqual([]);
    expect(matchLayers([dot(1), dot(2)], [dot(3), dot(4)])).toHaveLength(2);
  });

  it('goes from the exact place of the first board to that of the second', () => {
    const a = board('a', [rect('Box', 100, 100, 200, 100, { rotation: 30 })]);
    const b = board('b', [
      { ...rect('Box', 600, 500, 400, 200, { rotation: 0 }), id: 'box-b' },
    ]);
    const move = matchBoard(a, b, 600, 'en')!;
    expect(move.layers).toHaveLength(1);
    expect(corners(move, 'b-box-b', 0)).toEqual(corners(a, 'Box', 2000));
    expect(corners(move, 'b-box-b', 600)).toEqual(corners(b, 'box-b', 0));
  });

  it('starts from where the motion of the first board ends', () => {
    const slide: LayerAnimation = {
      mode: 'custom',
      windows: [
        {
          start: 0,
          duration: 2000,
          tracks: [
            {
              prop: 'dx',
              keyframes: [
                { t: 0, value: 0 },
                { t: 1, value: 250 },
              ],
            },
            {
              prop: 'scaleX',
              keyframes: [
                { t: 0, value: 1 },
                { t: 1, value: 0.5 },
              ],
            },
            {
              prop: 'scaleY',
              keyframes: [
                { t: 0, value: 1 },
                { t: 1, value: 0.5 },
              ],
            },
          ],
        },
      ],
    };
    const a = board('a', [
      rect('Box', 100, 100, 200, 100, { animation: slide }),
    ]);
    const b = board('b', [rect('Box', 0, 0, 200, 100)]);
    const move = matchBoard(a, b, 600, 'en')!;
    expect(corners(move, 'b-Box', 0)).toEqual(corners(a, 'Box', 2000));
  });

  it('changes color on the way, crossfades looks, and fades the rest', () => {
    const a = board('a', [
      rect('Box', 0, 0, 100, 100),
      words('Title', 'Sale'),
      rect('Gone', 5, 5, 5, 5),
    ]);
    const b = board(
      'b',
      [
        rect('Box', 300, 0, 100, 100, {
          fill: { type: 'solid', color: '#0000ff' },
        }),
        words('Title', 'Now open'),
        rect('New', 5, 5, 5, 5),
      ],
      { background: { type: 'solid', color: '#000000' } },
    );
    const move = matchBoard(a, b, 600, 'en')!;
    expect(move.layers.map((layer) => layer.id)).toEqual([
      'match-background',
      'b-Box',
      'a-Title',
      'b-Title',
      'b-New',
      'a-Gone',
    ]);
    expect(move.layers[1].animation?.paint?.[0]).toMatchObject({
      prop: 'color',
      keyframes: [{ value: '#ff0000' }, { value: '#0000ff' }],
    });
    expect(stateAt(move, 'a-Gone', 0).opacity).toBe(1);
    expect(stateAt(move, 'a-Gone', 600).opacity).toBe(0);
    expect(stateAt(move, 'b-New', 0).opacity).toBe(0);
    expect(stateAt(move, 'b-New', 600).opacity).toBe(1);
    // It is a board like any other.
    expect(
      safeImportProject(
        JSON.parse(JSON.stringify({ ...project, artboards: [move] })),
      ).ok,
    ).toBe(true);
  });

  it('keeps shared layers on screen, and falls back when the camera moved', () => {
    const exit: LayerAnimation = {
      mode: 'preset',
      enter: { kind: 'fade', duration: 300, delay: 0 },
      exit: { kind: 'fade', duration: 300, delay: 0 },
    };
    const a = board('a', [rect('Box', 0, 0, 100, 100, { animation: exit })]);
    const b = board('b', [rect('Box', 0, 0, 100, 100, { animation: exit })]);
    const sequence = resolveSequence({
      ...project,
      artboards: [a, b],
      clipSettings: {
        fps: 30,
        scenes: [
          { artboardId: 'a' },
          { artboardId: 'b', transition: 'match', transitionDurationMs: 500 },
        ],
      },
    })!;
    expect(sequence.scenes[0].artboard.layers[0].animation).toEqual({
      mode: 'preset',
      enter: exit.enter,
    });
    expect(sequence.scenes[1].artboard.layers[0].animation).toEqual({
      mode: 'preset',
      exit: exit.exit,
    });
    // The document itself is as it was.
    expect(a.layers[0].animation).toBe(exit);
    const pose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };
    expect(
      matchBoard(
        { ...a, camera: { from: pose, to: { ...pose, z: 100 } } },
        b,
        500,
        'en',
      ),
    ).toBeNull();
  });
});

describe('perfect loop', () => {
  const ends = (scene: CalqoArtboard, id: string) => [
    stateAt(scene, id, 0),
    stateAt(scene, id, 2000),
  ];

  it('takes an entrance back out', () => {
    const scene = board('a', [
      rect('Box', 0, 0, 10, 10, {
        animation: {
          mode: 'preset',
          enter: {
            kind: 'slide',
            direction: 'left',
            distance: 50,
            duration: 1500,
            delay: 100,
          },
        },
      }),
    ]);
    const plan = planLoop(scene);
    expect(plan.names).toEqual(['Box']);
    const next = plan.animations.get('Box')!;
    const done = board('a', [{ ...scene.layers[0], animation: next }]);
    const [start, end] = ends(done, 'Box');
    expect(end.opacity).toBeCloseTo(start.opacity);
    expect(planLoop(done).animations.size).toBe(0);
  });

  it('brings keyframes, colors, numbers and the camera back', () => {
    const pose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };
    const scene = board(
      'a',
      [
        rect('Box', 0, 0, 10, 10, {
          animation: {
            mode: 'custom',
            windows: [
              {
                start: 0,
                duration: 2000,
                tracks: [
                  {
                    prop: 'dx',
                    keyframes: [
                      { t: 0, value: 0 },
                      { t: 1, value: 80 },
                    ],
                  },
                  {
                    prop: 'rotation',
                    keyframes: [
                      { t: 0, value: 0 },
                      { t: 1, value: 360 },
                    ],
                  },
                ],
              },
            ],
            paint: [
              {
                prop: 'color',
                keyframes: [
                  { t: 0, value: '#ff0000' },
                  { t: 0.5, value: '#00ff00' },
                  { t: 1, value: '#0000ff' },
                ],
              },
            ],
          },
        }),
      ],
      { camera: { from: pose, to: { ...pose, x: 40 } } },
    );
    const plan = planLoop(scene);
    const next = plan.animations.get('Box')! as Extract<
      LayerAnimation,
      { mode: 'custom' }
    >;
    expect(
      next.windows[0].tracks[0].keyframes.map((k) => [k.t, k.value]),
    ).toEqual([
      [0, 0],
      [0.5, 80],
      [1, 0],
    ]);
    // A whole turn is a loop already.
    expect(next.windows[0].tracks[1].keyframes).toHaveLength(2);
    expect(next.paint![0].keyframes.map((k) => k.value)).toEqual([
      '#ff0000',
      '#00ff00',
      '#ff0000',
    ]);
    expect(plan.camera?.back).toBe(true);
  });

  it('counts a chart back down', () => {
    const chart = createChartLayer({
      kind: 'counter',
      locale: 'en',
      name: 'Counter',
      board: { width: 1000, height: 1000 },
    });
    chart.animation = {
      mode: 'preset',
      enter: { kind: 'grow', duration: 600, delay: 0 },
    };
    const next = planLoop(board('a', [chart])).animations.get(chart.id)!;
    expect(next.paint![0]).toMatchObject({
      prop: 'grow',
      keyframes: [{ value: 0 }, { value: 1 }, { value: 1 }, { t: 1, value: 0 }],
    });
    expect(
      planLoop(board('a', [{ ...chart, animation: next }])).animations.size,
    ).toBe(0);
    expect(validatePresetAnimation(chart.animation, 'chart', 2000).ok).toBe(
      true,
    );
  });

  it('fades only the end', () => {
    expect(loopFadeAt(0, 2000, 500)).toBe(0);
    expect(loopFadeAt(1500, 2000, 500)).toBe(0);
    expect(loopFadeAt(1750, 2000, 500)).toBe(0.5);
    expect(loopFadeAt(2000, 2000, 500)).toBe(1);
    expect(loopFadeAt(2000, 2000, undefined)).toBe(0);
  });
});

describe('commands', () => {
  const title = words(
    'Title',
    'A much longer headline that takes a while to read in full',
    {
      resizeLink: 'title',
      animation: {
        mode: 'preset',
        enter: {
          kind: 'slide',
          direction: 'up',
          distance: 100,
          duration: 500,
          delay: 0,
        },
      },
    },
  );
  const story = {
    ...board('story', [{ ...title, id: 'copy', animation: undefined }]),
    width: 500,
    height: 900,
  };
  beforeEach(() => {
    projectStore.setState({
      projects: {
        p: {
          ...project,
          id: 'p',
          contentLocales: ['en'],
          artboards: [
            board('a', [title], { timing: { duration: 1000 } }),
            story,
          ],
        },
      },
    });
  });
  const now = () => projectStore.getState().projects.p;

  it('copies motion in the size of the format and gives time to read', () => {
    const plan = planFormatMotion(now().artboards[0], now().artboards[1], [
      'en',
    ])!;
    expect(plan.longer).toBe(true);
    expect(copyMotionToBoards('p', 'a', ['story'])).toBe(1);
    const copy = now().artboards[1];
    expect(copy.timing!.duration).toBe(plan.duration);
    const { enter } = copy.layers[0].animation as Extract<
      LayerAnimation,
      { mode: 'preset' }
    >;
    expect(enter!.distance).toBe(50);
    expect(enter!.duration).toBe(plan.duration / 2);
    expect(now().artboards[0].timing!.duration).toBe(1000);
  });

  it('scales travel when a board is resized', () => {
    const copy = resizeCopy(
      board('a', [title]),
      { ...ARTBOARD_PRESETS['ig-square'], width: 500, height: 500 },
      ['en'],
    );
    expect(copy.layers[0].animation).toMatchObject({ enter: { distance: 50 } });
  });

  it('closes a loop one way or the other', () => {
    setLoopFade('p', 9000);
    expect(now().clipSettings).toMatchObject({ loopFade: 2000 });
    expect(closeLoop('p', 'a')).toBe(1);
    expect(now().clipSettings?.loopFade).toBeUndefined();
    expect(closeLoop('p', 'a')).toBe(0);
  });
});
