import { describe, expect, it } from 'vitest';
import Konva from 'konva/lib/Core';
import {
  canDowngradeToV1,
  createDefaultProject,
  safeImportProject,
  textLayerSchema,
  type TextLayer,
} from '@/lib/schema';
import { WarpText } from '@/editor/canvas/warpText';
import {
  layoutShapedText,
  shapeBaseline,
  wrapShapedLines,
  type GlyphMeasurer,
} from '@/editor/typography/textWarp';
import { textNodeSpecs } from '@/editor/typography/textEffectsRender';
import {
  brandTextPresets,
  contrastColor,
  fitShapedBox,
  textEffectPreset,
} from '@/editor/typography/textEffectPresets';
import { detectTextOverflow } from '@/editor/i18n-content/translationPipeline';
import {
  textEffectsNeedRaster,
  textEffectsSvg,
} from '@/editor/export/textEffectsSvg';
import { rasterReasonForLayer } from '@/editor/export/htmlLayoutExport';
import { layerPatchSchema } from '@/editor/mcp/operationSchemas';
import { collectAssetIds } from '@/editor/assets/renderAssets';
import { applyLayerPatch, scaleLayerTree } from '@/editor/utils/layers';
import { compileClip } from '@/editor/animation/compiler';

// 10 px per character, so prefix widths are exact and predictable.
const measure: GlyphMeasurer = (text) => Array.from(text).length * 10;

function textLayer(patch: Partial<TextLayer> = {}): TextLayer {
  return textLayerSchema.parse({
    id: 't1',
    name: 'Title',
    type: 'text',
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    text: { en: 'HELLO', fr: 'BONJOUR' },
    style: { fontSize: 40, align: 'center' },
    ...patch,
  });
}

describe('text effects schema', () => {
  it('accepts every part and bounds outlines and bends', () => {
    const layer = textLayer({
      textEffects: {
        fill: {
          type: 'linear',
          angle: 0,
          stops: [
            { offset: 0, color: '#FF0000' },
            { offset: 1, color: '#0000FF' },
          ],
        },
        outlines: [{ color: '#FFFFFF', width: 6 }],
        highlight: { color: '#111827', padding: 12, radius: 8, opacity: 1 },
        shape: { kind: 'arc', radius: 300, direction: 'up' },
      },
    });
    expect(layer.textEffects?.shape?.kind).toBe('arc');
    const five = Array.from({ length: 5 }, () => ({
      color: '#000000',
      width: 2,
    }));
    expect(
      textLayerSchema.safeParse({ ...layer, textEffects: { outlines: five } })
        .success,
    ).toBe(false);
    expect(
      textLayerSchema.safeParse({
        ...layer,
        textEffects: { shape: { kind: 'warp', preset: 'wave', bend: 2 } },
      }).success,
    ).toBe(false);
  });

  it('keeps v3-only text effects out of v1 envelopes', () => {
    const project = createDefaultProject({ name: 'Doc' });
    expect(canDowngradeToV1(project)).toBe(true);
    project.artboards[0].layers.push(
      textLayer({
        textEffects: { outlines: [{ color: '#000000', width: 2 }] },
      }),
    );
    expect(canDowngradeToV1(project)).toBe(false);
  });
});

