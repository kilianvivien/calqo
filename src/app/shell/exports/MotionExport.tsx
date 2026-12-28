import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clapperboard, Download } from 'lucide-react';
import { GlassButton, GlassSegmentedControl } from '@/components/glass';
import { resolveSequence } from '@/editor/animation/sceneSequence';
import {
  animWarningIdentity,
  evenDimensions,
  isArtboardAnimatable,
  mp4ConfigWarnings,
  planImageOutput,
} from '@/editor/export/animationExportReadiness';
import {
  animationPreflight,
  imageLimitIssues,
} from '@/editor/export/animationPreflight';
import {
  enqueueExports,
  useExportQueue,
} from '@/editor/export/queue/exportQueue';
import {
  canExportMotion,
  MOTION_FORMATS,
  type MotionFormat,
} from '@/editor/export/queue/motionFormats';
import { localeLabel } from '@/editor/i18n-content/contentLocaleService';
import { desktop, videoExport } from '@/lib/adapters';
import type { VideoCapabilities } from '@/lib/adapters';
import { asTranslate } from '@/lib/i18n/translate';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { rasterBudgetError } from '@/lib/schema/budgets';
import { useUiStore } from '@/lib/state/uiStore';
import { cn } from '@/lib/utils/cn';
import { ExportChecks } from './ExportChecks';
import { ExportField as Field } from './ExportField';

type Scope = 'active' | 'all' | 'clip';

const FORMATS: MotionFormat[] = [
  'mp4',
  'gif',
  'webp',
  'apng',
  // Transparent video needs the encoder of macOS.
  ...(desktop.isMac ? (['hevc', 'prores'] as const) : []),
];

