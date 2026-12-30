import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeInsertAgentSvg } from '@/editor/mcp/agentSvg';
import { prepareApplyOperations } from '@/editor/mcp/executor';
import { McpOperationError } from '@/editor/mcp/operationSchemas';
import { undoProject } from '@/editor/commands/projectCommands';
import { createDefaultProject, type CalqoProject } from '@/lib/schema';
import { historyStore } from '@/lib/state/historyStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

const adapterMocks = vi.hoisted(() => ({
  assetStorage: {
    saveAsset: vi.fn(),
    getAssetBlob: vi.fn(),
    getAssetMeta: vi.fn(),
    deleteAsset: vi.fn(),
    restoreAsset: vi.fn(),
  },
}));

vi.mock('@/lib/adapters', () => adapterMocks);

const STAR =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 12'><path d='M0 12 L12 0 L24 12 Z' fill='#FACC15'/></svg>";

function openProject(): CalqoProject {
  const project = createDefaultProject({ name: 'Agent SVG test' });
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id, true);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  return project;
}

let stored: Blob | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  stored = undefined;
  adapterMocks.assetStorage.saveAsset.mockImplementation(
    async (_projectId: string, blob: Blob, meta: Record<string, unknown>) => {
      stored = blob;
      return {
        id: 'asset-svg-1',
        storageKey: 'asset-svg-1',
        createdAt: '2026-12-19T00:00:00.000Z',
        ...meta,
      };
    },
  );
  adapterMocks.assetStorage.deleteAsset.mockResolvedValue(undefined);
});

afterEach(() => {
  projectStore.setState({ projects: {}, saveState: {} });
  historyStore.setState({ histories: {} });
  selectionStore.setState({
    activeArtboardId: null,
    selectedLayerIds: [],
    hoveredLayerId: null,
  });
  workspaceStore.setState({ openTabIds: [], activeProjectId: null });
});

describe('calqo_insert_svg', () => {
  it('adds sanitized markup as one svg layer in one undo step', async () => {
    const project = openProject();
    const artboard = project.artboards[0];
    const result = await executeInsertAgentSvg({
      svg: STAR.replace('<path', "<script>alert(1)</script><path onclick='x()'"),
      name: 'Peak',
      w: 240,
      color: '#FFFFFF',
    });

    const markup = await stored!.text();
    expect(stored!.type).toBe('image/svg+xml');
    expect(markup).not.toMatch(/script|onclick/);
    expect(markup).toContain("width=\"24\"");

    const layers = projectStore.getState().projects[project.id].artboards[0]
      .layers;
    const layer = layers.find((candidate) => candidate.id === result.layerId);
    expect(layer).toMatchObject({
      type: 'svg',
      name: 'Peak',
      assetId: 'asset-svg-1',
      w: 240,
      h: 120,
      color: '#FFFFFF',
      x: (artboard.width - 240) / 2,
      y: (artboard.height - 120) / 2,
    });
    expect(
      projectStore.getState().projects[project.id].assets.map((a) => a.id),
    ).toContain('asset-svg-1');
    expect(selectionStore.getState().selectedLayerIds).toEqual([
      result.layerId,
    ]);

    undoProject(project.id);
    const undone = projectStore.getState().projects[project.id];
    expect(undone.artboards[0].layers).toHaveLength(artboard.layers.length);
    expect(undone.assets.some((a) => a.id === 'asset-svg-1')).toBe(false);
  });

  it('fits a large SVG inside the artboard when no size is given', async () => {
    const project = openProject();
    const { width, height } = project.artboards[0];
    const result = await executeInsertAgentSvg({
      svg: `<svg viewBox='0 0 ${width * 4} ${height * 2}'><rect width='10' height='10'/></svg>`,
    });
    const layer = projectStore
      .getState()
      .projects[project.id].artboards[0].layers.find(
        (candidate) => candidate.id === result.layerId,
      )!;
    expect(layer.w).toBeCloseTo(width);
    expect(layer.h).toBeCloseTo(height / 2);
  });

  it('refuses markup that is not one SVG element without storing it', async () => {
    openProject();
    await expect(
      executeInsertAgentSvg({ svg: '<div>not svg</div>' }),
    ).rejects.toBeInstanceOf(McpOperationError);
    await expect(
      executeInsertAgentSvg({ svg: '<svg viewBox="0 0 1 1"></svg>' }),
    ).rejects.toMatchObject({
      payload: { code: 'VALIDATION_FAILED' },
    });
    expect(adapterMocks.assetStorage.saveAsset).not.toHaveBeenCalled();
  });

  it('removes the stored asset when the project changed meanwhile', async () => {
    const project = openProject();
    await expect(
      executeInsertAgentSvg(
        { svg: STAR, baseRevision: 'stale' },
        () => undefined,
      ),
    ).rejects.toMatchObject({ payload: { code: 'REVISION_MISMATCH' } });
    expect(
      projectStore.getState().projects[project.id].artboards[0].layers,
    ).toHaveLength(project.artboards[0].layers.length);
  });
});

describe('tool description examples', () => {
  const tools = readFileSync(
    resolve(__dirname, '../../../src-tauri/src/mcp/tools.rs'),
    'utf8',
  );
  const description = (name: string) => {
    const match = new RegExp(
      `name = "${name}",\\s*description = r##"([\\s\\S]*?)"##`,
    ).exec(tools);
    if (!match) throw new Error(`no description for ${name}`);
    return match[1];
  };

  it('copyable operations apply cleanly to a new project', () => {
    openProject();
    const examples = description('calqo_apply_and_preview')
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => JSON.parse(line.slice(line.indexOf(': ') + 2)));
    expect(examples.map((op) => op.type)).toEqual([
      'setArtboardBackground',
      'addLayer',
      'addLayer',
      'addLayer',
      'updateLayer',
    ]);
    const { simulated } = prepareApplyOperations({ operations: examples });
    expect(simulated.warnings).toEqual([]);
  });

  it('the SVG example inserts one layer', async () => {
    openProject();
    const line = description('calqo_insert_svg')
      .split('\n')
      .find((candidate) => candidate.startsWith('Example: '))!;
    const result = await executeInsertAgentSvg(
      JSON.parse(line.slice('Example: '.length)),
    );
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});
