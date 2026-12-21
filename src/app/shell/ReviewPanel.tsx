import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertOctagon,
  AlertTriangle,
  Crosshair,
  CircleCheck,
  Info,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { GlassButton, GlassIconButton, GlassPanel, GlassSegmentedControl } from '@/components/glass';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { useMissingAssetsStore } from '@/editor/assets/missingAssetsStore';
import { openIssues, runPreflight, type PreflightIssue } from '@/editor/preflight/preflight';
import { PLATFORM_PROFILES, platformForArtboard } from '@/editor/preflight/platforms';
import {
  compareStillExports,
  estimateMotionExports,
  formatBytes,
  type StillResult,
} from '@/editor/preflight/exportCompare';
import {
  buildCritiqueRequest,
  requestCritique,
  type CritiqueRequest,
  type CritiqueSuggestion,
} from '@/editor/preflight/aiCritique';
import {
  applyCritiqueSuggestion,
  dismissIssue,
  focusIssue,
  restoreIssues,
} from '@/editor/commands/preflightCommands';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import { isArtboardAnimatable } from '@/editor/export/animationExportReadiness';
import { useAiSettingsStore } from '@/editor/ai/aiSettings';
import { getProvider } from '@/editor/ai/providerRegistry';
import { aiReadiness } from '@/editor/ai/readiness';

type Tab = 'issues' | 'platform' | 'export' | 'critique';

const SEVERITY_ICON = {
  error: AlertOctagon,
  warning: AlertTriangle,
  info: Info,
} as const;

const SEVERITY_COLOR = {
  error: '#E5484D',
  warning: '#B7791F',
  info: 'var(--calqo-text-3)',
} as const;

const sectionTitle = 'text-[11px] font-semibold uppercase tracking-wide text-[var(--calqo-text-3)]';

/** Review screen (1.2, Phase 5): local checks across every format and
 * language, platform previews, export comparison and an optional AI
 * critique. Non-modal so the author can fix things while it stays open. */
export function ReviewPanel() {
  const { t } = useTranslation('editor');
  const open = useUiStore((s) => s.reviewOpen);
  const setOpen = useUiStore((s) => s.setReviewOpen);
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const [tab, setTab] = useState<Tab>('issues');
  if (!open || !project || !artboard) return null;
  return (
    <GlassPanel
      strong
      animate
      role="dialog"
      aria-label={t('review.title')}
      data-testid="review-panel"
      className="absolute right-3 top-3 z-30 flex max-h-[calc(100%-24px)] w-[380px] flex-col overflow-hidden rounded-[var(--calqo-radius-lg)]"
    >
      <header className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
        <h2 className="text-[14px] font-semibold">{t('review.title')}</h2>
        <GlassIconButton label={t('review.close')} size={26} onClick={() => setOpen(false)}>
          <X size={14} />
        </GlassIconButton>
      </header>
      <div className="px-4 pb-2">
        <GlassSegmentedControl<Tab>
          ariaLabel={t('review.title')}
          className="w-full"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'issues', label: t('review.tabs.issues') },
            { value: 'platform', label: t('review.tabs.platform') },
            { value: 'export', label: t('review.tabs.export') },
            { value: 'critique', label: t('review.tabs.critique') },
          ]}
        />
      </div>
      <div className="calqo-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {tab === 'issues' && <IssuesTab key={project.id} project={project} />}
        {tab === 'platform' && <PlatformTab artboard={artboard} />}
        {tab === 'export' && (
          <ExportTab key={artboard.id} artboard={artboard} locale={project.activeContentLocale} />
        )}
        {tab === 'critique' && (
          <CritiqueTab key={artboard.id} project={project} artboard={artboard} />
        )}
      </div>
    </GlassPanel>
  );
}

function useRunChecks(project: CalqoProject) {
  const missing = useMissingAssetsStore((s) => s.byProject[project.id]);
  return () =>
    runPreflight(project, {
      missingAssetIds: new Set((missing ?? []).map((asset) => asset.assetId)),
    });
}

