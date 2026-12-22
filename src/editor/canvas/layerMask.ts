import type { CalqoLayer, LayerMask, MaskStroke } from '@/lib/schema';
import { assertRasterBudget } from '@/lib/schema/budgets';
import { blurAlpha } from './layerEffects';
import { drawMaskPath } from './maskClip';

// Resolve within a sibling set. Keep the original transform even when an
// exporter subsequently positions the target at the origin.
const binding = Symbol('maskBinding');
type Binding = { source: CalqoLayer; target: CalqoLayer };
export function maskBinding(layer: CalqoLayer) {
  return (layer as CalqoLayer & { [binding]?: Binding })[binding];
}
// Reuse the resolved copy while its inputs are the same objects, so an edit
// elsewhere does not redraw masked layers.
const boundTargets = new WeakMap<CalqoLayer, CalqoLayer & { [binding]?: Binding }>();
function bindMask(target: CalqoLayer, source: CalqoLayer): CalqoLayer {
  const known = boundTargets.get(target);
  if (known?.[binding]?.source === source) return known;
  const bound = { ...target, [binding]: { target, source } };
  boundTargets.set(target, bound);
  return bound;
}
type Group = Extract<CalqoLayer, { type: 'group' }>;
const resolvedGroups = new WeakMap<Group, Group>();
function withChildren(group: Group, children: CalqoLayer[]): Group {
  const known = resolvedGroups.get(group);
  if (
    known?.children.length === children.length &&
    known.children.every((child, i) => child === children[i])
  )
    return known;
  const resolved = { ...group, children };
  resolvedGroups.set(group, resolved);
  return resolved;
}
export function resolveMasks(layers: CalqoLayer[]): CalqoLayer[] {
  const siblings = layers.map((layer) => {
    if (layer.type !== 'group') return layer;
    const children = resolveMasks(layer.children);
    return children === layer.children ? layer : withChildren(layer, children);
  });
  const byId = new Map(siblings.map((l) => [l.id, l]));
  const consumed = new Set<CalqoLayer>();
  const bound = siblings.map((target) => {
    const mask = target.layerMask;
    if (!target.visible || mask?.kind !== 'clip' || mask.disabled)
      return target;
    const source = byId.get(mask.sourceId);
    // Never follow a chain or cycle. A deleted source releases its target.
    if (!source || source === target || source.layerMask?.kind === 'clip')
      return target;
    consumed.add(source);
    return bindMask(target, source);
  });
  if (consumed.size) return bound.filter((l) => !consumed.has(l));
  return siblings.every((l, i) => l === layers[i]) ? layers : siblings;
}

export function linearEnds(w: number, h: number, angle: number) {
  const a = (angle * Math.PI) / 180,
    x = Math.cos(a),
    y = Math.sin(a);
  const extent = (Math.abs(w * x) + Math.abs(h * y)) / 2;
  return [
    w / 2 - x * extent,
    h / 2 - y * extent,
    w / 2 + x * extent,
    h / 2 + y * extent,
  ] as const;
}

export function paintStroke(
  ctx: CanvasRenderingContext2D,
  s: MaskStroke,
  w: number,
  h: number,
) {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.globalAlpha = s.opacity;
  ctx.globalCompositeOperation =
    s.mode === 'erase' ? 'destination-out' : 'source-over';
  ctx.strokeStyle = 'white';
  ctx.lineWidth = s.size;
  const soft = ((1 - s.hardness) * s.size) / 4;
  if (soft) {
    ctx.filter = 'blur(' + soft + 'px)';
    ctx.lineWidth -= soft;
  }
  ctx.beginPath();
  ctx.moveTo(s.points[0] * w, s.points[1] * h);
  for (let i = 2; i < s.points.length; i += 2)
    ctx.lineTo(s.points[i] * w, s.points[i + 1] * h);
  if (s.points.length === 2)
    ctx.lineTo(s.points[0] * w + 0.001, s.points[1] * h);
  ctx.stroke();
  ctx.restore();
}

export function maskCanvas(
  mask: LayerMask,
  width: number,
  height: number,
  source?: HTMLCanvasElement | ImageBitmap,
) {
  const w = Math.max(1, Math.ceil(width)),
    h = Math.max(1, Math.ceil(height));
  assertRasterBudget(w, h, 1);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  if (mask.kind === 'clip') {
    if (source) ctx.drawImage(source, 0, 0);
  } else if (mask.kind === 'shape') {
    drawMaskPath(ctx, mask, w, h);
    ctx.fill();
  } else if (mask.kind === 'brush') {
    if(source)ctx.drawImage(source,0,0,w,h);
    else ctx.fillRect(0, 0, w, h);
    for (const stroke of mask.maskStrokes) paintStroke(ctx, stroke, w, h);
  } else {
    const gradient =
      mask.kind === 'linear'
        ? ctx.createLinearGradient(...linearEnds(w, h, mask.angle))
        : ctx.createRadialGradient(
            w / 2,
            h / 2,
            0,
            w / 2,
            h / 2,
            Math.max(w, h) * mask.radius,
          );
    gradient.addColorStop(0, 'white');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  }
  if (mask.feather) {
    const data = ctx.getImageData(0, 0, w, h);
    const a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = data.data[4 * i + 3];
    const blurred = blurAlpha(a, w, h, mask.feather);
    for (let i = 0; i < a.length; i++) data.data[4 * i + 3] = blurred[i];
    ctx.putImageData(data, 0, 0);
  }
  ctx.fillStyle = 'white';
  if (mask.invert) {
    ctx.globalCompositeOperation = 'xor';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillRect(0, 0, w, h);
  return canvas;
}
