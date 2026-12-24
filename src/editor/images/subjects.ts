import type { PhotoSubjects } from '@/lib/adapters';

/** The subject under a point of the photo (0–1 on both axes), or 0. A click
 * just beside a thin subject still finds it. */
export function subjectAt(map: PhotoSubjects, x: number, y: number): number {
  const cx = Math.floor(x * map.width);
  const cy = Math.floor(y * map.height);
  const reach = Math.ceil(Math.max(map.width, map.height) * 0.015);
  for (let r = 0; r <= reach; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const px = cx + dx;
        const py = cy + dy;
        if (px < 0 || py < 0 || px >= map.width || py >= map.height) continue;
        const found = map.labels[py * map.width + px];
        if (found) return found;
      }
  return 0;
}
