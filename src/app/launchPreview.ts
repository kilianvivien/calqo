import { isPhoneLayout } from '@/lib/hooks/useResponsiveMode';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import type { CalqoArtboard } from '@/lib/schema';
import { whenSettled } from '@/lib/utils/interaction';

/** A small picture of the last open artboard, shown at launch while the project
 * loads. Kept in localStorage because public/boot.js reads it before the app
 * exists. */
const KEY = 'calqo-launch-preview';
const EDGE = 640;
const MAX_LENGTH = 400_000;
/** Rendering takes a moment, so wait for a real pause and don't repeat often. */
const IDLE_MS = 4_000;
const MIN_INTERVAL_MS = 30_000;

export function readLaunchPreview(projectId: string): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
      projectId: string;
      image: string;
    } | null;
    return saved?.projectId === projectId ? saved.image : null;
  } catch {
    return null;
  }
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Preview encode failed.'));
    reader.readAsDataURL(blob);
  });
}

function activeBoard() {
  const id = workspaceStore.getState().activeProjectId;
  const project = id ? projectStore.getState().projects[id] : undefined;
  const boardId = selectionStore.getState().activeArtboardId;
  const board =
    project?.artboards.find((b) => b.id === boardId) ?? project?.artboards[0];
  return project && board ? { project, board } : null;
}

/** Keep the picture current while the app is idle. */
export function installLaunchPreview(): () => void {
  if (isPhoneLayout()) return () => {};
  let timer = 0;
  let stopWaiting = () => {};
  let saved: CalqoArtboard | null = null;
  let savedAt = -MIN_INTERVAL_MS;

  const save = async () => {
    const active = activeBoard();
    if (!active) return;
    if (animationPlaybackStore.getState().status === 'playing') return schedule();
    const { project, board } = active;
    saved = board;
    savedAt = performance.now();
    try {
      const [{ exportArtboardRaster }, { carouselView }] = await Promise.all([
        import('@/editor/export/rasterExport'),
        import('@/editor/carousel'),
      ]);
      const image = await toDataUrl(
        await exportArtboardRaster({
          artboard: carouselView(project, board),
          locale: project.activeContentLocale,
          format: 'jpeg',
          quality: 0.8,
          pixelRatio: Math.min(1, EDGE / Math.max(board.width, board.height)),
          transparent: false,
        }),
      );
      // The project may have been closed or deleted meanwhile.
      if (!projectStore.getState().projects[project.id]) return;
      if (image.length <= MAX_LENGTH)
        localStorage.setItem(KEY, JSON.stringify({ projectId: project.id, image }));
    } catch {
      // Launch works without a picture.
    }
  };
  const schedule = () => {
    window.clearTimeout(timer);
    stopWaiting();
    const active = activeBoard();
    if (!active || active.board === saved) return;
    const wait = Math.max(IDLE_MS, savedAt + MIN_INTERVAL_MS - performance.now());
    timer = window.setTimeout(() => {
      stopWaiting = whenSettled(() => void save());
    }, wait);
  };
  /** Never keep a picture of a project that is no longer open. */
  const forget = () => {
    try {
      const { projectId } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as {
        projectId?: string;
      };
      if (projectId && !workspaceStore.getState().openTabIds.includes(projectId))
        localStorage.removeItem(KEY);
    } catch {
      // Storage is unavailable, so there is nothing to remove.
    }
  };

  schedule();
  const unsubscribe = [
    projectStore.subscribe((state, previous) => {
      if (state.projects !== previous.projects) schedule();
    }),
    selectionStore.subscribe((state, previous) => {
      if (state.activeArtboardId !== previous.activeArtboardId) schedule();
    }),
    workspaceStore.subscribe((state, previous) => {
      if (state.activeProjectId !== previous.activeProjectId) schedule();
      if (state.openTabIds !== previous.openTabIds) forget();
    }),
  ];
  return () => {
    window.clearTimeout(timer);
    stopWaiting();
    unsubscribe.forEach((stop) => stop());
  };
}
