import { ModelPicker } from '@/app/shell/ModelPicker';
import { AiReadinessNote } from './AiReadinessNote';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  DatabaseBackup,
  Download,
  Gem,
  Palette,
  RefreshCw,
  Settings2,
  Sparkles,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  GlassButton,
  GlassIconButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import i18n, { type AppLanguage } from '@/lib/i18n';
import { isTauri } from '@/lib/platform/runtime';
import { saveVideoEncoderPreference } from '@/editor/export/videoEncoderSettings';
import type { VideoEncoderPreference } from '@/lib/adapters/video/VideoExportAdapter';
import {
  useUiStore,
  type ThemeChoice,
  type TransparencyMode,
} from '@/lib/state/uiStore';
import {
  useAiSettingsStore,
  RUNTIME_PROVIDER_LIST,
  PROVIDER_PRESETS,
} from '@/editor/ai/aiSettings';
import { useAppleFmStore } from '@/editor/ai/appleFmStore';
import {
  downloadAppBackup,
  parseBackup,
  restoreAppBackup,
} from '@/editor/backup/appBackup';
import { flushPendingSaves } from '@/editor/commands/projectCommands';
import { dialog } from '@/lib/adapters';
import { platformRuntime } from '@/lib/platform/runtime';
import { DiagnosticsPane } from './inspector/DiagnosticsPane';
import { AgentDrawingPane } from './AgentDrawingPane';

// Loaded when AI settings open (keeps the model-pack
// UI, manifest schema and store out of the startup bundle).
const ImageModelsPane = lazy(() =>
  import('./ImageModelsPane').then((m) => ({ default: m.ImageModelsPane })),
);
import { UpdatesPane } from './UpdatesPane';
import { BrandSettingsPane } from './BrandSettingsPane';
import {
  resetAssetHealthThresholds,
  saveAssetHealthThresholds,
} from '@/editor/assets/assetHealthSettings';

type LanguageMode = 'auto' | AppLanguage;
export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'brand'
  | 'ai'
  | 'agent'
  | 'data'
  | 'updates'
  | 'diagnostics';

const LANGUAGE_KEY = 'calqo-language';