/** Choose formats, boards and languages, and put the files in the queue. */
export function MotionExport({
  project,
  artboard,
  onClose,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation('editor');
  const [formats, setFormats] = useState<MotionFormat[]>(['mp4']);
  const [chosenScope, setScope] = useState<Scope | null>(null);
  const [allLocales, setAllLocales] = useState(false);
  const [transparent, setTransparent] = useState(false);
  const [accepted, setAccepted] = useState('');
  const [busy, setBusy] = useState(false);
  const queued = useExportQueue((s) => s.jobs.length);
  const openQueue = () =>
    useUiStore.getState().setToolDialog({ kind: 'exports' });

  const sequence = useMemo(() => resolveSequence(project), [project]);
  const clip = sequence && sequence.scenes.length >= 2 ? sequence : null;
  const animated = useMemo(
    () => project.artboards.filter(isArtboardAnimatable),
    [project.artboards],
  );
  const activeMoves = animated.includes(artboard);
  const scopes: Scope[] = [
    ...(activeMoves ? (['active'] as const) : []),
    ...(animated.length > 1 || (animated.length && !activeMoves)
      ? (['all'] as const)
      : []),
    ...(clip ? (['clip'] as const) : []),
  ];
  const scope: Scope | undefined =
    chosenScope && scopes.includes(chosenScope)
      ? chosenScope
      : clip
        ? 'clip'
        : scopes[0];
  const boards = useMemo(
    () =>
      scope === 'active'
        ? [artboard]
        : scope === 'all'
          ? animated
          : clip
            ? project.artboards.filter(({ id }) =>
                clip.scenes.some(({ artboardId }) => artboardId === id),
              )
            : [],
    [scope, artboard, animated, clip, project.artboards],
  );
  const locales = useMemo(
    () => (allLocales ? project.contentLocales : [project.activeContentLocale]),
    [allLocales, project.contentLocales, project.activeContentLocale],
  );

  const fps = project.clipSettings?.fps ?? 30;
  const [capabilities, setCapabilities] = useState<VideoCapabilities | null>(
    null,
  );
  const canMove = scopes.length > 0;
  useEffect(() => {
    if (!canMove) return undefined;
    let alive = true;
    void videoExport
      .capabilities({ width: artboard.width, height: artboard.height, fps })
      .then((caps) => {
        if (alive) setCapabilities(caps);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [canMove, artboard.width, artboard.height, fps]);

  /** Why a format cannot be chosen, or null. */
  const refusal = (format: MotionFormat): string | null => {
    if (!canMove) return t('export.videoNotAnimated');
    if (scope === 'clip' && MOTION_FORMATS[format].alpha === 'always')
      return t('exports.clipNotTransparent');
    if (canExportMotion(format, capabilities)) return null;
    if (format === 'mp4') return t('export.videoUnavailable');
    return t(format === 'webp' ? 'exports.noWebp' : 'exports.unavailable');
  };
  const chosen = formats.filter((format) => !refusal(format));
  const mp4Refusal = canMove && capabilities ? refusal('mp4') : null;

  const outputs =
    scope === 'clip' && clip
      ? [{ width: clip.width, height: clip.height, ms: clip.totalMs }]
      : boards.map(({ width, height, timing }) => ({
          width,
          height,
          ms: timing?.duration ?? 5000,
        }));
  /** Sizes, rate and lengths of the files in one line. */
  const describe = (format: MotionFormat) => {
    const plans = outputs.map(({ width, height, ms }) =>
      format === 'gif' || format === 'webp' || format === 'apng'
        ? planImageOutput(format, width, height, fps, ms)
        : { ...evenDimensions(width, height), fps, durationMs: ms },
    );
    const sizes = [...new Set(plans.map((p) => `${p.width}×${p.height}`))];
    const seconds = [
      ...new Set(
        plans.map((p) =>
          (p.durationMs / 1000).toLocaleString(i18n.language, {
            maximumFractionDigits: 1,
          }),
        ),
      ),
    ];
    return t('exports.output', {
      size:
        sizes.length > 3
          ? t('exports.sizes', { count: sizes.length })
          : sizes.join(', '),
      fps: plans[0].fps,
      seconds: seconds.join(' / '),
    });
  };

  const allIssues = useMemo(
    () =>
      scope === 'clip' && clip
        ? [
            ...imageLimitIssues(clip.totalMs, fps),
            ...boards
              .flatMap((board) => animationPreflight(board, fps))
              .filter(({ code }) => code === 'timingConflict'),
          ]
        : boards.flatMap((board) => animationPreflight(board, fps)),
    [scope, clip, boards, fps],
  );
  const issues = allIssues.filter((issue) =>
    issue.formats.some((format) => (chosen as string[]).includes(format)),
  );
  const messages = new Map(
    issues.map((issue) => [
      asTranslate(t)(`export.preflight.codes.${issue.code}`, {
        name: issue.layerName ?? '',
        ...issue.params,
      }),
      issue.blocking,
    ]),
  );
  const cut = [...messages.values()].some(Boolean);
  // Another choice asks again.
  const question = `${scope}:${chosen.join()}`;
  const notes =
    chosen.includes('mp4') && capabilities && outputs[0]
      ? mp4ConfigWarnings(
          capabilities,
          'h264',
          outputs[0].width,
          outputs[0].height,
        )
      : [];

  const canBeTransparent =
    scope !== 'clip' &&
    chosen.some((format) => MOTION_FORMATS[format].alpha === 'optional');
  const unsafe = outputs.some(({ width, height }) =>
    rasterBudgetError(width, height, 1),
  );
  const count =
    chosen.length * locales.length * (scope === 'clip' ? 1 : boards.length);

  const start = async () => {
    setBusy(true);
    try {
      await enqueueExports(project, {
        formats: FORMATS.filter((format) => chosen.includes(format)),
        targets: scope === 'clip' ? [null] : boards.map(({ id }) => id),
        locales,
        transparent: canBeTransparent && transparent,
      });
      onClose();
      openQueue();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Field label={t('exports.formats')}>
        <div
          role="group"
          aria-label={t('exports.formats')}
          className="flex flex-wrap gap-1.5"
        >
          {FORMATS.map((format) => {
            const reason = refusal(format);
            const pressed = !reason && formats.includes(format);
            return (
              <button
                key={format}
                type="button"
                aria-pressed={pressed}
                disabled={!!reason}
                title={reason ?? undefined}
                onClick={() =>
                  setFormats((list) =>
                    list.includes(format)
                      ? list.filter((other) => other !== format)
                      : [...list, format],
                  )
                }
                className={cn(
                  'min-h-7 rounded-[8px] px-3 py-1 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                  pressed
                    ? 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)] ring-1 ring-inset ring-[var(--calqo-accent-ring)]'
                    : 'bg-[var(--calqo-track)] text-[var(--calqo-text-2)] enabled:hover:text-[var(--calqo-text)]',
                )}
              >
                {MOTION_FORMATS[format].label}
              </button>
            );
          })}
        </div>
      </Field>

      {!canMove && (
        <div className="rounded-[var(--calqo-radius-sm)] border border-[#E8B339]/40 bg-[#E8B339]/10 px-3 py-2 text-[11px] text-[#B7791F]">
          {t('export.videoNotAnimated')}
        </div>
      )}
      {mp4Refusal && <p className="text-[11px] text-[#B7791F]">{mp4Refusal}</p>}

      {chosen.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] px-3 py-2 text-[11px]">
          {FORMATS.filter((format) => chosen.includes(format)).map((format) => (
            <div key={format} className="contents">
              <dt className="font-medium text-[var(--calqo-text-2)]">
                {MOTION_FORMATS[format].label}
              </dt>
              <dd className="tabular-nums text-[var(--calqo-text-2)]">
                <p>{describe(format)}</p>
                <p className="text-[var(--calqo-text-3)]">
                  {t(`exports.about.${format}`)}
                </p>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {scopes.length > 1 && scope && (
        <Field label={t('export.scope')}>
          <GlassSegmentedControl<Scope>
            ariaLabel={t('export.scope')}
            value={scope}
            onChange={setScope}
            options={scopes.map((value) => ({
              value,
              label:
                value === 'active'
                  ? t('export.activeArtboard')
                  : value === 'all'
                    ? t('exports.allAnimated', { count: animated.length })
                    : t('exports.wholeClip'),
            }))}
          />
        </Field>
      )}

      {canMove && project.contentLocales.length > 1 && (
        <Field label={t('export.localeScope')}>
          <GlassSegmentedControl<'active' | 'all'>
            ariaLabel={t('export.localeScope')}
            value={allLocales ? 'all' : 'active'}
            onChange={(value) => setAllLocales(value === 'all')}
            options={[
              {
                value: 'active',
                label: localeLabel(project.activeContentLocale, i18n.language),
              },
              {
                value: 'all',
                label: t('export.allLocales', {
                  count: project.contentLocales.length,
                }),
              },
            ]}
          />
        </Field>
      )}

      {canBeTransparent && (
        <Field label={t('export.background')}>
          <GlassSegmentedControl<'normal' | 'transparent'>
            ariaLabel={t('export.background')}
            value={transparent ? 'transparent' : 'normal'}
            onChange={(value) => setTransparent(value === 'transparent')}
            options={[
              { value: 'normal', label: t('export.bgNormal') },
              { value: 'transparent', label: t('export.bgTransparent') },
            ]}
          />
          {transparent &&
            chosen.some((format) => !MOTION_FORMATS[format].alpha) && (
              <p className="mt-1 text-[11px] text-[var(--calqo-text-3)]">
                {t('exports.transparentOnly')}
              </p>
            )}
        </Field>
      )}

      {unsafe && (
        <p role="alert" className="text-[12px] text-[var(--calqo-text)]">
          {t('export.unsafeSize')}
        </p>
      )}
      {canMove && (
        <ExportChecks
          project={project}
          targets={boards}
          locales={locales}
          exportingAll={scope === 'all'}
          onClose={onClose}
        />
      )}

      {(messages.size > 0 || notes.length > 0) && (
        <div
          role="region"
          aria-label={t('export.preflight.title')}
          className={cn(
            'rounded-[var(--calqo-radius-sm)] border px-3 py-2 text-[11px]',
            cut
              ? 'border-[#E8B339]/40 bg-[#E8B339]/10'
              : 'border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)]',
          )}
        >
          <p className="mb-1 font-semibold text-[var(--calqo-text-2)]">
            {t('export.preflight.title')}
          </p>
          <ul className="max-h-28 space-y-0.5 overflow-y-auto calqo-scroll text-[var(--calqo-text-2)]">
            {[...messages.keys()].map((message) => (
              <li key={message}>{message}</li>
            ))}
            {notes.map((note) => (
              <li key={animWarningIdentity(note)}>
                {asTranslate(t)(
                  `export.animWarnings.${note.code}`,
                  note.params,
                )}
              </li>
            ))}
          </ul>
          {cut && (
            <label className="mt-2 flex items-center gap-1.5 text-[var(--calqo-text-2)]">
              <input
                type="checkbox"
                checked={accepted === question}
                onChange={(event) =>
                  setAccepted(event.target.checked ? question : '')
                }
                className="accent-[var(--calqo-accent)]"
              />
              {t('exports.acceptLimits')}
            </label>
          )}
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span>
          {queued > 0 && (
            <GlassButton
              variant="ghost"
              onClick={() => {
                onClose();
                openQueue();
              }}
            >
              <Clapperboard size={14} />
              {t('exports.open', { count: queued })}
            </GlassButton>
          )}
        </span>
        <GlassButton
          variant="primary"
          loading={busy}
          disabled={busy || !count || unsafe || (cut && accepted !== question)}
          onClick={() => void start()}
        >
          {!busy && <Download size={14} />}
          {count > 1 ? t('exports.start', { count }) : t('export.download')}
        </GlassButton>
      </footer>
    </div>
  );
}
