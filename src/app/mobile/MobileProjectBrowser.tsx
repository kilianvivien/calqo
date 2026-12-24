import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { dialog } from '@/lib/adapters';
import type { ProjectSummary, StarterRecord } from '@/lib/adapters';
import { useProjectSummaries } from '@/lib/hooks/useProjectSummaries';
import {
  deleteProject,
  renameStoredProject,
} from '@/editor/commands/projectCommands';
import { FormatGrid } from '@/app/shell/FormatGrid';
import type { ArtboardPresetId } from '@/lib/schema/presets';
import { StarterFilterBar } from '@/app/shell/starters/StarterFilterBar';
import { useStarterFilters } from '@/app/shell/starters/useStarterFilters';
import { BottomSheet } from '@/components/mobile';
import { GlassButton, GlassSegmentedControl } from '@/components/glass';
import {
  createProjectFromStarter,
  deleteUserStarter,
  fetchBundledStarterIndex,
  listUserStarters,
  loadBundledStarterEnvelope,
  type StarterIndexEntry,
} from '@/editor/starters/starterService';

interface MobileProjectBrowserProps {
  onOpen: (id: string) => void;
  onCreate: (preset: ArtboardPresetId) => void;
}

function formatDate(iso: string, locale: string): string {
  try {
    return new Date(iso).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

function MobileProjectRow({
  summary,
  locale,
  onOpen,
  onDelete,
  onRenamed,
}: {
  summary: ProjectSummary;
  locale: string;
  onOpen: (id: string) => void;
  onDelete: (id: string, name: string) => void;
  onRenamed: () => void;
}) {
  const { t } = useTranslation('editor');
  const [renaming, setRenaming] = useState(false);

  const commit = async (value: string) => {
    setRenaming(false);
    await renameStoredProject(summary.id, value);
    onRenamed();
  };

  return (
    <li className="glass flex items-center gap-2 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] pr-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]">
          <FileText size={18} />
        </span>
        <span className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              defaultValue={summary.name}
              aria-label={t('mobile.browser.rename')}
              onFocus={(event) => event.target.select()}
              onBlur={(event) => void commit(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') setRenaming(false);
              }}
              className="h-8 w-full rounded-[8px] border border-[var(--calqo-accent)] bg-[var(--calqo-glass)] px-2 text-[14px] font-medium text-[var(--calqo-text)] outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => onOpen(summary.id)}
              className="block max-w-full truncate text-left text-[14px] font-medium text-[var(--calqo-text)]"
            >
              {summary.name}
            </button>
          )}
          <span className="block text-[11.5px] text-[var(--calqo-text-3)]">
            {t('mobile.browser.updated', {
              date: formatDate(summary.updatedAt, locale),
            })}
          </span>
        </span>
      </div>
      <button
        type="button"
        aria-label={t('mobile.browser.rename')}
        onClick={() => setRenaming(true)}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--calqo-text-3)] transition-colors active:bg-[var(--calqo-hover)] active:text-[var(--calqo-text)]"
      >
        <Pencil size={16} />
      </button>
      <button
        type="button"
        aria-label={t('mobile.browser.delete')}
        onClick={() => onDelete(summary.id, summary.name)}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--calqo-text-3)] transition-colors active:bg-[var(--calqo-hover)] active:text-[var(--calqo-text)]"
      >
        <Trash2 size={17} />
      </button>
    </li>
  );
}

/** Phone landing surface: a list of locally stored projects with delete, plus
 * an entry point for creating from a preset. */
