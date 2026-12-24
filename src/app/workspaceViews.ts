import { workspaceSession } from '@/lib/adapters';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { flattenLayers } from '@/editor/utils/layers';
import type { Viewport } from '@/editor/canvas/viewport';

interface TabView extends Viewport {
  board: string;
  selected: string[];
  fitted: boolean;
}

export function installWorkspaceViews() {
  const saved = workspaceSession.read<Record<string, TabView>>('views');
  const views = new Map(Object.entries(saved ?? {}));
  let timer: number | undefined;
  function capture(id: string | null) {
    if (!id || !projectStore.getState().projects[id]) return;
    const { activeArtboardId: board, selectedLayerIds: selected } =
      selectionStore.getState();
    const { zoom, pan, viewFitted: fitted } = useUiStore.getState();
    if (board) views.set(id, { board, selected, zoom, pan, fitted });
  }
  function restore(id: string | null) {
    const project = id && projectStore.getState().projects[id];
    if (!project) {
      selectionStore.setState({
        activeArtboardId: null,
        selectedLayerIds: [],
        hoveredLayerId: null,
      });
      return;
    }
    const view = views.get(project.id);
    const board = project.artboards.find((b) => b.id === view?.board);
    const ids = new Set(
      board ? flattenLayers(board.layers).map((l) => l.id) : [],
    );
    selectionStore.setState({
      activeArtboardId: (board ?? project.artboards[0])?.id ?? null,
      selectedLayerIds: Array.isArray(view?.selected)
        ? view.selected.filter((i) => ids.has(i))
        : [],
      hoveredLayerId: null,
    });
    if (
      board &&
      view &&
      !view.fitted &&
      Number.isFinite(view.zoom) &&
      Number.isFinite(view.pan?.x) &&
      Number.isFinite(view.pan?.y)
    ) {
      useUiStore.getState().setViewport({ zoom: view.zoom, pan: view.pan });
    } else {
      useUiStore.getState().setViewport({ zoom: 1, pan: { x: 0, y: 0 } }, true);
    }
  }
  function flush() {
    window.clearTimeout(timer);
    const { openTabIds, activeProjectId } = workspaceStore.getState();
    capture(activeProjectId);
    for (const id of views.keys())
      if (!openTabIds.includes(id)) views.delete(id);
    workspaceSession.write('views', Object.fromEntries(views));
  }
  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(flush, 180);
  }
  restore(workspaceStore.getState().activeProjectId);
  const subscriptions = [
    workspaceStore.subscribe((next, prev) => {
      if (next.activeProjectId !== prev.activeProjectId) {
        capture(prev.activeProjectId);
        restore(next.activeProjectId);
      }
      if (
        next.openTabIds !== prev.openTabIds ||
        next.activeProjectId !== prev.activeProjectId
      )
        flush();
    }),
    projectStore.subscribe((next, prev) => {
      const id = workspaceStore.getState().activeProjectId;
      if (id && !prev.projects[id] && next.projects[id]) restore(id);
    }),
    selectionStore.subscribe((next, prev) => {
      if (
        next.activeArtboardId !== prev.activeArtboardId ||
        next.selectedLayerIds !== prev.selectedLayerIds
      )
        schedule();
    }),
    useUiStore.subscribe((next, prev) => {
      if (
        next.zoom !== prev.zoom ||
        next.pan !== prev.pan ||
        next.viewFitted !== prev.viewFitted
      )
        schedule();
    }),
  ];
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  return () => {
    subscriptions.forEach((stop) => stop());
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('beforeunload', flush);
    flush();
  };
}
