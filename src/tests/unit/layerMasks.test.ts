import { describe, it, expect } from 'vitest';
import {
  createDefaultProject,
  layerMaskSchema,
  safeImportProject,
  type CalqoLayer,
  type LayerMask,
} from '@/lib/schema';
import { documentBudgetError } from '@/lib/schema/budgets';
import { maskBinding, resolveMasks } from '@/editor/canvas/layerMask';
import { applyLayerPatch, cloneLayersWithNewIds } from '@/editor/utils/layers';
import { createShapeLayer } from '@/editor/commands/projectCommands';
import { layerPatchSchema } from '@/editor/mcp/operationSchemas';

const stroke = {
  mode: 'erase',
  hardness: 0.5,
  size: 20,
  opacity: 0.8,
  points: [0, 0.5, 1, 0.5],
} as const;
const shape = () => createShapeLayer('rect', 0, 0, 100, 100);
describe('layer masks', () => {
  it('round trips every mask and supports nullable MCP patches', () => {
    const masks: LayerMask[] = [
      { kind: 'shape', shape: 'hexagon' },
      { kind: 'linear', angle: 90, invert: true },
      { kind: 'radial', radius: 0.5, disabled: true },
      {
        kind: 'brush',
        feather: 8,
        maskStrokes: [{ ...stroke, points: [...stroke.points] }],
      },
      { kind: 'clip', sourceId: 'base' },
    ];
    const project = createDefaultProject();
    project.artboards[0].layers = [
      { ...shape(), id: 'base' },
      ...masks.map((layerMask) => ({ ...shape(), layerMask })),
    ];
    const result = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(
      result.ok &&
        result.project.artboards[0].layers.slice(1).map((l) => l.layerMask),
    ).toEqual(masks);
    const layer = shape();
    for (const layerMask of [...masks, null]) {
      applyLayerPatch(layer, layerPatchSchema.parse({ layerMask }));
      expect(layer.layerMask).toEqual(layerMask ?? undefined);
    }
  });
  it('bounds stroke counts, coordinates, brush settings and blur before replay', () => {
    const brush = (patch: object) => ({
      kind: 'brush',
      maskStrokes: [{ ...stroke, ...patch }],
    });
    for (const patch of [
      { points: [] },
      { points: [1, 1, 1] },
      { points: [1, 2] },
      { size: -1 },
      { opacity: 2 },
      { hardness: 2 },
      { mode: 'multiply' },
    ])
      expect(layerMaskSchema.safeParse(brush(patch)).success).toBe(false);
    expect(
      layerMaskSchema.safeParse({ ...brush({}), feather: 101 }).success,
    ).toBe(false);
    expect(
      documentBudgetError({ maskStrokes: Array(2001).fill(stroke) }),
    ).toContain('maskStrokes');
  });
  it('binds by sibling ID across reordering and duplication without changing the saved layers', () => {
    const source = shape(),
      target = shape(),
      middle = shape();
    target.layerMask = { kind: 'clip', sourceId: source.id };
    const input = [source, middle, target];
    const rendered = resolveMasks(input);
    expect(rendered.map((l) => l.id)).toEqual([middle.id, target.id]);
    expect(maskBinding(rendered[1])?.source).toBe(source);
    expect(maskBinding(target)).toBeUndefined();
    const [copy, base] = cloneLayersWithNewIds([target, source]);
    expect(copy.layerMask).toEqual({ kind: 'clip', sourceId: base.id });
    expect(base.id).not.toBe(source.id);
    const group: CalqoLayer = { ...shape(), type: 'group', children: input };
    const [cloned] = cloneLayersWithNewIds([group]);
    if (cloned.type !== 'group') throw Error('Missing group');
    expect(cloned.children[2].layerMask).toEqual({
      kind: 'clip',
      sourceId: cloned.children[0].id,
    });
  });
  it('releases disabled clips, missing sources and cycles', () => {
    const a = shape(),
      b = shape();
    a.layerMask = { kind: 'clip', sourceId: b.id, disabled: true };
    expect(resolveMasks([a, b])).toEqual([a, b]);
    a.layerMask.disabled = false;
    expect(resolveMasks([a])).toEqual([a]);
    b.layerMask = { kind: 'clip', sourceId: a.id };
    expect(resolveMasks([a, b])).toEqual([a, b]);
  });
});