export function MobileProjectBrowser({
  onOpen,
  onCreate,
}: MobileProjectBrowserProps) {
  const { t, i18n } = useTranslation('editor');
  const { summaries, refresh } = useProjectSummaries();
  const [newOpen, setNewOpen] = useState(false);
  const [newTab, setNewTab] = useState<'blank' | 'starters'>('starters');
  const [starters, setStarters] = useState<StarterIndexEntry[] | null>(null);
  const [userStarters, setUserStarters] = useState<StarterRecord[]>([]);
  const [category, setCategory] = useState('all');
  const [openingStarterId, setOpeningStarterId] = useState<string | null>(null);

  // The welcome tour ends by opening this sheet on the chosen tab.
  useEffect(() => {
    const openStarters = () => {
      setNewTab('starters');
      setNewOpen(true);
    };
    const openBlank = () => {
      setNewTab('blank');
      setNewOpen(true);
    };
    window.addEventListener('calqo:open-starters', openStarters);
    window.addEventListener('calqo:open-blank', openBlank);
    return () => {
      window.removeEventListener('calqo:open-starters', openStarters);
      window.removeEventListener('calqo:open-blank', openBlank);
    };
  }, []);

  useEffect(() => {
    if (!newOpen || newTab !== 'starters' || starters !== null) return;
    let active = true;
    void fetchBundledStarterIndex().then((entries) => {
      if (active) setStarters(entries);
    });
    return () => {
      active = false;
    };
  }, [newOpen, newTab, starters]);

  /* Kept out of the bundled-catalogue effect above: its `starters` dependency
   * changes as soon as the catalogue lands, which would cancel an in-flight
   * library read and leave saved starters invisible. */
  useEffect(() => {
    if (!newOpen || newTab !== 'starters') return;
    let active = true;
    void listUserStarters().then((list) => {
      if (active) setUserStarters(list);
    });
    return () => {
      active = false;
    };
  }, [newOpen, newTab]);

  const starterCategories = useMemo(
    () =>
      Array.from(
        new Set(starters?.map((starter) => starter.category).filter(Boolean)),
      ) as string[],
    [starters],
  );
  const { filters, setFilters, matches } = useStarterFilters();
  const visibleStarters = starters?.filter(
    (starter) =>
      (category === 'all' || starter.category === category) && matches(starter),
  );
  const showMine =
    userStarters.length > 0 && (category === 'all' || category === 'mine');

  const openStarter = async (entry: StarterIndexEntry) => {
    setOpeningStarterId(entry.id);
    try {
      const envelope = await loadBundledStarterEnvelope(entry);
      if (!envelope) return;
      const id = await createProjectFromStarter(envelope);
      setNewOpen(false);
      onOpen(id);
    } finally {
      setOpeningStarterId(null);
    }
  };

  const openUserStarter = async (record: StarterRecord) => {
    setOpeningStarterId(record.id);
    try {
      const id = await createProjectFromStarter(record.envelope);
      setNewOpen(false);
      onOpen(id);
    } finally {
      setOpeningStarterId(null);
    }
  };

  const removeUserStarter = async (record: StarterRecord) => {
    const confirmed = await dialog.confirm({
      title: t('starters.deleteTitle'),
      message: t('starters.deleteMessage', { name: record.name }),
      confirmLabel: t('starters.delete'),
      danger: true,
    });
    if (!confirmed) return;
    await deleteUserStarter(record.id);
    setUserStarters(await listUserStarters());
  };

  const empty = summaries !== null && summaries.length === 0;

  const remove = async (id: string, name: string) => {
    const confirmed = await dialog.confirm({
      title: t('mobile.browser.deleteTitle'),
      message: t('mobile.browser.deleteMessage', { name }),
    });
    if (!confirmed) return;
    await deleteProject(id);
    refresh();
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="calqo-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-24 pt-3">
        {empty ? (
          <div className="flex flex-col items-center gap-5 px-4 pt-16 text-center">
            <div className="glass grid h-16 w-16 place-items-center rounded-[var(--calqo-radius-lg)] border border-[var(--calqo-accent-ring)] text-[var(--calqo-accent)] shadow-[0_10px_30px_rgba(0,122,255,0.18),inset_0_1px_0_rgba(255,255,255,0.18)]">
              <Sparkles size={28} />
            </div>
            <div className="space-y-1">
              <p className="text-[15px] font-semibold text-[var(--calqo-text)]">
                {t('mobile.browser.emptyTitle')}
              </p>
              <p className="text-[12.5px] text-[var(--calqo-text-3)]">
                {t('mobile.browser.emptyHint')}
              </p>
            </div>
            <GlassButton variant="primary" onClick={() => setNewOpen(true)}>
              <Plus size={14} />
              {t('mobile.browser.newProject')}
            </GlassButton>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {summaries?.map((summary) => (
              <MobileProjectRow
                key={summary.id}
                summary={summary}
                locale={i18n.language}
                onOpen={onOpen}
                onDelete={(id, name) => void remove(id, name)}
                onRenamed={refresh}
              />
            ))}
          </ul>
        )}
      </div>

      {!empty && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-[max(env(safe-area-inset-bottom),16px)]">
          <button
            type="button"
            aria-label={t('mobile.browser.newProject')}
            title={t('mobile.browser.newProject')}
            className="pointer-events-auto grid h-16 w-16 place-items-center rounded-[22px] border border-[rgba(255,255,255,0.18)] bg-[var(--calqo-accent)] text-[var(--calqo-text-on-accent)] shadow-[0_12px_30px_rgba(0,122,255,0.28),0_6px_18px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.24)] transition duration-[var(--calqo-t-fast)] ease-[var(--calqo-ease-spring)] active:scale-[0.96] active:opacity-90"
            onClick={() => setNewOpen(true)}
          >
            <Plus size={30} strokeWidth={2.15} />
          </button>
        </div>
      )}

      <BottomSheet
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title={t('newProject.title')}
        subtitle={
          newTab === 'blank'
            ? t('newProject.subtitle')
            : t('newProject.tabStarters')
        }
        bodyClassName="pb-4"
      >
        <div className="mb-4">
          <GlassSegmentedControl
            value={newTab}
            onChange={setNewTab}
            ariaLabel={t('newProject.tabs')}
            options={[
              { value: 'blank', label: t('newProject.tabBlank') },
              { value: 'starters', label: t('newProject.tabStarters') },
            ]}
          />
        </div>

        {newTab === 'blank' ? (
          <FormatGrid
            onSelect={(preset) => {
              setNewOpen(false);
              onCreate(preset);
            }}
          />
        ) : (
          <div className="space-y-3">
            <StarterFilterBar filters={filters} onChange={setFilters} />
            <div className="calqo-scroll flex gap-2 overflow-x-auto pb-1">
              {['all', ...starterCategories, 'mine'].map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCategory(id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
                    category === id
                      ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]'
                      : 'border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] text-[var(--calqo-text-2)]'
                  }`}
                >
                  {t(`starters.categories.${id}`)}
                </button>
              ))}
            </div>

            {starters === null ? (
              <p className="py-8 text-center text-[12px] text-[var(--calqo-text-3)]">
                {t('starters.loading')}
              </p>
            ) : category === 'mine' && userStarters.length === 0 ? (
              <p className="px-2 py-8 text-center text-[12px] leading-relaxed text-[var(--calqo-text-3)]">
                {t('starters.mineEmpty')}
              </p>
            ) : (
              <div className="space-y-3">
                {showMine && (
                  <div>
                    <p className="mb-2 text-[11.5px] font-semibold text-[var(--calqo-text-2)]">
                      {t('starters.mineTitle')}
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      {userStarters.map((record) => (
                        <div
                          key={record.id}
                          className="glass relative min-w-0 overflow-hidden rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-2"
                        >
                          <button
                            type="button"
                            disabled={openingStarterId !== null}
                            onClick={() => void openUserStarter(record)}
                            className="block w-full text-left active:scale-[0.98] disabled:opacity-60"
                          >
                            <span className="grid h-28 place-items-center overflow-hidden rounded-[10px] bg-[var(--calqo-glass-thin)]">
                              {record.thumbnail ? (
                                <img
                                  src={record.thumbnail}
                                  alt=""
                                  className="max-h-full max-w-full object-contain"
                                />
                              ) : (
                                <FileText
                                  size={18}
                                  className="text-[var(--calqo-text-3)]"
                                />
                              )}
                            </span>
                            <span className="mt-2 block truncate text-[12px] font-semibold text-[var(--calqo-text)]">
                              {openingStarterId === record.id
                                ? t('starters.loading')
                                : record.name}
                            </span>
                            <span className="mono mt-0.5 block text-[10px] text-[var(--calqo-text-3)]">
                              {record.envelope.project.artboards[0]?.width ?? 0}
                              ×
                              {record.envelope.project.artboards[0]?.height ??
                                0}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={t('starters.delete')}
                            onClick={() => void removeUserStarter(record)}
                            className="absolute right-1 top-1 grid h-9 w-9 place-items-center rounded-full bg-[var(--calqo-glass)] text-[var(--calqo-text-3)] active:bg-[var(--calqo-hover)] active:text-[var(--calqo-text)]"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  {visibleStarters?.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      disabled={openingStarterId !== null}
                      onClick={() => void openStarter(entry)}
                      className="glass min-w-0 overflow-hidden rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-2 text-left active:scale-[0.98] disabled:opacity-60"
                    >
                      <span className="grid h-28 grid-rows-1 place-items-center overflow-hidden rounded-[10px] bg-[var(--calqo-glass-thin)]">
                        <img
                          src={entry.thumbnail}
                          alt=""
                          className="h-full w-full object-contain"
                        />
                      </span>
                      <span className="mt-2 block truncate text-[12px] font-semibold text-[var(--calqo-text)]">
                        {openingStarterId === entry.id
                          ? t('starters.loading')
                          : t(`starters.names.${entry.id}`, {
                              defaultValue: entry.name,
                            })}
                      </span>
                      <span className="mono mt-0.5 block text-[10px] text-[var(--calqo-text-3)]">
                        {entry.width}×{entry.height}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
