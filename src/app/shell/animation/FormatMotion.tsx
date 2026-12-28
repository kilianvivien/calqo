import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { Section } from '../inspector/inspectorFields';
import { planFormatMotion } from '@/editor/animation/formatMotion';
import { copyMotionToBoards } from '@/editor/commands/loopCommands';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { useUiStore } from '@/lib/state/uiStore';

/** Copy the motion of this board to the same layers in other formats. */
export function FormatMotion({
  project,
  artboard,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
}) {
  const { t } = useTranslation('editor');
  const plans = useMemo(
    () =>
      project.artboards.flatMap((board) => {
        const plan = planFormatMotion(artboard, board, project.contentLocales);
        return plan ? [{ board, plan }] : [];
      }),
    [project.artboards, project.contentLocales, artboard],
  );
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  if (!plans.length) return null;
  const chosen = plans.filter(({ board }) => !skipped.has(board.id));
  const toggle = (id: string) => {
    const next = new Set(skipped);
    if (!next.delete(id)) next.add(id);
    setSkipped(next);
  };
  return (
    <Section title={t('animate.formats.title')} defaultOpen={false}>
      <div className="flex flex-col gap-2 px-2 py-1 text-[12px] text-[var(--calqo-text-2)]">
        <p className="text-[11px] text-[var(--calqo-text-3)]">
          {t('animate.formats.hint')}
        </p>
        {plans.map(({ board, plan }) => (
          <label key={board.id} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 accent-[var(--calqo-accent)]"
              checked={!skipped.has(board.id)}
              onChange={() => toggle(board.id)}
            />
            <span className="min-w-0">
              <span className="block truncate text-[var(--calqo-text)]">
                {board.name}
              </span>
              <span className="text-[11px] text-[var(--calqo-text-3)]">
                {t('animate.formats.layers', { count: plan.animations.size })}
                {plan.longer &&
                  ` · ${t('animate.formats.longer', { seconds: (plan.duration / 1000).toFixed(1) })}`}
              </span>
            </span>
          </label>
        ))}
        <GlassButton
          className="h-7 text-[11.5px]"
          disabled={!chosen.length}
          onClick={() => {
            const count = copyMotionToBoards(
              project.id,
              artboard.id,
              chosen.map(({ board }) => board.id),
            );
            if (count)
              useUiStore
                .getState()
                .setToast(t('animate.formats.done', { count }));
          }}
        >
          {t('animate.formats.copy')}
        </GlassButton>
      </div>
    </Section>
  );
}
