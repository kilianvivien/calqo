import { freeze } from 'immer';
import { create } from 'zustand';
import type { CalqoProject } from '@/lib/schema';

const HISTORY_LIMIT = 80;

interface ProjectHistory {
  past: CalqoProject[];
  future: CalqoProject[];
}

interface HistoryState {
  histories: Record<string, ProjectHistory>;
  push: (projectId: string, snapshot: CalqoProject) => void;
  undo: (projectId: string, current: CalqoProject) => CalqoProject | null;
  redo: (projectId: string, current: CalqoProject) => CalqoProject | null;
  clear: (projectId: string) => void;
}

/** Project documents are immutable, so a step can hold the document itself and
 * share every unchanged board with the steps around it. Freezing makes a stray
 * write throw instead of altering history. It is free for a project that
 * already went through the store. */
const keep = (project: CalqoProject) => freeze(project, true);

export const useHistoryStore = create<HistoryState>((set, get) => ({
  histories: {},
  push: (projectId, snapshot) => {
    const history = get().histories[projectId] ?? { past: [], future: [] };
    const past = [...history.past, keep(snapshot)].slice(-HISTORY_LIMIT);
    set((state) => ({
      histories: {
        ...state.histories,
        [projectId]: { past, future: [] },
      },
    }));
  },
  undo: (projectId, current) => {
    const history = get().histories[projectId] ?? { past: [], future: [] };
    const previous = history.past.at(-1);
    if (!previous) return null;
    set((state) => ({
      histories: {
        ...state.histories,
        [projectId]: {
          past: history.past.slice(0, -1),
          future: [...history.future, keep(current)],
        },
      },
    }));
    return previous;
  },
  redo: (projectId, current) => {
    const history = get().histories[projectId] ?? { past: [], future: [] };
    const next = history.future.at(-1);
    if (!next) return null;
    set((state) => ({
      histories: {
        ...state.histories,
        [projectId]: {
          past: [...history.past, keep(current)].slice(-HISTORY_LIMIT),
          future: history.future.slice(0, -1),
        },
      },
    }));
    return next;
  },
  clear: (projectId) =>
    set((state) => {
      const histories = { ...state.histories };
      delete histories[projectId];
      return { histories };
    }),
}));

export const historyStore = useHistoryStore;
