import { afterEach, describe, expect, it } from 'vitest';
import { compileClip } from '@/editor/animation/compiler';
import { evaluateLayer } from '@/editor/animation/evaluator';
import {
  affine,
  boardPlane,
  compiledSpace,
  composePlane,
  multiply,
  poseCss,
  project,
  unproject,
  type Homography,
} from '@/editor/animation/space';
import { IDENTITY_OVERRIDE } from '@/editor/animation/types';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoArtboard,
  type CalqoLayer,
  type LayerSpace,
} from '@/lib/schema';
import {
  canMakeCard,
  makeCard,
  setCamera,
  setLayerDistance,
  turnOver,
} from '@/editor/commands/spaceCommands';
import { ungroupLayer } from '@/editor/commands/projectCommands';
import { applyMotionToDraft, MOTION_THEMES, handMadeMotion, withMotion } from '@/editor/themes/motionThemes';
import { collectLayerExportIssues } from '@/editor/export/exportReadiness';
import { exportArtboardHtmlLayout } from '@/editor/export/htmlLayoutExport';
import { projectStore } from '@/lib/state/projectStore';

const box = (id: string, extra: Partial<CalqoLayer> = {}): CalqoLayer =>
  ({
    id,
    name: id,
    type: 'shape',
    shape: 'rect',
    x: 100,
    y: 100,
    w: 200,
    h: 300,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fill: { type: 'solid', color: '#ff0000' },
    ...extra,
  }) as CalqoLayer;

const card = (extra: Partial<CalqoLayer> = {}): CalqoLayer =>
  ({
    ...box('card', extra),
    type: 'group',
    children: [box('front', { x: 0, y: 0 }), box('back', { x: 0, y: 0, back: true })],
  }) as CalqoLayer;

const board = (
  layers: CalqoLayer[],
  extra: Partial<CalqoArtboard> = {},
): CalqoArtboard => ({
  ...createDefaultProject('p').artboards[0],
  width: 800,
  height: 600,
  layers,
  timing: { duration: 2000 },
  ...extra,
});
const compiled = (artboard: CalqoArtboard) =>
  compileClip({ projectId: 'p', artboard, locale: 'en', fps: 30 }).clip;

const resting = (space: LayerSpace, extra: Partial<CalqoLayer> = {}) => {
  const out = { ...IDENTITY_OVERRIDE };
  composePlane(out, compiledSpace(box('a', { space, ...extra }), null), undefined, null);
  return out;
};

