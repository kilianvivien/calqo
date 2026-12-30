import { describe, expect, it } from 'vitest';
import { compileClip } from '@/editor/animation/compiler';
import { applyEasing } from '@/editor/animation/easing';
import { evaluateLayer } from '@/editor/animation/evaluator';
import { shineBand } from '@/editor/animation/shine';
import { compileAnimationCss } from '@/editor/export/animationCssCompiler';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoLayer,
  type PresetInstance,
} from '@/lib/schema';

/** The effects that the 1.4 animation themes brought. */
const SCENE = 6000;
const box = { x: 100, y: 200, w: 400, h: 300 };

function clipOf(slots: {
  enter?: PresetInstance;
  emphasis?: PresetInstance;
  exit?: PresetInstance;
}) {
  const project = createDefaultProject('p');
  const [artboard] = project.artboards;
  artboard.timing = { duration: SCENE };
  artboard.layers = [
    {
      id: 'a',
      name: 'a',
      type: 'shape',
      shape: 'rect',
      ...box,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      fill: { type: 'solid', color: '#224466' },
      animation: { mode: 'preset', ...slots },
    } as unknown as CalqoLayer,
  ];
  const read = safeImportProject(JSON.parse(JSON.stringify(project)));
  if (!read.ok) throw new Error(read.issues.join());
  return compileClip({
    projectId: 'p',
    artboard: read.project.artboards[0],
    locale: 'en',
    fps: 60,
  }).clip;
}

describe('new effects', () => {
  it.each(['toss', 'zoom', 'flicker'] as const)(
    '%s ends an entrance and starts an exit on the design',
    (kind) => {
      const preset = { kind, duration: 800, delay: 0 };
      const clip = clipOf({ enter: preset, exit: preset });
      const rest = {
        dx: 0,
        dy: 0,
        scaleX: 1,
        rotation: 0,
        opacity: 1,
        blur: 0,
      };
      expect(evaluateLayer(clip, 'a', 3000)).toMatchObject(rest);
      expect(evaluateLayer(clip, 'a', 0).opacity).toBe(0);
      expect(evaluateLayer(clip, 'a', SCENE).opacity).toBe(0);
      expect(evaluateLayer(clip, 'a', 300)).not.toMatchObject(rest);
    },
  );

  it('strength sets how far an effect goes', () => {
    const at = (strength: number) =>
      evaluateLayer(
        clipOf({ enter: { kind: 'zoom', duration: 1000, delay: 0, strength } }),
        'a',
        1,
      ).scaleX;
    expect(at(50)).toBeCloseTo(1.6, 1);
    expect(at(200)).toBeCloseTo(3.4, 1);
  });

  it('never flashes more than three times in a second', () => {
    for (const duration of [100, 400, 1000, 3000])
      for (const slot of ['enter', 'emphasis', 'exit'] as const) {
        const clip = clipOf({
          [slot]: { kind: 'flicker', duration, delay: 0, strength: 200 },
        });
        const light = Array.from(
          { length: SCENE / 4 },
          (_, i) => evaluateLayer(clip, 'a', i * 4).opacity,
        );
        const dark = light.flatMap((v, i) =>
          i && v < 0.9 && light[i - 1] >= 0.9 ? [i * 4] : [],
        );
        const most = Math.max(
          0,
          ...dark.map((t) => dark.filter((u) => u >= t && u < t + 1000).length),
        );
        expect(most, `${slot} ${duration}`).toBeLessThanOrEqual(3);
      }
  });

  it('steps hold between jumps and land on the design', () => {
    const steps = { type: 'steps', count: 4 } as const;
    expect(
      [0, 0.24, 0.25, 0.6, 0.99, 1].map((t) => applyEasing(steps, t)),
    ).toEqual([0, 0, 0.25, 0.5, 0.75, 1]);
  });
});

describe('the light sweep', () => {
  it('starts and ends out of sight', () => {
    const reach = (box.w * Math.sin(1.92) + box.h * -Math.cos(1.92)) / 2;
    const start = shineBand(box, 0);
    const end = shineBand(box, 1);
    expect(start.at + start.half).toBeLessThan(-reach + 0.5);
    expect(end.at - end.half).toBeGreaterThan(reach - 0.5);
    expect(shineBand(box, 0.5).at).toBeCloseTo(0);
  });

  it('is the same band on a web page', () => {
    const clip = clipOf({
      emphasis: { kind: 'shine', duration: 2000, delay: 0, easing: 'linear' },
    });
    const { css, bindings } = compileAnimationCss({
      clip,
      boxes: new Map([['a', box]]),
      sceneDurationMs: SCENE,
      scopeId: 's',
    });
    const { shineClass } = bindings.get('a')!;
    expect(css).toContain(`.${shineClass} {`);
    const stops = [
      ...css.matchAll(/([\d.]+)% \{ -webkit-mask-position:(-?[\d.]+)px/g),
    ].map((m) => ({ t: (Number(m[1]) / 100) * SCENE, x: Number(m[2]) }));
    expect(stops.length).toBeGreaterThan(20);
    const size = Number(/0 0 \/ ([\d.]+)px/.exec(css)![1]);
    for (const { t, x } of stops) {
      const { shine } = evaluateLayer(clip, 'a', t);
      // Along the middle row, the band is this far from the centre.
      const across = shineBand(box, shine).at / Math.sin((110 * Math.PI) / 180);
      expect(x + size / 2 - (box.x + box.w / 2)).toBeCloseTo(across, 0);
    }
  });
});
