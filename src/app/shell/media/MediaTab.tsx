import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FolderSearch,
  ImageOff,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import {
  refreshMissingAssets,
  useMissingAssetsStore,
} from '@/editor/assets/missingAssetsStore';
import { relinkAssets } from '@/editor/commands/mediaCommands';
import { removeLayersForAsset } from '@/editor/commands/projectCommands';
import {
  affectedBoards,
  isImageFile,
  isSvgFile,
  matchFiles,
  type FileMatch,
} from '@/editor/media/relinkFiles';
import type { CalqoProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { measureImageFile } from '@/lib/utils/imageAsset';
import { SVG_MIME } from '@/lib/utils/svg';
import { AffectedBoards } from './AffectedBoards';

type Pending = Omit<FileMatch, 'by'> & {
  by: FileMatch['by'] | 'picked';
  confirmed: boolean;
};

export function MediaTab({ project }: { project: CalqoProject }) {
  const { t } = useTranslation('editor');
  const missing = useMissingAssetsStore((s) => s.byProject[project.id]);
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const one = useRef<HTMLInputElement>(null);
  const many = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  // React has no typed prop for picking a folder.
  useEffect(() => {
    folder.current?.setAttribute('webkitdirectory', '');
  }, []);
  useEffect(() => {
    void refreshMissingAssets(project);
    // Only on opening. Edits are watched elsewhere.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const usage = useMemo(() => collectAssetUsage(project), [project]);
  const rows = useMemo(() => {
    const lost = new Map(missing?.map((item) => [item.assetId, item]));
    return [...usage]
      .map(([id, refs]) => {
        const asset = project.assets.find((item) => item.id === id);
        const gone = lost.get(id);
        return {
          id,
          kind: (asset?.kind === 'svg' || gone?.kind === 'svg'
            ? 'svg'
            : 'raster') as 'svg' | 'raster',
          name: asset?.name ?? gone?.name ?? '',
          hash: asset?.hash,
          missing: !!gone,
          boards: affectedBoards(project, refs),
          layers: [
            ...new Set(refs.map(({ layerName }) => layerName).filter(Boolean)),
          ]
            .slice(0, 3)
            .join(', '),
          // Codes are drawn from their content, so a file cannot replace them.
          drawn:
            asset?.kind === 'svg' && /^qr-[a-f0-9]{16}\.svg$/.test(asset.name),
        };
      })
      .filter((row) => row.missing || !row.drawn)
      .sort(
        (a, b) =>
          Number(b.missing) - Number(a.missing) || a.name.localeCompare(b.name),
      );
  }, [missing, project, usage]);
  const lost = rows.filter((row) => row.missing);
  const ready = rows.filter((row) => pending[row.id]?.confirmed);
  const boards = [
    ...new Map(
      ready.flatMap((row) => row.boards.map((board) => [board.id, board])),
    ).values(),
  ];

  const find = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    setNote(t('media.searching'));
    try {
      const matches = await matchFiles(lost, files);
      setPending((now) => ({
        ...now,
        ...Object.fromEntries(
          matches.map((match) => [
            match.assetId,
            { ...match, confirmed: match.by === 'content' },
          ]),
        ),
      }));
      setNote(
        matches.length
          ? t('media.found', { count: matches.length, total: lost.length })
          : t('media.notFound'),
      );
    } catch (error) {
      console.error('[Calqo] file search failed', error);
      setNote(t('repairAssets.relinkFailed'));
    } finally {
      setBusy(false);
    }
  };
  const pick = (file: File | undefined) => {
    const row = rows.find(({ id }) => id === target);
    if (!file || !row) return;
    if (!isImageFile(file) || isSvgFile(file) !== (row.kind === 'svg')) {
      setNote(
        t('repairAssets.wrongKind', {
          expected: t(
            `repairAssets.kind.${row.kind === 'svg' ? 'svg' : 'image'}`,
          ),
        }),
      );
      return;
    }
    setNote('');
    setPending((now) => ({
      ...now,
      [row.id]: { assetId: row.id, file, by: 'picked', confirmed: true },
    }));
  };
  const refresh = () =>
    refreshMissingAssets(
      projectStore.getState().projects[project.id] ?? project,
    );
  const apply = async () => {
    setBusy(true);
    setNote('');
    try {
      const replacements = [];
      for (const row of ready) {
        const { file } = pending[row.id];
        const size = await measureImageFile(file);
        if (row.kind === 'raster' && !size.width)
          throw new Error(
            `${file.name} is not an image this browser can read.`,
          );
        replacements.push({
          assetId: row.id,
          blob: file,
          meta: {
            kind: row.kind,
            name: file.name,
            mimeType:
              file.type || (row.kind === 'svg' ? SVG_MIME : 'image/png'),
            ...size,
          },
        });
      }
      await relinkAssets(project.id, replacements);
      setPending({});
      await refresh();
      setNote(t('media.applied', { count: replacements.length }));
    } catch (error) {
      console.error('[Calqo] files could not be replaced', error);
      setNote(t('repairAssets.relinkFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={one}
        type="file"
        accept={
          rows.find(({ id }) => id === target)?.kind === 'svg'
            ? '.svg,image/svg+xml'
            : 'image/*'
        }
        className="hidden"
        aria-label={t('media.pickFile')}
        onChange={(event) => {
          pick(event.target.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      {[
        { ref: folder, label: t('media.folder') },
        { ref: many, label: t('media.files') },
      ].map(({ ref, label }) => (
        <input
          key={label}
          ref={ref}
          type="file"
          multiple
          className="hidden"
          aria-label={label}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.currentTarget.value = '';
            void find(files);
          }}
        />
      ))}
      <div className="my-3 flex flex-wrap items-center gap-2 text-[12.5px]">
        {lost.length > 0 ? (
          <>
            <p className="mr-auto">
              {t('media.missing', { count: lost.length })}
            </p>
            <GlassButton
              disabled={busy}
              onClick={() => folder.current?.click()}
            >
              <FolderSearch size={14} />
              {t('media.folder')}
            </GlassButton>
            <GlassButton disabled={busy} onClick={() => many.current?.click()}>
              {t('media.files')}
            </GlassButton>
          </>
        ) : (
          <p className="text-[var(--calqo-text-3)]">
            {t('repairAssets.allResolved')}
          </p>
        )}
      </div>
      <ul className="calqo-scroll min-h-0 flex-1 space-y-1.5 -m-1 overflow-y-auto p-1 text-[12.5px]">
        {rows.map((row) => {
          const next = pending[row.id];
          const name =
            row.name || t('repairAssets.unknownAsset', { kind: row.kind });
          return (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-3 rounded-[12px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-2.5"
            >
              <span
                className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
                  row.missing
                    ? 'bg-[#FF5F57]/10 text-[var(--calqo-danger)]'
                    : 'bg-[var(--calqo-hover)] text-[var(--calqo-text-3)]'
                }`}
              >
                {row.missing ? <ImageOff size={16} /> : <ImageIcon size={16} />}
              </span>
              <div className="min-w-[160px] flex-1">
                <p className="truncate font-medium">{name}</p>
                <p className="truncate text-[11px] text-[var(--calqo-text-3)]">
                  {row.missing && `${t('media.lost')} · `}
                  {t('media.usedOn', { count: row.boards.length })}
                  {row.layers && ` · ${row.layers}`}
                </p>
              </div>
              <GlassButton
                disabled={busy}
                aria-label={t('media.replaceNamed', { name })}
                onClick={() => {
                  setTarget(row.id);
                  // The accepted type depends on the row, so render it first.
                  requestAnimationFrame(() => one.current?.click());
                }}
              >
                {t(row.missing ? 'repairAssets.relink' : 'media.replace')}
              </GlassButton>
              {row.missing && (
                <GlassIconButton
                  label={t('repairAssets.removeLayers')}
                  disabled={busy}
                  onClick={() => {
                    removeLayersForAsset(project.id, row.id);
                    void refresh();
                  }}
                >
                  <Trash2 size={14} />
                </GlassIconButton>
              )}
              {next && (
                <label className="flex w-full items-center gap-2 rounded-lg bg-[var(--calqo-hover)] px-2.5 py-1.5 text-[12px]">
                  <input
                    type="checkbox"
                    checked={next.confirmed}
                    onChange={(event) =>
                      setPending((now) => ({
                        ...now,
                        [row.id]: { ...next, confirmed: event.target.checked },
                      }))
                    }
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {next.file.webkitRelativePath || next.file.name}
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--calqo-text-3)]">
                    {t(`media.by.${next.by}`)}
                  </span>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <footer className="mt-4 flex items-end justify-between gap-3 border-t border-[var(--calqo-divider)] pt-3">
        <div className="min-w-0 text-[12px] text-[var(--calqo-text-2)]">
          <p role="status">{note}</p>
          <AffectedBoards boards={boards} />
        </div>
        {ready.length > 0 && (
          <GlassButton
            variant="primary"
            disabled={busy}
            loading={busy}
            onClick={() => void apply()}
          >
            {t('media.apply', { count: ready.length })}
          </GlassButton>
        )}
      </footer>
    </>
  );
}
