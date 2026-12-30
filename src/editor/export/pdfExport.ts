import { artboardForLocale } from '@/editor/layout/autoLayout';
import { boardWithoutCharts } from '@/editor/charts/chartLayers';
import { isRichText } from '@/editor/typography/richText';
import { exportBudget } from './exportBudget';
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import regular from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import bold from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import type { CalqoArtboard, CalqoLayer, TextLayer } from '@/lib/schema';
import { assertRasterBudget } from '@/lib/schema/budgets';
import { placeTextLines } from '@/editor/typography/textLines';
import { resolveLocaleValue } from '@/editor/i18n-content/translationPipeline';
import { isTilted } from '@/editor/animation/space';
import { exportArtboardRaster } from './rasterExport';

function color(hex: string) {
  if (!/^#[\da-f]{6}$/i.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function plain(layer: CalqoLayer) {
  return (
    !layer.rotation &&
    !isTilted(layer.space) &&
    !layer.layerMask &&
    !layer.sticker &&
    !layer.effects &&
    (!layer.blendMode || layer.blendMode === 'normal')
  );
}

// Load this module only when exporting a PDF. Each document embeds at most
// two subsets, shared across every page. Coordinates start at the bottom left.
export async function exportPdf(
  sources: CalqoArtboard[],
  locale: string,
  signal?: AbortSignal,
) {
  if (!sources.length) throw Error('Empty PDF');
  const boards = sources.map((board) => boardWithoutCharts(artboardForLocale(board, locale), locale));
  const budget = exportBudget();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const faces = new Map<string, PDFFont>();
  async function faceFor(layer: TextLayer) {
    const url = Number(layer.style.fontWeight) >= 600 ? bold : regular;
    let font = faces.get(url);
    if (!font) {
      const response = await fetch(url);
      if (!response.ok) throw Error('Font unavailable');
      font = await doc.embedFont(await response.arrayBuffer(), {
        subset: true,
        features: { liga: false, clig: false },
      });
      faces.set(url, font);
    }
    return font;
  }
  for (const board of boards) {
    signal?.throwIfAborted();
    const { width, height } = board;
    assertRasterBudget(width, height, 1);
    const page = doc.addPage([width, height]);
    const bg =
      board.background.type === 'solid' ? color(board.background.color) : null;
    if (bg) page.drawRectangle({ x: 0, y: 0, width, height, color: bg });
    let needsBackground = !bg;
    let pending: CalqoLayer[] = [];
    // Consecutive unsupported layers share a transparent raster, preserving
    // stacking order around vector content. Blends and clips need their backdrop.
    const flush = async () => {
      if (!pending.length && !needsBackground) return;
      budget.pdf(width * height);
      const blob = await exportArtboardRaster({
        artboard: { ...board, layers: pending },
        locale,
        format: 'png',
        pixelRatio: 1,
        transparent: !needsBackground,
      });
      page.drawImage(await doc.embedPng(await blob.arrayBuffer()), {
        x: 0,
        y: 0,
        width,
        height,
      });
      pending = [];
      needsBackground = false;
    };
    const composite = board.layers.some(
      (l) =>
        l.layerMask?.kind === 'clip' ||
        (l.blendMode && l.blendMode !== 'normal'),
    );
    for (const layer of board.layers) {
      if (!layer.visible || !layer.opacity) continue;
      if (
        !composite &&
        plain(layer) &&
        layer.type === 'shape' &&
        layer.fill.type === 'solid' &&
        !layer.stroke &&
        !layer.cornerRadius &&
        !layer.cornerRadii?.some(Boolean)
      ) {
        const fill = color(layer.fill.color);
        if (fill && (layer.shape === 'rect' || layer.shape === 'ellipse')) {
          await flush();
          const opts = { color: fill, opacity: layer.opacity };
          if (layer.shape === 'rect')
            page.drawRectangle({
              ...opts,
              x: layer.x,
              y: height - layer.y - layer.h,
              width: layer.w,
              height: layer.h,
            });
          else
            page.drawEllipse({
              ...opts,
              x: layer.x + layer.w / 2,
              y: height - layer.y - layer.h / 2,
              xScale: layer.w / 2,
              yScale: layer.h / 2,
            });
          continue;
        }
      }
      if (
        !composite &&
        plain(layer) &&
        layer.type === 'text' &&
        !layer.textEffects &&
        !isRichText(layer)
      ) {
        const style = layer.style,
          fill = color(style.color);
        const text = resolveLocaleValue(layer.text, locale);
        if (!text.trim()) continue;
        if (
          fill &&
          style.fontFamily === 'Inter' &&
          !style.stroke &&
          !style.shadow &&
          !style.letterSpacing &&
          style.fontStyle === 'normal' &&
          style.textDecoration === 'none' &&
          style.align !== 'justify'
        ) {
          const font = await faceFor(layer);
          const chars = new Set(font.getCharacterSet());
          if (
            Array.from(text).every(
              (ch) => ch === '\n' || chars.has(ch.codePointAt(0)!),
            )
          ) {
            await flush();
            const { lines, lineHeightPx } = placeTextLines(layer, text);
            for (const line of lines) {
              if (!line.text.trim()) continue;
              const nativeWidth = font.widthOfTextAtSize(
                line.text,
                style.fontSize,
              );
              const size =
                style.fontSize *
                Math.min(1, layer.w / Math.max(1, nativeWidth));
              const actual = font.widthOfTextAtSize(line.text, size);
              const dx =
                style.align === 'center'
                  ? (layer.w - actual) / 2
                  : style.align === 'right'
                    ? layer.w - actual
                    : 0;
              page.drawText(line.text, {
                font,
                size,
                color: fill,
                opacity: layer.opacity,
                x: layer.x + dx,
                // Inter alphabetic baseline relative to Konva’s middle baseline.
                y: height - layer.y - line.y - lineHeightPx / 2 - size * 0.3,
              });
            }
            continue;
          }
        }
      }
      pending.push(layer);
    }
    await flush();
  }
  return new Blob([new Uint8Array(await doc.save())], {
    type: 'application/pdf',
  });
}
