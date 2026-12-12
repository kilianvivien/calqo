import { coverCropRect } from '@/editor/canvas/coverCrop';
import { frameRender } from '@/editor/canvas/frameNodes';
import type { CutoutEdit, ImageLayer, RetouchEdit } from '@/lib/schema';

/** Layer geometry for the two edits that change the size of the photo
 * (roadmap-1.0 B10). `crop` is stored in photo pixels, so it has to follow. */

export interface Margins {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Size {
  width: number;
  height: number;
}
type Geometry = Pick<
  ImageLayer,
  'x' | 'y' | 'w' | 'h' | 'rotation' | 'fit' | 'crop' | 'focalPoint' | 'frame'
>;

/** The photo area on show, and how many artboard units one photo pixel takes.
 * A contained photo is fully visible inside a box with spare room. */
function view(layer: Geometry, photo: Size) {
  const inset = layer.frame
    ? frameRender(layer.frame, layer.w, layer.h).inset
    : { left: 0, top: 0, right: 0, bottom: 0 };
  const w = Math.max(1, layer.w - inset.left - inset.right);
  const h = Math.max(1, layer.h - inset.top - inset.bottom);
  const whole = { x: 0, y: 0, width: photo.width, height: photo.height };
  if (!layer.crop && layer.fit === 'contain') {
    const scale = Math.min(w / photo.width, h / photo.height);
    return { rect: whole, scaleX: scale, scaleY: scale };
  }
  const rect = layer.crop
    ? {
        x: layer.crop.x,
        y: layer.crop.y,
        width: Math.max(1, layer.crop.w),
        height: Math.max(1, layer.crop.h),
      }
    : layer.fit === 'cover'
      ? coverCropRect(photo.width, photo.height, w, h, layer.focalPoint)
      : whole;
  return { rect, scaleX: w / rect.width, scaleY: h / rect.height };
}

/** Grow or shrink the box by whole sides. Rotation pivots on the layer origin,
 * so moving the left or top side follows the rotated axes. */
function moveSides(layer: Geometry, sides: Margins) {
  const angle = ((layer.rotation ?? 0) * Math.PI) / 180;
  layer.x -= sides.left * Math.cos(angle) - sides.top * Math.sin(angle);
  layer.y -= sides.left * Math.sin(angle) + sides.top * Math.cos(angle);
  layer.w = Math.max(1, layer.w + sides.left + sides.right);
  layer.h = Math.max(1, layer.h + sides.top + sides.bottom);
}

function setCrop(
  layer: Geometry,
  rect: { x: number; y: number; width: number; height: number },
  photo: Size,
) {
  const whole =
    rect.x < 0.5 &&
    rect.y < 0.5 &&
    rect.x + rect.width > photo.width - 0.5 &&
    rect.y + rect.height > photo.height - 0.5;
  if (whole) delete layer.crop;
  else layer.crop = { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
}

/** Show the new margins next to the existing photo, which keeps its place and
 * scale on the artboard. An expanded side also reveals what a crop hid there,
 * because the new pixels sit beyond it. */
export function expandGeometry(
  layer: Geometry,
  photo: Size,
  margins: Margins,
): void {
  const { rect, scaleX, scaleY } = view(layer, photo);
  const next = {
    width: photo.width + margins.left + margins.right,
    height: photo.height + margins.top + margins.bottom,
  };
  const left = margins.left ? 0 : rect.x;
  const top = margins.top ? 0 : rect.y;
  const right = margins.right ? next.width : rect.x + rect.width + margins.left;
  const bottom = margins.bottom
    ? next.height
    : rect.y + rect.height + margins.top;
  const contained = !layer.crop && layer.fit === 'contain';
  moveSides(layer, {
    left: (margins.left + rect.x - left) * scaleX,
    top: (margins.top + rect.y - top) * scaleY,
    right: (right - margins.left - rect.x - rect.width) * scaleX,
    bottom: (bottom - margins.top - rect.y - rect.height) * scaleY,
  });
  if (!contained)
    setCrop(
      layer,
      { x: left, y: top, width: right - left, height: bottom - top },
      next,
    );
}

/** Upscaling keeps the box. Only the pixel-space crop follows. */
export function scaleCrop(layer: Geometry, from: Size, to: Size): void {
  if (!layer.crop) return;
  const x = to.width / from.width,
    y = to.height / from.height;
  layer.crop = {
    x: layer.crop.x * x,
    y: layer.crop.y * y,
    w: layer.crop.w * x,
    h: layer.crop.h * y,
  };
}

/** Undo the geometry of one edit when the photo is reset to its original. The
 * layer may have moved or been resized since, so work from what it shows now. */
export function revertGeometry(
  layer: ImageLayer,
  edit: RetouchEdit | CutoutEdit,
): void {
  if (edit.kind === 'upscale') {
    const { width, height, sourceWidth, sourceHeight } = edit.params;
    scaleCrop(
      layer,
      { width, height },
      { width: sourceWidth, height: sourceHeight },
    );
  }
  if (edit.kind !== 'expand') return;
  const { sourceWidth, sourceHeight, ...margins } = edit.params;
  const original = { width: sourceWidth, height: sourceHeight };
  const { rect, scaleX, scaleY } = view(layer, {
    width: sourceWidth + margins.left + margins.right,
    height: sourceHeight + margins.top + margins.bottom,
  });
  const contained = !layer.crop && layer.fit === 'contain';
  const left = Math.max(rect.x, margins.left),
    top = Math.max(rect.y, margins.top);
  const right = Math.min(rect.x + rect.width, margins.left + sourceWidth),
    bottom = Math.min(rect.y + rect.height, margins.top + sourceHeight);
  if (right - left < 1 || bottom - top < 1) {
    // Only generated pixels were on show. Fall back to the whole photo.
    delete layer.crop;
    return;
  }
  moveSides(layer, {
    left: (rect.x - left) * scaleX,
    top: (rect.y - top) * scaleY,
    right: (right - rect.x - rect.width) * scaleX,
    bottom: (bottom - rect.y - rect.height) * scaleY,
  });
  if (!contained)
    setCrop(
      layer,
      {
        x: left - margins.left,
        y: top - margins.top,
        width: right - left,
        height: bottom - top,
      },
      original,
    );
}
