import { linearEnds, maskBinding } from '../canvas/layerMask';
import { maskPolygonPoints } from '../canvas/maskClip';
import { layerPath, pathData } from '../paths/geometry';
import { combinePaths } from '../paths/combine';
import { layerCornerRadii, roundedRectPath } from '../utils/shapeParams';
import type { CalqoLayer, ShapeLayer } from '@/lib/schema';
import { loadMask } from './rasterExport';

/** The mask's outline, when a clip path can stand in for it: opaque, and with
 * nothing that a path leaves out. */
function clipOutline(
  layer: CalqoLayer,
  source: CalqoLayer | undefined,
): { outline: ShapeLayer; cut: boolean } | null {
  if (
    source?.type !== 'shape' ||
    (source.shape !== 'path' && source.shape !== 'rect') ||
    source.fill.type !== 'solid' ||
    !/^#[\da-f]{6}$/i.test(source.fill.color) ||
    source.stroke ||
    source.opacity !== 1 ||
    source.layerMask ||
    source.effects ||
    source.sticker
  )
    return null;
  // The canvas also cuts at the layer's box, which these never pass.
  if (
    layer.type === 'image' ||
    layer.type === 'svg' ||
    (layer.type === 'shape' && !layer.stroke)
  )
    return { outline: source, cut: false };
  if (layer.rotation || source.rotation) return null;
  const inside =
    source.x >= layer.x - 0.5 &&
    source.y >= layer.y - 0.5 &&
    source.x + source.w <= layer.x + layer.w + 0.5 &&
    source.y + source.h <= layer.y + layer.h + 0.5;
  return { outline: source, cut: !inside };
}

export async function svgMask(
  layer: CalqoLayer,
  id: string,
  locale: string,
  serialize: (source: CalqoLayer) => string,
) {
  const { layerMask: m, w, h } = layer;
  if (!m || m.disabled) return;
  const box = `x="0" y="0" width="${w}" height="${h}"`;
  const wrap = (content: string) => ({
    attr: ` mask="url(#${id})"`,
    defs: `<mask id="${id}" maskUnits="userSpaceOnUse" ${box} style="mask-type:alpha">${content}</mask>`,
  });
  if (!m.invert && !m.feather) {
    if (m.kind === 'shape') {
      const pts = maskPolygonPoints(m.shape, w, h);
      const r = Math.min(w, h) / 2;
      const shape = pts
        ? `<polygon points="${pts.join(' ')}"/>`
        : m.shape === 'rounded'
          ? `<rect ${box} rx="${Math.min(r, m.radius ?? r * 0.24)}"/>`
          : `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${m.shape === 'circle' ? r : w / 2}" ry="${m.shape === 'circle' ? r : h / 2}"/>`;
      return {
        attr: ` clip-path="url(#${id})"`,
        defs: `<clipPath id="${id}">${shape}</clipPath>`,
      };
    }
    if (m.kind === 'linear' || m.kind === 'radial') {
      const tag = m.kind + 'Gradient';
      const [x1, y1, x2, y2] = linearEnds(
        w,
        h,
        m.kind === 'linear' ? m.angle : 0,
      );
      const coords =
        m.kind === 'linear'
          ? `x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`
          : `cx="${w / 2}" cy="${h / 2}" r="${Math.max(w, h) * m.radius}"`;
      return wrap(
        `<${tag} id="${id}g" gradientUnits="userSpaceOnUse" ${coords}><stop stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></${tag}><rect ${box} fill="url(#${id}g)"/>`,
      );
    }
    const source = maskBinding(layer)?.source;
    const clip = clipOutline(layer, source);
    if (clip) {
      const { outline, cut } = clip;
      // A real clip path stays editable in other apps.
      const { x, y, w, h, rotation } = outline;
      let rule = outline.fillRule ?? 'nonzero';
      let d =
        outline.shape === 'path'
          ? layerPath(outline)
          : roundedRectPath(w, h, layerCornerRadii(outline));
      if (cut) {
        const edge = `M${layer.x - x} ${layer.y - y}h${layer.w}v${layer.h}h${-layer.w}Z`;
        const parts = [
          { d, fillRule: rule },
          { d: edge, fillRule: 'nonzero' as const },
        ];
        d = pathData(combinePaths({ action: 'intersect', parts }));
        rule = 'nonzero';
      }
      return {
        attr: ` clip-path="url(#${id})"`,
        defs: `<clipPath id="${id}"><path transform="rotate(${-layer.rotation}) translate(${x - layer.x} ${y - layer.y}) rotate(${rotation})" clip-rule="${rule}" d="${d}"/></clipPath>`,
      };
    }
    if (
      source &&
      !source.layerMask &&
      !source.effects &&
      !source.sticker &&
      (source.type === 'text' ||
        (source.type === 'shape' && source.fill.type === 'solid'))
    ) {
      return wrap(
        `<g transform="rotate(${-layer.rotation}) translate(${-layer.x} ${-layer.y})">${serialize({ ...source, blendMode: 'normal' })}</g>`,
      );
    }
  }
  const bitmap = await loadMask(layer, locale);
  if (bitmap)
    return wrap(
      `<image ${box} preserveAspectRatio="none" href="${bitmap.toDataURL()}"/>`,
    );
}
