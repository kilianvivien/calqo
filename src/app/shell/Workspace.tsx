import { useTranslation } from 'react-i18next';
import { LayoutTemplate } from 'lucide-react';
import { useActiveProject, useActiveArtboard } from '@/lib/state/selectors';
import { createProject } from '@/editor/commands/projectCommands';
import { CalqoStage } from '@/editor/canvas/CalqoStage';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { ArtboardDots } from './ArtboardDots';
import { ArtboardOverview } from './ArtboardOverview';
import { FormatGrid } from './FormatGrid';
import { ZoomControl } from './ZoomControl';
import { AnimationTransport } from './animation/AnimationTransport';

/** Thumbnails fanned out on the template banner of the empty workspace. */
const FEATURED_STARTERS = [
  'event-poster',
  'weekly-mood',
  'book-release',
];

/** Neutral canvas workspace with the live Konva editor stage. */
export function Workspace() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const overviewMode = useUiStore((s) => s.overviewMode);
  const animate = useWorkspaceStore(
    (s) =>
      (s.activeProjectId
        ? (s.modeByProject[s.activeProjectId] ?? 'design')
        : 'design') === 'animate',
  );

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)]"
      style={{ background: 'var(--calqo-workspace)' }}
    >
      {!project || !artboard ? (
        <div className="calqo-scroll absolute inset-0 overflow-y-auto">
          {/* `min-h-full` centres a short page without clipping a tall one. */}
          <div className="mx-auto flex min-h-full max-w-[860px] flex-col justify-center gap-7 px-8 py-8">
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('calqo:open-starters'))
              }
              className="starter-banner"
            >
              <span className="min-w-0 space-y-1.5 py-6 pl-6">
                <span className="block text-[17px] font-semibold tracking-tight">
                  {t('newProject.startersTitle')}
                </span>
                <span className="block max-w-[34ch] text-[12.5px] leading-relaxed text-[var(--calqo-text-2)]">
                  {t('newProject.startersHint')}
                </span>
                <span className="flex items-center gap-2 pt-1.5 text-[13px] font-semibold text-[var(--calqo-accent)]">
                  <LayoutTemplate size={14} aria-hidden="true" />
                  {t('newProject.browseStarters')}
                </span>
              </span>
              <span className="starter-fan" aria-hidden="true">
                {FEATURED_STARTERS.map((id) => (
                  <img
                    key={id}
                    src={`/starters/thumbnails/${id}.svg`}
                    alt=""
                  />
                ))}
              </span>
            </button>
            <section>
              <h2 className="text-[17px] font-semibold tracking-tight text-[var(--calqo-text)]">
                {t('newProject.title')}
              </h2>
              <p className="mb-4 mt-1 text-[12.5px] text-[var(--calqo-text-2)]">
                {t('newProject.subtitle')}
              </p>
              <FormatGrid
                onSelect={(preset) => void createProject({ preset })}
              />
            </section>
          </div>
        </div>
      ) : (
        <>
          <CalqoStage project={project} artboard={artboard} />
          <ArtboardDots />
          {!overviewMode && <ZoomControl />}
          <ArtboardOverview />
          {animate && !overviewMode && <AnimationTransport />}
        </>
      )}
    </div>
  );
}
