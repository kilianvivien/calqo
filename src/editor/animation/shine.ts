/** The light sweep: a slanted band that whitens what is under it and leaves the
 * outline of the layer alone. The canvas paints it on the picture of the layer, a web
 * page has a white copy of the layer behind a moving mask, from the same numbers. */

export interface ShineBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ANGLE = (110 * Math.PI) / 180;
export const SHINE_ANGLE_DEG = 110;
/** Direction of travel, as CSS measures gradient angles. */
const DX = Math.sin(ANGLE);
const DY = -Math.cos(ANGLE);
/** How white the middle of the band gets. */
export const SHINE_LIGHT = 0.7;

/** Where the band is, along its direction, from the centre of the box. */
export function shineBand(box: ShineBox, progress: number) {
  const length = box.w * DX + box.h * DY;
  const half = length * 0.2;
  return {
    half,
    at: -length / 2 - half + progress * (length + half * 2),
  };
}

export const isShining = (progress: number) => progress > 0 && progress < 1;

/** Paint the band on the cached picture of a layer, whose first pixel is at
 * `left`, `top` and which has `ratio` pixels to a unit. */
export function paintShine(
  context: CanvasRenderingContext2D,
  box: ShineBox,
  progress: number,
  { left, top, ratio }: { left: number; top: number; ratio: number },
): void {
  const { at, half } = shineBand(box, progress);
  const x = (box.x + box.w / 2 - left) * ratio;
  const y = (box.y + box.h / 2 - top) * ratio;
  const along = (s: number): [number, number] => [
    x + s * ratio * DX,
    y + s * ratio * DY,
  ];
  const band = context.createLinearGradient(
    ...along(at - half),
    ...along(at + half),
  );
  band.addColorStop(0, 'rgba(255,255,255,0)');
  band.addColorStop(0.5, `rgba(255,255,255,${SHINE_LIGHT})`);
  band.addColorStop(1, 'rgba(255,255,255,0)');
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  // Keeps the outline of the layer, and how see-through it is.
  context.globalCompositeOperation = 'source-atop';
  context.fillStyle = band;
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
  context.restore();
}

/** The mask of the white copy on a web page. It is large enough to hold the
 * whole band wherever it is, and only its position changes. */
export function shineMask(box: ShineBox) {
  const width = 2 * (box.w + box.h);
  const height = box.h + 2 * box.w;
  const { half } = shineBand(box, 0);
  const middle = (width * DX + height * DY) / 2;
  return {
    width,
    height,
    from: middle - half,
    middle,
    to: middle + half,
    position: (progress: number) => ({
      x: box.x + box.w / 2 + shineBand(box, progress).at / DX - width / 2,
      y: box.y + box.h / 2 - height / 2,
    }),
  };
}
