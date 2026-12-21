import { beforeEach, describe, expect, it } from 'vitest';
import { previewPathOperation } from '@/editor/commands/projectCommands';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoProject,
} from '@/lib/schema';
import { historyStore } from '@/lib/state/historyStore';
import { projectStore } from '@/lib/state/projectStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

const square = (id: string, x: number, extra: object = {}) => ({
  id,
  name: id,
  type: 'shape',
  shape: 'rect',
  x,
  y: 0,
  w: 100,
  h: 100,
  fill: { type: 'solid', color: '#000000' },
  ...extra,
});

function open(): CalqoProject {
  const base = createDefaultProject({ name: 'Boolean preview' });
  const result = safeImportProject({
    ...base,
    artboards: [
      {
        ...base.artboards[0],
        layers: [
          square('a', 0),
          square('b', 50),
          square('locked', 20, { locked: true }),
        ],
      },
    ],
  });
  if (!result.ok) throw new Error(result.error);
  projectStore.getState().upsertProject(result.project);
  workspaceStore.getState().openTab(result.project.id, true);
  return projectStore.getState().projects[result.project.id];
}

describe('previewPathOperation', () => {
  beforeEach(() => {
    projectStore.setState({ projects: {} });
    historyStore.setState({ histories: {} });
  });

  it('returns the combined outline without editing the project', async () => {
    const project = open();
    const preview = await previewPathOperation(
      project.id,
      ['a', 'b'],
      'union',
      'en',
    );
    expect(preview?.d).toMatch(/^M/);
    // Union of two overlapping squares spans 0..150.
    expect(preview?.d).toContain('150');
    expect(projectStore.getState().projects[project.id]).toBe(project);
    expect(
      historyStore.getState().histories[project.id]?.past.length ?? 0,
    ).toBe(0);
  });

  it('refuses locked operands and single layers', async () => {
    const project = open();
    expect(
      await previewPathOperation(project.id, ['a', 'locked'], 'union', 'en'),
    ).toBeNull();
    expect(
      await previewPathOperation(project.id, ['a'], 'union', 'en'),
    ).toBeNull();
  });
});