describe('a layer in space', () => {
  it('stays flat without a tilt', () => {
    expect(resting({}).plane).toBeUndefined();
    expect(resting({ tiltY: 360 }).plane).toBeUndefined();
  });

  it('keeps its middle and brings one side closer', () => {
    const { plane, back } = resting({ tiltY: 45 });
    const at = (x: number, y: number) => project(plane!, x, y)!;
    expect(at(200, 250).x).toBeCloseTo(200);
    expect(at(200, 250).y).toBeCloseTo(250);
    // CSS rotateY(45deg): the right edge goes away from the viewer.
    const left = at(100, 400).y - at(100, 100).y;
    const right = at(300, 400).y - at(300, 100).y;
    expect(left).toBeGreaterThan(300);
    expect(right).toBeLessThan(300);
    expect(back).toBe(false);
  });

  it('turns around its pivot, also when rotated', () => {
    const { plane } = resting({ tiltY: 60, pivotX: 0, pivotY: 0 }, { rotation: 30 });
    expect(project(plane!, 100, 100)!.x).toBeCloseTo(100);
    expect(project(plane!, 100, 100)!.y).toBeCloseTo(100);
  });

  it('finds the point that was clicked', () => {
    const { plane } = resting({ tiltX: 30, tiltY: -40 });
    const seen = project(plane!, 140, 330)!;
    const back = unproject(plane!, seen.x, seen.y)!;
    expect(back.x).toBeCloseTo(140);
    expect(back.y).toBeCloseTo(330);
  });

  it('shows and hides its back', () => {
    expect(resting({ tiltY: 180 })).toMatchObject({ back: true, opacity: 1 });
    expect(resting({ tiltY: 180, backface: 'hidden' }).opacity).toBe(0);
    expect(resting({ tiltX: 180 })).toMatchObject({ back: true, upsideDown: true });
    expect(resting({ tiltX: 180, tiltY: 180 }).back).toBe(false);
  });

  it('writes the same functions for every pose', () => {
    const shape = { turns: true, seen: true, cx: 400, cy: 300, lens: 1200 };
    const names = (css: string) => css.match(/[a-z]\w*(?=\()/gi);
    expect(names(poseCss({ turn: null, camera: null }, shape))).toEqual(
      names(poseCss(resting({ tiltY: 45 }).pose!, shape)),
    );
  });
});

describe('motion in space', () => {
  it('flips a card from its back, and anything else from its edge', () => {
    const animation = {
      mode: 'preset' as const,
      enter: { kind: 'flip' as const, duration: 1000, delay: 0, easing: 'linear' as const },
    };
    const clip = compiled(board([card({ animation }), box('plain', { animation })]));
    expect(evaluateLayer(clip, 'card', 250).back).toBe(true);
    expect(evaluateLayer(clip, 'card', 750).back).toBe(false);
    expect(evaluateLayer(clip, 'plain', 250).back).toBe(false);
    expect(evaluateLayer(clip, 'card', 1500).plane).toBeUndefined();
  });

  it('takes a tilt track as the angle itself', () => {
    const clip = compiled(
      board([
        box('a', {
          space: { tiltY: 40 },
          animation: {
            mode: 'preset',
            paint: [
              {
                prop: 'tiltY',
                keyframes: [
                  { t: 0, value: 40, easing: 'linear' },
                  { t: 1, value: 0, easing: 'linear' },
                ],
              },
            ],
          },
        }),
      ]),
    );
    expect(evaluateLayer(clip, 'a', 0).pose?.turn?.tiltY).toBeCloseTo(40);
    expect(evaluateLayer(clip, 'a', 1000).pose?.turn?.tiltY).toBeCloseTo(20);
    expect(evaluateLayer(clip, 'a', 2000).plane).toBeUndefined();
  });

  const pose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };
  const middle = (m: Homography) => project(m, 200, 250)!.x;

  it('moves near layers more than far ones', () => {
    const at = (id: string, distance: number) =>
      box(id, { animation: { mode: 'preset', distance } });
    const clip = compiled(
      board([at('far', -600), box('on'), at('near', 300)], {
        camera: { from: pose, to: { ...pose, x: 100 }, easing: 'linear' },
      }),
    );
    const shift = (id: string) =>
      middle(evaluateLayer(clip, id, 0).plane!) -
      middle(evaluateLayer(clip, id, 1000).plane!);
    // The camera at rest shows the design, whatever the distances.
    for (const id of ['far', 'on', 'near'])
      expect(middle(evaluateLayer(clip, id, 0).plane!)).toBeCloseTo(200);
    expect(shift('on')).toBeCloseTo(50);
    expect(shift('far')).toBeLessThan(40);
    expect(shift('near')).toBeGreaterThan(60);
  });

  it('comes back for a loop, and never bares an edge of the background', () => {
    const clip = compiled(
      board([box('bg', { x: 0, y: 0, w: 800, h: 600 })], {
        camera: {
          from: { ...pose, x: -60, tiltY: -15 },
          to: { ...pose, x: 60, z: -200, tiltY: 20 },
          back: true,
        },
      }),
    );
    expect(evaluateLayer(clip, 'bg', 0).plane).toEqual(
      evaluateLayer(clip, 'bg', 2000).plane,
    );
    for (let t = 0; t <= 2000; t += 125) {
      const { plane } = evaluateLayer(clip, 'bg', t);
      for (const [x, y] of [[0, 0], [800, 0], [0, 600], [800, 600]]) {
        const own = unproject(plane!, x, y)!;
        expect(own.x).toBeGreaterThanOrEqual(-1);
        expect(own.x).toBeLessThanOrEqual(801);
        expect(own.y).toBeGreaterThanOrEqual(-1);
        expect(own.y).toBeLessThanOrEqual(601);
      }
    }
  });

  it('places a resting board exactly on the frame', () => {
    const flat = boardPlane(800, 600, {});
    expect(project(flat, 800, 600)).toEqual({ x: 800, y: 600 });
    expect(multiply(flat, affine([1, 0, 0, 1, 0, 0]))).toEqual(flat);
  });
});

