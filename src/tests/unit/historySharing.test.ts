import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultProject } from '@/lib/schema';
import {
  addLayerToActiveArtboard,
  createShapeLayer,
  editProject,
  redoProject,
  undoProject,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import { historyStore } from '@/lib/state/historyStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';

function setup() {
  const project = createDefaultProject();
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  const ids = [0, 1, 2].map((i) => {
    const layer = createShapeLayer('rect', i * 10, 0, 40, 30);
    addLayerToActiveArtboard(project.id, layer);
    return layer.id;
  });
  historyStore.getState().clear(project.id);
  const current = () => projectStore.getState().projects[project.id];
  const layer = (id: string) =>
    current().artboards[0].layers.find((l) => l.id === id)!;
  return { id: project.id, ids, current, layer };
}

describe('undo history', () => {
  beforeEach(() => historyStore.setState({ histories: {} }));

  it('shares unchanged layers between steps', () => {
    const { id, ids, layer } = setup();
    const untouched = layer(ids[1]);
    updateLayerInActiveArtboard(id, ids[0], { x: 500 });
    const step = historyStore.getState().histories[id].past.at(-1)!;
    expect(step.artboards[0].layers.find((l) => l.id === ids[1])).toBe(untouched);
    undoProject(id);
    expect(layer(ids[1])).toBe(untouched);
  });

  it('restores every one of 80 steps after later edits, undo and redo', () => {
    const { id, ids, current } = setup();
    const states = [JSON.stringify(current().artboards)];
    for (let i = 1; i <= 80; i++) {
      updateLayerInActiveArtboard(id, ids[i % 3], { x: i * 7, y: -i });
      states.push(JSON.stringify(current().artboards));
    }
    for (let i = 79; i >= 0; i--) {
      undoProject(id);
      expect(JSON.stringify(current().artboards)).toBe(states[i]);
    }
    for (let i = 1; i <= 80; i++) {
      redoProject(id);
      expect(JSON.stringify(current().artboards)).toBe(states[i]);
    }
  });

  it('refuses writes to a step, even one that never went through the store', () => {
    const project = createDefaultProject();
    historyStore.getState().push(project.id, project);
    const step = historyStore.getState().histories[project.id].past[0];
    expect(() => {
      step.artboards[0].name = 'changed';
    }).toThrow(TypeError);
  });

  it('does not alter a step when a nested value is edited later', () => {
    const { id, ids, layer } = setup();
    editProject(id, (draft) => { draft.artboards[0].layers[0].name = 'before'; });
    updateLayerInActiveArtboard(id, ids[0], { x: 1 });
    editProject(id, (draft) => { draft.artboards[0].layers[0].name = 'after'; });
    undoProject(id);
    expect(layer(ids[0]).name).toBe('before');
  });
});
