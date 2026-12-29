import { expect, it } from 'vitest';
import { fillBehindSubject } from '@/editor/images/photoDepth';

function image(rows: number[][]): ImageData {
  return {
    width: rows[0].length,
    height: rows.length,
    data: new Uint8ClampedArray(
      rows.flatMap((row) => row.flatMap((n) => [n, n, n, n ? 255 : 0])),
    ),
  } as ImageData;
}

it('fills horizontal and full-width gaps without copying subject pixels', () => {
  const photo = image([
    [10, 255, 30],
    [255, 255, 255],
    [30, 40, 50],
  ]);
  const mask = image([
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ]);
  expect(fillBehindSubject(photo, mask)).toBe(0.02);
  expect([...photo.data.filter((_, i) => i % 4 === 0)]).toEqual([
    10, 20, 30, 20, 30, 40, 30, 40, 50,
  ]);
  expect(mask.data[7]).toBe(255);
});

it('limits travel for narrow subjects and rejects unusable masks', () => {
  expect(
    fillBehindSubject(
      image([Array(100).fill(10)]),
      image([[1, ...Array(99).fill(0)]]),
    ),
  ).toBeCloseTo(0.0008);
  for (const mask of [[[1]], [[0]], [[0, 1]]])
    expect(() => fillBehindSubject(image([[10]]), image(mask))).toThrow();
});
