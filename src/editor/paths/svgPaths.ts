import { shapeLayerSchema, type ShapeLayer } from '@/lib/schema';
import { parseSvgRoot, readSvgViewport } from '@/lib/utils/svg';
import { createId } from '@/lib/utils/ids';
import { pathBox, transformNodes } from './geometry';
import { parsePath } from './operations';

// Only promote sanitized, self-contained artwork. Leave SVG styling,
// references, clips and unsupported coordinate systems in the asset renderer.
export function editableSvg(
  markup: string,
  name: string,
  left: number,
  top: number,
  scale: number,
): ShapeLayer[] | null {
  try {
    const root = parseSvgRoot(markup);
    if (
      !root ||
      !root.querySelector('path') ||
      root.querySelector('style,defs,use,mask,clipPath,filter')
    )
      return null;
    const { frame, viewBox } = readSvgViewport(root);
    const sx = viewBox ? frame.width / viewBox.width : 1,
      sy = viewBox ? frame.height / viewBox.height : 1;
    if (Math.abs(sx - sy) > 1e-6 || root.hasAttribute('preserveAspectRatio'))
      return null;
    const result: ShapeLayer[] = [];
    function visit(el: Element, parent: DOMMatrix, opacity: number) {
      const tag = el.localName;
      if (tag === 'title' || tag === 'desc') return;
      const allowed =
        tag === 'svg'
          ? [
              'xmlns',
              'xmlns:xlink',
              'width',
              'height',
              'viewBox',
              'version',
              'id',
            ]
          : ['transform', 'opacity', 'id'];
      if (tag === 'path' || tag === 'rect')
        allowed.push(
          'fill',
          'fill-rule',
          'stroke',
          'stroke-width',
          'stroke-linejoin',
          'stroke-linecap',
          'stroke-dasharray',
          'd',
          'x',
          'y',
          'width',
          'height',
        );
      if (el.getAttributeNames().some((a) => !allowed.includes(a)))
        throw Error();
      const local = (el as SVGGraphicsElement).transform?.baseVal.consolidate()
        ?.matrix;
      const matrix = local ? parent.multiply(local) : parent;
      const alpha = opacity * Number(el.getAttribute('opacity') ?? 1);
      if (el === root || tag === 'g') {
        if (alpha !== 1 && el.children.length !== 1) throw Error();
        for (const child of el.children) visit(child, matrix, alpha);
        return;
      }
      if (tag !== 'path' && tag !== 'rect') throw Error();
      const { a, b, c, d, e, f } = matrix;
      const size = Math.hypot(a, b);
      if (!size || Math.abs(c + b) > 1e-6 || Math.abs(d - a) > 1e-6)
        throw Error();
      const color = (attr: string, defaultValue: string) => {
        const value = el.getAttribute(attr) ?? defaultValue;
        if (value === 'none') return 'transparent';
        if (
          !/^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i.test(value) ||
          !CSS.supports('color', value) ||
          /currentcolor|inherit/i.test(value)
        )
          throw Error();
        return value;
      };
      const stroke = color('stroke', 'none'),
        dash = el.getAttribute('stroke-dasharray');
      const fill = { type: 'solid', color: color('fill', '#000000') };
      const paint =
        stroke === 'transparent'
          ? undefined
          : {
              color: stroke,
              width: size * Number(el.getAttribute('stroke-width') ?? 1),
              cap: el.getAttribute('stroke-linecap') ?? 'butt',
              join: el.getAttribute('stroke-linejoin') ?? 'miter',
              dash: dash
                ?.trim()
                .split(/[ ,]+/)
                .map((n) => Number(n) * size),
            };
      const common = {
        type: 'shape',
        id: createId('layer'),
        name,
        fill,
        stroke: paint,
        opacity: alpha,
      };
      if (tag === 'rect') {
        const w = Number(el.getAttribute('width')) * size,
          h = Number(el.getAttribute('height')) * size;
        if (
          !(w > 0 && h > 0) ||
          b ||
          a < 0 ||
          el.hasAttribute('x') ||
          el.hasAttribute('y')
        )
          throw Error();
        result.push(
          shapeLayerSchema.parse({
            ...common,
            shape: 'rect',
            x: e,
            y: f,
            w,
            h,
          }),
        );
      } else {
        const nodes = transformNodes(
          parsePath(el.getAttribute('d') ?? ''),
          size,
          size,
          e,
          f,
          (Math.atan2(b, a) * 180) / Math.PI,
        );
        const box = pathBox(nodes);
        if (
          box.x < left - 0.001 ||
          box.y < top - 0.001 ||
          box.x + box.w > left + frame.width * scale + 1 ||
          box.y + box.h > top + frame.height * scale + 1
        )
          throw Error();
        result.push(
          shapeLayerSchema.parse({
            ...common,
            shape: 'path',
            ...box,
            fillRule: el.getAttribute('fill-rule') ?? 'nonzero',
          }),
        );
      }
    }
    visit(
      root,
      new DOMMatrix()
        .translate(left, top)
        .scale(scale * sx)
        .translate(-(viewBox?.x ?? 0), -(viewBox?.y ?? 0)),
      1,
    );
    return result.length ? result : null;
  } catch {
    return null;
  }
}
