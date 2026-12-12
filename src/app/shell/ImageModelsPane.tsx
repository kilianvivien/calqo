import '@/editor/ai/imaging/cutoutEngines';
import '@/editor/ai/imaging/retouchEngines';
import '@/editor/ai/imaging/generationEngines';
import { isApiOnly } from '@/lib/models/modelPackManifest';
import { useEffect, useMemo, useState } from 'react';
import { Cpu, Download, ExternalLink, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { GlassButton, ModalOverlay } from '@/components/glass';
import { useFeatureFlag } from '@/lib/flags';
import {
  IMAGING_CAPABILITIES,
  packDownloadBytes,
  type ImagingCapability,
  type ModelPackManifest,
} from '@/lib/models/modelPackManifest';
import { manifestsFor } from '@/editor/ai/imaging/bundledManifests';
import { listImagingEngines } from '@/editor/ai/imaging/engineRegistry';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';

/** Settings ▸ AI ▸ Image models (roadmap-1.0 §4.3): install or remove the
 * optional open-source model packs, and pick an API engine per tool. Nothing
 * downloads until the user has seen size, licence and source and accepted.
 * Shown only while an AI imaging tool is enabled in Labs. */

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function ImageModelsPane() {
  const { t } = useTranslation('common');
  const smartCutout = useFeatureFlag('smartCutout');
  const retouch = useFeatureFlag('retouch');
  const aiImaging = useFeatureFlag('aiImaging');
  const visible = smartCutout || retouch || aiImaging;
  const [licenseFor, setLicenseFor] = useState<ModelPackManifest | null>(null);

  useEffect(() => {
    if (visible) void useImagingStore.getState().load();
  }, [visible]);

  if (!visible) return null;

  return (
    <section
      aria-labelledby="image-models-title"
      className="mt-4 space-y-3 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-4"
    >
      <div className="space-y-1">
        <p
          id="image-models-title"
          className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--calqo-text)]"
        >
          <Cpu size={15} className="text-[var(--calqo-accent)]" />
          {t('settings.imageModels.title')}
        </p>
        <p className="max-w-md text-[12px] leading-relaxed text-[var(--calqo-text-3)]">
          {t('settings.imageModels.hint')}
        </p>
      </div>
      <ul className="divide-y divide-[var(--calqo-divider)]">
        {IMAGING_CAPABILITIES.map((capability) => (
          <CapabilityRow
            key={capability}
            capability={capability}
            onInstall={setLicenseFor}
          />
        ))}
      </ul>
      <LicenseDialog
        manifest={licenseFor}
        onClose={() => setLicenseFor(null)}
      />
    </section>
  );
}

