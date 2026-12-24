import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Component, ImagePlus, LayoutTemplate, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import { dialog, type LibraryItemRecord, type StarterRecord } from '@/lib/adapters';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { findLayerInArtboard } from '@/editor/utils/layers';
import { instancesOf } from '@/editor/components/components';
import {
  insertComponentInstance,
  renameComponent,
  selectMainInstance,
} from '@/editor/commands/componentCommands';
import {
  acceptLibraryUpdate,
  deleteLibraryItem,
  insertLibraryAsset,
  insertLibraryComponent,
  listLibraryItems,
  pendingLibraryUpdates,
  renameLibraryItem,
  saveAssetToLibrary,
  saveComponentToLibrary,
} from '@/editor/library/libraryService';
import {
  createProjectFromStarter,
  listUserStarters,
  saveProjectAsStarter,
} from '@/editor/starters/starterService';
import { Section } from './inspector/inspectorFields';
import { ThemeLibrarySection } from './themes/ThemeLibrarySection';
import { RenameButton, RenameField } from './RenameField';

const note = 'px-2 py-1 text-[11.5px] text-[var(--calqo-text-3)]';

function Thumb({ src, label }: { src?: string; label: string }) {
  return (
    <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)]">
      {src ? (
        <img src={src} alt="" className="max-h-full max-w-full object-contain" />
      ) : (
        <Component size={14} aria-label={label} className="text-[var(--calqo-text-3)]" />
      )}
    </div>
  );
}

/** The local library (1.2): this project's components, the components and
 * assets saved across projects, their pending updates, and templates. */
