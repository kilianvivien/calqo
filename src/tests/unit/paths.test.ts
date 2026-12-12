import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  shapeLayerSchema,
  safeImportProject,
  pathSegmentsSchema,
} from '@/lib/schema';
import { documentBudgetError } from '@/lib/schema/budgets';
import {
  editNode,
  contours,
  worldNodes,
  splitEdge,
  pathData,
  pathBox,
  joinPaths,
} from '@/editor/paths/geometry';
import {
  addLayerOperationSchema,
  layerPatchSchema,
} from '@/editor/mcp/operationSchemas';
import { serializeLayer } from '@/editor/export/svgExport';

const curve = [
  { x: 0, y: 0, outY: 100 },
  { x: 100, y: 0, inY: 100 },
];
const path = shapeLayerSchema.parse({
  name: 'Logo',
  id: 'logo',
  type: 'shape',
  shape: 'path',
  ...pathBox(curve),
  fillRule: 'evenodd',
});
describe('cubic paths', () => {
  it('bounds cubic extrema and preserves geometry when splitting', () => {
    expect(path.h).toBe(75);
    expect(pathData(worldNodes(path))).toBe('M0 0C0 100 100 100 100 0');
    const [a, b, c] = splitEdge(curve[0], curve[1]);
    expect(b).toMatchObject({ x: 50, y: 75 });
    expect(splitEdge(a, b)[1].x).toBeCloseTo(
      splitEdge(curve[0], curve[1], 0.25)[1].x,
    );
    expect(splitEdge(b, c)[1].y).toBeCloseTo(
      splitEdge(curve[0], curve[1], 0.75)[1].y,
    );
    expect(pathData(worldNodes({ ...path, w: 200, h: 150 }))).toBe(
      'M0 0C0 200 200 200 200 0',
    );
  });
  it('edits anchors on open, closed and compound paths', () => {
    const three = editNode(curve, 0, 'insert');
    expect(editNode(three, 1, 'corner')[1].smooth).toBe(false);
    expect(editNode(three, 1, 'smooth')[1].smooth).toBe(true);
    const closed = editNode(three, 2, 'close');
    expect(editNode(closed, 2, 'insert').at(-1)?.close).toBe(true);
    expect(editNode(closed, 2, 'delete').at(-1)?.close).toBe(true);
    expect(editNode(closed, 1, 'break')).toHaveLength(4);
    const parts = editNode(three, 1, 'break');
    expect(contours(parts)).toHaveLength(2);
    expect(contours(editNode(parts, 0, 'join'))).toHaveLength(1);
    expect(
      joinPaths(curve, [
        { x: 200, y: 0 },
        { x: 102, y: 0 },
      ])[2].x,
    ).toBe(102);
  });
  it('requires valid bounded subpaths and rejects orphan geometry', () => {
    expect(
      shapeLayerSchema.safeParse({ ...path, pathSegments: undefined }).success,
    ).toBe(false);
    expect(shapeLayerSchema.safeParse({ ...path, shape: 'rect' }).success).toBe(
      false,
    );
    expect(
      pathSegmentsSchema.safeParse([curve[0], { ...curve[1], move: true }])
        .success,
    ).toBe(false);
    expect(
      pathSegmentsSchema.safeParse([
        ...curve,
        { ...curve[0], close: true },
        curve[1],
      ]).success,
    ).toBe(false);
    expect(
      documentBudgetError({ pathSegments: Array(20001).fill(curve[0]) }),
    ).toBeTruthy();
  });
  it('round-trips through v3, MCP and native SVG', () => {
    const project = createDefaultProject();
    project.artboards[0].layers = [path];
    const result = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(result.ok).toBe(true);
    expect(
      addLayerOperationSchema.safeParse({ type: 'addLayer', layer: path })
        .success,
    ).toBe(true);
    expect(
      layerPatchSchema.safeParse({ pathSegments: curve, fillRule: 'evenodd' })
        .success,
    ).toBe(true);
    expect(serializeLayer(path, new Map(), 'en', [])).toContain(
      'fill-rule="evenodd"',
    );
  });
});