describe('shaped text layout', () => {
  it('centres an upward arc on its apex and tilts the run around it', () => {
    const layer = textLayer({
      textEffects: { shape: { kind: 'arc', radius: 200, direction: 'up' } },
    });
    const layout = layoutShapedText(layer, 'HELLO', measure)!;
    expect(layout.scale).toBe(1);
    const middle = layout.glyphs[2];
    expect(middle.x).toBeCloseTo(200, 0);
    expect(middle.y).toBeCloseTo(100, 0);
    expect(middle.rotation).toBeCloseTo(0, 1);
    expect(layout.glyphs[0].rotation).toBeLessThan(0);
    expect(layout.glyphs[4].rotation).toBeGreaterThan(0);
    // Glyphs on an upward arc sit above the circle's centre.
    expect(layout.glyphs[0].y).toBeGreaterThan(middle.y);
  });

  it('curves a downward arc like a smile', () => {
    const layer = textLayer({
      textEffects: { shape: { kind: 'arc', radius: 200, direction: 'down' } },
    });
    const layout = layoutShapedText(layer, 'HELLO', measure)!;
    expect(layout.glyphs[2].y).toBeCloseTo(100, 0);
    expect(layout.glyphs[0].y).toBeLessThan(layout.glyphs[2].y);
    expect(layout.glyphs[0].rotation).toBeGreaterThan(0);
  });

  it('shrinks a long run to fit its circle and flags the locale', () => {
    const layer = textLayer({
      text: {
        en: 'SHORT',
        fr: 'UNE TRADUCTION BEAUCOUP PLUS LONGUE QUE PREVU',
      },
      textEffects: {
        shape: {
          kind: 'circle',
          radius: 50,
          direction: 'clockwise',
          startAngle: 0,
        },
      },
    });
    const long = layoutShapedText(layer, layer.text.fr, measure)!;
    expect(long.scale).toBeLessThan(1);
    expect(long.fontSize).toBeCloseTo(40 * long.scale);
    const run = long.glyphs.reduce((sum, g) => sum + g.width, 0);
    expect(run).toBeLessThanOrEqual(long.pathLength);
    expect(detectTextOverflow(layer, 'en', measure)).toBeUndefined();
    expect(detectTextOverflow(layer, 'fr', measure)).toMatchObject({
      hasOverflow: true,
      measuredAtLocale: 'fr',
      suggestedAction: 'manual-check',
    });
  });

  it('flattens newlines on curves and skips spaces', () => {
    const layer = textLayer({
      textEffects: { shape: { kind: 'arc', radius: 300, direction: 'up' } },
    });
    const layout = layoutShapedText(layer, 'AB\nCD', measure)!;
    expect(layout.lineCount).toBe(1);
    expect(layout.glyphs.map((g) => g.text).join('')).toBe('ABCD');
    expect(layout.glyphs[2].x - layout.glyphs[1].x).toBeGreaterThan(15);
  });

  it('keeps line breaks and wraps warps like straight text', () => {
    const layer = textLayer({
      w: 100,
      style: textLayerSchema.shape.style.parse({
        fontSize: 20,
        lineHeight: 1.5,
        align: 'center',
        verticalAlign: 'middle',
      }),
      text: {
        en: 'AB\nCDEF GHIJ',
        fr: 'UNE PHRASE BIEN PLUS LONGUE QUI DEBORDE',
      },
      textEffects: { shape: { kind: 'warp', preset: 'wave', bend: 0.5 } },
    });
    expect(wrapShapedLines('AB\nCDEF GHIJ', 100, 'f', 0, measure)).toEqual([
      'AB',
      'CDEF GHIJ',
    ]);
    const layout = layoutShapedText(layer, layer.text.en, measure)!;
    expect(layout.lineCount).toBe(2);
    expect(layout.scale).toBe(1);
    const rows = new Set(layout.glyphs.map((g) => Math.round(g.y / 30)));
    expect(rows.size).toBeGreaterThan(1);
    expect(detectTextOverflow(layer, 'en', measure)).toBeUndefined();
    // Four wrapped lines of 30 px outgrow a 100 px box.
    expect(
      detectTextOverflow({ ...layer, h: 100 }, 'fr', measure),
    ).toMatchObject({
      suggestedAction: 'reduce-font',
    });
  });

  it('bulges glyphs in the middle and keeps flag glyphs upright', () => {
    const bulge = layoutShapedText(
      textLayer({
        textEffects: { shape: { kind: 'warp', preset: 'bulge', bend: 1 } },
      }),
      'ABCDEFGHIJ',
      measure,
    )!;
    const mid = bulge.glyphs[5].scaleY;
    expect(mid).toBeGreaterThan(bulge.glyphs[0].scaleY);
    expect(mid).toBeGreaterThan(1);
    const flag = layoutShapedText(
      textLayer({
        textEffects: { shape: { kind: 'warp', preset: 'flag', bend: 1 } },
      }),
      'ABCDEFGHIJ',
      measure,
    )!;
    expect(flag.glyphs.every((g) => g.rotation === 0)).toBe(true);
    expect(
      new Set(flag.glyphs.map((g) => Math.round(g.y))).size,
    ).toBeGreaterThan(1);
  });

  it('follows a path baseline normalised to the box', () => {
    const { d } = shapeBaseline(
      {
        kind: 'path',
        segments: [
          { x: 0, y: 0.5 },
          { x: 1, y: 0.5 },
        ],
      },
      400,
      200,
    );
    expect(d).toBe('M0 100L400 100');
  });
});

