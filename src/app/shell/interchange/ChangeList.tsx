import { useTranslation } from 'react-i18next';
import type { Change, Choice } from '@/editor/figma/reconcile';

/** What an update from Figma brings. Where Calqo has changed the same thing,
 * the user says which one stays. */
export function ChangeList({
  changes,
  choices,
  onChoose,
}: {
  changes: Change[];
  choices: ReadonlyMap<string, Choice>;
  onChoose: (key: string, choice: Choice) => void;
}) {
  const { t } = useTranslation('editor');
  if (!changes.length)
    return (
      <p className="text-[12px] text-[var(--calqo-text-2)]">
        {t('interchange.figma.noChanges')}
      </p>
    );
  const conflicts = changes.filter((change) => change.choices);
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-semibold text-[var(--calqo-text)]">
        {t('interchange.figma.changes', { count: changes.length })}
      </h3>
      {conflicts.length > 0 && (
        <p className="text-[12px] text-[var(--calqo-text-2)]">
          {t('interchange.figma.conflicts', { count: conflicts.length })}
        </p>
      )}
      <ul className="space-y-1" data-testid="figma-changes">
        {[...conflicts, ...changes.filter((c) => !c.choices)].map((change) => (
          <li
            key={change.key}
            className="glass-thin flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--calqo-radius-sm)] px-2.5 py-2 text-[12px]"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-[var(--calqo-text)]">
                {change.name || t('interchange.unnamed')}
              </span>
              <span className="text-[var(--calqo-text-2)]">
                {t(`interchange.figma.what.${change.what}`)}
                {change.aspects.length > 0 &&
                  ` · ${change.aspects
                    .map((aspect) => t(`interchange.figma.aspect.${aspect}`))
                    .join(', ')}`}
              </span>
            </span>
            {change.choices && (
              <select
                aria-label={t('interchange.figma.choice', {
                  name: change.name,
                })}
                value={choices.get(change.key) ?? 'keep'}
                onChange={(event) =>
                  onChoose(change.key, event.target.value as Choice)
                }
                className="h-8 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] text-[var(--calqo-text)] outline-none focus:border-[var(--calqo-accent)]"
              >
                {change.choices.map((choice) => (
                  <option key={choice} value={choice}>
                    {t(`interchange.figma.choices.${choice}`)}
                  </option>
                ))}
              </select>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
