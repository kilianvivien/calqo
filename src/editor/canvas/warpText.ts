import { Shape, type ShapeConfig } from 'konva/lib/Shape';
import { Transform } from 'konva/lib/Util';
import { _registerNode } from 'konva/lib/Global';
import type { Context } from 'konva/lib/Context';
import type { WarpGlyph } from '@/editor/typography/textWarp';

export interface WarpTextConfig extends ShapeConfig {
  glyphs: WarpGlyph[];
  font: string;
  fontSize: number;
  /** Glyph extent from the layout, layer-local. */
  bounds: { x: number; y: number; width: number; height: number };
  underline?: boolean;
}

/** Shaped text drawn glyph by glyph (1.0 B7). Like Konva's TextPath, fills
 * and gradients stay in the shape's space, not each glyph's, so a gradient
 * runs across the whole word. Unlike TextPath it can scale a glyph
 * vertically, which the bulge warp needs. */
export class WarpText extends Shape<WarpTextConfig> {
  partialText = '';
  partialWidth = 0;

  _sceneFunc(context: Context) {
    const glyphs = this.attrs.glyphs ?? [];
    context.setAttr('font', this.attrs.font);
    context.setAttr('textBaseline', 'middle');
    context.setAttr('textAlign', 'center');
    const self = this as unknown as { _styleTransform?: Transform };
    try {
      for (const g of glyphs) {
        context.save();
        context.translate(g.x, g.y);
        context.rotate(g.rotation);
        if (g.scaleY !== 1) context.scale(1, g.scaleY);
        this.partialText = g.text;
        this.partialWidth = g.width;
        self._styleTransform = new Transform()
          .scale(1, 1 / g.scaleY)
          .rotate(-g.rotation)
          .translate(-g.x, -g.y);
        context.fillStrokeShape(this);
        context.restore();
      }
    } finally {
      self._styleTransform = undefined;
    }
  }

  _hitFunc(context: Context) {
    const size = this.attrs.fontSize ?? 0;
    context.beginPath();
    for (const g of this.attrs.glyphs ?? []) {
      const cos = Math.cos(g.rotation),
        sin = Math.sin(g.rotation);
      const hw = g.width / 2,
        hh = (size * g.scaleY) / 2;
      const corners = [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ];
      corners.forEach(([lx, ly], i) => {
        const x = g.x + lx * cos - ly * sin;
        const y = g.y + lx * sin + ly * cos;
        if (i) context.lineTo(x, y);
        else context.moveTo(x, y);
      });
      context.closePath();
    }
    context.fillShape(this);
  }

  /** Union of the layer box and the glyphs, so caches and effect bakes never
   * clip a run that leaves its box. */
  getSelfRect() {
    const box = { x: 0, y: 0, width: this.width(), height: this.height() };
    const g = this.attrs.bounds;
    if (!g || !g.width) return box;
    const pad = (this.attrs.fontSize ?? 0) * 0.25;
    const x = Math.min(box.x, g.x - pad),
      y = Math.min(box.y, g.y - pad);
    return {
      x,
      y,
      width: Math.max(box.x + box.width, g.x + g.width + pad) - x,
      height: Math.max(box.y + box.height, g.y + g.height + pad) - y,
    };
  }
}

WarpText.prototype._fillFunc = function fill(this: WarpText, context: Context) {
  context.fillText(this.partialText, 0, 0);
  if (this.attrs.underline) {
    // Drawn inside the fill so it takes the glyph paint (gradients included),
    // at Konva's middle-baseline underline offset.
    const size = this.attrs.fontSize ?? 0;
    const thick = Math.max(1, size / 15);
    context.fillRect(
      -this.partialWidth / 2,
      size / 2 + 1 - thick / 2,
      this.partialWidth,
      thick,
    );
  }
};
WarpText.prototype._strokeFunc = function stroke(
  this: WarpText,
  context: Context,
) {
  context.strokeText(this.partialText, 0, 0);
};
WarpText.prototype.className = 'CalqoWarpText';
// react-konva creates host nodes from `Konva[type]`, and falls back to a Group
// when the name is unknown, so registration must happen before rendering.
_registerNode(WarpText);

export const WARP_TEXT_NODE = 'CalqoWarpText';