describe('text effect rendering', () => {
  it('stacks highlight, outlines and glyphs back to front', () => {
    const layer = textLayer({
      textEffects: {
        outlines: [
          { color: '#000000', width: 4 },
          { color: '#FFFFFF', width: 6 },
        ],
      },
      style: textLayerSchema.shape.style.parse({
        fontSize: 40,
        stroke: { color: '#FF0000', width: 2 },
      }),
    });
    const specs = textNodeSpecs(layer, 'en', null, measure);
    expect(specs.map((s) => s.key)).toEqual(['outline1', 'outline0', 'main']);
    expect(specs[0].config.strokeWidth).toBe(2 * (1 + 4 + 6));
    expect(specs[1].config.strokeWidth).toBe(2 * (1 + 4));
  });

  it('uses the warp node for shaped text', () => {
    const layer = textLayer({
      textEffects: { shape: { kind: 'warp', preset: 'wave', bend: 0.5 } },
    });
    const specs = textNodeSpecs(layer, 'en', null, measure);
    expect(specs.at(-1)?.kind).toBe('warp');
  });

  it('registers the warp shape for react-konva', () => {
    expect((Konva as unknown as Record<string, unknown>).CalqoWarpText).toBe(
      WarpText,
    );
    const node = new WarpText({
      width: 100,
      height: 40,
      glyphs: [{ text: 'A', x: 150, y: 20, rotation: 0, width: 10, scaleY: 1 }],
      font: 'normal 400 20px Inter',
      fontSize: 20,
      bounds: { x: 145, y: 10, width: 10, height: 20 },
    });
    expect(node.getClassName()).toBe('CalqoWarpText');
    expect(node.getSelfRect().width).toBeGreaterThan(150);
  });
});

describe('text effects export', () => {
  it('writes arcs as <textPath> and gradients natively', () => {
    const warnings: string[] = [];
    const svg = textEffectsSvg(
      textLayer({
        textEffects: {
          fill: {
            type: 'linear',
            angle: 0,
            stops: [
              { offset: 0, color: '#FF0000' },
              { offset: 1, color: '#0000FF' },
            ],
          },
          shape: { kind: 'arc', radius: 200, direction: 'up' },
        },
      }),
      'fr',
      warnings,
      measure,
    );
    expect(svg).toContain('<linearGradient');
    expect(svg).toMatch(/<textPath href="#calqoText\d+Path"/);
    expect(svg).toContain('BONJOUR');
    expect(warnings).toEqual([]);
  });

  it('writes warps as positioned vector glyphs', () => {
    const svg = textEffectsSvg(
      textLayer({
        textEffects: { shape: { kind: 'warp', preset: 'bulge', bend: 1 } },
      }),
      'en',
      [],
      measure,
    );
    expect(svg).not.toContain('textPath');
    expect(svg.match(/<text transform=/g)).toHaveLength(5);
    expect(svg).toContain('scale(1 ');
  });

  it('rasterizes only fills SVG cannot carry', () => {
    const image = textLayer({
      textEffects: { fill: { type: 'image', assetId: 'asset1', fit: 'cover' } },
    });
    expect(textEffectsNeedRaster(image)).toBe(true);
    expect(
      textEffectsNeedRaster(
        textLayer({
          textEffects: {
            highlight: { color: '#000000', padding: 4, radius: 2, opacity: 1 },
          },
        }),
      ),
    ).toBe(false);
    expect(collectAssetIds([image]).has('asset1')).toBe(true);
  });

  it('keeps gradient or highlight text native in HTML and rasterizes curves', () => {
    expect(
      rasterReasonForLayer(
        textLayer({
          textEffects: {
            highlight: { color: '#000000', padding: 4, radius: 2, opacity: 1 },
          },
        }),
      ),
    ).toBeNull();
    expect(
      rasterReasonForLayer(
        textLayer({
          textEffects: { shape: { kind: 'arc', radius: 100, direction: 'up' } },
        }),
      ),
    ).toBe('textEffects');
  });
});

