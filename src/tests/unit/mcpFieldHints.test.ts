import { afterEach, describe, expect, it } from 'vitest';
import { executeValidateOperations } from '@/editor/mcp/executor';
import { createDefaultProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

const text = {
  type: 'text',
  id: 'title',
  name: 'Title',
  x: 0,
  y: 0,
  w: 400,
  h: 100,
  text: { en: 'Merry Christmas' },
};

function open() {
  const project = createDefaultProject({ name: 'Hints' });
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id, true);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
}

function message(operations: unknown[]) {
  const result = executeValidateOperations({ operations });
  return result.valid ? null : (result.error?.message ?? '');
}

afterEach(() => {
  projectStore.setState({ projects: {}, saveState: {} });
  workspaceStore.setState({ openTabIds: [], activeProjectId: null });
});

describe('misplaced field hints', () => {
  it('rejects typography beside a text layer instead of dropping it', () => {
    open();
    expect(
      message([
        {
          type: 'addLayer',
          layer: { ...text, style: {}, fontFamily: 'Inter', color: '#fff' },
        },
      ]),
    ).toContain('fontFamily, color go inside operations[0].layer.style');
    expect(
      message([{ type: 'addLayer', layer: { ...text, fontSize: 40 } }]),
    ).toContain('fontSize goes inside operations[0].layer.style');
  });

  it('points a patched text colour into style but keeps svg tints valid', () => {
    open();
    expect(
      message([{ type: 'addLayer', layer: { ...text, style: {} } }]),
    ).toBeNull();
    const project = Object.values(projectStore.getState().projects)[0];
    projectStore.getState().upsertProject({
      ...project,
      artboards: [
        {
          ...project.artboards[0],
          layers: [
            { ...text, style: {}, rotation: 0, opacity: 1, visible: true, locked: false } as never,
          ],
        },
        ...project.artboards.slice(1),
      ],
    });
    expect(
      message([
        { type: 'updateLayer', layerId: 'title', patch: { color: '#fff', fontSize: 40 } },
      ]),
    ).toContain('color, fontSize go inside operations[0].patch.style');
    expect(
      message([
        { type: 'updateLayer', layerId: 'title', patch: { style: { color: '#fff' } } },
      ]),
    ).toBeNull();
  });

  it('explains swapped addLayer and updateLayer shapes', () => {
    open();
    expect(
      message([{ type: 'addLayer', layerId: 'title', patch: { y: 1 } }]),
    ).toContain('To change an existing layer, use { "type": "updateLayer"');
    expect(
      message([{ type: 'updateLayer', layer: { ...text, style: {} } }]),
    ).toContain('To create a layer, use { "type": "addLayer"');
    expect(message([{ type: 'addText', text: 'Hi' }])).toContain(
      'There is no "addText" operation',
    );
  });
});
