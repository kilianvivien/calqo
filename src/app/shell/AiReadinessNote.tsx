import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { useAiSettingsStore } from '@/editor/ai/aiSettings';
import { aiReadiness } from '@/editor/ai/readiness';

/** Where the content goes, in one quiet line. When something is missing, says
 * what and offers the way to fix it. */
export function AiReadinessNote({
  inSettings = false,
}: {
  /** Already on the page that fixes it. */
  inSettings?: boolean;
}) {
  const { t } = useTranslation('editor');
  const settings = useAiSettingsStore((s) => s.settings);
  const persistenceError = useAiSettingsStore((s) => s.persistenceError);
  const state = aiReadiness(settings);

  if (state.ready && !persistenceError)
    return (
      <p role="status" className="text-[11.5px] text-[var(--calqo-text-3)]">
        <span className="font-medium text-[var(--calqo-text-2)]">
          {state.model ? `${state.provider} · ${state.model}` : state.provider}
        </span>{' '}
        {t(`ai.readiness.${state.destination}Hint`)}
      </p>
    );

  // Off is a choice there, not a problem.
  if (inSettings && settings.providerId === 'off' && !persistenceError)
    return (
      <p role="status" className="text-[12px] text-[var(--calqo-text-3)]">
        {t('ai.readiness.offInSettings')}
      </p>
    );

  return (
    <div
      role="status"
      className="flex items-center gap-2.5 rounded-[var(--calqo-radius-sm)] bg-[#E8B339]/12 px-3 py-2 text-[12px] text-[var(--calqo-text)]"
    >
      <AlertTriangle
        size={14}
        aria-hidden="true"
        className="shrink-0 text-[#B7791F]"
      />
      <div className="min-w-0 flex-1">
        {state.issues.map((issue) => (
          <p key={issue}>{t(`ai.readiness.${issue}`)}</p>
        ))}
        {persistenceError && <p>{t('ai.readiness.storageError')}</p>}
      </div>
      {!inSettings && !state.ready && (
        <GlassButton
          className="shrink-0"
          onClick={() =>
            window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'))
          }
        >
          {t('ai.openSettings')}
        </GlassButton>
      )}
    </div>
  );
}
