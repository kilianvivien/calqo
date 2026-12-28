import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ClipboardCheck } from 'lucide-react';
import {
  collectCanvasFontFaces,
  loadCanvasFontFaces,
} from '@/editor/canvas/canvasFonts';
import { setActiveContentLocale } from '@/editor/commands/projectCommands';
import { estimateEnvelopeBytes } from '@/editor/assets/assetHealth';
import { useMissingAssetsStore } from '@/editor/assets/missingAssetsStore';
import {
  collectExportWarnings,
  collectLayerExportIssues,
} from '@/editor/export/exportReadiness';
import { useReviewCount } from '@/editor/preflight/useReviewCount';
import { assetStorage } from '@/lib/adapters';
import { asTranslate } from '@/lib/i18n/translate';
import type { CalqoArtboard, CalqoProject, LocaleCode } from '@/lib/schema';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';

/** What to look at before an export: cut or missing content, large files, and
 * what the review found. */
export function ExportChecks({
  project,
  targets,
  locales,
  exportingAll,
  svg = false,
  onClose,
}: {
  project: CalqoProject;
  targets: CalqoArtboard[];
  locales: LocaleCode[];
  exportingAll: boolean;
  svg?: boolean;
  /** Closes the export, when a link leads back to the canvas. */
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const [fontRevision, setFontRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    void loadCanvasFontFaces(targets.flatMap(collectCanvasFontFaces)).then(
      () => {
        if (alive) setFontRevision((revision) => revision + 1);
      },
    );
    return () => {
      alive = false;
    };
  }, [targets]);

  // Estimated `.calqo` size (project JSON + base64 assets), plus the assets
  // contributing most to it so the warning is actionable.
  const [envelope, setEnvelope] = useState<{
    bytes: number;
    largest: string[];
  } | null>(null);
  const assetSignature = project.assets.map((a) => a.id).join('|');
  useEffect(() => {
    let alive = true;
    void (async () => {
      const bytes = new Map<string, number>();
      await Promise.all(
        project.assets.map(async (ref) => {
          const blob = await assetStorage
            .getAssetBlob(ref.id)
            .catch(() => null);
          if (blob) bytes.set(ref.id, blob.size);
        }),
      );
      if (!alive) return;
      setEnvelope({
        bytes: estimateEnvelopeBytes(JSON.stringify(project).length, bytes),
        largest: [...bytes.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .filter(([, size]) => size > 512 * 1024)
          .map(
            ([id, size]) =>
              `${project.assets.find((ref) => ref.id === id)?.name ?? id} (${(size / (1024 * 1024)).toFixed(1)} MB)`,
          ),
      });
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, assetSignature]);

  const maxEnvelopeBytes = useUiStore(
    (s) => s.assetHealthThresholds.maxEnvelopeBytes,
  );
  const heavy = envelope && envelope.bytes > maxEnvelopeBytes ? envelope : null;
  const missingAssetCount = useMissingAssetsStore(
    (s) => s.byProject[project.id]?.length ?? 0,
  );
  const reviewCount = useReviewCount();
  const warnings = useMemo(() => {
    // Read the font revision to invalidate cached measurements when faces load.
    void fontRevision;
    const issues = collectLayerExportIssues(targets, locales, svg);
    const base = collectExportWarnings(
      { project, targets, exportingAll, locales, includeLayerIssues: false },
      asTranslate(t),
    );
    return [
      ...issues.map((issue) => ({
        key: `${issue.artboardId}:${issue.layerId}:${issue.key}:${issue.locale ?? ''}`,
        message: t(issue.key, issue.params),
        issue,
      })),
      ...base.map((message) => ({ key: message, message, issue: undefined })),
    ];
  }, [project, targets, exportingAll, locales, svg, t, fontRevision]);

  const showIssue = (
    issue: NonNullable<(typeof warnings)[number]['issue']>,
  ) => {
    if (issue.locale) setActiveContentLocale(project.id, issue.locale);
    useSelectionStore.getState().setActiveArtboard(issue.artboardId);
    useSelectionStore.getState().selectOne(issue.layerId);
    useUiStore.getState().setOverviewMode(false);
    window.dispatchEvent(new CustomEvent('calqo:inspect-layer'));
    onClose();
  };
  const link =
    'text-[11px] font-medium text-[var(--calqo-accent)] hover:underline';

  return (
    <>
      {(warnings.length > 0 || heavy || missingAssetCount > 0) && (
        <div className="rounded-[var(--calqo-radius-sm)] border border-[#E8B339]/40 bg-[#E8B339]/10 px-3 py-2">
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#B7791F]">
            <AlertTriangle size={12} />
            {t('export.warnings')}
          </p>
          <ul className="space-y-0.5 text-[11px] text-[var(--calqo-text-2)]">
            {warnings.map((w) => (
              <li key={w.key}>
                {w.message}
                {w.issue && (
                  <button
                    type="button"
                    onClick={() => showIssue(w.issue!)}
                    className="ml-2 text-[var(--calqo-accent)] hover:underline"
                  >
                    {t('export.showLayer')}
                  </button>
                )}
              </li>
            ))}
            {heavy && (
              <li>
                {t('export.warnEnvelopeSize', {
                  size: (heavy.bytes / (1024 * 1024)).toFixed(0),
                })}
              </li>
            )}
            {heavy && heavy.largest.length > 0 && (
              <li>
                {t('export.warnEnvelopeContributors', {
                  names: heavy.largest.join(', '),
                })}
              </li>
            )}
          </ul>
          <div className="mt-1.5 flex flex-wrap gap-3">
            {missingAssetCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  useUiStore.getState().setToolDialog({ kind: 'media' })
                }
                className={link}
              >
                {t('repairAssets.open')}
              </button>
            )}
            {heavy && (
              <button
                type="button"
                onClick={() =>
                  useUiStore.getState().setOptimizeAssetsOpen(true)
                }
                className={link}
              >
                {t('optimizeAssets.open')}
              </button>
            )}
          </div>
        </div>
      )}

      {reviewCount > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--calqo-text-2)]">
          <ClipboardCheck size={12} aria-hidden="true" />
          {t('export.reviewIssues', { count: reviewCount })}
          <button
            type="button"
            onClick={() => {
              useUiStore.getState().setReviewOpen(true);
              onClose();
            }}
            className="font-medium text-[var(--calqo-accent)] hover:underline"
          >
            {t('resize.openReview')}
          </button>
        </p>
      )}
    </>
  );
}