function CapabilityRow({
  capability,
  onInstall,
}: {
  capability: ImagingCapability;
  onInstall: (manifest: ModelPackManifest) => void;
}) {
  const { t } = useTranslation('common');
  const packs = useMemo(() => manifestsFor(capability), [capability]);
  const apiEngines = useMemo(
    () =>
      listImagingEngines(capability).filter(
        (engine) => !engine.capabilities.local,
      ),
    [capability],
  );
  const packState = useImagingStore((s) => s.packs);
  const apiEngine = useImagingStore((s) => s.apiEngines[capability] ?? '');
  const store = useImagingStore.getState();
  const selectId = `imaging-api-${capability}`;

  return (
    <li className="space-y-2 py-3 first:pt-1 last:pb-0">
      <p className="text-[12.5px] font-medium text-[var(--calqo-text)]">
        {t(`settings.imageModels.capability.${capability}`)}
      </p>

      {packs.length === 0 ? (
        <p className="text-[11.5px] text-[var(--calqo-text-3)]">
          {t(
            isApiOnly(capability)
              ? 'settings.imageModels.apiOnly'
              : 'settings.imageModels.noPack',
          )}
        </p>
      ) : (
        packs.map((manifest) => {
          const state = packState[manifest.id] ?? {
            status: 'not_installed' as const,
          };
          const progress = state.progress;
          return (
            <div key={manifest.id} className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] text-[var(--calqo-text-2)]">
                  {manifest.name} · {formatBytes(packDownloadBytes(manifest))} ·{' '}
                  {manifest.license.spdx} ·{' '}
                  {t(`settings.imageModels.status.${state.status}`)}
                </span>
                {state.status === 'downloading' ? (
                  <GlassButton onClick={() => store.cancel(manifest.id)}>
                    <X size={13} />
                    {t('settings.imageModels.cancel')}
                  </GlassButton>
                ) : state.status === 'installed' ? (
                  <GlassButton onClick={() => void store.remove(manifest.id)}>
                    <Trash2 size={13} />
                    {t('settings.imageModels.remove')}
                  </GlassButton>
                ) : state.status !== 'unsupported' ? (
                  <GlassButton onClick={() => onInstall(manifest)}>
                    <Download size={13} />
                    {t('settings.imageModels.install')}
                  </GlassButton>
                ) : null}
              </div>
              {progress && (
                <progress
                  className="h-1 w-full accent-[var(--calqo-accent)]"
                  value={progress.receivedBytes}
                  max={progress.totalBytes}
                  aria-label={t('settings.imageModels.progress', {
                    received: formatBytes(progress.receivedBytes),
                    total: formatBytes(progress.totalBytes),
                  })}
                />
              )}
              {state.error && (
                <p role="alert" className="text-[11px] text-[#ff5f57]">
                  {state.error}
                </p>
              )}
            </div>
          );
        })
      )}

      <div className="flex items-center gap-2">
        <label
          htmlFor={selectId}
          className="text-[11.5px] text-[var(--calqo-text-3)]"
        >
          {t('settings.imageModels.apiEngine')}
        </label>
        {apiEngines.length === 0 ? (
          <span className="text-[11.5px] text-[var(--calqo-text-3)]">
            {t('settings.imageModels.noApiEngine')}
          </span>
        ) : (
          <select
            id={selectId}
            value={apiEngine}
            onChange={(event) =>
              store.setApiEngine(capability, event.target.value || null)
            }
            className="rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] px-2 py-1 text-[11.5px] text-[var(--calqo-text)]"
          >
            <option value="">{t('settings.imageModels.askEachTime')}</option>
            {apiEngines.map((engine) => (
              <option key={engine.id} value={engine.id}>
                {engine.label}
              </option>
            ))}
          </select>
        )}
      </div>
    </li>
  );
}

/** Size, licence and source are shown before anything downloads (§4.3). */
export function LicenseDialog({
  manifest,
  onClose,
}: {
  manifest: ModelPackManifest | null;
  onClose: () => void;
}) {
  const { t } = useTranslation('common');
  return (
    <ModalOverlay
      open={manifest !== null}
      onClose={onClose}
      aboveSheet
      labelledBy="model-license-title"
      className="glass glass-strong max-h-[85dvh] overflow-y-auto w-[min(440px,100%)] space-y-4 rounded-[24px] border border-[var(--calqo-divider)] p-5"
    >
      {manifest && (
        <>
          <h2
            id="model-license-title"
            className="text-[15px] font-semibold text-[var(--calqo-text)]"
          >
            {t('settings.imageModels.licenseTitle', { name: manifest.name })}
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
            <dt className="text-[var(--calqo-text-3)]">
              {t('settings.imageModels.size')}
            </dt>
            <dd className="text-[var(--calqo-text)]">
              {formatBytes(packDownloadBytes(manifest))}
            </dd>
            <dt className="text-[var(--calqo-text-3)]">
              {t('settings.imageModels.license')}
            </dt>
            <dd>
              <a
                href={manifest.license.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 text-[var(--calqo-accent)]"
              >
                {manifest.license.spdx}
                <ExternalLink size={11} />
              </a>
            </dd>
            <dt className="text-[var(--calqo-text-3)]">
              {t('settings.imageModels.source')}
            </dt>
            <dd className="break-all text-[var(--calqo-text)]">
              {manifest.upstream.model} @{' '}
              {manifest.upstream.revision.slice(0, 10)}
            </dd>
          </dl>
          <p className="text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
            {t('settings.imageModels.licenseNote')}
          </p>
          <div className="flex justify-end gap-2">
            <GlassButton onClick={onClose}>
              {t('settings.imageModels.cancel')}
            </GlassButton>
            <GlassButton
              variant="primary"
              onClick={() => {
                void useImagingStore.getState().install(manifest, true);
                onClose();
              }}
            >
              <Download size={14} />
              {t('settings.imageModels.acceptAndDownload')}
            </GlassButton>
          </div>
        </>
      )}
    </ModalOverlay>
  );
}
