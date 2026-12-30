import { afterEach, expect, it } from 'vitest';
import {
  previewFrameDue,
  setPreviewSaving,
} from '@/editor/animation/previewRate';

afterEach(() => setPreviewSaving(false));

/** Frames drawn in one second on a display with this refresh rate. */
function drawn(refresh: number): number {
  let last = -Infinity;
  let count = 0;
  for (let i = 0; i < refresh; i++) {
    const now = (i * 1000) / refresh;
    if (!previewFrameDue(now - last)) continue;
    last = now;
    count++;
  }
  return count;
}

it('previews at the full rate of the display', () => {
  expect(drawn(60)).toBe(60);
  expect(drawn(120)).toBe(120);
});

it('previews at 30 frames per second while saving power', () => {
  setPreviewSaving(true);
  expect(drawn(60)).toBe(30);
  expect(drawn(120)).toBe(30);
  expect(drawn(30)).toBe(30);
});
