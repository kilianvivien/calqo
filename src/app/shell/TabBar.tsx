import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useProjectStore } from '@/lib/state/projectStore';
import {
  createProject,
  renameProject,
} from '@/editor/commands/projectCommands';
import {
  hasDiskChanges,
  useDesktopFileStore,
} from '@/lib/state/desktopFileStore';
import { requestTabClose } from '../commands/documentClose';
import { cn } from '@/lib/utils/cn';

/** Project tab strip. Tabs reflect open documents; double-click to rename, the
 * × closes (flushing a save first). The + opens a fresh project. */
export function TabBar() {
  const { t } = useTranslation(['common', 'editor']);
  const openTabIds = useWorkspaceStore((s) => s.openTabIds);
  const activeId = useWorkspaceStore((s) => s.activeProjectId);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const projects = useProjectStore((s) => s.projects);
  const saveState = useProjectStore((s) => s.saveState);
  const [editingId, setEditingId] = useState<string | null>(null);

  const disk = useDesktopFileStore((s) => s.files);

  return (
    <div className="flex h-9 items-center gap-1 overflow-x-auto border-b border-[var(--calqo-divider)] px-2 calqo-scroll">
      {openTabIds.map((id) => {
        const project = projects[id];
        if (!project) return null;
        const active = id === activeId;
        const dirty =
          hasDiskChanges(disk[id]) ||
          saveState[id] === 'unsaved' ||
          saveState[id] === 'saving' ||
          saveState[id] === 'error';

        return (
          <div
            key={id}
            role="tab"
            aria-selected={active}
            onClick={() => setActiveTab(id)}
            onDoubleClick={() => setEditingId(id)}
            className={cn(
              'group flex h-7 shrink-0 items-center gap-2 rounded-[var(--calqo-radius-sm)] px-2.5 text-[12px] cursor-default',
              'transition-colors duration-[var(--calqo-t-fast)]',
              active
                ? 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)] outline outline-[0.5px] outline-[var(--calqo-accent-ring)]'
                : 'text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]',
            )}
          >
            {editingId === id ? (
              <input
                autoFocus
                defaultValue={project.name}
                onBlur={(e) => {
                  renameProject(id, e.target.value);
                  setEditingId(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setEditingId(null);
                }}
                className="w-28 bg-transparent outline-none"
              />
            ) : (
              <span className="max-w-[10rem] truncate">{project.name}</span>
            )}
            <button
              type="button"
              aria-label={`${t('actions.close')} ${project.name}`}
              onClick={(e) => {
                e.stopPropagation();
                void requestTabClose(id);
              }}
              title={dirty ? t('editor:tabs.unsavedTitle') : t('actions.close')}
              className={cn(
                'touch-hitarea flex h-4 w-4 items-center justify-center rounded transition-opacity hover:bg-[var(--calqo-hover)]',
                !dirty &&
                  'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 any-pointer-coarse:opacity-100',
              )}
            >
              {dirty && (
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-current group-hover:hidden group-focus-within:hidden"
                />
              )}
              <X
                size={12}
                className={
                  dirty
                    ? 'hidden group-hover:block group-focus-within:block'
                    : undefined
                }
              />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        aria-label={t('editor:workspace.createProject')}
        title={t('editor:workspace.createProject')}
        onClick={() => void createProject()}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]"
      >
        <Plus size={15} />
      </button>
    </div>
  );
}
