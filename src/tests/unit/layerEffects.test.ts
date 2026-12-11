import { describe, expect, it } from 'vitest';
import {
  BLEND_MODES,
  createDefaultProject,
  layerEffectsSchema,
  safeImportProject,
  type CalqoLayer,
  type StackEffect,
} from '@/lib/schema';
import { documentBudgetError } from '@/lib/schema/budgets';
import { defaultEffects } from '@/editor/brand/layerStyles';
import {
  effectPadding,
  descendantPadding,
  isolatedGroup,
  renderEffectStack,
} from '@/editor/canvas/layerEffects';
import { layerPatchSchema } from '@/editor/mcp/operationSchemas';
import { applyLayerPatch } from '@/editor/utils/layers';
import { createShapeLayer } from '@/editor/commands/projectCommands';
import { analyzeHtmlFidelity } from '@/editor/export/htmlLayoutExport';
import { collectLayerExportIssues } from '@/editor/export/exportReadiness';
import { blendCss } from '@/editor/export/styleConversions';

function paint(values: number[], stack: StackEffect[]) {
  const data = new Uint8ClampedArray(values);
  renderEffectStack(
    { data, width: data.length / 4, height: 1 } as ImageData,
    stack,
    0,
  );
  return [...data];
}
const black = [0, 0, 0, 255],
  white = [255, 255, 255, 255],
  clear = [0, 0, 0, 0];
const shadow = {
  type: 'dropShadow',
  color: '#ff0000',
  opacity: 1,
  offsetX: 1,
  offsetY: 0,
  blur: 0,
} as const;

describe('layer effects', () => {
  it('round-trips every blend mode and stack in v3, including group patches', () => {
    const project = createDefaultProject();
    const base = createShapeLayer('rect', 0, 0, 100, 100);
    const group: CalqoLayer = {
      name: 'Group',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      opacity: 1,
      rotation: 0,
      visible: true,
      locked: false,
      type: 'group',
      id: 'group',
      children: [base],
    };
    expect(isolatedGroup(group)).toBe(false);
    const patch = layerPatchSchema.parse({
      isolated: true,
      blendMode: 'soft-light',
      effects: { stack: [shadow] },
    });
    applyLayerPatch(group, patch);
    expect(isolatedGroup(group)).toBe(true);
    expect(blendCss(group)).toContain(
      'mix-blend-mode:soft-light;isolation:isolate;',
    );
    project.artboards[0].layers = [
      group,
      ...BLEND_MODES.map((blendMode) => ({
        ...base,
        id: blendMode,
        blendMode,
      })),
    ];
    const result = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(result.ok && result.project.artboards[0].layers).toMatchObject(
      project.artboards[0].layers,
    );
    expect(BLEND_MODES).toHaveLength(16);
    base.effects = { stack: [defaultEffects.duotone] };
    expect(safeImportProject(project).ok).toBe(false);
    expect(
      layerEffectsSchema.safeParse({ stack: Object.values(defaultEffects) })
        .success,
    ).toBe(true);
  });
  it('bounds stack length, offsets, color values and opacity', () => {
    const stack = Array(17).fill(shadow);
    expect(documentBudgetError({ stack })).toContain('stack');
    for (const effects of [
      { stack },
      ...[
        { color: 'invalid' },
        { offsetX: -201 },
        { blur: 101 },
        { opacity: 2 },
      ].map((patch) => ({ stack: [{ ...shadow, ...patch }] })),
    ]) {
      expect(layerEffectsSchema.safeParse(effects).success).toBe(false);
    }
  });
  it('composites multiple shadows from the same silhouette and preserves clear pixels', () => {
    expect(
      paint(
        [...clear, ...white, ...clear, ...clear],
        [shadow, { ...shadow, offsetX: -1, color: '#00ff00' }],
      ),
    ).toEqual([0, 255, 0, 255, ...white, 255, 0, 0, 255, ...clear]);
    expect(effectPadding([{ ...shadow, offsetX: -22, blur: 9 }])).toBe(32);
    const shape = {
      ...createShapeLayer('rect', 0, 0, 50, 50),
      effects: { stack: [shadow] },
    };
    expect(
      descendantPadding({ ...shape, type: 'group', children: [shape] }),
    ).toBe(1);
  });
  it('clips inner shadows and inner glow to the original alpha', () => {
    expect(
      paint(
        [...clear, ...white, ...white],
        [{ ...shadow, type: 'innerShadow' }],
      ),
    ).toEqual([...clear, 255, 0, 0, 255, ...white]);
    const inner = paint(
      [...clear, ...black, ...clear],
      [{ type: 'innerGlow', color: '#ffffff', opacity: 1, blur: 2 }],
    );
    expect(inner.slice(0, 4)).toEqual(clear);
    expect(inner[4]).toBeGreaterThan(0);
    const outer = paint(
      [...clear, ...black, ...clear],
      [{ type: 'outerGlow', color: '#ffffff', opacity: 1, blur: 2 }],
    );
    expect(outer[3]).toBeGreaterThan(0);
    expect(outer.slice(4, 8)).toEqual(black);
  });
  it('interpolates gradients by position and duotone by luminance, in order', () => {
    const ends = { color: '#0000ff', endColor: '#ff0000', opacity: 1 };
    expect(paint([...white, ...black], [{ ...ends, type: 'duotone' }])).toEqual(
      [255, 0, 0, 255, 0, 0, 255, 255],
    );
    expect(
      paint(
        [...white, ...black],
        [{ ...ends, type: 'gradientOverlay', angle: 0 }],
      ),
    ).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
    expect(
      paint(
        [0, 0, 0, 96],
        [
          { ...ends, type: 'duotone' },
          { type: 'colorOverlay', color: '#00ff00', opacity: 1 },
        ],
      ),
    ).toEqual([0, 255, 0, 96]);
  });
  it('reports the affected layer in export preflight', () => {
    const board = createDefaultProject().artboards[0];
    board.layers = [
      {
        ...createShapeLayer('rect', 0, 0, 50, 50),
        name: 'Badge',
        effects: { stack: [shadow] },
      },
    ];
    expect(analyzeHtmlFidelity([board])).toContainEqual(
      expect.objectContaining({ layerName: 'Badge', reason: 'effects' }),
    );
    expect(collectLayerExportIssues([board], ['en'], true)).toContainEqual(
      expect.objectContaining({
        key: 'export.warnSvgEffects',
        params: expect.objectContaining({ layer: 'Badge' }),
      }),
    );
  });
});
