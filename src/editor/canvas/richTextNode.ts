import { Shape, type ShapeConfig } from 'konva/lib/Shape';
import { _registerNode } from 'konva/lib/Global';
import type { Context } from 'konva/lib/Context';
import type { RichGlyphRun, RichLine } from '@/editor/typography/richText';

export interface RichTextConfig extends ShapeConfig {
  runs: RichGlyphRun[];
  lines: RichLine[];
  lineHeightPx: number;
  /** Paint run colours. Halos (outlines, stickers) keep their own paint. */
  runColors?: boolean;
}

/** Typographic text (1.2), drawn run by run from the shared layout. The
 * layer paint (solid, gradient or image fill) spans the whole box, as on
 * Konva text; a run with its own colour paints that colour instead. */
export class RichText extends Shape<RichTextConfig> {
  current: RichGlyphRun | null = null;

  _sceneFunc(context: Context) {
    context.setAttr('textBaseline', 'middle');
    context.setAttr('textAlign', 'left');
    const attrs = this.attrs as RichTextConfig & Record<string, unknown>;
    for (const run of attrs.runs ?? []) {
      this.current = run;
      context.setAttr('font', run.font);
      if (attrs.runColors && run.color) {
        const fill = attrs.fill;
        const priority = attrs.fillPriority;
        attrs.fill = run.color;
        attrs.fillPriority = 'color';
        try {
          context.fillStrokeShape(this);
        } finally {
          attrs.fill = fill;
          attrs.fillPriority = priority;
        }
      } else context.fillStrokeShape(this);
    }
    this.current = null;
  }

  _hitFunc(context: Context) {
    const height = this.attrs.lineHeightPx ?? 0;
    context.beginPath();
    for (const line of this.attrs.lines ?? [])
      if (line.width > 0) context.rect(line.x, line.y, line.width, height);
    context.closePath();
    context.fillShape(this);
  }

  getSelfRect() {
    const box = { x: 0, y: 0, width: this.width(), height: this.height() };
    let minX = box.x;
    let maxX = box.width;
    for (const run of this.attrs.runs ?? []) {
      minX = Math.min(minX, run.x - run.fontSize * 0.25);
      maxX = Math.max(maxX, run.x + run.width + run.fontSize * 0.25);
    }
    return { x: minX, y: box.y, width: maxX - minX, height: box.height };
  }
}

function drawRun(
  run: RichGlyphRun,
  draw: (text: string, x: number, y: number) => void,
) {
  if (run.charX) {
    const chars = Array.from(run.text);
    chars.forEach((ch, k) => {
      if (ch !== ' ') draw(ch, run.x + run.charX![k], run.y);
    });
  } else draw(run.text, run.x, run.y);
}

RichText.prototype._fillFunc = function fill(this: RichText, context: Context) {
  const run = this.current;
  if (!run) return;
  drawRun(run, (text, x, y) => context.fillText(text, x, y));
  if (run.underline) {
    // Konva's middle-baseline underline offset, drawn with the glyph paint.
    const thick = Math.max(1, run.fontSize / 15);
    context.fillRect(run.x, run.y + run.fontSize / 2 + 1 - thick / 2, run.width, thick);
  }
};
RichText.prototype._strokeFunc = function stroke(this: RichText, context: Context) {
  const run = this.current;
  if (!run) return;
  drawRun(run, (text, x, y) => context.strokeText(text, x, y));
};
RichText.prototype.className = 'CalqoRichText';
_registerNode(RichText);

export const RICH_TEXT_NODE = 'CalqoRichText';