/** Translated message for one issue. */
function useIssueText() {
  const { t } = useTranslation('editor');
  return (issue: PreflightIssue) => {
    const params: Record<string, string | number> = { ...issue.params };
    if (typeof params.zone === 'string') params.zone = t(`platforms.zones.${params.zone}`);
    if (typeof params.crop === 'string') params.crop = t(`platforms.crops.${params.crop}`);
    if (typeof params.platform === 'string') params.platform = t(`platforms.names.${params.platform}`);
    return t(`review.kinds.${issue.kind}`, params);
  };
}

/** Whether anything the checks read changed. Dismissals do not count. */
const isStale = (checked: CalqoProject, project: CalqoProject) =>
  checked.artboards !== project.artboards ||
  checked.assets !== project.assets ||
  checked.contentLocales !== project.contentLocales ||
  checked.typographyStyles !== project.typographyStyles ||
  checked.components !== project.components;

function IssuesTab({ project }: { project: CalqoProject }) {
  const { t } = useTranslation('editor');
  const run = useRunChecks(project);
  const text = useIssueText();
  // Checked when the tab mounts; the panel remounts it per project.
  const [result, setResult] = useState(() => ({ issues: run(), checked: project }));
  const [showDismissed, setShowDismissed] = useState(false);

  const rerun = () => setResult({ issues: run(), checked: project });
  const issues = result.issues;
  const visible = openIssues(project, issues);
  const dismissedIds = new Set(project.preflight?.dismissed ?? []);
  const dismissed = issues.filter((issue) => issue.dismissible && dismissedIds.has(issue.id));
  const stale = isStale(result.checked, project);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of visible) counts[issue.severity] += 1;

  const byBoard = new Map<string, PreflightIssue[]>();
  for (const issue of visible) {
    const list = byBoard.get(issue.artboardId) ?? [];
    list.push(issue);
    byBoard.set(issue.artboardId, list);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] text-[var(--calqo-text-2)]" data-testid="review-summary">
          {visible.length
            ? (['error', 'warning', 'info'] as const)
                .filter((severity) => counts[severity] > 0)
                .map((severity) => t(`review.count.${severity}`, { count: counts[severity] }))
                .join(' · ')
            : t('review.allClear')}
        </p>
        <GlassButton onClick={rerun} className="h-7 shrink-0 px-2 text-[12px]">
          <RefreshCw size={13} aria-hidden="true" />
          {t('review.rerun')}
        </GlassButton>
      </div>
      <p className="text-[11px] text-[var(--calqo-text-3)]">
        {stale ? t('review.stale') : t('review.localOnly')}
      </p>
      {[...byBoard.entries()].map(([boardId, list]) => {
        const board = project.artboards.find((b) => b.id === boardId);
        return (
          <section key={boardId} className="space-y-1.5">
            <h3 className={sectionTitle}>{board?.name ?? boardId}</h3>
            <ul className="space-y-1.5">
              {list.map((issue) => {
                const Icon = SEVERITY_ICON[issue.severity];
                return (
                  <li
                    key={issue.id}
                    data-testid="review-issue"
                    data-kind={issue.kind}
                    className="glass-thin flex items-start gap-2 rounded-[var(--calqo-radius-sm)] px-2.5 py-2"
                  >
                    <Icon
                      size={14}
                      className="mt-0.5 shrink-0"
                      style={{ color: SEVERITY_COLOR[issue.severity] }}
                      aria-label={t(`review.severity.${issue.severity}`)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] leading-snug">{text(issue)}</p>
                      {issue.locale && (
                        <span className="mono mt-1 inline-block rounded px-1 text-[10px] uppercase text-[var(--calqo-text-3)] ring-1 ring-[var(--calqo-divider)]">
                          {issue.locale}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <GlassIconButton
                        label={t('review.jump')}
                        size={24}
                        onClick={() => focusIssue(project.id, issue)}
                      >
                        <Crosshair size={13} />
                      </GlassIconButton>
                      {issue.kind === 'missingAsset' && (
                        <GlassIconButton
                          label={t('repairAssets.open')}
                          size={24}
                          onClick={() => useUiStore.getState().setRepairAssetsOpen(true)}
                        >
                          <Wrench size={13} />
                        </GlassIconButton>
                      )}
                      {issue.dismissible && (
                        <GlassIconButton
                          label={t('review.dismiss')}
                          size={24}
                          onClick={() => dismissIssue(project.id, issue.id)}
                        >
                          <CircleCheck size={13} />
                        </GlassIconButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {dismissed.length > 0 && (
        <section className="space-y-1.5 border-t border-[var(--calqo-divider)] pt-2">
          <div className="flex items-center justify-between">
            <button
              type="button"
              className="text-[12px] text-[var(--calqo-text-2)] hover:underline"
              onClick={() => setShowDismissed((v) => !v)}
            >
              {t('review.dismissedToggle', { count: dismissed.length })}
            </button>
            {showDismissed && (
              <GlassButton
                variant="ghost"
                className="h-6 px-2 text-[11px]"
                onClick={() => restoreIssues(project.id)}
              >
                {t('review.restoreAll')}
              </GlassButton>
            )}
          </div>
          {showDismissed && (
            <ul className="space-y-1">
              {dismissed.map((issue) => (
                <li key={issue.id} className="flex items-center gap-2 text-[11.5px] text-[var(--calqo-text-3)]">
                  <span className="min-w-0 flex-1">{text(issue)}</span>
                  <GlassIconButton
                    label={t('review.restore')}
                    size={22}
                    onClick={() => restoreIssues(project.id, issue.id)}
                  >
                    <RotateCcw size={12} />
                  </GlassIconButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function PlatformTab({ artboard }: { artboard: CalqoArtboard }) {
  const { t } = useTranslation('editor');
  const preview = useUiStore((s) => s.platformPreview);
  const setPreview = useUiStore((s) => s.setPlatformPreview);
  const auto = platformForArtboard(artboard);
  const toggles = ['crop', 'ui', 'safe'] as const;
  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className={sectionTitle}>{t('review.platform.label')}</span>
        <select
          className="h-8 w-full rounded-lg border border-[var(--calqo-divider)] bg-[var(--calqo-hover)] px-2 text-xs"
          value={preview.platform}
          onChange={(event) => setPreview({ platform: event.target.value })}
          data-testid="platform-select"
        >
          <option value="off">{t('review.platform.off')}</option>
          <option value="auto">
            {t('review.platform.auto', {
              name: auto ? t(`platforms.names.${auto.id}`) : t('review.platform.none'),
            })}
          </option>
          {PLATFORM_PROFILES.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {t(`platforms.names.${profile.id}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-3">
        {toggles.map((key) => (
          <label key={key} className="flex items-center gap-1.5 text-[12px]">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[var(--calqo-accent)]"
              checked={preview[key]}
              disabled={preview.platform === 'off'}
              onChange={(event) => setPreview({ [key]: event.target.checked })}
            />
            {t(`review.platform.${key}`)}
          </label>
        ))}
      </div>
      <p className="text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
        {t('review.platform.note')}
      </p>
    </div>
  );
}

function ExportTab({ artboard, locale }: { artboard: CalqoArtboard; locale: string }) {
  const { t } = useTranslation('editor');
  const [results, setResults] = useState<(StillResult & { url: string })[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const motion = isArtboardAnimatable(artboard) ? estimateMotionExports(artboard) : [];

  useEffect(
    () => () => results?.forEach((result) => URL.revokeObjectURL(result.url)),
    [results],
  );

  const compare = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await compareStillExports(artboard, locale, exportArtboardRaster);
      setResults(out.map((result) => ({ ...result, url: URL.createObjectURL(result.blob) })));
      setSelected(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const smallest = results?.reduce((min, r) => Math.min(min, r.bytes), Infinity);
  const current = results?.[selected];
  return (
    <div className="space-y-3">
      <p className="text-[11.5px] text-[var(--calqo-text-3)]">{t('review.export.hint')}</p>
      <GlassButton variant="primary" loading={busy} disabled={busy} onClick={() => void compare()}>
        {t('review.export.compare')}
      </GlassButton>
      {error && <p className="text-[12px] text-[#E5484D]">{error}</p>}
      {current && (
        <div className="overflow-hidden rounded-[var(--calqo-radius-sm)] ring-1 ring-[var(--calqo-divider)]">
          <div className="flex max-h-[220px] justify-center bg-[var(--calqo-workspace)]">
            <img
              src={current.url}
              alt={t(`review.export.settings.${current.setting.id}`)}
              className="max-h-[220px] max-w-full object-contain"
            />
          </div>
        </div>
      )}
      {results && (
        <ul className="space-y-1" data-testid="export-compare">
          {results.map((result, index) => (
            <li key={result.setting.id}>
              <button
                type="button"
                onClick={() => setSelected(index)}
                className={[
                  'flex w-full items-center justify-between rounded-[var(--calqo-radius-sm)] px-2 py-1.5 text-left text-[12px]',
                  index === selected ? 'bg-[var(--calqo-hover)]' : 'hover:bg-[var(--calqo-hover)]',
                ].join(' ')}
              >
                <span>{t(`review.export.settings.${result.setting.id}`)}</span>
                <span className="mono text-[11px] text-[var(--calqo-text-2)]">
                  {result.width}×{result.height} · {formatBytes(result.bytes)}
                  {result.bytes === smallest ? ` · ${t('review.export.smallest')}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {motion.length > 0 && (
        <section className="space-y-1">
          <h3 className={sectionTitle}>{t('review.export.motion')}</h3>
          <ul className="space-y-1">
            {motion.map((estimate) => (
              <li key={estimate.id} className="flex justify-between px-2 text-[12px]">
                <span>{t(`review.export.settings.${estimate.id}`)}</span>
                <span className="mono text-[11px] text-[var(--calqo-text-2)]">
                  {estimate.width}×{estimate.height} · ~{formatBytes(estimate.bytes)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-[var(--calqo-text-3)]">{t('review.export.estimateNote')}</p>
        </section>
      )}
    </div>
  );
}

const CRITIQUE_EDGE = 768;

async function previewImage(artboard: CalqoArtboard, locale: string) {
  const blob = await exportArtboardRaster({
    artboard,
    locale,
    format: 'png',
    pixelRatio: Math.min(1, CRITIQUE_EDGE / Math.max(artboard.width, artboard.height)),
    transparent: false,
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mimeType: 'image/png' as const, data: btoa(binary) };
}

function CritiqueTab({ project, artboard }: { project: CalqoProject; artboard: CalqoArtboard }) {
  const { t } = useTranslation('editor');
  const settings = useAiSettingsStore((s) => s.settings);
  const provider = getProvider(settings);
  const run = useRunChecks(project);
  const locale = project.activeContentLocale;
  const [withImage, setWithImage] = useState(false);
  const [request, setRequest] = useState<CritiqueRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<CritiqueSuggestion[] | null>(null);
  const [status, setStatus] = useState<Record<string, 'applied' | 'dismissed'>>({});
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  if (!provider?.complete)
    return (
      <div className="space-y-2 text-[12px] text-[var(--calqo-text-2)]">
        <p>{t('review.critique.noProvider')}</p>
        <GlassButton onClick={() => window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'))}>
          {t('review.critique.openSettings')}
        </GlassButton>
      </div>
    );

  const prepare = async () => {
    setBusy(true);
    setError(null);
    try {
      const image = withImage ? await previewImage(artboard, locale) : undefined;
      const issues = openIssues(project, run());
      setRequest(buildCritiqueRequest(project, artboard, locale, issues, image));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!request) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true);
    setError(null);
    try {
      setSuggestions(await requestCritique(provider, request, artboard, abort.current.signal));
      setStatus({});
    } catch (err) {
      if (!abort.current.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
        {t('review.critique.hint', { provider: aiReadiness(settings).provider })}
      </p>
      <label className="flex items-center gap-1.5 text-[12px]">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-[var(--calqo-accent)]"
          checked={withImage}
          onChange={(event) => {
            setWithImage(event.target.checked);
            setRequest(null);
          }}
        />
        {t('review.critique.includeImage', { edge: CRITIQUE_EDGE })}
      </label>
      {!request ? (
        <GlassButton loading={busy} disabled={busy} onClick={() => void prepare()}>
          <Sparkles size={13} aria-hidden="true" />
          {t('review.critique.preview')}
        </GlassButton>
      ) : (
        <>
          <section className="space-y-1">
            <h3 className={sectionTitle}>{t('review.critique.shared')}</h3>
            <pre
              data-testid="critique-preview"
              className="calqo-scroll max-h-[200px] overflow-auto whitespace-pre-wrap rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-glass-thin)] p-2 text-[10.5px] leading-snug ring-1 ring-[var(--calqo-divider)]"
            >
              {request.user}
            </pre>
            {request.image && (
              <img
                alt={t('review.critique.imageAlt')}
                src={`data:${request.image.mimeType};base64,${request.image.data}`}
                className="max-h-[120px] rounded ring-1 ring-[var(--calqo-divider)]"
              />
            )}
            <p className="text-[11px] text-[var(--calqo-text-3)]">{t('review.critique.notShared')}</p>
          </section>
          <div className="flex gap-2">
            <GlassButton variant="primary" loading={busy} disabled={busy} onClick={() => void send()}>
              {t('review.critique.send')}
            </GlassButton>
            <GlassButton variant="ghost" disabled={busy} onClick={() => setRequest(null)}>
              {t('review.critique.cancel')}
            </GlassButton>
          </div>
        </>
      )}
      {error && <p className="text-[12px] text-[#E5484D]">{error}</p>}
      {suggestions && (
        <section className="space-y-1.5">
          <h3 className={sectionTitle}>{t('review.critique.suggestions')}</h3>
          {suggestions.length === 0 && (
            <p className="text-[12px] text-[var(--calqo-text-2)]">{t('review.critique.none')}</p>
          )}
          <ul className="space-y-1.5">
            {suggestions.map((suggestion) => {
              const state = status[suggestion.id];
              return (
                <li
                  key={suggestion.id}
                  className="glass-thin space-y-1 rounded-[var(--calqo-radius-sm)] px-2.5 py-2"
                  style={{ opacity: state === 'dismissed' ? 0.5 : 1 }}
                >
                  <p className="text-[12px] font-medium">{suggestion.title}</p>
                  {suggestion.detail && (
                    <p className="text-[11.5px] text-[var(--calqo-text-2)]">{suggestion.detail}</p>
                  )}
                  {state ? (
                    <p className="text-[11px] text-[var(--calqo-text-3)]">
                      {t(`review.critique.${state}`)}
                    </p>
                  ) : (
                    <div className="flex gap-1.5 pt-0.5">
                      {suggestion.change && (
                        <GlassButton
                          className="h-6 px-2 text-[11px]"
                          onClick={() => {
                            applyCritiqueSuggestion(project.id, artboard.id, locale, suggestion);
                            setStatus((s) => ({ ...s, [suggestion.id]: 'applied' }));
                          }}
                        >
                          {t('review.critique.apply')}
                        </GlassButton>
                      )}
                      {suggestion.layerId && (
                        <GlassButton
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          onClick={() =>
                            focusIssue(project.id, {
                              artboardId: artboard.id,
                              layerId: suggestion.layerId,
                            })
                          }
                        >
                          {t('review.jump')}
                        </GlassButton>
                      )}
                      <GlassButton
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setStatus((s) => ({ ...s, [suggestion.id]: 'dismissed' }))}
                      >
                        {t('review.critique.dismiss')}
                      </GlassButton>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
