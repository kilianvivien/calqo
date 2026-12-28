import type { CalqoLayer, StackEffect } from '@/lib/schema';

export function isolatedGroup(layer: CalqoLayer) {
  return (
    layer.type === 'group' &&
    !!(
      layer.isolated ||
      (layer.blendMode && layer.blendMode !== 'normal') ||
      layer.effects?.stack?.length ||
      layer.effects?.blur ||
      layer.effects?.shadow
    )
  );
}

/** Legacy shadows on containers need a silhouette pass. Plain shapes and
 * SVGs still use Konva's native shadow attributes. */
export function layerStack(layer: CalqoLayer): StackEffect[] {
  const effects = layer.effects;
  const stack = (effects?.stack ?? []).filter(
    (fx) => fx.type !== 'duotone' || layer.type === 'image',
  );
  const shadow = effects?.shadow;
  if (
    shadow &&
    (layer.type === 'image' ||
      layer.type === 'group' ||
      layer.type === 'list' ||
      layer.type === 'chart' ||
      layer.type === 'text' ||
      (layer.type === 'shape' && layer.sticker))
  ) {
    const color = shadow.color.replace(
      /^#([a-f0-9])([a-f0-9])([a-f0-9])$/i,
      '#$1$1$2$2$3$3',
    );
    stack.push({
      ...shadow,
      type: 'dropShadow',
      color,
      opacity: shadow.opacity ?? 1,
    });
  }
  return stack;
}

export function effectPadding(stack: StackEffect[]) {
  let pad = 0;
  for (const effect of stack) {
    if (effect.type === 'outerGlow' || effect.type === 'dropShadow') {
      const offset =
        effect.type === 'dropShadow'
          ? Math.max(Math.abs(effect.offsetX), Math.abs(effect.offsetY))
          : 0;
      pad = Math.max(pad, Math.ceil(offset) + 2 * Math.ceil(effect.blur / 2));
    }
  }
  return pad;
}

// A Konva group measures child geometry without cache padding. Reserve
// enough room for every descendant halo, including rotated corners.
export function descendantPadding(layer: CalqoLayer): number {
  if (layer.type !== 'group') return 0;
  let pad = 0;
  for (const child of layer.children) {
    if (!child.visible) continue;
    const own =
      effectPadding(layerStack(child)) + 2 * (child.effects?.blur ?? 0);
    const radians = (child.rotation * Math.PI) / 180;
    pad = Math.max(
      pad,
      own * (Math.abs(Math.cos(radians)) + Math.abs(Math.sin(radians))) +
        descendantPadding(child),
    );
  }
  return Math.ceil(pad);
}

// Two separable box passes approximate a soft edge. A sliding sum keeps the
// cost independent of radius. Outside the cache, source alpha is always zero.
export function blurAlpha(alpha: Uint8Array, w: number, h: number, r: number) {
  if (!r) return alpha;
  const temp = new Uint8Array(alpha.length),
    out = new Uint8Array(alpha.length);
  const pass = (
    input: Uint8Array,
    output: Uint8Array,
    lines: number,
    length: number,
    stride: number,
    step: number,
  ) => {
    for (let line = 0; line < lines; line++) {
      const origin = line * step;
      let sum = 0;
      for (let j = 0; j < Math.min(length, r); j++)
        sum += input[origin + j * stride];
      for (let j = 0; j < length; j++) {
        if (j + r < length) sum += input[origin + (j + r) * stride];
        if (j > r) sum -= input[origin + (j - r - 1) * stride];
        output[origin + j * stride] = Math.round(sum / (2 * r + 1));
      }
    }
  };
  for (let i = 0; i < 2; i++) {
    pass(i ? out : alpha, temp, h, w, 1, w);
    pass(temp, out, w, h, w, 1);
  }
  return out;
}

function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** Overlays and inner effects tint only the original silhouette. Outer effects
 * composite behind it, nearest first, never casting shadows of other shadows. */
export function renderEffectStack(
  image: ImageData,
  stack: StackEffect[],
  pad: number,
) {
  const { data, width: w, height: h } = image;
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  let radius = -1,
    mask: Uint8Array = alpha;
  // Finish the face before painting behind translucent edges.
  const behind = (fx: StackEffect) =>
    fx.type === 'outerGlow' || fx.type === 'dropShadow';
  const ordered = [
    ...stack.filter((fx) => !behind(fx)),
    ...stack.filter(behind),
  ];
  for (const fx of ordered) {
    if (!fx.opacity) continue;
    const start = rgb(fx.color);
    const end = 'endColor' in fx ? rgb(fx.endColor) : start;
    const angle =
      fx.type === 'gradientOverlay' ? (fx.angle * Math.PI) / 180 : 0;
    const dx = Math.cos(angle),
      dy = Math.sin(angle);
    const span = Math.max(
      1,
      Math.abs(dx) * (w - 2 * pad - 1) + Math.abs(dy) * (h - 2 * pad - 1),
    );
    const ox = 'offsetX' in fx ? Math.round(fx.offsetX) : 0,
      oy = 'offsetY' in fx ? Math.round(fx.offsetY) : 0;
    const outer = behind(fx);
    if ('blur' in fx && radius !== Math.ceil(fx.blur / 2)) {
      radius = Math.ceil(fx.blur / 2);
      mask = blurAlpha(alpha, w, h, radius);
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x,
          i = p * 4;
        if (outer ? data[i + 3] === 255 : !alpha[p]) continue;
        let strength = fx.opacity,
          t = 0;
        if ('blur' in fx) {
          const sx = x - ox,
            sy = y - oy;
          const a =
            sx >= 0 && sx < w && sy >= 0 && sy < h
              ? mask[sy * w + sx] / 255
              : 0;
          if (outer) {
            const original = data[i + 3] / 255;
            const added = (1 - original) * a * strength;
            if (!added) continue;
            strength = added / (original + added);
            data[i + 3] = (original + added) * 255;
          } else strength *= 1 - a;
        } else if (fx.type === 'gradientOverlay') {
          t = Math.min(
            1,
            Math.max(
              0,
              0.5 + ((x - (w - 1) / 2) * dx + (y - (h - 1) / 2) * dy) / span,
            ),
          );
        } else if (fx.type === 'duotone') {
          t =
            (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) /
            255;
        }
        for (let c = 0; c < 3; c++) {
          const color = start[c] + (end[c] - start[c]) * t;
          data[i + c] += (color - data[i + c]) * strength;
        }
      }
  }
}
