import { describe, expect, it } from 'vitest';
import { createIdentityOverride } from '@/editor/animation/evaluator';
import {
  layerHomography,
  project,
  showsBack,
  unproject,
} from '@/editor/rendering/gpu/plane';

const box = { x: 100, y: 200, w: 300, h: 100 };
const flat = createIdentityOverride();
const tilted = (tiltX: number, tiltY: number, depth = 0) =>
  layerHomography(box, flat, { tiltX, tiltY, depth, perspective: 1000 });
const near = (
  point: { x: number; y: number } | null,
  x: number,
  y: number,
) => {
  expect(point?.x).toBeCloseTo(x, 4);
  expect(point?.y).toBeCloseTo(y, 4);
};

describe('layer planes', () => {
  it('leaves a resting layer alone', () => {
    near(project(layerHomography(box, flat), 123, 45), 123, 45);
  });

  it('moves, scales and turns around the center like a Konva wrapper', () => {
    const m = layerHomography(box, {
      ...flat,
      dx: 10,
      dy: -20,
      scaleX: 2,
      scaleY: 3,
      rotation: 90,
    });
    near(project(m, 250, 250), 260, 230);
    // 10 right of the center, doubled, then a quarter turn clockwise.
    near(project(m, 260, 250), 260, 250);
    near(project(m, 250, 260), 230, 230);
  });

  it('matches CSS perspective(1000px) rotateY(45deg)', () => {
    const angle = Math.PI / 4;
    const scale = 1 / (1 + (150 * Math.sin(angle)) / 1000);
    near(
      project(tilted(0, 45), 400, 200),
      250 + 150 * Math.cos(angle) * scale,
      250 - 50 * scale,
    );
  });

  it('enlarges a layer that comes closer', () => {
    near(project(tilted(0, 0, 500), 400, 250), 550, 250);
  });

  it('finds the layer point under a click', () => {
    const m = tilted(30, 50, 80);
    const at = project(m, 130, 280)!;
    near(unproject(m, at.x, at.y), 130, 280);
  });

  it('has nothing to click edge-on or behind the viewer', () => {
    expect(unproject(tilted(0, 90), 250, 250)).toBeNull();
    expect(project(tilted(0, 0, 1000), 250, 250)).toBeNull();
  });

  it('tells the front from the back', () => {
    expect(showsBack(tilted(0, 80), box)).toBe(false);
    expect(showsBack(tilted(0, 135), box)).toBe(true);
    expect(showsBack(tilted(180, 180), box)).toBe(false);
  });
});
