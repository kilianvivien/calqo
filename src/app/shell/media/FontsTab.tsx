import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { substituteFonts } from '@/editor/commands/mediaCommands';
import {
  listFontUse,
  previewFontSwap,
  type FontUse,
  type LineChange,
} from '@/editor/media/fontSwap';
import { useFontOptions } from '@/lib/hooks/useFontOptions';
import type { CalqoProject } from '@/lib/schema';
import { fieldClass } from '@/app/shell/fieldClass';
import { AffectedBoards } from './AffectedBoards';

/** Enough to judge by. The count above the list covers the rest. */
const SHOWN = 60;

export function FontsTab({ project }: { project: CalqoProject }) {
  const { t } = useTranslation('editor');
  const options = useFontOptions();
  const [uses, setUses] = useState<FontUse[]>([]);
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [changes, setChanges] = useState<LineChange[] | null>(null);
  const chosen = useMemo(
    () =>
      new Map(
        Object.entries(swaps).filter(
          ([from, to]) => to && uses.some(({ family }) => family === from),
        ),
      ),
    [swaps, uses],
  );

  useEffect(() => {
    let gone = false;
    void listFontUse(project).then((next) => {
      if (!gone) setUses(next);
    });
    return () => {
      gone = true;
    };
  }, [project]);
  useEffect(() => {
    let gone = false;
    setChanges(null);
    if (chosen.size)
      void previewFontSwap(project, chosen)
        .catch(() => [])
        .then((next) => {
          if (!gone) setChanges(next);
        });
    return () => {
      gone = true;
    };
  }, [chosen, project]);

  const boards = [
    ...new Map(
      uses
        .filter(({ family }) => chosen.has(family))
        .flatMap((use) => use.boards.map((board) => [board.id, board])),
    ).values(),
  ];

  return (
    <>
      <div className="calqo-scroll min-h-0 flex-1 space-y-3 -mx-1 -mb-1 mt-2 overflow-y-auto p-1 text-[12.5px]">
        <ul className="space-y-1.5">
          {uses.map((use) => (
            <li
              key={use.family}
              className="flex flex-wrap items-center gap-3 rounded-[12px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-2.5"
            >
              <div className="min-w-[140px] flex-1">
                <p className="truncate font-medium">{use.family}</p>
                <p
                  className={`text-[11px] ${use.available ? 'text-[var(--calqo-text-3)]' : 'text-[var(--calqo-danger)]'}`}
                >
                  {!use.available && `${t('media.fontMissing')} · `}
                  {t('media.usedOn', { count: use.boards.length })}
                </p>
              </div>
              <select
                aria-label={t('media.replaceFont', { name: use.family })}
                className={`${fieldClass} !mt-0 max-w-[220px]`}
                value={swaps[use.family] ?? ''}
                onChange={(event) =>
                  setSwaps((now) => ({
                    ...now,
                    [use.family]: event.target.value,
                  }))
                }
              >
                <option value="">{t('media.keepFont')}</option>
                {options
                  .filter(({ family }) => family !== use.family)
                  .map(({ family }) => (
                    <option key={family}>{family}</option>
                  ))}
              </select>
            </li>
          ))}
        </ul>
        {chosen.size > 0 && (
          <section>
            <h3 className="font-medium" role="status">
              {changes
                ? t('media.lineChanges', { count: changes.length })
                : t('media.measuring')}
            </h3>
            <ul className="mt-2 space-y-2">
              {changes?.slice(0, SHOWN).map((change) => (
                <li
                  key={`${change.board.id}-${change.layerId}-${change.locale}`}
                  className="rounded-[12px] border border-[var(--calqo-divider)] p-2.5"
                >
                  <p className="flex items-center gap-1.5 text-[11.5px] text-[var(--calqo-text-2)]">
                    {change.overflow && (
                      <AlertTriangle
                        size={13}
                        aria-hidden="true"
                        className="shrink-0 text-[#B7791F]"
                      />
                    )}
                    <span className="truncate">
                      {change.board.name} · {change.layer} ·{' '}
                      {change.locale.toUpperCase()}
                      {change.overflow && ` · ${t('media.overflows')}`}
                    </span>
                  </p>
                  <div className="mt-1 grid grid-cols-2 gap-3 text-[11.5px] leading-snug">
                    {(['before', 'after'] as const).map((side) => (
                      <div key={side} className="min-w-0">
                        <p className="text-[10.5px] text-[var(--calqo-text-3)]">
                          {t(`media.${side}`, { count: change[side].length })}
                        </p>
                        {change[side].slice(0, 8).map((line, i) => (
                          <p key={i} className="truncate">
                            {line}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <footer className="mt-4 flex items-end justify-between gap-3 border-t border-[var(--calqo-divider)] pt-3">
        <div className="min-w-0 text-[12px] text-[var(--calqo-text-2)]">
          <AffectedBoards boards={boards} />
        </div>
        <GlassButton
          variant="primary"
          disabled={!chosen.size || !changes}
          onClick={() => {
            substituteFonts(project.id, chosen);
            setSwaps({});
          }}
        >
          {t('media.applyFonts')}
        </GlassButton>
      </footer>
    </>
  );
}
