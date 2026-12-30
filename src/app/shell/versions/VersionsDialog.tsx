import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, Pencil, Save, Trash2 } from 'lucide-react';
import {
  GlassButton,
  GlassIconButton,
  ModalHeader,
  ModalOverlay,
} from '@/components/glass';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';
import { localeLabel } from '@/editor/i18n-content/contentLocaleService';
import {
  compareBoards,
  MAX_VERSION_NAME,
  renameVersion,
  restoreVersion,
  saveVersion,
  type BoardPair,
} from '@/editor/versions/versionService';
import { dialog, versions, type VersionRecord } from '@/lib/adapters';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { cn } from '@/lib/utils/cn';

const PREVIEW_HEIGHT = 300;

function formatTime(iso: string, language: string) {
  return new Date(iso).toLocaleString(language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** Save, compare and bring back versions of the open project (1.4). */
export function VersionsDialog() {
  const open = useUiStore((s) => s.toolDialog?.kind === 'versions');
  const project = useActiveProject();
  return open && project ? <Inner key={project.id} project={project} /> : null;
}

function Inner({ project }: { project: CalqoProject }) {
  const { t, i18n } = useTranslation('editor');
  const [list, setList] = useState<VersionRecord[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const close = useCallback(
    () => useUiStore.getState().setToolDialog(null),
    [],
  );
  const refresh = useCallback(
    async () => setList(await versions.list(project.id)),
    [project.id],
  );
  useEffect(() => {
    refresh().catch((error: unknown) => {
      console.error('[Calqo] versions could not be read', error);
      setList([]);
      setStatus(t('versions.failed'));
    });
  }, [refresh, t]);

  const selected =
    list?.find((version) => version.id === chosen) ?? list?.[0] ?? null;

  const act = async (run: () => Promise<string | void>) => {
    setBusy(true);
    setStatus('');
    try {
      const said = await run();
      await refresh();
      if (said) setStatus(said);
    } catch (error) {
      console.error('[Calqo] versions', error);
      setStatus(t('versions.failed'));
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    act(async () => {
      const saved = await saveVersion(
        project.id,
        name.trim() || formatTime(new Date().toISOString(), i18n.language),
      );
      if (!saved) return;
      setName('');
      setChosen(saved.id);
      return t('versions.saved', { name: saved.name });
    });

  const restore = (version: VersionRecord) =>
    act(async () => {
      if (
        !(await restoreVersion(
          version,
          t('versions.beforeRestore', { name: version.name }),
        ))
      )
        return t('versions.failed');
      setChosen(version.id);
      return t('versions.restored', { name: version.name });
    });

  const remove = async (version: VersionRecord) => {
    const confirmed = await dialog.confirm({
      title: t('versions.deleteTitle'),
      message: t('versions.deleteMessage', { name: version.name }),
    });
    if (confirmed) await act(() => versions.remove(version.id));
  };

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="versions-title"
      className="calqo-scroll flex max-h-[90dvh] w-[min(960px,100%)] flex-col overflow-y-auto p-5"
    >
      <ModalHeader
        id="versions-title"
        title={t('versions.title')}
        subtitle={t('versions.subtitle')}
        onClose={close}
      />
      <form
        className="mb-3 flex shrink-0 flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <input
          value={name}
          maxLength={MAX_VERSION_NAME}
          onChange={(event) => setName(event.target.value)}
          aria-label={t('versions.name')}
          placeholder={t('versions.placeholder')}
          className="field h-8 min-w-[180px] flex-1 px-2.5 text-[13px] text-[var(--calqo-text)]"
        />
        <GlassButton type="submit" variant="primary" disabled={busy}>
          <Save size={14} />
          {t('versions.save')}
        </GlassButton>
      </form>

      {list?.length === 0 ? (
        <p className="px-1 py-10 text-center text-[13px] text-[var(--calqo-text-3)]">
          {t('versions.empty')}
        </p>
      ) : (
        <div className="flex min-h-0 flex-col gap-4 sm:flex-row">
          <ul
            aria-label={t('versions.title')}
            className="calqo-scroll -m-1 flex max-h-[200px] shrink-0 flex-col gap-1 overflow-y-auto p-1 sm:max-h-[56vh] sm:w-[260px]"
          >
            {list?.map((version) => {
              const current = version.id === selected?.id;
              return (
                <li
                  key={version.id}
                  className={cn(
                    'flex shrink-0 items-center gap-1 rounded-[var(--calqo-radius-sm)] border pr-1',
                    current
                      ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)]'
                      : 'border-[var(--calqo-divider)] hover:bg-[var(--calqo-hover)]',
                  )}
                >
                  {renaming === version.id ? (
                    <input
                      autoFocus
                      defaultValue={version.name}
                      maxLength={MAX_VERSION_NAME}
                      aria-label={t('versions.rename')}
                      onFocus={(event) => event.target.select()}
                      onBlur={(event) => {
                        const next = event.target.value;
                        setRenaming(null);
                        void act(() => renameVersion(version.id, next));
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur();
                        if (event.key === 'Escape') {
                          event.stopPropagation();
                          event.currentTarget.value = version.name;
                          event.currentTarget.blur();
                        }
                      }}
                      className="field m-2 h-8 min-w-0 flex-1 px-2 text-[12.5px] text-[var(--calqo-text)]"
                    />
                  ) : (
                    <button
                      type="button"
                      aria-current={current || undefined}
                      onClick={() => setChosen(version.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 p-1.5 text-left"
                    >
                      <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-md bg-[var(--calqo-hover)]">
                        {version.thumbnail ? (
                          <img
                            src={version.thumbnail}
                            alt=""
                            className="max-h-11 max-w-11"
                          />
                        ) : (
                          <History size={16} aria-hidden="true" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-[var(--calqo-text)]">
                          {version.name}
                        </span>
                        <span className="block truncate text-[11px] text-[var(--calqo-text-2)]">
                          {formatTime(version.createdAt, i18n.language)}
                        </span>
                      </span>
                    </button>
                  )}
                  <GlassIconButton
                    label={t('versions.renameNamed', { name: version.name })}
                    showTitle={false}
                    onClick={() => setRenaming(version.id)}
                  >
                    <Pencil size={13} />
                  </GlassIconButton>
                  <GlassIconButton
                    label={t('versions.deleteNamed', { name: version.name })}
                    showTitle={false}
                    onClick={() => void remove(version)}
                  >
                    <Trash2 size={13} />
                  </GlassIconButton>
                </li>
              );
            })}
          </ul>
          {selected && (
            <Comparison
              key={selected.id}
              version={selected}
              project={project}
              busy={busy}
              onRestore={() => void restore(selected)}
            />
          )}
        </div>
      )}
      <p
        role="status"
        className="mt-3 min-h-4 shrink-0 text-[12px] text-[var(--calqo-text-2)]"
      >
        {status}
      </p>
    </ModalOverlay>
  );
}

const MARK: Record<BoardPair['change'], string> = {
  same: '',
  changed: '• ',
  added: '+ ',
  removed: '− ',
};

function Comparison({
  version,
  project,
  busy,
  onRestore,
}: {
  version: VersionRecord;
  project: CalqoProject;
  busy: boolean;
  onRestore: () => void;
}) {
  const { t, i18n } = useTranslation('editor');
  const activeBoard = useActiveArtboard();
  const [then, setThen] = useState<CalqoProject | null>(null);
  const [failed, setFailed] = useState(false);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [locale, setLocale] = useState(project.activeContentLocale);
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);

  useEffect(() => {
    let current = true;
    versions
      .read(version.id)
      .then((read) => {
        if (!current) return;
        setThen(read);
        setFailed(!read);
      })
      .catch((error: unknown) => {
        console.error('[Calqo] a version could not be read', error);
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [version.id]);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () =>
      setWidth(Math.max(80, Math.floor((element.clientWidth - 12) / 2)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pairs = useMemo(
    () => (then ? compareBoards(then, project) : []),
    [then, project],
  );
  const changes = pairs.filter((pair) => pair.change !== 'same');
  const pair =
    pairs.find((item) => item.id === boardId) ??
    // Open on something worth comparing.
    changes.find((item) => item.id === activeBoard?.id) ??
    changes[0] ??
    pairs[0];
  const locales = [
    ...new Set([...project.contentLocales, ...(then?.contentLocales ?? [])]),
  ];

  const side = (
    title: string,
    source: CalqoProject,
    board: CalqoArtboard | undefined,
    none: string,
  ) => (
    <figure className="flex min-w-0 flex-1 flex-col gap-1.5">
      <figcaption className="truncate text-[11.5px] font-medium text-[var(--calqo-text-2)]">
        {title}
      </figcaption>
      <div
        role="img"
        aria-label={board ? `${title}, ${board.name}` : none}
        className="grid flex-1 place-items-center overflow-hidden rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-hover)] p-1.5"
        style={{ minHeight: PREVIEW_HEIGHT * 0.6 }}
      >
        {board ? (
          <ArtboardThumbnail
            project={{ ...source, activeContentLocale: locale }}
            artboard={board}
            maxWidth={width - 12}
            maxHeight={PREVIEW_HEIGHT}
          />
        ) : (
          <p className="px-3 text-center text-[12px] text-[var(--calqo-text-3)]">
            {none}
          </p>
        )}
      </div>
    </figure>
  );

  return (
    <section
      aria-label={t('versions.compare')}
      className="flex min-w-0 flex-1 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        {pairs.length > 1 && (
          <select
            aria-label={t('versions.board')}
            value={pair?.id}
            onChange={(event) => setBoardId(event.target.value)}
            className="field h-8 min-w-0 flex-1 px-2 text-[12.5px] text-[var(--calqo-text)]"
          >
            {pairs.map((item) => (
              <option key={item.id} value={item.id}>
                {MARK[item.change] + item.name}
              </option>
            ))}
          </select>
        )}
        {locales.length > 1 && (
          <select
            aria-label={t('versions.language')}
            value={locale}
            onChange={(event) => setLocale(event.target.value)}
            className="field h-8 px-2 text-[12.5px] text-[var(--calqo-text)]"
          >
            {locales.map((code) => (
              <option key={code} value={code}>
                {localeLabel(code, i18n.language)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div ref={area} className="flex gap-3">
        {then && pair && (
          <>
            {side(version.name, then, pair.then, t('versions.notThen'))}
            {side(t('versions.now'), project, pair.now, t('versions.notNow'))}
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-[var(--calqo-text-2)]">
          {failed
            ? t('versions.failed')
            : then
              ? changes.length
                ? t('versions.changes', { count: changes.length })
                : t('versions.noChanges')
              : t('projects.loading')}
        </p>
        <GlassButton
          variant="primary"
          disabled={busy || !then}
          onClick={onRestore}
        >
          <History size={14} />
          {t('versions.restore')}
        </GlassButton>
      </div>
      <p className="text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
        {t('versions.restoreHint')}
      </p>
    </section>
  );
}
