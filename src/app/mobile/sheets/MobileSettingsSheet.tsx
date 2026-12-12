import { FlaskConical, Sparkles } from 'lucide-react';
import { useFlagsStore } from '@/lib/flags';
import { ModelPicker } from '@/app/shell/ModelPicker';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MOBILE_HIDDEN_PROVIDERS,
  MOBILE_PROVIDER_LIST,
  PROVIDER_PRESETS,
  useAiSettingsStore,
} from '@/editor/ai/aiSettings';
import { BottomSheet } from '@/components/mobile';

interface MobileSettingsSheetProps {
  open: boolean;
  onClose: () => void;
}

function Field({
  label,
  value,
  type = 'text',
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  type?: 'text' | 'password';
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block py-2">
      <span className="mb-1 block text-[12px] font-medium text-[var(--calqo-text-2)]">
        {label}
      </span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[14px] text-[var(--calqo-text)] outline-none focus:border-[var(--calqo-accent)]"
      />
    </label>
  );
}

/** Phone settings — mobile Labs and AI provider essentials, without the
 * full desktop tabbed settings modal, which is too dense for a phone. */
export function MobileSettingsSheet({
  open,
  onClose,
}: MobileSettingsSheetProps) {
  const { t } = useTranslation('common');
  const flags = useFlagsStore((s) => s.flags);
  const settings = useAiSettingsStore((s) => s.settings);
  const setProvider = useAiSettingsStore((s) => s.setProvider);
  const updateProviderConfig = useAiSettingsStore(
    (s) => s.updateProviderConfig,
  );

  // A phone may inherit a desktop-only Apple/Ollama selection that it can't
  // reach — fall back to turning AI off rather than calling an unavailable host.
  useEffect(() => {
    if (MOBILE_HIDDEN_PROVIDERS.includes(settings.providerId)) {
      setProvider('off');
    }
  }, [settings.providerId, setProvider]);

  const preset = PROVIDER_PRESETS[settings.providerId] ?? PROVIDER_PRESETS.off;
  const config = settings.providers[preset.id];

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('settings.title')}
      subtitle={t('settings.subtitle')}
      bodyClassName="pb-4"
    >
      <h3 className="mb-2 flex items-center gap-2 font-medium">
        <FlaskConical
          size={16}
          aria-hidden="true"
          className="text-[var(--calqo-accent)]"
        />
        {t('settings.labs.title')}
      </h3>
      <div className="tool-controls glass-thin divide-y divide-[var(--calqo-divider)] rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] px-3">
        {(['adjustments', 'smartCutout', 'carousel', 'pdfExport'] as const).map(
          (flag) => (
            <label
              key={flag}
              className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm"
            >
              {t(`settings.labs.flags.${flag}.title`)}
              <input
                className="tool-switch"
                type="checkbox"
                checked={flags[flag]}
                onChange={(event) =>
                  useFlagsStore.getState().setFlag(flag, event.target.checked)
                }
              />
            </label>
          ),
        )}
      </div>
      <h3 className="mt-5 flex items-center gap-2 font-medium">
        <Sparkles
          size={16}
          aria-hidden="true"
          className="text-[var(--calqo-accent)]"
        />
        {t('settings.ai.title')}
      </h3>
      <label className="block py-2">
        <span className="mb-1 block text-[12px] font-medium text-[var(--calqo-text-2)]">
          {t('settings.ai.provider')}
        </span>
        <select
          value={settings.providerId}
          onChange={(event) =>
            setProvider(event.target.value as typeof settings.providerId)
          }
          className="h-11 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[14px] text-[var(--calqo-text)] outline-none focus:border-[var(--calqo-accent)]"
        >
          {MOBILE_PROVIDER_LIST.map((option) => (
            <option key={option.id} value={option.id}>
              {option.id === 'off' ? t('settings.ai.off') : option.label}
            </option>
          ))}
        </select>
      </label>

      {!preset.remote ? (
        <p className="mt-1 text-[12px] text-[var(--calqo-text-3)]">
          {t('settings.ai.offHint')}
        </p>
      ) : (
        <>
          {preset.editableBaseUrl && (
            <Field
              label={t('settings.ai.baseUrl')}
              value={config.baseUrl}
              placeholder={preset.baseUrl || 'https://…/v1'}
              onChange={(baseUrl) =>
                updateProviderConfig(preset.id, { baseUrl })
              }
            />
          )}
          <div className="py-2">
            <span className="mb-1 block text-[12px] font-medium text-[var(--calqo-text-2)]">
              {t('settings.ai.model')}
            </span>
            <ModelPicker
              size="mobile"
              providerId={preset.id}
              value={config.model}
              placeholder={preset.defaultModel}
              onChange={(model) => updateProviderConfig(preset.id, { model })}
            />
          </div>
          {preset.needsKey && (
            <>
              <Field
                label={t('settings.ai.apiKey')}
                value={config.apiKey}
                type="password"
                placeholder="sk-…"
                onChange={(apiKey) =>
                  updateProviderConfig(preset.id, { apiKey })
                }
              />
              <p className="mt-1 text-[11.5px] text-[var(--calqo-text-3)]">
                {t('settings.ai.keyWarning')}
              </p>
            </>
          )}
        </>
      )}
    </BottomSheet>
  );
}
