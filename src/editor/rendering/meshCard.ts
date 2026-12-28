import { project, type Homography } from '@/editor/animation/space';

/**
 * A tilted card without a GPU renderer: cut the picture into a grid and draw
 * every cell as two flat triangles. Each triangle is right at its corners and a
 * little off inside, so more cells are sharper and slower.
 */
export function drawMeshCard(
  context: CanvasRenderingContext2D,
  picture: CanvasImageSource,
  size: { width: number; height: number },
  /** The picture's place on the board, before the tilt. */
  rect: { x: number; y: number; width: number; height: number },
  matrix: Homography,
  cells = 16,
): void {
  const { width, height } = size;
  const points: ({ x: number; y: number } | null)[] = [];
  for (let j = 0; j <= cells; j++)
    for (let i = 0; i <= cells; i++)
      points.push(
        project(
          matrix,
          rect.x + (rect.width * i) / cells,
          rect.y + (rect.height * j) / cells,
        ),
      );

  /** `o` is the cell's right angle; `u` and `v` are its neighbours along the
   * picture's x and y axis. `su` and `sv` point from it, in source pixels. */
  const triangle = (
    o: { x: number; y: number },
    u: { x: number; y: number },
    v: { x: number; y: number },
    sx: number,
    sy: number,
    su: number,
    sv: number,
  ) => {
    const mx = (o.x + u.x + v.x) / 3;
    const my = (o.y + u.y + v.y) / 3;
    // Overlap neighbours by half a pixel, or the seams show through.
    const grow = (point: { x: number; y: number }) => {
      const length = Math.hypot(point.x - mx, point.y - my) || 1;
      const k = 1 + 0.75 / length;
      return [mx + (point.x - mx) * k, my + (point.y - my) * k] as const;
    };
    const a = (u.x - o.x) / su;
    const b = (u.y - o.y) / su;
    const c = (v.x - o.x) / sv;
    const d = (v.y - o.y) / sv;
    context.save();
    context.beginPath();
    context.moveTo(...grow(o));
    context.lineTo(...grow(u));
    context.lineTo(...grow(v));
    context.closePath();
    context.clip();
    context.transform(a, b, c, d, o.x - a * sx - c * sy, o.y - b * sx - d * sy);
    context.drawImage(picture, 0, 0);
    context.restore();
  };

  const [cw, ch] = [width / cells, height / cells];
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) {
      const at = j * (cells + 1) + i;
      const tl = points[at];
      const tr = points[at + 1];
      const bl = points[at + cells + 1];
      const br = points[at + cells + 2];
      if (!tl || !tr || !bl || !br) continue;
      triangle(tl, tr, bl, i * cw, j * ch, cw, ch);
      triangle(br, bl, tr, (i + 1) * cw, (j + 1) * ch, -cw, -ch);
    }
}
