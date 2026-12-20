import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  type CalqoArtboard,
  type GroupLayer,
} from '@/lib/schema';
import {
  createShapeLayer,
  createTextLayer,
} from '@/editor/commands/projectCommands';
import { defaultPresetInstance } from '@/editor/animation/validate';
import {
  animationPreflight,
  preflightForFormat,
} from '@/editor/export/animationPreflight';

function board(duration = 5000): CalqoArtboard {
  const artboard = createDefaultProject().artboards[0];
  artboard.timing = { duration };
  return artboard;
}

describe('animation export preflight', () => {
  it('is silent for a static artboard', () => {
    expect(animationPreflight(board(), 30)).toEqual([]);
  });

  it('blocks a GIF longer than the cap and suggests MP4', () => {
    const artboard = board(20_000);
    const layer = createShapeLayer('rect', 0, 0, 10, 10);
    layer.animation = { mode: 'preset', enter: defaultPresetInstance('fade') };
    artboard.layers.push(layer);
    const issues = animationPreflight(artboard, 30);
    const gif = preflightForFormat(issues, 'gif');
    expect(gif.find((issue) => issue.code === 'gifTooLong')).toMatchObject({
      blocking: true,
      suggest: 'mp4',
    });
    expect(gif.find((issue) => issue.code === 'gifFrameRate')?.blocking).toBe(
      false,
    );
    expect(
      preflightForFormat(issues, 'mp4').filter((issue) => issue.blocking),
    ).toEqual([]);
  });

  it('flags motion that HTML flattens inside a rasterized group', () => {
    const artboard = board();
    const child = createShapeLayer('freehand', 0, 0, 10, 10);
    child.name = 'Scribble';
    const animated = createShapeLayer('rect', 0, 0, 10, 10);
    animated.name = 'Badge';
    animated.animation = {
      mode: 'preset',
      enter: defaultPresetInstance('pop'),
    };
    const group = {
      ...createShapeLayer('rect', 0, 0, 10, 10),
      type: 'group',
      name: 'Group',
      children: [child, animated],
    } as unknown as GroupLayer;
    artboard.layers.push(group);
    const html = preflightForFormat(animationPreflight(artboard, 30), 'html');
    expect(html).toEqual([
      expect.objectContaining({
        code: 'htmlMotionFlattened',
        layerName: 'Badge',
        blocking: true,
      }),
    ]);
  });

  it('notes a text reveal that plays as one unit', () => {
    const project = createDefaultProject();
    const artboard = project.artboards[0];
    const text = createTextLayer(project, 0, 0);
    if (text.type !== 'text') throw new Error('expected text');
    text.textEffects = { kind: 'outline' } as never;
    text.animation = {
      mode: 'preset',
      enter: defaultPresetInstance('typewriter'),
    };
    artboard.layers.push(text);
    const issues = animationPreflight(artboard, 24);
    expect(issues.map((issue) => issue.code)).toContain('revealAsUnit');
  });
});
