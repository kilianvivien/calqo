import { afterEach, describe, expect, it, vi } from 'vitest';
import { installWorkspaceViews } from '@/app/workspaceViews';
import {
  installDocumentSession,
  restoreAccess,
} from '@/editor/export/documentSession';
import { saveNativeProjectFile } from '@/editor/export/calqoFile';
import { createTextLayer } from '@/editor/commands/projectCommands';
import { files, workspaceSession } from '@/lib/adapters';
import { createDefaultProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { desktopFileStore as disk } from '@/lib/state/desktopFileStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { useUiStore } from '@/lib/state/uiStore';

const original = { ...files };
let stop = () => {};
afterEach(() => {
  stop();
  for (const key of Object.keys(files)) {
    if (!(key in original)) Reflect.deleteProperty(files, key);
  }
  workspaceStore.setState({ openTabIds: [], activeProjectId: null });
  projectStore.setState({ projects: {}, saveState: {} });
  disk.setState({ files: {}, recent: [] });
  localStorage.clear();
});

describe('workspace restart', () => {
  it('restores a different board, selection and viewport per tab and drops deleted layers', () => {
    const a = createDefaultProject();
    const b = createDefaultProject();
    const board = createDefaultProject().artboards[0];
    const text = createTextLayer(a, 0, 0);
    board.layers.push(text);
    a.artboards.push(board);
    stop = installWorkspaceViews();
    projectStore.getState().upsertProject(a);
    workspaceStore.getState().openTab(a.id);
    selectionStore.getState().setActiveArtboard(board.id);
    selectionStore.getState().setSelection([text.id, 'deleted']);
    useUiStore.getState().setViewport({ zoom: 2, pan: { x: 25, y: -12 } });
    projectStore.getState().upsertProject(b);
    workspaceStore.getState().openTab(b.id);
    expect(selectionStore.getState().selectedLayerIds).toEqual([]);
    useUiStore.getState().setZoom(0.75);
    window.dispatchEvent(new Event('pagehide'));
    stop();
    projectStore.setState({ projects: {} });
    stop = installWorkspaceViews();
    projectStore.getState().upsertProject(b);
    expect(useUiStore.getState().zoom).toBe(0.75);
    projectStore.getState().upsertProject(a);
    workspaceStore.getState().setActiveTab(a.id);
    expect(selectionStore.getState()).toMatchObject({
      activeArtboardId: board.id,
      selectedLayerIds: [text.id],
    });
    expect(useUiStore.getState()).toMatchObject({
      zoom: 2,
      pan: { x: 25, y: -12 },
      viewFitted: false,
    });
    workspaceStore.getState().closeTab(a.id);
    expect(workspaceSession.read('views')).not.toHaveProperty(a.id);
    expect(useUiStore.getState().zoom).toBe(0.75);
  });

  it('persists ten unique recent paths and keeps live links when clearing the menu', async () => {
    files.rememberDocuments = vi.fn().mockResolvedValue(undefined);
    files.restoreDocument = vi.fn().mockResolvedValue(true);
    workspaceStore.getState().openTab('open');
    stop = installDocumentSession();
    for (let i = 0; i < 12; i++)
      disk.getState().linkFile('open', '/' + i + '.calqo');
    disk.getState().markUnsaved('open');
    disk.getState().promote('/5.calqo');
    stop();
    disk.setState({ files: {}, recent: [] });
    stop = installDocumentSession();
    await restoreAccess('/11.calqo');
    expect(disk.getState().files.open).toMatchObject({
      path: '/11.calqo',
      diskState: 'unsaved',
    });
    expect(disk.getState().recent).toHaveLength(10);
    expect(disk.getState().recent[0]).toBe('/5.calqo');
    expect(new Set(disk.getState().recent).size).toBe(10);
    disk.getState().clearRecent();
    await restoreAccess('/11.calqo');
    expect(files.rememberDocuments).toHaveBeenLastCalledWith(
      ['/11.calqo'],
      null,
    );
  });

  it('keeps the local tab when its drive is unavailable and never silently overwrites a replacement', async () => {
    const project = createDefaultProject();
    const id = project.id;
    projectStore.getState().upsertProject(project);
    workspaceStore.getState().openTab(id);
    files.rememberDocuments = vi.fn().mockResolvedValue(undefined);
    files.restoreDocument = vi.fn().mockResolvedValue(false);
    files.writeTextFileToDisk = vi.fn();
    files.saveTextFileToDisk = vi.fn().mockResolvedValue(null);
    const path = '/Volumes/offline/design.calqo';
    workspaceSession.write('documents', {
      recent: [path],
      files: { [id]: { path, diskState: 'saved' } },
    });
    stop = installDocumentSession();
    await vi.waitFor(() => expect(disk.getState().files[id]).toBeUndefined());
    expect(workspaceStore.getState().activeProjectId).toBe(id);
    disk.getState().linkFile(id, path);
    await saveNativeProjectFile(id);
    expect(files.writeTextFileToDisk).not.toHaveBeenCalled();
    expect(files.saveTextFileToDisk).toHaveBeenCalledOnce();
    expect(projectStore.getState().projects[id]).toBeDefined();
    await restoreAccess(path);
  });
});
