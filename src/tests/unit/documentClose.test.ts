import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installDocumentClose,
  requestQuit,
  requestTabClose,
} from '@/app/commands/documentClose';
import { editProject, saveProject } from '@/editor/commands/projectCommands';
import { saveNativeProjectFile } from '@/editor/export/calqoFile';
import { createDefaultProject } from '@/lib/schema';
import { desktopFileStore as disk } from '@/lib/state/desktopFileStore';
import { projectStore } from '@/lib/state/projectStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

const mocks = vi.hoisted(() => ({
  appWindow: {
    onReviewClose: vi.fn(),
    setDocumentEdited: vi.fn(),
    finishQuit: vi.fn(),
  },
  dialog: { saveChanges: vi.fn() },
  files: {
    writeTextFileToDisk: vi.fn(),
    saveTextFileToDisk: vi.fn(),
    restoreDocument: vi.fn(),
  },
  storage: { saveProject: vi.fn() },
}));
vi.mock('@/lib/adapters', () => mocks);

function linked(name: string) {
  const project = createDefaultProject({ name });
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id);
  disk.getState().linkFile(project.id, '/' + name + '.calqo');
  editProject(project.id, (draft) => {
    draft.name += ' edited';
  });
  return project.id;
}

describe('native document closing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.appWindow.onReviewClose.mockResolvedValue(vi.fn());
    mocks.appWindow.setDocumentEdited.mockResolvedValue(undefined);
    mocks.files.restoreDocument.mockResolvedValue(true);
  });
  afterEach(() => {
    workspaceStore.setState({ openTabIds: [], activeProjectId: null });
    projectStore.setState({ projects: {}, saveState: {} });
    disk.setState({ files: {}, recent: [] });
  });

  it('keeps the window edited across local autosaves and inactive tabs, until disk save', async () => {
    const stop = installDocumentClose();
    await Promise.resolve();
    const id = linked('draft');
    await saveProject(id);
    workspaceStore.getState().openTab('other');
    expect(mocks.appWindow.setDocumentEdited).toHaveBeenLastCalledWith(true);
    await saveNativeProjectFile(id);
    expect(mocks.appWindow.setDocumentEdited).toHaveBeenLastCalledWith(false);
    stop();
  });

  it('Cancel leaves the active document, link and changes intact', async () => {
    const id = linked('cancel');
    mocks.dialog.saveChanges.mockResolvedValue('cancel');
    expect(await requestTabClose(id)).toBe(false);
    expect(workspaceStore.getState().activeProjectId).toBe(id);
    expect(disk.getState().files[id].diskState).toBe('unsaved');
    expect(mocks.files.writeTextFileToDisk).not.toHaveBeenCalled();
  });

  it('Don’t Save closes the tab but keeps a local copy without touching disk', async () => {
    const id = linked('discard');
    mocks.dialog.saveChanges.mockResolvedValue('discard');
    expect(await requestTabClose(id)).toBe(true);
    expect(mocks.storage.saveProject).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'discard edited' }),
    );
    expect(mocks.files.writeTextFileToDisk).not.toHaveBeenCalled();
    expect(workspaceStore.getState().openTabIds).toEqual([]);
    expect(disk.getState().files[id]).toBeUndefined();
  });

  it('Save writes the latest revision before closing', async () => {
    const id = linked('save');
    mocks.dialog.saveChanges.mockResolvedValue('save');
    expect(await requestTabClose(id)).toBe(true);
    expect(mocks.files.writeTextFileToDisk).toHaveBeenCalledWith(
      '/save.calqo',
      expect.stringContaining('save edited'),
    );
    expect(workspaceStore.getState().openTabIds).toEqual([]);
  });

  it('blocks quit if Save fails or Save As is cancelled after a file moves', async () => {
    const id = linked('missing');
    mocks.dialog.saveChanges.mockResolvedValue('save');
    mocks.files.writeTextFileToDisk.mockRejectedValueOnce(new Error('offline'));
    expect(await requestQuit()).toBe(false);
    mocks.files.restoreDocument.mockResolvedValue(false);
    mocks.files.saveTextFileToDisk.mockResolvedValue(null);
    expect(await requestQuit()).toBe(false);
    expect(mocks.appWindow.finishQuit).not.toHaveBeenCalled();
    expect(disk.getState().files[id].diskState).toBe('error');
    expect(workspaceStore.getState().openTabIds).toEqual([id]);
  });

  it('does not drop an edit that arrives while saving', async () => {
    const id = linked('changed');
    mocks.dialog.saveChanges.mockResolvedValue('save');
    mocks.files.writeTextFileToDisk.mockImplementationOnce(async () => {
      editProject(id, (draft) => {
        draft.name = 'new';
      });
    });
    expect(await requestTabClose(id)).toBe(false);
    expect(projectStore.getState().projects[id].name).toBe('new');
    await saveProject(id);
  });

  it('defers discards until all tabs agree, and keeps saved tabs for relaunch', async () => {
    const a = linked('first'),
      b = linked('second');
    mocks.dialog.saveChanges
      .mockResolvedValueOnce('discard')
      .mockResolvedValueOnce('cancel');
    expect(await requestQuit()).toBe(false);
    expect(workspaceStore.getState().openTabIds).toEqual([a, b]);
    expect(mocks.appWindow.finishQuit).not.toHaveBeenCalled();
    mocks.dialog.saveChanges
      .mockResolvedValueOnce('discard')
      .mockResolvedValueOnce('save');
    expect(await requestQuit()).toBe(true);
    expect(workspaceStore.getState().openTabIds).toEqual([b]);
    expect(mocks.appWindow.finishQuit).toHaveBeenCalledOnce();
  });

  it('does not stack prompts or close on a failed local save', async () => {
    const id = linked('blocked');
    mocks.storage.saveProject.mockRejectedValueOnce(new Error('quota'));
    const quit = requestQuit();
    expect(await requestTabClose(id)).toBe(false);
    expect(await quit).toBe(false);
    expect(mocks.dialog.saveChanges).not.toHaveBeenCalled();
    expect(workspaceStore.getState().openTabIds).toEqual([id]);
  });
});