export function LibraryPane() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const selectedIds = useSelectionStore((s) => s.selectedLayerIds);
  const [items, setItems] = useState<LibraryItemRecord[]>([]);
  const [templates, setTemplates] = useState<StarterRecord[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  /** The component or library item whose name is being edited. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // A theme can be saved from the Themes window while this pane is open.
  const dialogOpen = useUiStore((s) => s.toolDialog !== null);

  const refresh = useCallback(async () => {
    setItems(await listLibraryItems());
    setTemplates(await listUserStarters());
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh, dialogOpen]);

  const run = async (key: string, task: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setStatus(null);
    try {
      await task();
      if (done) setStatus(done);
    } catch {
      setStatus(t('library.failed'));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const updates = useMemo(
    () => (project ? pendingLibraryUpdates(project, items) : []),
    [project, items],
  );
  if (!project || !artboard) {
    return <p className="text-[12px] text-[var(--calqo-text-3)]">{t('workspace.empty')}</p>;
  }
  const components = project.components ?? [];
  const libraryComponents = items.filter((item) => item.kind === 'component');
  const assets = items.filter((item) => item.kind === 'asset');
  const selected = selectedIds.length === 1 ? findLayerInArtboard(artboard, selectedIds[0]) : null;
  const selectedAsset =
    selected && (selected.type === 'image' || selected.type === 'svg') ? selected : null;

  return (
    <div className="flex flex-col gap-4">
      {status && (
        <p role="status" className={note}>
          {status}
        </p>
      )}

      {updates.length > 0 && (
        <Section title={t('library.updates')}>
          <p className={note}>{t('library.updatesHint')}</p>
          {updates.map((update) => (
            <div key={update.componentId} className="flex items-center gap-2 px-2 py-1.5">
              <Thumb src={update.item.thumbnail} label={update.name} />
              <div className="min-w-0 flex-1 text-[12px]">
                <p className="truncate font-medium">{update.name}</p>
                <p className="text-[11px] text-[var(--calqo-text-3)]">
                  {t('library.version', { from: update.from, to: update.to })} ·{' '}
                  {t('library.keeps', { count: update.overrides, instances: update.instances })}
                </p>
              </div>
              <GlassButton
                disabled={busy !== null}
                onClick={() =>
                  void run(
                    `update-${update.componentId}`,
                    () => acceptLibraryUpdate(project.id, update.componentId),
                    t('library.updated', { name: update.name }),
                  )
                }
              >
                <RefreshCw size={12} />
                {t('library.update')}
              </GlassButton>
            </div>
          ))}
        </Section>
      )}

      <Section title={t('library.projectComponents')}>
        {components.length === 0 && <p className={note}>{t('library.noComponents')}</p>}
        {components.map((def) => {
          const count = instancesOf(project, def.id).length;
          const published = Boolean(def.source && items.some((item) => item.id === def.source!.libraryId));
          return (
            <div key={def.id} className="flex items-center gap-2 px-2 py-1.5">
              <Component size={14} className="shrink-0 text-[var(--calqo-accent)]" />
              {renaming === def.id ? (
                <RenameField
                  name={def.name}
                  onRename={(name) => renameComponent(project.id, def.id, name)}
                  onClose={() => setRenaming(null)}
                />
              ) : (
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-[12px] hover:underline"
                  onClick={() => selectMainInstance(project.id, def.id)}
                >
                  {def.name}
                  <span className="ml-1 text-[11px] text-[var(--calqo-text-3)]">
                    {t('library.instances', { count })}
                  </span>
                </button>
              )}
              <RenameButton name={def.name} onClick={() => setRenaming(def.id)} />
              <GlassIconButton
                label={t('library.insert')}
                onClick={() => insertComponentInstance(project.id, def.id)}
              >
                <Plus size={13} />
              </GlassIconButton>
              <GlassIconButton
                label={published ? t('library.publish') : t('library.save')}
                disabled={busy !== null}
                onClick={() =>
                  void run(
                    `save-${def.id}`,
                    () => saveComponentToLibrary(project.id, def.id),
                    published ? t('library.published', { name: def.name }) : t('library.saved', { name: def.name }),
                  )
                }
              >
                <Upload size={13} />
              </GlassIconButton>
            </div>
          );
        })}
      </Section>

      <Section title={t('library.components')}>
        {libraryComponents.length === 0 && <p className={note}>{t('library.emptyComponents')}</p>}
        {libraryComponents.map((item) => {
          const inProject = components.some((def) => def.source?.libraryId === item.id);
          return (
            <div key={item.id} className="flex items-center gap-2 px-2 py-1.5">
              <Thumb src={item.thumbnail} label={item.name} />
              <div className="min-w-0 flex-1 text-[12px]">
                {renaming === item.id ? (
                  <RenameField
                    name={item.name}
                    onRename={(name) =>
                      void run(`rename-${item.id}`, () => renameLibraryItem(item.id, name))
                    }
                    onClose={() => setRenaming(null)}
                  />
                ) : (
                  <p className="truncate font-medium">{item.name}</p>
                )}
                <p className="text-[11px] text-[var(--calqo-text-3)]">
                  v{item.version}
                  {inProject ? ` · ${t('library.inProject')}` : ''}
                </p>
              </div>
              <RenameButton name={item.name} onClick={() => setRenaming(item.id)} />
              <GlassButton
                disabled={busy !== null}
                onClick={() => void run(`insert-${item.id}`, () => insertLibraryComponent(project.id, item.id))}
              >
                {t('library.insert')}
              </GlassButton>
              <GlassIconButton
                label={t('library.delete')}
                onClick={() =>
                  void dialog
                    .confirm({
                      title: t('library.deleteTitle'),
                      message: t('library.deleteMessage', { name: item.name }),
                    })
                    .then((ok) => (ok ? run(`delete-${item.id}`, () => deleteLibraryItem(item.id)) : undefined))
                }
              >
                <Trash2 size={12} />
              </GlassIconButton>
            </div>
          );
        })}
      </Section>

      <ThemeLibrarySection
        items={items}
        onRename={(id, name) => void run(`rename-${id}`, () => renameLibraryItem(id, name))}
        onDelete={(item) =>
          void dialog
            .confirm({
              title: t('library.deleteTitle'),
              message: t('library.deleteMessage', { name: item.name }),
            })
            .then((ok) => (ok ? run(`delete-${item.id}`, () => deleteLibraryItem(item.id)) : undefined))
        }
        onChanged={() => void refresh()}
      />

      <Section title={t('library.assets')}>
        {selectedAsset && (
          <div className="px-2 py-1">
            <GlassButton
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'save-asset',
                  () => saveAssetToLibrary(project.id, selectedAsset.assetId, selectedAsset.name),
                  t('library.saved', { name: selectedAsset.name }),
                )
              }
            >
              <ImagePlus size={12} />
              {t('library.saveAsset')}
            </GlassButton>
          </div>
        )}
        {assets.length === 0 && !selectedAsset && <p className={note}>{t('library.emptyAssets')}</p>}
        {assets
          .filter((item) => item.id === renaming)
          .map((item) => (
            <div key={item.id} className="flex px-2 py-1">
              <RenameField
                name={item.name}
                onRename={(name) =>
                  void run(`rename-${item.id}`, () => renameLibraryItem(item.id, name))
                }
                onClose={() => setRenaming(null)}
              />
            </div>
          ))}
        <div className="grid grid-cols-4 gap-1.5 px-2 py-1">
          {assets.map((item) => (
            <div key={item.id} className="group relative">
              <button
                type="button"
                title={item.name}
                aria-label={t('library.insertAsset', { name: item.name })}
                disabled={busy !== null}
                className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] hover:border-[var(--calqo-accent)]"
                onClick={() => void run(`asset-${item.id}`, () => insertLibraryAsset(project.id, item.id))}
              >
                {item.thumbnail ? (
                  <img src={item.thumbnail} alt="" className="max-h-full max-w-full object-contain" />
                ) : (
                  <span className="truncate px-1 text-[10px]">{item.name}</span>
                )}
              </button>
              <button
                type="button"
                aria-label={t('rename.button', { name: item.name })}
                className="absolute -left-1 -top-1 hidden size-4 place-items-center rounded-full bg-[var(--calqo-glass-strong,#333)] text-white group-focus-within:grid group-hover:grid"
                onClick={() => setRenaming(item.id)}
              >
                <Pencil size={9} />
              </button>
              <button
                type="button"
                aria-label={t('library.delete')}
                className="absolute -right-1 -top-1 hidden size-4 place-items-center rounded-full bg-[var(--calqo-glass-strong,#333)] text-white group-focus-within:grid group-hover:grid"
                onClick={() => void run(`delete-${item.id}`, () => deleteLibraryItem(item.id))}
              >
                <Trash2 size={9} />
              </button>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('library.templates')}>
        <div className="px-2 py-1">
          <GlassButton
            disabled={busy !== null}
            onClick={() =>
              void run(
                'template',
                () => saveProjectAsStarter(project.id),
                t('library.templateSaved', { name: project.name }),
              )
            }
          >
            <LayoutTemplate size={12} />
            {t('library.saveTemplate')}
          </GlassButton>
        </div>
        {templates.length === 0 && <p className={note}>{t('library.emptyTemplates')}</p>}
        {templates.map((template) => (
          <div key={template.id} className="flex items-center gap-2 px-2 py-1.5">
            <Thumb src={template.thumbnail} label={template.name} />
            <span className="min-w-0 flex-1 truncate text-[12px]">{template.name}</span>
            <GlassButton
              variant="ghost"
              disabled={busy !== null}
              onClick={() =>
                void run(`template-${template.id}`, () => createProjectFromStarter(template.envelope))
              }
            >
              {t('library.newFromTemplate')}
            </GlassButton>
          </div>
        ))}
      </Section>
    </div>
  );
}
