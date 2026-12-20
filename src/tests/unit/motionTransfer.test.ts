import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  type CalqoArtboard,
  type LayerAnimation,
} from '@/lib/schema';
import {
  createShapeLayer,
  createTextLayer,
} from '@/editor/commands/projectCommands';
import {
  createEditableMotion,
  isEditableMotion,
  motionKeyframeTimes,
  motionPoseAt,
  motionSegments,
  setMotionPosePosition,
  setMotionSegmentEasing,
  upsertMotionKeyframe,
} from '@/editor/animation/keyframes';
import {
  adaptAnimation,
  formatOffsetScale,
  planMotionTransfer,
} from '@/editor/animation/motionTransfer';
import {
  createMotionPreset,
  normalizeMotionPresets,
  planMotionPreset,
} from '@/editor/animation/motionPresetStore';
import { motionPathModel, posedCenter } from '@/editor/animation/motionPath';
import { layerStartTime } from '@/editor/animation/timeline';
import { defaultPresetInstance } from '@/editor/animation/validate';

const POSE = { dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 };

function motion(): Extract<LayerAnimation, { mode: 'custom' }> {
  let next = createEditableMotion(5000);
  next = upsertMotionKeyframe(next, 5000, 0, { ...POSE, dy: 120, opacity: 0 });
  next = upsertMotionKeyframe(
    next,
    5000,
    800,
    { ...POSE, rotation: 4 },
    'ease-out',
  );
  return next;
}

function artboardWith(
  width: number,
  height: number,
  duration: number,
): CalqoArtboard {
  const project = createDefaultProject();
  const artboard = project.artboards[0];
  artboard.width = width;
  artboard.height = height;
  artboard.timing = { duration };
  return artboard;
}

describe('compact motion editing', () => {
  it('sets segment easing on every aligned track', () => {
    const next = setMotionSegmentEasing(motion(), 5000, 2, 'bounce')!;
    expect(motionSegments(next, 5000).map((segment) => segment.easing)).toEqual(
      ['ease-out', 'bounce'],
    );
    expect(
      next.windows[0].tracks.every(
        (track) => track.keyframes[2].easing === 'bounce',
      ),
    ).toBe(true);
  });

  it('moves a pose position without touching rotation, scale or opacity', () => {
    const next = setMotionPosePosition(motion(), 5000, 800, 30, -10)!;
    const pose = motionPoseAt(next, 5000, 800);
    expect(pose).toMatchObject({
      dx: 30,
      dy: -10,
      rotation: 4,
      scaleX: 1,
      opacity: 1,
    });
    expect(motionPoseAt(next, 5000, 0)).toMatchObject({ dy: 120, opacity: 0 });
  });
});

describe('motion path geometry', () => {
  it('follows the wrapper composition (centre + offsets)', () => {
    const layer = createShapeLayer('rect', 100, 100, 200, 100);
    const model = motionPathModel(layer, motion(), 5000)!;
    expect(model.poses).toHaveLength(3);
    expect(model.poses[0].center).toEqual({ x: 200, y: 270 });
    expect(model.poses[1].center.x).toBeCloseTo(200);
    expect(posedCenter({ ...layer, rotation: 90 }, POSE)).toEqual({
      x: expect.closeTo(50),
      y: expect.closeTo(200),
    });
  });
});

describe('motion transfer', () => {
  it('preserves absolute timing into a shorter scene and holds the reached pose', () => {
    const adapted = adaptAnimation(motion(), {
      fromScene: 5000,
      toScene: 2000,
      mode: 'preserve',
      layerKind: 'shape',
    })!;
    expect(isEditableMotion(adapted, 2000)).toBe(true);
    expect(motionKeyframeTimes(adapted, 2000)).toEqual([0, 800, 2000]);
  });

  it('fits timing to a longer scene proportionally', () => {
    const adapted = adaptAnimation(motion(), {
      fromScene: 5000,
      toScene: 10000,
      mode: 'fit',
      layerKind: 'shape',
    })!;
    expect(motionKeyframeTimes(adapted, 10000)).toEqual([0, 1600, 10000]);
  });

  it('scales preset delays when fitting and drops presets the layer cannot use', () => {
    const preset: LayerAnimation = {
      mode: 'preset',
      enter: { ...defaultPresetInstance('typewriter'), delay: 200 },
      exit: { ...defaultPresetInstance('fade'), delay: 500 },
    };
    const adapted = adaptAnimation(preset, {
      fromScene: 5000,
      toScene: 10000,
      mode: 'fit',
      layerKind: 'shape',
    });
    expect(adapted).toEqual({
      mode: 'preset',
      exit: { ...preset.exit, delay: 1000, duration: 1000 },
    });
  });

  it('flags replacements and skipped layers before pasting', () => {
    const artboard = artboardWith(1080, 1080, 5000);
    const shape = createShapeLayer('rect', 0, 0, 10, 10);
    const animated = createShapeLayer('rect', 0, 0, 10, 10);
    animated.animation = {
      mode: 'preset',
      enter: defaultPresetInstance('fade'),
    };
    const locked = createShapeLayer('rect', 0, 0, 10, 10);
    locked.locked = true;
    artboard.layers.push(shape, animated, locked);
    const plan = planMotionTransfer(
      artboard,
      [shape.id, animated.id, locked.id],
      {
        animation: motion(),
        sceneDuration: 5000,
        artboard: { width: 1080, height: 1080 },
      },
      'preserve',
    );
    expect(
      plan.entries.map(({ replaces, skipped }) => ({ replaces, skipped })),
    ).toEqual([
      { replaces: false, skipped: false },
      { replaces: true, skipped: false },
      { replaces: false, skipped: true },
    ]);
    expect(plan.animations.size).toBe(2);
  });

  it('scales offsets with the short side of the format', () => {
    expect(
      formatOffsetScale(
        { width: 1080, height: 1080 },
        { width: 1080, height: 1920 },
      ),
    ).toBe(1);
    expect(
      formatOffsetScale(
        { width: 1080, height: 1080 },
        { width: 540, height: 960 },
      ),
    ).toBe(0.5);
  });
});

describe('saved motion presets', () => {
  it('stores no ids or content and drops malformed entries on load', () => {
    const artboard = artboardWith(1080, 1080, 5000);
    const preset = createMotionPreset(' Headline rise ', motion(), artboard, {
      order: 'top-bottom',
      interval: 120,
    });
    expect(preset.name).toBe('Headline rise');
    expect(JSON.stringify(preset)).not.toMatch(/layer_|asset/);
    const loaded = normalizeMotionPresets([preset, { id: 'x' }, null]);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].stagger).toEqual({ order: 'top-bottom', interval: 120 });
  });

  it('applies to several layers with the saved stagger', () => {
    const source = artboardWith(1080, 1080, 5000);
    const preset = createMotionPreset(
      'Pop in',
      { mode: 'preset', enter: defaultPresetInstance('pop') },
      source,
      { order: 'top-bottom', interval: 200 },
    );
    const target = artboardWith(1080, 1920, 5000);
    const a = createTextLayer(createDefaultProject(), 0, 100);
    const b = createTextLayer(createDefaultProject(), 0, 400);
    target.layers.push(a, b);
    const plan = planMotionPreset(preset, target, [a.id, b.id]);
    const starts = [a, b].map((layer) =>
      layerStartTime(
        { ...layer, animation: plan.animations.get(layer.id) },
        5000,
      ),
    );
    expect(starts).toEqual([0, 200]);
  });
});
