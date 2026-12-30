import { describe, expect, it } from 'vitest';
import { trackpadIntent, turnedAngle } from '@/editor/canvas/trackpadRotate';

describe('trackpad pinch or turn', () => {
  it('waits for a clear gesture', () => {
    expect(trackpadIntent(1.01, 2)).toBeNull();
    expect(trackpadIntent(1.01, -9)).toBe('rotate');
    expect(trackpadIntent(0.9, 3)).toBe('zoom');
    expect(trackpadIntent(1.2, 8)).toBe('zoom');
  });

  it('settles on eighths of a turn only while snapping', () => {
    expect(turnedAngle(10, 33, true)).toEqual({ angle: 45, snapped: true });
    expect(turnedAngle(10, 33, false)).toEqual({ angle: 43, snapped: false });
    expect(turnedAngle(10, 20, true)).toEqual({ angle: 30, snapped: false });
  });

  it('stays between -180 and 180', () => {
    expect(turnedAngle(170, 30, false).angle).toBe(-160);
    expect(turnedAngle(-170, -30, false).angle).toBe(160);
    expect(turnedAngle(170, 9, true).angle).toBe(180);
    expect(turnedAngle(0, 725, false).angle).toBe(5);
  });
});