describe('text effect editing', () => {
  it('patches, prunes and clears text effects', () => {
    const layer = textLayer();
    applyLayerPatch(layer, { textEffects: { outlines: [], fill: undefined } });
    expect(layer.textEffects).toBeUndefined();
    applyLayerPatch(layer, textEffectPreset('arcBadge', layer));
    expect(layer.textEffects?.shape).toMatchObject({
      kind: 'arc',
      radius: 240,
    });
    applyLayerPatch(layer, textEffectPreset('caption', layer));
    expect(layer.textEffects?.highlight?.color).toBe('#111827');
    expect(layer.textEffects?.shape?.kind).toBe('arc');
    applyLayerPatch(layer, textEffectPreset('plain', layer));
    expect(layer.textEffects).toBeUndefined();
  });

  it('scales radii, outlines and padding with the text', () => {
    const layer = textLayer({
      textEffects: {
        outlines: [{ color: '#000000', width: 4 }],
        highlight: { color: '#000000', padding: 10, radius: 6, opacity: 1 },
        shape: {
          kind: 'circle',
          radius: 100,
          direction: 'clockwise',
          startAngle: 0,
        },
      },
    });
    scaleLayerTree(layer, 2, 2);
    expect(layer.textEffects?.outlines?.[0].width).toBe(8);
    expect(layer.textEffects?.highlight?.padding).toBe(20);
    expect(layer.textEffects?.shape).toMatchObject({ radius: 200 });
  });

  it('builds brand looks from the palette and heading font', () => {
    const [caption, gradient] = brandTextPresets(
      { palette: ['#FFD60A', '#0A84FF'], headingFont: 'Playfair Display' },
      textLayer(),
    );
    expect(caption.patch.style).toMatchObject({
      fontFamily: 'Playfair Display',
      color: '#111827',
    });
    expect(gradient.patch.textEffects?.fill).toMatchObject({ type: 'linear' });
    expect(contrastColor('#111827')).toBe('#FFFFFF');
    expect(brandTextPresets({ palette: [] }, textLayer())).toEqual([]);
  });

  it('accepts text effects in MCP layer patches', () => {
    expect(
      layerPatchSchema.safeParse({
        textEffects: { shape: { kind: 'warp', preset: 'rise', bend: -0.4 } },
      }).success,
    ).toBe(true);
    expect(layerPatchSchema.safeParse({ textEffects: null }).success).toBe(
      true,
    );
  });

  it('reveals effect text piece by piece', () => {
    const layer = textLayer({
      textEffects: { outlines: [{ color: '#000000', width: 2 }] },
      animation: {
        mode: 'preset',
        enter: { kind: 'word-rise', duration: 800, delay: 0 },
      },
    } as unknown as Partial<TextLayer>);
    const result = compileClip({
      projectId: 'p',
      artboard: {
        id: 'ab',
        name: 'a',
        preset: 'ig-square',
        width: 1080,
        height: 1080,
        background: { type: 'solid', color: '#ffffff' },
        timing: { duration: 4000 },
        layers: [layer],
      } as never,
      locale: 'en',
      fps: 30,
      textMetrics: { width: (text: string) => text.length * 10 },
    });
    expect(result.clip.fragments).toHaveLength(1);
    expect(result.clip.layers).toHaveLength(0);
  });
});

