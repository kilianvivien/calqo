import { useEffect } from 'react';
import { Bot, FlaskConical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@/lib/platform/runtime';
import { FEATURE_FLAGS, FEATURE_FLAG_BATCH, useFlagsStore } from '@/lib/flags';
import { useMcpStore } from '@/lib/state/mcpStore';
import { syncMcpServer } from '@/editor/mcp/bridge';

/** Settings ▸ Labs: opt into 1.0 features that are still landing (roadmap-1.0
 * §4.4). Flags only hide editing UI; projects using a feature always render.
 * The Agent drawing toggle drives the same persisted MCP setting as its own
 * pane, so the two never disagree. */
export function LabsPane() {
  const { t } = useTranslation('common');
  const flags = useFlagsStore((s) => s.flags);
  const setFlag = useFlagsStore((s) => s.setFlag);
  const mcpEnabled = useMcpStore((s) => s.settings.enabled);

  useEffect(() => {
    void useFlagsStore.getState().load();
    void useMcpStore.getState().load();
  }, []);

  return (
    <section className="tool-controls space-y-4">
      <div className="flex items-start gap-3 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]">
          <FlaskConical size={18} />
        </span>
        <div className="space-y-1">
          <p className="text-[13.5px] font-semibold text-[var(--calqo-text)]">
            {t('settings.labs.title')}
          </p>
          <p className="max-w-md text-[12px] leading-relaxed text-[var(--calqo-text-2)]">
            {t('settings.labs.hint')}
          </p>
        </div>
      </div>

      <ul className="divide-y divide-[var(--calqo-divider)] overflow-hidden rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)]">
        {isTauri && (
          <LabsRow
            id="labs-agentDrawing"
            title={t('settings.agentDrawing.enable')}
            hint={t('settings.labs.agentDrawingHint')}
            icon={<Bot size={14} className="text-[var(--calqo-accent)]" />}
            checked={mcpEnabled}
            onChange={(enabled) => {
              useMcpStore.getState().setEnabled(enabled);
              void syncMcpServer();
            }}
          />
        )}
        {FEATURE_FLAGS.map((flag) => (
          <LabsRow
            key={flag}
            id={`labs-${flag}`}
            title={t(`settings.labs.flags.${flag}.title`)}
            hint={t(`settings.labs.flags.${flag}.hint`)}
            badge={FEATURE_FLAG_BATCH[flag]}
            checked={flags[flag]}
            onChange={(enabled) => setFlag(flag, enabled)}
          />
        ))}
      </ul>
      <p className="text-[12px] leading-relaxed text-[var(--calqo-text-2)]">
        {t('settings.labs.limitations')}
      </p>
    </section>
  );
}

function LabsRow({
  id,
  title,
  hint,
  badge,
  icon,
  checked,
  onChange,
}: {
  id: string;
  title: string;
  hint: string;
  badge?: string;
  icon?: React.ReactNode;
  checked: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <li className="flex items-start justify-between gap-4 px-4 py-3">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer space-y-0.5">
        <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--calqo-text)]">
          {icon}
          {title}
          {badge && (
            <span className="rounded-full bg-[var(--calqo-accent-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--calqo-accent)]">
              {badge}
            </span>
          )}
        </span>
        <span className="block text-[11.5px] leading-relaxed text-[var(--calqo-text-2)]">
          {hint}
        </span>
      </label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="tool-switch mt-0.5"
      />
    </li>
  );
}