describe('commands', () => {
  afterEach(() => projectStore.setState({ projects: {} }));
  const load = (layers: CalqoLayer[]) => {
    const project = { ...createDefaultProject('p'), id: 'p' };
    project.artboards = [{ ...board(layers), id: project.artboards[0].id }];
    projectStore.setState({ projects: { p: project } });
    return () => projectStore.getState().projects.p.artboards[0];
  };

  it('makes a card of two layers and takes it apart again', () => {
    const now = load([box('under', { w: 100, h: 100 }), box('mid'), box('over')]);
    expect(canMakeCard(now().layers, ['under'])).toBe(false);
    const id = makeCard('p', ['over', 'under'], 'Card')!;
    const made = now().layers.find((layer) => layer.id === id)!;
    expect(now().layers.map((layer) => layer.id)).toEqual(['mid', id]);
    expect(made).toMatchObject({ x: 100, y: 100, w: 200, h: 300, type: 'group' });
    expect(made.type === 'group' && made.children).toMatchObject([
      { id: 'under', back: true, x: 50, y: 100 },
      { id: 'over', x: 0, y: 0 },
    ]);
    turnOver('p', id);
    expect(now().layers[1].space?.tiltY).toBe(180);
    turnOver('p', id);
    expect(now().layers[1].space?.tiltY).toBe(0);
    ungroupLayer('p', id);
    expect(now().layers.some((layer) => layer.back)).toBe(false);
  });

  it('keeps nothing of a depth of zero', () => {
    const now = load([box('a')]);
    setLayerDistance('p', 'a', 120);
    expect(now().layers[0].animation).toEqual({ mode: 'preset', distance: 120 });
    setLayerDistance('p', 'a', 0);
    expect(now().layers[0].animation).toBeUndefined();
  });

  it('sets and removes the camera', () => {
    const now = load([box('a')]);
    const pose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };
    setCamera('p', { from: pose, to: { ...pose, z: 100 } });
    expect(now().camera?.to.z).toBe(100);
    expect(safeImportProject(projectStore.getState().projects.p).ok).toBe(true);
    setCamera('p', null);
    expect(now().camera).toBeUndefined();
  });
});

describe('themes in space', () => {
  const themed = (id: string, intensity = 100) => {
    const project = createDefaultProject('p');
    project.artboards = [
      board([box('bg', { x: 0, y: 0, w: 800, h: 600 }), box('a'), box('b', { x: 400 })]),
    ];
    const theme = MOTION_THEMES.find((own) => own.id === id)!;
    return withMotion(project, { theme, intensity });
  };

  it('gives the scene a camera and the layers depth', () => {
    const made = themed('parallax');
    expect(safeImportProject(made).ok).toBe(true);
    expect(made.artboards[0].camera).toBeDefined();
    expect(made.artboards[0].layers[0].animation?.distance).toBeLessThan(0);
    const calm = themed('parallax', 50).artboards[0].camera!;
    expect(calm.to.x).toBeCloseTo(made.artboards[0].camera!.to.x / 2);
  });

  it('takes its own camera away, and keeps one set by hand', () => {
    const made = themed('showcase');
    const snap = MOTION_THEMES.find((own) => own.id === 'snap')!;
    expect(handMadeMotion(made)).toEqual([]);
    expect(withMotion(made, { theme: snap }).artboards[0].camera).toBeUndefined();
    const edited = structuredClone(made);
    edited.artboards[0].camera!.to.z = 333;
    expect(handMadeMotion(edited)).toEqual([edited.artboards[0].id]);
    applyMotionToDraft(edited, { theme: snap });
    expect(edited.artboards[0].camera?.to.z).toBe(333);
    applyMotionToDraft(edited, { theme: snap, replaceCustom: true });
    expect(edited.artboards[0].camera).toBeUndefined();
  });
});

describe('exports', () => {
  it('writes a tilted card with both sides to HTML', async () => {
    const { html } = await exportArtboardHtmlLayout(
      board([card({ space: { tiltY: 180 } })]),
      'en',
    );
    expect(html).toContain('rotateY(180deg)');
    expect(html).toContain('scaleX(-1)');
    expect(html.match(/visibility:hidden/g)).toHaveLength(1);
  });

  it('animates a camera with one list of functions and a flat resting page', async () => {
    const project = createDefaultProject('p');
    const pose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };
    project.artboards = [
      board([box('a')], { camera: { from: pose, to: { ...pose, tiltY: 20 } } }),
    ];
    const { html } = await exportArtboardHtmlLayout(project.artboards[0], 'en', {
      project,
    });
    const [still, moving] = html.split('@media (prefers-reduced-motion');
    expect(moving).toContain('rotateY(20deg)');
    expect(still).not.toContain('perspective(');
  });

  it('says that a tilted layer becomes a picture in SVG', () => {
    const boards = [board([box('a', { space: { tiltY: 30 } }), box('b')])];
    const keys = (svg: boolean) =>
      collectLayerExportIssues(boards, ['en'], svg).map((issue) => issue.key);
    expect(keys(true)).toEqual(['export.warnSvgTilt']);
    expect(keys(false)).toEqual([]);
  });
});
