import { useTranslation } from 'react-i18next';
import {
  CircleSlash,
  Image as ImageIcon,
  PenLine,
  Shuffle,
} from 'lucide-react';
import { explain, OUTCOMES } from '@/editor/interchange/report';
import type { ReportEntry } from '@/editor/interchange/toLayers';

const ICONS = {
  editable: PenLine,
  converted: Shuffle,
  rasterized: ImageIcon,
  skipped: CircleSlash,
};
/** Longer lists would only slow the window. The saved report has everything. */
const SHOWN = 200;

export function ReportCounts({
  entries,
  narrow,
}: {
  entries: ReportEntry[];
  narrow?: boolean;
}) {
  const { t } = useTranslation('editor');
  return (
    <ul className={`grid grid-cols-2 gap-2 ${narrow ? '' : 'sm:grid-cols-4'}`}>
      {OUTCOMES.map((outcome) => {
        const Icon = ICONS[outcome];
        return (
          <li
            key={outcome}
            className="glass-thin flex items-center gap-2 rounded-[var(--calqo-radius-sm)] px-2.5 py-2 text-[12px] text-[var(--calqo-text-2)]"
          >
            <Icon size={14} className="shrink-0 text-[var(--calqo-accent)]" />
            {t(`interchange.outcome.${outcome}`)}
            <strong className="ml-auto text-[var(--calqo-text)]">
              {entries.filter((entry) => entry.outcome === outcome).length}
            </strong>
          </li>
        );
      })}
    </ul>
  );
}

/** What changed, and what to do about it. Rows lead to their layer. */
export function ReportList({
  entries,
  onSelect,
}: {
  entries: ReportEntry[];
  onSelect?: (entry: ReportEntry) => void;
}) {
  const { t } = useTranslation('editor');
  const changed = entries.filter((entry) => entry.outcome !== 'editable');
  if (!changed.length)
    return (
      <p className="text-[12px] text-[var(--calqo-text-2)]">
        {t('interchange.allEditable')}
      </p>
    );
  return (
    <ul className="space-y-1">
      {changed.slice(0, SHOWN).map((entry, i) => {
        const Icon = ICONS[entry.outcome];
        const content = (
          <>
            <Icon
              size={14}
              className="mt-0.5 shrink-0 text-[var(--calqo-accent)]"
            />
            <span className="min-w-0">
              <span className="block truncate font-medium text-[var(--calqo-text)]">
                {entry.name || t('interchange.unnamed')} ·{' '}
                {t(`interchange.outcome.${entry.outcome}`)}
              </span>
              {explain(entry).map((line, n) => (
                <span key={n} className="block text-[var(--calqo-text-3)]">
                  {line}
                </span>
              ))}
            </span>
          </>
        );
        const look =
          'flex w-full items-start gap-2 rounded-[var(--calqo-radius-sm)] px-2 py-1.5 text-left text-[11.5px]';
        return (
          <li key={i}>
            {onSelect && entry.layerId ? (
              <button
                type="button"
                className={`${look} hover:bg-[var(--calqo-hover)]`}
                onClick={() => onSelect(entry)}
              >
                {content}
              </button>
            ) : (
              <div className={look}>{content}</div>
            )}
          </li>
        );
      })}
      {changed.length > SHOWN && (
        <li className="px-2 text-[11.5px] text-[var(--calqo-text-3)]">
          {t('interchange.more', { count: changed.length - SHOWN })}
        </li>
      )}
    </ul>
  );
}
