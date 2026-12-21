import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BrowserMenu } from '@/app/commands/CommandMenu';
import { CanvasContextMenu } from '@/editor/canvas/CanvasContextMenu';
import { PropertiesPane } from '@/app/shell/inspector/PropertiesPane';
import {
  createDefaultProject,
  safeImportProject,
  type ShapeLayer,
} from '@/lib/schema';
import {
  BRUSH_STYLE_IDS,
  BRUSH_STYLES,
  createFreehandLayer,
  createShapeLayer,
} from '@/editor/commands/projectCommands';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import i18n from '@/lib/i18n';

beforeEach(async () => {
  await i18n.changeLanguage('en');
  const project = createDefaultProject();
  const layer = createShapeLayer('rect', 12, 12, 100, 100);
  project.artboards[0].layers = [layer];
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  selectionStore.getState().selectOne(layer.id);
  useWorkspaceStore.getState().openTab(project.id, true);
  useUiStore.getState().setActiveTool('select');
});
it('opens the brush inspector over a previous selection and previews the selected preset', () => {
  render(
    <>
      <BrowserMenu />
      <PropertiesPane />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Main menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Brush' }));
  const preview = screen.getByRole('img', { name: 'Brush preview' });
  expect(preview.querySelector('polyline')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Petal' }));
  expect(preview.querySelector('polygon')).toBeTruthy();
  expect(useUiStore.getState().shapeDefaults.brushStyle).toBe('petal');
});
it('hides invalid grouping and routes an alignment from the canvas menu', () => {
  const onClose = vi.fn();
  render(<CanvasContextMenu x={30} y={490} height={600} hasSelection onClose={onClose} />);
  expect(screen.queryByRole('menuitem', { name: 'Ungroup' })).toBeNull();
  expect(screen.getByRole('menu').closest('[data-canvas-menu]')).toHaveStyle({
    bottom: 'calc(100% - 490px)',
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'More actions' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Align left' }));
  const id = useWorkspaceStore.getState().activeProjectId!;
  expect(projectStore.getState().projects[id].artboards[0].layers[0].x).toBe(0);
  expect(onClose).toHaveBeenCalled();
});
it('reopens every brush with its identity, flow and flattened dynamics, including legacy strokes', () => {
  const project = createDefaultProject();
  const points = Array.from({ length: 50 }, (_, i) => [
    i * 4,
    Math.sin(i) * 10,
  ]).flat();
  const layers = BRUSH_STYLE_IDS.map(
    (brushStyle) =>
      createFreehandLayer(
        points,
        {
          ...useUiStore.getState().shapeDefaults,
          brushStyle,
          brushOpacity: 50,
          brushDynamics: 0,
        },
        [0.2, 0.8],
      ) as ShapeLayer,
  );
  const legacy = { ...layers[0], id: 'legacy' };
  delete legacy.brushStyle;
  project.artboards[0].layers = [...layers, legacy];
  const result = safeImportProject(project);
  if (!result.ok) throw new Error(JSON.stringify(result));
  const saved = result.project.artboards[0].layers as ShapeLayer[];
  expect(saved.at(-1)?.brushStyle).toBeUndefined();
  BRUSH_STYLE_IDS.forEach((id, i) => {
    expect(saved[i].brushStyle).toBe(id);
    expect(saved[i].opacity).toBeCloseTo(BRUSH_STYLES[id].opacity / 2);
    for (const width of saved[i].pointWidths ?? [])
      expect(width).toBeCloseTo(saved[i].stroke!.width);
  });
});

it('recalls brush-specific settings without changing the current ink color', () => {
  const change = useUiStore.getState().setShapeDefaults;
  change({ brushStyle: 'wash', brushSize: 32, brushOpacity: 64 });
  change({ brushStyle: 'pencil', brushSize: 3, stroke: '#cc2211' });
  change({ brushStyle: 'wash' });
  expect(useUiStore.getState().shapeDefaults).toMatchObject({
    brushSize: 32,
    brushOpacity: 64,
    stroke: '#cc2211',
  });
});
