import {
  composePlane,
  compiledSpace,
  isTilted,
  project,
} from '@/editor/animation/space';
import { IDENTITY_OVERRIDE } from '@/editor/animation/types';
import type { CalqoLayer } from '@/lib/schema';
import { effectPadding, layerStack } from '@/editor/canvas/layerEffects';
import { apply, type Box, type Matrix } from './model';

/** Where a layer is, as a matrix. */
export const matrixOf = (
  layer: Pick<CalqoLayer, 'x' | 'y' | 'rotation'>,
): Matrix => {
  const angle = (layer.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, layer.x, layer.y];
};

/** The upright box, in whole pixels, around a turned one. */
export function coverOf(m: Matrix, w: number, h: number, pad: number): Box {
  const points = [
    apply(m, -pad, -pad),
    apply(m, w + pad, -pad),
    apply(m, -pad, h + pad),
    apply(m, w + pad, h + pad),
  ];
  const x = Math.floor(Math.min(...points.map((p) => p.x)));
  const y = Math.floor(Math.min(...points.map((p) => p.y)));
  return {
    x,
    y,
    w: Math.max(1, Math.ceil(Math.max(...points.map((p) => p.x))) - x),
    h: Math.max(1, Math.ceil(Math.max(...points.map((p) => p.y))) - y),
  };
}

/** How far a layer can paint outside its box. */
export function reachOf(layer: CalqoLayer): number {
  let reach = effectPadding(layerStack(layer)) + 2 * (layer.effects?.blur ?? 0);
  if (layer.sticker)
    reach +=
      layer.sticker.width +
      (layer.sticker.shadow
        ? layer.sticker.shadow.blur +
          Math.max(
            Math.abs(layer.sticker.shadow.offsetX),
            Math.abs(layer.sticker.shadow.offsetY),
          )
        : 0);
  if (isTilted(layer.space)) {
    // How far perspective takes it past its flat box.
    const { w, h } = layer;
    const out = { ...IDENTITY_OVERRIDE };
    const box = { x: 0, y: 0, w, h, rotation: 0, space: layer.space };
    composePlane(out, compiledSpace(box, null), undefined, null);
    for (const [px, py] of [[0, 0], [w, 0], [0, h], [w, h]]) {
      const at = out.plane && project(out.plane, px, py);
      if (at) reach = Math.max(reach, reach * 1.5 + Math.max(-at.x, -at.y, at.x - w, at.y - h));
    }
  }
  // Sharp corners and arrowheads reach past half the line's width.
  if (layer.type === 'shape') {
    reach += (layer.stroke?.width ?? 0) * 3;
    const { arrow } = layer;
    if (arrow) reach += Math.max(arrow.pointerLength, arrow.pointerWidth);
    const shadow = layer.effects?.shadow;
    if (shadow)
      reach +=
        shadow.blur +
        Math.max(Math.abs(shadow.offsetX), Math.abs(shadow.offsetY));
  }
  if (layer.type === 'text' || layer.type === 'list' || layer.type === 'chart')
    reach +=
      layer.style.fontSize +
      (layer.style.stroke?.width ?? 0) +
      (layer.style.shadow
        ? layer.style.shadow.blur +
          Math.max(
            Math.abs(layer.style.shadow.offsetX),
            Math.abs(layer.style.shadow.offsetY),
          )
        : 0);
  if (layer.type === 'group')
    reach += Math.max(
      0,
      ...layer.children.map((child) => {
        const box = coverOf(
          matrixOf(child),
          child.w,
          child.h,
          child.visible ? reachOf(child) : 0,
        );
        return Math.max(
          -box.x,
          -box.y,
          box.x + box.w - layer.w,
          box.y + box.h - layer.h,
        );
      }),
    );
  return Math.ceil(reach) + 2;
}