describe('text effects import', () => {
  it('round-trips a project with every effect part through safeImportProject', () => {
    const project = createDefaultProject({ name: 'Doc' });
    const segments = Array.from({ length: 300 }, (_, i) => ({
      x: i / 299,
      y: 0.5 + 0.4 * Math.sin(i / 20),
    }));
    project.artboards[0].layers.push(
      textLayer({
        id: 'path-text',
        textEffects: {
          outlines: [
            { color: '#FFFFFF', width: 6 },
            { color: '#000000', width: 4 },
          ],
          highlight: { color: '#FFE600', padding: 10, radius: 6, opacity: 0.8 },
          shape: { kind: 'path', segments },
        },
      }),
      textLayer({
        id: 'arc-text',
        textEffects: { shape: { kind: 'arc', radius: 240, direction: 'down' } },
      }),
    );
    const imported = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.project.artboards[0].layers).toEqual(
        project.artboards[0].layers,
      );
    }
  });
});

describe('fitted curve presets', () => {
  it('sizes an arc and its box for the longest locale, about the centre', () => {
    const layer = textLayer({
      x: 100,
      y: 300,
      w: 300,
      h: 50,
      text: { en: 'SAVE THE DATE', fr: 'RÉSERVEZ VOTRE DATE DÈS MAINTENANT' },
    });
    const shape = { kind: 'arc', radius: 180, direction: 'up' } as const;
    const patch = fitShapedBox(layer, shape, ['en', 'fr'], measure);
    const fitted = structuredClone(layer);
    applyLayerPatch(fitted, patch);
    // FR is 34 chars × 10 px: the half-arc must hold 340 px at full size.
    const radius =
      fitted.textEffects?.shape?.kind === 'arc'
        ? fitted.textEffects.shape.radius
        : 0;
    expect(Math.PI * radius).toBeGreaterThanOrEqual(340);
    expect(fitted.x + fitted.w / 2).toBeCloseTo(layer.x + layer.w / 2, 0);
    expect(fitted.y + fitted.h / 2).toBeCloseTo(layer.y + layer.h / 2, 0);
    for (const locale of ['en', 'fr'])
      expect(detectTextOverflow(fitted, locale, measure)).toBeUndefined();
  });

  it('leaves warps alone', () => {
    const layer = textLayer();
    const shape = { kind: 'warp', preset: 'wave', bend: 0.5 } as const;
    expect(fitShapedBox(layer, shape, ['en'], measure)).toEqual({
      textEffects: { shape },
    });
  });
});

it('extrudes editable glyphs back to front in the canvas and SVG', () => {
  const extrusion = { angle: 90, depth: 4, color: '#334455' };
  const layer = textLayer({ textEffects: { extrusion } });
  const specs = textNodeSpecs(layer, 'fr', null, measure);
  expect(specs.map(s => s.config.y)).toEqual([4, 3, 2, 1, 0]);
  expect(specs[0].config.fill).toBe(extrusion.color);
  expect(specs.at(-1)?.key).toBe('main');
  expect(textEffectsSvg(layer, 'fr', [], measure)).toContain('translate(0 4)');
  expect(textLayerSchema.safeParse({ ...layer, textEffects: {
    extrusion: { ...extrusion, depth: 5000 },
  } }).success).toBe(false);
  applyLayerPatch(layer, { textEffects: { extrusion: undefined } });
  expect(layer.textEffects).toBeUndefined();
});