function getStoredLanguageMode(): LanguageMode {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    return saved === 'en' || saved === 'fr' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

function detectBrowserLanguage(): AppLanguage {
  const language = navigator.language.toLowerCase();
  return language.startsWith('fr') ? 'fr' : 'en';
}

function setLanguageMode(mode: LanguageMode): void {
  if (mode === 'auto') {
    try {
      localStorage.removeItem(LANGUAGE_KEY);
    } catch {
      /* ignore */
    }
    void i18n.changeLanguage(detectBrowserLanguage()).then(() => {
      try {
        localStorage.removeItem(LANGUAGE_KEY);
      } catch {
        /* ignore */
      }
    });
    return;
  }
  void i18n.changeLanguage(mode);
}

export function AppSettingsModal({
  open,
  onClose,
  initialTab = 'general',
}: {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
}) {
  const { t } = useTranslation('common');
  const theme = useUiStore((s) => s.themeChoice);
  const setTheme = useUiStore((s) => s.setTheme);
  const transparency = useUiStore((s) => s.transparency);
  const setTransparency = useUiStore((s) => s.setTransparency);
  const assetHealthThresholds = useUiStore((s) => s.assetHealthThresholds);
  const videoEncoderPreference = useUiStore((s) => s.videoEncoderPreference);
  const aiSettings = useAiSettingsStore((s) => s.settings);
  const setProvider = useAiSettingsStore((s) => s.setProvider);
  const setStoreKey = useAiSettingsStore((s) => s.setStoreKey);
  const updateProviderConfig = useAiSettingsStore(
    (s) => s.updateProviderConfig,
  );
  const appleFmStatus = useAppleFmStore((s) => s.status);
  const appleFmPending = useAppleFmStore((s) => s.pending);
  const appleFmError = useAppleFmStore((s) => s.error);
  const ensureAppleFmRunning = useAppleFmStore((s) => s.ensureRunning);
  const stopAppleFm = useAppleFmStore((s) => s.stop);
  const [languageMode, setLanguageModeState] = useState<LanguageMode>(
    getStoredLanguageMode,
  );
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const secureSettings = platformRuntime.capabilities.secureSettings;
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);

  const handleProviderChange = (providerId: typeof aiSettings.providerId) => {
    const previous = aiSettings.providerId;
    setProvider(providerId);
    if (providerId === 'apple' && aiSettings.providers.apple.enabled === true) {
      void ensureAppleFmRunning(true);
    } else if (previous === 'apple') void stopAppleFm();
  };

  const handleAppleFmEnabled = (enabled: boolean) => {
    updateProviderConfig('apple', { enabled });
    if (enabled) void ensureAppleFmRunning(true);
    else void stopAppleFm();
  };

  const handleExportBackup = async () => {
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      const { projects, files, tooLarge } = await downloadAppBackup();
      setBackupStatus(
        [
          t('settings.data.exported', { count: projects }),
          files > 1 && t('settings.data.parts', { count: files }),
          tooLarge.length > 0 &&
            t('settings.data.tooLarge', { names: tooLarge.join(', ') }),
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (error) {
      console.error('[Calqo] backup export failed', error);
      setBackupStatus(t('settings.data.failed'));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFile = async (file: File) => {
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      const backup = parseBackup(await file.text());
      const confirmed = await dialog.confirm({
        title: t('settings.data.restoreTitle'),
        message: t('settings.data.restoreConfirm', {
          count: backup.projects.length,
        }),
      });
      if (!confirmed) {
        setBackupBusy(false);
        return;
      }
      await flushPendingSaves();
      await restoreAppBackup(backup);
      // Settings and UI preferences are read at startup, so reload to apply the
      // restored theme, language, and provider config cleanly.
      window.location.reload();
    } catch (error) {
      console.error('[Calqo] backup restore failed', error);
      setBackupStatus(
        error instanceof Error && error.message
          ? error.message
          : t('settings.data.failed'),
      );
      setBackupBusy(false);
    }
  };

  // Deep-link to a tab each time the modal opens (e.g. Help ▸ Diagnostics).
  useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  const languageOptions = useMemo(
    () => [
      { value: 'auto' as const, label: t('settings.autoLanguage') },
      { value: 'en' as const, label: t('language.en') },
      { value: 'fr' as const, label: t('language.fr') },
    ],
    [t],
  );
  const tabOptions = useMemo(
    () => [
      { id: 'general' as const, label: t('settings.general'), icon: Settings2 },
      {
        id: 'appearance' as const,
        label: t('settings.appearance'),
        icon: Palette,
      },
      { id: 'brand' as const, label: t('settings.brand.title'), icon: Gem },
      { id: 'ai' as const, label: t('settings.ai.title'), icon: Sparkles },
      {
        id: 'agent' as const,
        label: t('settings.agentDrawing.title'),
        icon: Bot,
      },
      {
        id: 'data' as const,
        label: t('settings.data.title'),
        icon: DatabaseBackup,
      },
      // In-app updates are a desktop concern: the browser build refreshes
      // through the service worker instead.
      ...(isTauri
        ? [
            {
              id: 'updates' as const,
              label: t('updates.title'),
              icon: RefreshCw,
            },
          ]
        : []),
      {
        id: 'diagnostics' as const,
        label: t('settings.diagnostics'),
        icon: Activity,
      },
    ],
    [t],
  ) satisfies { id: SettingsTab; label: string; icon: LucideIcon }[];
  const activeTabLabel =
    tabOptions.find((tab) => tab.id === activeTab)?.label ?? '';

  return (
    <ModalOverlay
      open={open}
      onClose={onClose}
      labelledBy="app-settings-title"
      className="flex max-h-[80vh] w-[min(760px,100%)] overflow-hidden"
    >
      <nav className="flex w-[200px] shrink-0 flex-col gap-0.5 border-r border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-3">
        <div className="mb-2 px-2 pt-1">
          <h2
            id="app-settings-title"
            className="text-[15px] font-semibold text-[var(--calqo-text)]"
          >
            {t('settings.title')}
          </h2>
          <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--calqo-text-3)]">
            {t('settings.subtitle')}
          </p>
        </div>
        <div
          role="tablist"
          aria-labelledby="app-settings-title"
          aria-orientation="vertical"
          className="flex flex-col gap-0.5"
        >
          {tabOptions.map((tab) => {
            const selected = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={[
                  'flex items-center gap-2.5 rounded-[var(--calqo-radius-sm)] px-2.5 py-2 text-left text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent-ring)]',
                  selected
                    ? 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)] outline outline-[0.5px] outline-[var(--calqo-accent-ring)]'
                    : 'text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]',
                ].join(' ')}
              >
                <Icon size={15} className="shrink-0" />
                <span className="min-w-0 truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-[var(--calqo-divider)] px-5 py-3.5">
          <h3 className="text-[14px] font-semibold text-[var(--calqo-text)]">
            {activeTabLabel}
          </h3>
          <GlassIconButton
            label={t('actions.close')}
            showTitle={false}
            onClick={onClose}
          >
            <X size={15} />
          </GlassIconButton>
        </header>

        <div
          role="tabpanel"
          className="min-h-0 flex-1 overflow-y-auto calqo-scroll px-5 py-5"
        >
          {activeTab === 'general' && (
            <section className="space-y-5">
              <SettingsRow
                label={t('settings.languageMode')}
                hint={t('settings.autoLanguageHint')}
              >
                <select
                  aria-label={t('settings.languageMode')}
                  value={languageMode}
                  onChange={(event) => {
                    const mode = event.target.value as LanguageMode;
                    setLanguageModeState(mode);
                    setLanguageMode(mode);
                  }}
                  className="h-9 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[13px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]"
                >
                  {languageOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </SettingsRow>
              <SettingsRow label={t('welcome.settings')}>
                <GlassButton
                  className="justify-self-start"
                  onClick={() => {
                    onClose();
                    useUiStore.getState().setWelcomeOpen(true);
                  }}
                >
                  {t('welcome.open')}
                </GlassButton>
              </SettingsRow>
              <div className="border-t border-[var(--calqo-divider)] pt-5">
                <h4 className="mb-1 text-[13px] font-semibold text-[var(--calqo-text)]">
                  {t('settings.assetHealth.title')}
                </h4>
                <p className="mb-4 text-[11.5px] text-[var(--calqo-text-3)]">
                  {t('settings.assetHealth.hint')}
                </p>
                <div className="space-y-3">
                  <NumberSetting
                    label={t('settings.assetHealth.decodedMb')}
                    value={Math.round(
                      assetHealthThresholds.maxAssetDecodedBytes /
                        (1024 * 1024),
                    )}
                    onCommit={(value) =>
                      void saveAssetHealthThresholds({
                        maxAssetDecodedBytes: value * 1024 * 1024,
                      })
                    }
                  />
                  <NumberSetting
                    label={t('settings.assetHealth.longEdge')}
                    value={assetHealthThresholds.maxAssetEdge}
                    onCommit={(value) =>
                      void saveAssetHealthThresholds({ maxAssetEdge: value })
                    }
                  />
                  <NumberSetting
                    label={t('settings.assetHealth.envelopeMb')}
                    value={Math.round(
                      assetHealthThresholds.maxEnvelopeBytes / (1024 * 1024),
                    )}
                    onCommit={(value) =>
                      void saveAssetHealthThresholds({
                        maxEnvelopeBytes: value * 1024 * 1024,
                      })
                    }
                  />
                  <div className="grid grid-cols-[132px_minmax(0,1fr)] gap-3">
                    <span />
                    <GlassButton
                      onClick={() => void resetAssetHealthThresholds()}
                    >
                      {t('settings.assetHealth.reset')}
                    </GlassButton>
                  </div>
                </div>
              </div>
              {/* Browser builds only ever have WebCodecs, so the choice is
                    meaningful on the desktop shell alone. */}
              {isTauri && (
                <div className="border-t border-[var(--calqo-divider)] pt-5">
                  <h4 className="mb-1 text-[13px] font-semibold text-[var(--calqo-text)]">
                    {t('settings.videoEncoder.title')}
                  </h4>
                  <p className="mb-4 text-[11.5px] text-[var(--calqo-text-3)]">
                    {t('settings.videoEncoder.hint')}
                  </p>
                  <GlassSegmentedControl<VideoEncoderPreference>
                    ariaLabel={t('settings.videoEncoder.title')}
                    options={[
                      {
                        value: 'auto',
                        label: t('settings.videoEncoder.auto'),
                        hint: t('settings.videoEncoder.autoHint'),
                      },
                      {
                        value: 'native',
                        label: t('settings.videoEncoder.native'),
                        hint: t('settings.videoEncoder.nativeHint'),
                      },
                      {
                        value: 'webcodecs',
                        label: t('settings.videoEncoder.webcodecs'),
                        hint: t('settings.videoEncoder.webcodecsHint'),
                      },
                    ]}
                    value={videoEncoderPreference}
                    onChange={(value) => void saveVideoEncoderPreference(value)}
                    className="justify-self-start"
                  />
                </div>
              )}
              <p className="border-t border-[var(--calqo-divider)] pt-5 text-[12px] leading-relaxed text-[var(--calqo-text-2)]">
                {t('settings.limitations')}
              </p>
            </section>
          )}

          {activeTab === 'appearance' && (
            <section className="space-y-5">
              <SettingsRow label={t('theme.toggle')}>
                <GlassSegmentedControl<ThemeChoice>
                  ariaLabel={t('theme.toggle')}
                  options={[
                    { value: 'auto', label: t('theme.auto') },
                    { value: 'light', label: t('theme.light') },
                    { value: 'dark', label: t('theme.dark') },
                  ]}
                  value={theme}
                  onChange={setTheme}
                  className="justify-self-start"
                />
              </SettingsRow>
              <SettingsRow label={t('transparency.label')}>
                <GlassSegmentedControl<TransparencyMode>
                  ariaLabel={t('transparency.label')}
                  options={[
                    { value: 'auto', label: t('transparency.auto') },
                    { value: 'glass', label: t('transparency.glass') },
                    { value: 'solid', label: t('transparency.solid') },
                  ]}
                  value={transparency}
                  onChange={setTransparency}
                  className="justify-self-start"
                />
              </SettingsRow>
            </section>
          )}

          {activeTab === 'brand' && <BrandSettingsPane />}

          {activeTab === 'updates' && <UpdatesPane />}

          {activeTab === 'ai' && (
            <section className="space-y-5">
              <AiReadinessNote />
              <SettingsRow label={t('settings.ai.provider')}>
                <select
                  aria-label={t('settings.ai.provider')}
                  value={aiSettings.providerId}
                  onChange={(event) =>
                    handleProviderChange(
                      event.target.value as typeof aiSettings.providerId,
                    )
                  }
                  className="h-9 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[13px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]"
                >
                  {RUNTIME_PROVIDER_LIST.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.id === 'off'
                        ? t('settings.ai.off')
                        : preset.label}
                    </option>
                  ))}
                </select>
              </SettingsRow>

              {(() => {
                const preset =
                  PROVIDER_PRESETS[aiSettings.providerId] ??
                  PROVIDER_PRESETS.off;
                if (!preset.remote) {
                  return (
                    <SettingsNote>{t('settings.ai.offHint')}</SettingsNote>
                  );
                }
                const providerId = preset.id;
                const config = aiSettings.providers[providerId];
                return (
                  <>
                    <SettingsNote>
                      {preset.adapterKind === 'official'
                        ? t('settings.ai.officialHint')
                        : t('settings.ai.compatibleHint')}
                    </SettingsNote>
                    {providerId === 'apple' && (
                      <div className="space-y-2 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-3 text-[12px] text-[var(--calqo-text-2)]">
                        <label className="flex items-center justify-between gap-3 text-[13px] font-medium text-[var(--calqo-text)]">
                          <span>{t('settings.ai.appleEnable')}</span>
                          <input
                            type="checkbox"
                            role="switch"
                            checked={config.enabled === true}
                            aria-label={t('settings.ai.appleEnable')}
                            onChange={(event) =>
                              handleAppleFmEnabled(event.target.checked)
                            }
                            className="h-4 w-4 accent-[var(--calqo-accent)]"
                          />
                        </label>
                        <p>
                          {config.enabled !== true
                            ? t('settings.ai.appleOff')
                            : appleFmPending
                              ? t('settings.ai.appleChecking')
                              : appleFmStatus.running
                                ? t('settings.ai.appleRunning', {
                                    port: appleFmStatus.port,
                                  })
                                : t('settings.ai.appleRequirements')}
                        </p>
                        {appleFmError && (
                          <p className="text-[var(--calqo-danger)]">
                            {t(`settings.ai.appleErrors.${appleFmError}`, {
                              defaultValue: appleFmError,
                            })}
                          </p>
                        )}
                        {config.enabled === true && !appleFmStatus.running && (
                          <GlassButton
                            onClick={() => void ensureAppleFmRunning(true)}
                            disabled={appleFmPending}
                          >
                            {t('settings.ai.appleRetry')}
                          </GlassButton>
                        )}
                      </div>
                    )}
                    {preset.editableBaseUrl && (
                      <TextSetting
                        label={t('settings.ai.baseUrl')}
                        value={config.baseUrl}
                        placeholder={preset.baseUrl || 'https://…/v1'}
                        onChange={(baseUrl) =>
                          updateProviderConfig(providerId, { baseUrl })
                        }
                      />
                    )}
                    <SettingsRow label={t('settings.ai.model')}>
                      <ModelPicker
                        providerId={providerId}
                        value={config.model}
                        placeholder={preset.defaultModel}
                        onChange={(model) =>
                          updateProviderConfig(providerId, { model })
                        }
                      />
                    </SettingsRow>
                    {preset.needsKey && (
                      <>
                        <TextSetting
                          label={t('settings.ai.apiKey')}
                          value={config.apiKey}
                          type="password"
                          placeholder="sk-…"
                          onChange={(apiKey) =>
                            updateProviderConfig(providerId, { apiKey })
                          }
                        />
                        {!secureSettings && (
                          <SettingsRow label={t('settings.ai.storeKeyShort')}>
                            <input
                              type="checkbox"
                              checked={aiSettings.storeKey}
                              aria-label={t('settings.ai.storeKey')}
                              onChange={(event) =>
                                setStoreKey(event.target.checked)
                              }
                              className="mt-2 h-4 w-4 accent-[var(--calqo-accent)]"
                            />
                          </SettingsRow>
                        )}
                        <SettingsNote>
                          {secureSettings ? (
                            <span className="flex items-start gap-2 rounded-[var(--calqo-radius-sm)] bg-[#E8B339]/10 px-3 py-2.5 text-[12px] text-[#B7791F]">
                              {config.apiKey.trim().length > 0
                                ? t('settings.ai.keychainNote')
                                : t('settings.ai.desktopKeyWarning')}
                            </span>
                          ) : (
                            <span className="flex items-start gap-2 rounded-[var(--calqo-radius-sm)] bg-[#E8B339]/10 px-3 py-2.5 text-[12px] text-[#B7791F]">
                              {(!aiSettings.storeKey ||
                                config.apiKey.trim().length === 0) && (
                                <AlertTriangle
                                  size={15}
                                  className="mt-0.5 shrink-0"
                                />
                              )}
                              {aiSettings.storeKey &&
                              config.apiKey.trim().length > 0
                                ? t('settings.ai.keySavedNote')
                                : t('settings.ai.keyWarning')}
                            </span>
                          )}
                        </SettingsNote>
                      </>
                    )}
                  </>
                );
              })()}
            </section>
          )}

          {activeTab === 'ai' && (
            <Suspense fallback={null}>
              <ImageModelsPane />
            </Suspense>
          )}

          {activeTab === 'agent' && <AgentDrawingPane />}

          {activeTab === 'data' && (
            <section className="flex flex-col items-start gap-4 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]">
                <DatabaseBackup size={22} />
              </span>
              <div className="space-y-1.5">
                <p className="text-[14px] font-semibold text-[var(--calqo-text)]">
                  {t('settings.data.title')}
                </p>
                <p className="max-w-md text-[12.5px] leading-relaxed text-[var(--calqo-text-3)]">
                  {t('settings.data.hint')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <GlassButton
                  variant="primary"
                  onClick={() => void handleExportBackup()}
                  disabled={backupBusy}
                  loading={backupBusy}
                >
                  {!backupBusy && <Download size={14} />}
                  {t('settings.data.export')}
                </GlassButton>
                <GlassButton
                  onClick={() => restoreInputRef.current?.click()}
                  disabled={backupBusy}
                >
                  <Upload size={14} />
                  {t('settings.data.restore')}
                </GlassButton>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".calqobackup,application/json"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void handleRestoreFile(file);
                  }}
                />
              </div>
              <p className="flex items-start gap-2 rounded-[var(--calqo-radius-sm)] bg-[#E8B339]/10 px-3 py-2.5 text-[12px] text-[#B7791F]">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                {t('settings.data.secretsNote')}
              </p>
              {backupStatus && (
                <p className="text-[12px] text-[var(--calqo-text-2)]">
                  {backupStatus}
                </p>
              )}
            </section>
          )}

          {activeTab === 'diagnostics' && (
            <DiagnosticsPane onNavigate={onClose} />
          )}
        </div>
      </div>
    </ModalOverlay>
  );
}

function SettingsRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[132px_minmax(0,1fr)] items-start gap-3">
      <div>
        <p className="text-[13px] font-medium leading-10 text-[var(--calqo-text)]">
          {label}
        </p>
        {hint && (
          <p className="text-[11.5px] leading-snug text-[var(--calqo-text-3)]">
            {hint}
          </p>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function SettingsNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[132px_minmax(0,1fr)] items-start gap-3">
      <span aria-hidden="true" />
      <div className="min-w-0 text-[12px] leading-snug text-[var(--calqo-text-3)]">
        {children}
      </div>
    </div>
  );
}

function TextSetting({
  label,
  value,
  placeholder,
  type = 'text',
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  type?: 'text' | 'password';
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid grid-cols-[132px_minmax(0,1fr)] items-center gap-3">
      <span className="text-[13px] font-medium text-[var(--calqo-text)]">
        {label}
      </span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[13px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]"
      />
    </label>
  );
}

function NumberSetting({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Math.max(1, Math.round(Number(draft) || value));
    setDraft(String(parsed));
    onCommit(parsed);
  };
  return (
    <label className="grid grid-cols-[132px_minmax(0,1fr)] items-center gap-3">
      <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
        {label}
      </span>
      <input
        type="number"
        min={1}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) =>
          event.key === 'Enter' && event.currentTarget.blur()
        }
        className="h-9 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[13px] text-[var(--calqo-text)] outline-none focus:border-[var(--calqo-accent)]"
      />
    </label>
  );
}
